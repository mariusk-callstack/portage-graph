// `portage-graph prepare`: build the compiler index into the repository's .portage/ folder (git-ignored), so that
// `portage-graph build` can use it without a flag. This is the only command that runs the project's own build:
// xcodebuild executes the project's build-phase scripts, package plugins and macros, and resolves (downloads)
// packages. `build` never does.
//
// Container and scheme choice, the retries and the stall watchdog follow research round 3, where they were measured
// on 11 real repositories (automatic preparation went from 3 to 8 of 11 buildable after these rules).
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, copyFileSync, createWriteStream, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve as resolvePath } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { coveredFiles, findDataStore } from "./index/indexstore.js";
import { classifyProject } from "./project/project-kind.js";
import { readProject, type ProjectFacts } from "./project/project.js";
import { describeStep, detectToolSteps, templateSteps, type SetupKind, type SetupPlan, type SetupStep } from "./setup.js";
import { walk } from "./project/walk.js";

const exec = promisify(execFile);

export const PORTAGE_DIR = ".portage";
export const indexRecordPath = (root: string) => join(root, PORTAGE_DIR, "index.json");

export interface IndexRecord {
  status: "ok" | "failed";
  store?: string;
  container: string;
  scheme: string;
  action: string;
  builtAt: string;
  durationSeconds: number;
  commit?: string;
  /** sha256 (first 16 hex) of every Swift source at the time of the build: files that differ later are stale. */
  fileHashes: Record<string, string>;
  errors: string[];
  notes: string[];
  /** Files the build changed in the project (git status before vs after). */
  projectChanged: string[];
  /** Setup steps prepare ran before building (pod install, project generation, template copies). */
  setup?: SetupResult[];
  /** Schemes built after the chosen one into the same store, for the sources it does not compile. */
  extraBuilds?: ExtraBuild[];
}

export interface SetupResult { step: string; kind: SetupKind; status: "ok" | "failed"; why: string; seconds: number }

export interface ExtraBuild { container: string; scheme: string; action: string; status: "ok" | "failed" | "stalled"; files: number; seconds: number }

export interface PrepareOptions {
  scheme?: string;
  /** "-workspace X" / "-project X" override, as a path relative to the root. */
  workspace?: string;
  project?: string;
  configuration?: string;
  /** Pass -skipMacroValidation / -skipPackagePluginValidation: the project's macros and plugins run unprompted. */
  trustMacros?: boolean;
  /** Delete build products after a successful build, keeping only the index (smaller, next build not incremental). */
  prune?: boolean;
  stallMinutes?: number;
  /**
   * Let a person choose among the detected schemes (the CLI shows a picker in a terminal). Called only when no scheme
   * is given; gets the candidates (most files first) and the automatic choice; returns the scheme to build.
   */
  chooseScheme?: (candidates: SchemeCandidate[], auto: string, totalSwiftFiles: number) => Promise<string>;
  log?: (m: string) => void;
  signal?: AbortSignal;
  /**
   * At most this many more schemes are built into the same store after the chosen one, each for sources no earlier
   * build compiles (examples, test targets in no app scheme, extensions; default 8, 0: the chosen scheme only).
   */
  extraSchemes?: number;
  /** Time for those builds together, in minutes (default 60); schemes not reached are listed in the record's notes. */
  extraMinutes?: number;
  /**
   * Run the setup a fresh clone needs before it builds (default true): `pod install` where pods are not installed,
   * `xcodegen generate` / `tuist generate` where the project is generated, a configuration file copied from its
   * template. Steps prepare cannot take (a missing tool, a secret, a file outside the repository) are reported.
   */
  setup?: boolean;
  /** Asked before the setup steps run (the CLI can show them); false skips them. Without it they run, as with --yes. */
  confirmSetup?: (steps: SetupStep[], cannot: string[]) => Promise<boolean>;
  /** Whether a command is installed (default: looked up on PATH); for tests. */
  hasTool?: (name: string) => boolean;
  /** Where to write the record (default `.portage/index.json`, the one `build` reads): a trial index next to the one in use. */
  recordPath?: string;
  /** Build the root Package.swift even when a workspace or project is present (set by the SDK fallback). */
  packageOnly?: boolean;
}

export interface PrepareResult { record: IndexRecord; recordPath: string; log: string }

/** What to build: a root workspace, else the shallowest non-sample project, else a root Package.swift. */
export function buildContainer(root: string, xcodeprojs: string[], kind?: string): { args: string[]; label: string; bazel?: boolean } | undefined {
  const entries = readdirSync(root);
  if (kind === "sdk" && entries.includes("Package.swift") && !entries.some((e) => e.endsWith(".xcworkspace") || e.endsWith(".xcodeproj"))) return { args: [], label: "Package.swift" };
  if (entries.includes("Package.swift") && !entries.some((e) => e.endsWith(".xcworkspace") || e.endsWith(".xcodeproj"))) return { args: [], label: "Package.swift" };
  if (!xcodeprojs.length && !entries.includes("Package.swift") && entries.some((e) => e === "WORKSPACE" || e === "WORKSPACE.bazel" || e === "MODULE.bazel")) return { args: [], label: "Bazel", bazel: true };
  const workspace = entries.find((e) => e.endsWith(".xcworkspace"));
  if (workspace) return { args: ["-workspace", workspace], label: workspace };
  const proj = [...xcodeprojs].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)).find((p) => !/(^|\/)(Tests?|Examples?|Demos?|Samples?)\//i.test(p));
  if (proj) return { args: ["-project", proj], label: proj };
  if (existsSync(join(root, "Package.swift"))) return { args: [], label: "Package.swift" };
  return undefined;
}

/** The root Package.swift as a build container. With a workspace or project next to it xcodebuild would pick that one,
 *  so the package is opened through a workspace in .portage/ that references the repository folder (as Xcode does). */
export function packageContainer(root: string, dir: string): { args: string[]; label: string } {
  if (!readdirSync(root).some((e) => e.endsWith(".xcworkspace") || e.endsWith(".xcodeproj"))) return { args: [], label: "Package.swift" };
  const ws = join(dir, "package.xcworkspace");
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, "contents.xcworkspacedata"), `<?xml version="1.0" encoding="UTF-8"?>\n<Workspace version = "1.0">\n   <FileRef location = "group:..">\n   </FileRef>\n</Workspace>\n`);
  return { args: ["-workspace", relative(root, ws)], label: "Package.swift" };
}

/** Where prepare builds a repository: ~/.portage-graph/derived/<folder>-<hash of the absolute path> (PORTAGE_GRAPH_HOME overrides ~/.portage-graph). */
export function derivedDir(root: string): string {
  const home = process.env.PORTAGE_GRAPH_HOME ?? join(homedir(), ".portage-graph");
  const abs = resolvePath(root);
  return join(home, "derived", `${basename(abs).replace(/[^\w.-]/g, "_")}-${createHash("sha256").update(abs).digest("hex").slice(0, 10)}`);
}

/** Swift files each shared / user scheme compiles (its BuildAction targets through target membership). */
export function schemeCoverage(root: string, facts: ProjectFacts, onlyProject?: string): Map<string, number> {
  return new Map([...schemeDetails(root, facts, onlyProject)].map(([s, d]) => [s, d.files]));
}

export interface SchemeCandidate { name: string; files: number; targets: string[] }

/** Per scheme: the Swift files it compiles and the targets of its build action. */
export function schemeDetails(root: string, facts: ProjectFacts, onlyProject?: string): Map<string, { files: number; targets: string[] }> {
  const out = new Map<string, { files: number; targets: string[] }>();
  for (const s of schemeFiles(root, facts, onlyProject ? [onlyProject, ...readdirSync(root).filter((e) => e.endsWith(".xcworkspace"))] : undefined)) {
    const prev = out.get(s.scheme);
    if (!prev || s.swift.size > prev.files) out.set(s.scheme, { files: s.swift.size, targets: s.targets });
  }
  return out;
}

/** A scheme file on disk: where it is, its targets (build action and test action, test plans included) and the sources they compile. */
export interface SchemeFiles {
  scheme: string;
  /** The .xcodeproj or .xcworkspace holding the scheme file, relative to the root. */
  container: string;
  targets: string[];
  /** Swift sources the scheme compiles (what scheme choice counts). */
  swift: Set<string>;
  /** Swift, Objective-C, C and C++ sources the scheme compiles (what the index can cover). */
  sources: Set<string>;
}

const INDEXED_SOURCE = /\.(swift|m|mm|c|cc|cpp|cxx)$/;

/** The test targets a scheme's test plan(s) run (`<TestPlanReference reference = "container:X.xctestplan">`). */
export function testPlanTargets(root: string, container: string, testAction: string): string[] {
  const out: string[] = [];
  for (const m of testAction.matchAll(/<TestPlanReference[^>]*?reference = "container:([^"]+)"/g)) {
    // `container:` paths are relative to the folder holding the project or workspace
    const plan = join(root, dirname(container), m[1]!);
    try {
      const j = JSON.parse(readFileSync(plan, "utf8")) as { testTargets?: { enabled?: boolean; target?: { name?: string } }[] };
      for (const t of j.testTargets ?? []) if (t.enabled !== false && t.target?.name) out.push(t.target.name);
    } catch { /* missing or unreadable test plan */ }
  }
  return out;
}

/** Every scheme file in the given containers (default: every project and the root workspaces), with what it compiles. */
export function schemeFiles(root: string, facts: ProjectFacts, only?: string[]): SchemeFiles[] {
  // what a target really compiles: its own sources plus everything it depends on (targets, linked local packages)
  const byName = new Map<string, typeof facts.targets>();
  for (const t of facts.targets) (byName.get(t.name) ?? byName.set(t.name, []).get(t.name)!).push(t);
  const productTargets = new Map<string, string[]>();
  for (const p of facts.swiftPackages) for (const pr of p.products) productTargets.set(pr.name, pr.targets);
  const filesOf = new Map<string, Set<string>>();
  const closure = (name: string, seen = new Set<string>()): Set<string> => {
    const hit = filesOf.get(name);
    if (hit) return hit;
    const files = new Set<string>();
    if (seen.has(name)) return files;
    seen.add(name);
    for (const t of byName.get(name) ?? []) {
      for (const f of t.sources) if (INDEXED_SOURCE.test(f)) files.add(f);
      const deps = [...t.dependsOnTargets, ...t.packageProducts.flatMap((p) => productTargets.get(p) ?? [p])];
      for (const d of deps) for (const f of closure(d, seen)) files.add(f);
    }
    if (!byName.has(name)) for (const pt of productTargets.get(name) ?? []) for (const f of closure(pt, seen)) files.add(f);
    filesOf.set(name, files);
    return files;
  };
  const out: SchemeFiles[] = [];
  const containers = only ?? [...facts.xcodeprojs, ...readdirSync(root).filter((e) => e.endsWith(".xcworkspace"))];
  for (const c of containers) {
    const dirs = [join(root, c, "xcshareddata", "xcschemes")];
    try { for (const u of readdirSync(join(root, c, "xcuserdata"))) dirs.push(join(root, c, "xcuserdata", u, "xcschemes")); } catch { /* no user schemes */ }
    for (const dir of dirs) {
      let names: string[];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".xcscheme")); } catch { continue; }
      for (const n of names) {
        const xml = readFileSync(join(dir, n), "utf8");
        // prepare runs build-for-testing: the build action's targets plus the test action's testables and test plans
        const buildAction = /<BuildAction[\s\S]*?<\/BuildAction>/.exec(xml)?.[0] ?? "";
        const testAction = /<TestAction[\s\S]*?<\/TestAction>/.exec(xml)?.[0] ?? "";
        const testables = [...(/<Testables>[\s\S]*?<\/Testables>/.exec(testAction)?.[0] ?? "").matchAll(/<TestableReference(?![^>]*skipped = "YES")[\s\S]*?BlueprintName = "([^"]+)"/g)].map((m) => m[1]!);
        const sources = new Set<string>();
        const targets = [...new Set([...[...buildAction.matchAll(/BlueprintName = "([^"]+)"/g)].map((m) => m[1]!), ...testables, ...testPlanTargets(root, c, testAction)])];
        for (const t of targets) for (const f of closure(t)) sources.add(f);
        out.push({ scheme: n.replace(/\.xcscheme$/, ""), container: c, targets, sources, swift: new Set([...sources].filter((f) => f.endsWith(".swift"))) });
      }
    }
  }
  return out;
}

const OTHER_PLATFORM = /(^|[\s_-])(mac|macos|osx|watch|watchos|tv|tvos|vision|visionos|catalyst)([\s_-]|$)|mac(os)?$|watch(os)?$|tvos$|visionos$/i;

/** The SDK (SDKROOT of the Debug configuration, else the project's) of each native target of a project. */
export function targetSdks(root: string, project: string): Map<string, string> {
  const out = new Map<string, string>();
  type O = Record<string, unknown>;
  let objects: Record<string, O>;
  try { objects = (JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(root, project, "project.pbxproj")], { encoding: "utf8", maxBuffer: 1 << 30 })) as { objects: Record<string, O> }).objects; } catch { return out; }
  const sdkOf = (list: unknown): string | undefined => {
    const cfgs = ((objects[list as string]?.buildConfigurations as string[] | undefined) ?? []).map((id) => objects[id]);
    const c = cfgs.find((x) => x?.name === "Debug") ?? cfgs[0];
    return (c?.buildSettings as Record<string, string> | undefined)?.SDKROOT;
  };
  const proj = Object.values(objects).find((o) => o.isa === "PBXProject");
  const projectSdk = proj ? sdkOf(proj.buildConfigurationList) : undefined;
  for (const o of Object.values(objects)) {
    if (o.isa !== "PBXNativeTarget" && o.isa !== "PBXAggregateTarget") continue;
    const sdk = sdkOf(o.buildConfigurationList) ?? projectSdk;
    if (sdk) out.set(o.name as string, sdk.replace(/[\d.]+$/, ""));
  }
  return out;
}

/** The generic destination a scheme builds for, from its first target's SDK; undefined: a platform not indexed. */
export function destinationFor(sdk: string | undefined): string | undefined {
  if (!sdk || sdk === "iphoneos" || sdk === "auto") return "generic/platform=iOS Simulator";
  if (sdk === "macosx") return "generic/platform=macOS";
  return undefined; // tvOS, watchOS, visionOS: their simulator runtimes are often not installed
}

/** The root workspaces that reference a project (`<FileRef location = "group:App.xcodeproj">`). */
function workspacesOf(root: string, project: string): string[] {
  return readdirSync(root).filter((e) => e.endsWith(".xcworkspace")).filter((w) => {
    try {
      return [...readFileSync(join(root, w, "contents.xcworkspacedata"), "utf8").matchAll(/location = "(?:group|container):([^"]+)"/g)]
        .some((m) => resolvePath(root, m[1]!) === resolvePath(root, project));
    } catch { return false; }
  });
}

/**
 * The schemes to build after the chosen one, into the same store: a greedy cover of the sources (Swift, Objective-C,
 * C) the chosen scheme does not compile, largest gain first, each adding at least `minFiles`. A scheme in a project a
 * root workspace references is built through the workspace (CocoaPods and shared packages resolve there). A scheme
 * builds for its first target's platform: iOS (simulator) or macOS; tvOS, watchOS and visionOS schemes are left out.
 * A root package (the chosen container `Package.swift`) covers its own targets.
 */
export interface ExtraScheme {
  args: string[]; label: string; scheme: string; files: number; destination: string;
  /** The scheme's own project, when it is built through a workspace: tried when the workspace cannot resolve its packages. */
  project?: string[];
}
export interface ExtraCandidate extends SchemeFiles { args: string[]; label: string; destination: string; project?: string[] }

/** The schemes that may be built after the chosen one, with their build arguments and destination. */
export function extraCandidates(root: string, facts: ProjectFacts, primary: { args: string[]; scheme: string }): ExtraCandidate[] {
  // a scheme's platform: its first target's SDK (a name for another platform when the target is not in a project)
  const sdks = new Map<string, string>();
  for (const p of facts.xcodeprojs) for (const [t, sdk] of targetSdks(root, p)) if (!sdks.has(t) || sdk === "iphoneos") sdks.set(t, sdk);
  const platformOf = (s: SchemeFiles) => {
    const sdk = s.targets.length ? sdks.get(s.targets[0]!) : undefined;
    if (sdk) return destinationFor(sdk);
    if (OTHER_PLATFORM.test(s.scheme)) return /mac|osx|catalyst/i.test(s.scheme) && !/watch|tv|vision/i.test(s.scheme) ? destinationFor("macosx") : undefined;
    return destinationFor(undefined);
  };
  const out: ExtraCandidate[] = [];
  for (const s of schemeFiles(root, facts)) {
    const destination = platformOf(s);
    if (!destination) continue;
    const ws = s.container.endsWith(".xcworkspace") ? s.container : workspacesOf(root, s.container)[0];
    const c: ExtraCandidate = { ...s, destination, args: ws ? ["-workspace", ws] : ["-project", s.container], label: ws ?? s.container, ...(ws && s.container.endsWith(".xcodeproj") ? { project: ["-project", s.container] } : {}) };
    if (!(c.scheme === primary.scheme && c.args.join("\0") === primary.args.join("\0"))) out.push(c);
  }
  return out;
}

/** The candidate compiling the most sources not yet covered (at least `minFiles`), skipping those already built. */
export function nextExtra(cands: ExtraCandidate[], covered: ReadonlySet<string>, built: ReadonlySet<string>, minFiles = 3): { cand: ExtraCandidate; gain: number } | undefined {
  let best: ExtraCandidate | undefined, gain = 0;
  for (const c of cands) {
    if (built.has(`${c.label}\0${c.scheme}`)) continue;
    let g = 0;
    for (const f of c.sources) if (!covered.has(f)) g++;
    if (g > gain || (g === gain && best && c.scheme.localeCompare(best.scheme) < 0)) { best = c; gain = g; }
  }
  return best && gain >= minFiles ? { cand: best, gain } : undefined;
}

/**
 * The schemes `prepare` would build after the chosen one, predicted from the project files alone (prepare itself
 * measures what the index covers after each build instead). A root package covers its own targets.
 */
export function extraSchemePlan(root: string, facts: ProjectFacts, primary: { label: string; args: string[]; scheme: string }, opts: { max?: number; minFiles?: number; covered?: Iterable<string> } = {}): ExtraScheme[] {
  const max = opts.max ?? 8;
  const covered = new Set<string>(opts.covered ?? []);
  if (primary.label === "Package.swift") {
    for (const t of facts.targets) if (t.origin === "swiftpm" && (t.project === "." || t.project === "")) for (const f of t.sources) if (INDEXED_SOURCE.test(f)) covered.add(f);
  }
  const cands = extraCandidates(root, facts, primary);
  if (primary.label !== "Package.swift") for (const s of schemeFiles(root, facts)) if (s.scheme === primary.scheme) for (const f of s.sources) covered.add(f);
  const out: ExtraScheme[] = [];
  const built = new Set<string>();
  while (out.length < max) {
    const n = nextExtra(cands, covered, built, opts.minFiles);
    if (!n) break;
    built.add(`${n.cand.label}\0${n.cand.scheme}`);
    out.push({ args: n.cand.args, label: n.cand.label, scheme: n.cand.scheme, files: n.gain, destination: n.cand.destination, ...(n.cand.project ? { project: n.cand.project } : {}) });
    for (const f of n.cand.sources) covered.add(f);
  }
  return out;
}

/** The scheme to build: an iOS app scheme that compiles the most Swift files; ties go to the shipped deliverable's name. */
export function pickScheme(all: string[], shipped: string[], coverage: ReadonlyMap<string, number> = new Map(), isAppScheme: (s: string) => boolean = () => false, preferApps = true): string | undefined {
  const IOS_NAMED = /(^|[\s_-])i(pad|phone)?os([\s_-]|$)|ios$/i;
  const EXTENSION = /extension|widget|intents?(ui)?\b|share|notification|clip|sticker|keyboard|tests?\b|testing|uitests?|screenshots?|automation|snapshots?|benchmarks?|perf(ormance)?\b/i; // non-shipping schemes too (Pocket Casts "Screenshot Automation")
  // schemes that build an iOS app come first; an "-iOS" name only chooses among them (Home Assistant's app scheme is
  // App-Debug, while Shared-iOS is a framework: preferring the name first picked the framework)
  // (not for an SDK: its library scheme is what to index, not its demo app)
  const appFirst = preferApps ? all.filter((s) => isAppScheme(s) && !OTHER_PLATFORM.test(s) && !EXTENSION.test(s)) : [];
  if (appFirst.length) {
    const namedApps = appFirst.filter((s) => IOS_NAMED.test(s));
    all = namedApps.length ? namedApps : appFirst;
  }
  const named = all.filter((s) => IOS_NAMED.test(s) && !/test/i.test(s));
  const ios0 = named.length ? named : all.filter((s) => !OTHER_PLATFORM.test(s));
  const apps = ios0.filter((s) => !EXTENSION.test(s));
  const named0 = apps.length ? apps : ios0.length ? ios0 : all;
  // schemes whose primary build target is the iOS application itself (not an extension that embeds it)
  const appSchemes = named0.filter(isAppScheme);
  const schemes = appSchemes.length ? appSchemes : named0;
  const CONFIG = /staging|prototype|beta|alpha|debug|release|\bdev\b|\bqa\b|internal|enterprise|nightly/i;
  const byName = (list: string[]) => list.find((s) => shipped.includes(s)) ?? list.find((s) => shipped.some((n) => s.toLowerCase() === n.toLowerCase()))
    ?? list.find((s) => !/test|demo|example|sample/i.test(s) && !CONFIG.test(s)) ?? list.find((s) => !/test|demo|example|sample/i.test(s)) ?? list[0];
  const best = Math.max(0, ...schemes.map((s) => coverage.get(s) ?? 0));
  if (best > 0) return byName(schemes.filter((s) => (coverage.get(s) ?? 0) === best));
  return byName(schemes);
}

/** The configuration a scheme's test action builds in. */
export function testConfiguration(root: string, xcodeprojs: string[], scheme: string): string | undefined {
  for (const c of [...xcodeprojs, ...readdirSync(root).filter((e) => e.endsWith(".xcworkspace"))]) {
    const p = join(root, c, "xcshareddata", "xcschemes", `${scheme}.xcscheme`);
    if (existsSync(p)) return /<TestAction[^>]*?buildConfiguration = "([^"]+)"/.exec(readFileSync(p, "utf8"))?.[1];
  }
  return undefined;
}

async function gitChanges(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await exec("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8", maxBuffer: 1 << 26 });
    return stdout.split("\n").filter(Boolean).filter((l) => !l.slice(3).startsWith(`${PORTAGE_DIR}/`)).sort();
  } catch { return undefined; }
}
async function gitCommit(root: string): Promise<string | undefined> {
  try { return (await exec("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" })).stdout.trim(); } catch { return undefined; }
}

export const STALLED = -2;
/** Bytes a process has received, from `nettop` (a silent build may be downloading a large package). */
export function bytesIn(pid: number): Promise<number | undefined> {
  return new Promise((r) => execFile("nettop", ["-p", String(pid), "-L", "1", "-x", "-J", "bytes_in"], { timeout: 15_000 }, (err, stdout) => {
    if (err) return r(undefined);
    const line = stdout.split("\n").find((l) => new RegExp(`^[^,]*\\.${pid},`).test(l));
    const n = line ? Number(line.split(",")[1]) : NaN;
    r(Number.isFinite(n) ? n : undefined);
  }));
}

/** CPU in use (percent, summed) by a process's descendants: a build script compiling a tool prints nothing for minutes. */
export function descendantsCpu(pid: number): Promise<number | undefined> {
  return new Promise((r) => execFile("ps", ["-A", "-o", "pid=,ppid=,%cpu="], { timeout: 15_000, maxBuffer: 1 << 24 }, (err, stdout) => {
    if (err) return r(undefined);
    const kids = new Map<number, number[]>(); const cpu = new Map<number, number>();
    for (const l of stdout.split("\n")) {
      const [a, b, c] = l.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      (kids.get(b!) ?? kids.set(b!, []).get(b!)!).push(a!); cpu.set(a!, c ?? 0);
    }
    let sum = 0; const stack = [...(kids.get(pid) ?? [])];
    while (stack.length) { const x = stack.pop()!; sum += cpu.get(x) ?? 0; stack.push(...(kids.get(x) ?? [])); }
    r(sum);
  }));
}

/** Run xcodebuild; stop it when it neither prints, downloads nor computes for `stallMs` (an authorisation prompt or a dead download). */
function xcodebuild(root: string, args: string[], log: string, stallMs: number, signal?: AbortSignal): Promise<{ code: number; lastLine: string }> {
  return runLogged("xcodebuild", args, root, log, stallMs, signal);
}

/** Run a command into a log, with the same watchdog as the build (a silent, idle, not-downloading process is stopped). */
function runLogged(cmd: string, args: string[], cwd: string, log: string, stallMs: number, signal?: AbortSignal): Promise<{ code: number; lastLine: string }> {
  return new Promise((resolveP) => {
    const out = createWriteStream(log, { flags: "a" });
    out.write(`\n$ ${cmd} ${args.join(" ")}\n`);
    const p = spawn(cmd, args, { cwd, ...(signal ? { signal } : {}) });
    let lastLine = "", stalled = false, finished = false, seen = 0;
    let quiet: NodeJS.Timeout;
    const stop = () => { stalled = true; p.kill("SIGKILL"); };
    const check = async () => {
      const b = p.pid === undefined ? undefined : await bytesIn(p.pid);
      if (finished) return;
      if (b !== undefined && b > seen) { out.write(`[portage-graph] quiet for ${Math.round(stallMs / 60_000)} min but still downloading (${(b / 1e6).toFixed(0)} MB)\n`); seen = b; arm(); return; }
      // a prompt waiting for an answer sits at 0% CPU; a script compiling a build tool does not
      const c = p.pid === undefined ? undefined : await descendantsCpu(p.pid);
      if (finished) return;
      if (c !== undefined && c >= 20) { out.write(`[portage-graph] quiet for ${Math.round(stallMs / 60_000)} min but still computing (${c.toFixed(0)}% CPU)\n`); arm(); return; }
      stop();
    };
    const arm = () => { clearTimeout(quiet); quiet = setTimeout(() => void check(), stallMs); };
    const onData = (d: Buffer) => { arm(); const l = d.toString().split("\n").map((x) => x.trim()).filter(Boolean).at(-1); if (l) lastLine = l; };
    p.stdout.on("data", onData); p.stderr.on("data", onData);
    p.stdout.pipe(out, { end: false }); p.stderr.pipe(out, { end: false });
    arm();
    const limit = setTimeout(stop, 2 * 60 * 60_000);
    const done = (code: number) => { finished = true; clearTimeout(limit); clearTimeout(quiet); out.end(); resolveP({ code: stalled ? STALLED : code, lastLine }); };
    p.on("error", () => done(-1));
    p.on("close", (code) => done(code ?? -1));
  });
}

/**
 * Build settings that make every compile write the index store. COMPILER_INDEX_STORE_ENABLE alone is not enough with
 * Xcode 27: a scheme that tests through a test plan builds its targets for testing as a separate variant
 * (Intermediates.noindex/Variant-NoSanitizers), and that variant compiles with the index store off (ResearchKit,
 * Critical Maps: build-for-testing wrote no store). The per-compiler settings and the store path turn it on there too.
 */
export function indexSettings(derived: string): string[] {
  const store = join(derived, "Index.noindex", "DataStore");
  return ["COMPILER_INDEX_STORE_ENABLE=YES", "SWIFT_INDEX_STORE_ENABLE=YES", "CLANG_INDEX_STORE_ENABLE=YES", `SWIFT_INDEX_STORE_PATH=${store}`, `CLANG_INDEX_STORE_PATH=${store}`];
}

/** Whether a command is on PATH. */
export function onPath(name: string): boolean {
  try { execFileSync("/bin/sh", ["-c", `command -v ${name.replace(/[^\w.-]/g, "")}`], { stdio: "ignore" }); return true; } catch { return false; }
}

async function runStep(root: string, st: SetupStep, log: string, stallMs: number, signal?: AbortSignal): Promise<SetupResult> {
  const t0 = Date.now();
  const done = (ok: boolean): SetupResult => ({ step: describeStep(st), kind: st.kind, status: ok ? "ok" : "failed", why: st.why, seconds: Math.round((Date.now() - t0) / 1000) });
  if (st.kind === "copy-template") {
    try { mkdirSync(dirname(join(root, st.to!)), { recursive: true }); copyFileSync(join(root, st.from!), join(root, st.to!), constants.COPYFILE_EXCL); return done(true); } catch { return done(false); }
  }
  const cwd = join(root, st.cwd);
  let r = await runLogged(st.command![0]!, st.command!.slice(1), cwd, log, stallMs, signal);
  // CocoaPods' local spec repo may predate a pod the Podfile.lock pins
  if (r.code !== 0 && r.code !== STALLED && st.kind === "pod-install" && /repo update|could not find compatible versions|None of your spec sources contain a spec|out-of-date source repos/i.test(lastRunOf(log))) {
    r = await runLogged("pod", ["install", "--repo-update"], cwd, log, stallMs, signal);
  }
  return done(r.code === 0);
}

/** The setup a fresh clone needs, without running anything: tool steps, and template copies where the project exists. */
export function planSetup(root: string, hasTool: (name: string) => boolean): { plan: SetupPlan; templates: SetupPlan } {
  const plan = detectToolSteps(root, hasTool);
  // template copies can be planned now only where the project already exists; the rest is checked after generation
  const facts0 = plan.steps.some((s) => s.kind === "xcodegen" || s.kind === "tuist") ? undefined : readProject(root);
  return { plan, templates: facts0 ? templateSteps(root, facts0) : { steps: [], cannot: [] } };
}

/** Detect and (with consent) run the tool steps a fresh clone needs; template copies follow once the project is read. */
async function runSetup(root: string, buildLog: string, stallMs: number, opts: PrepareOptions): Promise<{ steps: SetupResult[]; notes: string[] }> {
  const { plan, templates } = planSetup(root, opts.hasTool ?? onPath);
  const steps = [...plan.steps, ...templates.steps];
  const notes = [...plan.cannot, ...templates.cannot].map((c) => `setup: ${c}`);
  if (!steps.length) return { steps: [], notes };
  if (opts.confirmSetup && !(await opts.confirmSetup(steps, [...plan.cannot, ...templates.cannot]))) {
    notes.push(`setup: not run (declined): ${steps.map(describeStep).join("; ")}`);
    return { steps: [], notes };
  }
  const log = join(dirname(buildLog), basename(buildLog).replace(/\.log$/, "-setup.log"));
  writeFileSync(log, `portage-graph prepare, setup, ${new Date().toISOString()}\n`);
  const out: SetupResult[] = [];
  for (const st of steps) {
    opts.log?.(`prepare: setup: ${describeStep(st)} (${st.why})`);
    const r = await runStep(root, st, log, stallMs, opts.signal);
    out.push(r);
    if (r.status === "failed") notes.push(`setup: ${r.step} failed (log ${relative(root, log)})`);
  }
  return { steps: out, notes };
}

/** The output of the last xcodebuild run a log holds (its last 4 MB at most). */
function lastRunOf(log: string): string {
  const fd = openSync(log, "r");
  try {
    const size = fstatSync(fd).size, n = Math.min(size, 4 << 20);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    const text = buf.toString("utf8");
    return text.slice(Math.max(0, text.lastIndexOf("\n$ xcodebuild ") + 1));
  } finally { closeSync(fd); }
}

/** sha256 prefix of every Swift source: the index is trusted only for files unchanged since the build. */
export function hashSources(root: string, files?: string[]): Record<string, string> {
  const list = files ?? walk(root, (p) => p.endsWith(".swift")).map((p) => relative(root, p));
  const out: Record<string, string> = {};
  for (const f of list) { try { out[f] = createHash("sha256").update(readFileSync(join(root, f))).digest("hex").slice(0, 16); } catch { /* unreadable */ } }
  return out;
}

/** Make sure .portage/ never gets committed. */
function ensurePortageDir(root: string): string {
  const dir = join(root, PORTAGE_DIR);
  mkdirSync(dir, { recursive: true });
  const gi = join(dir, ".gitignore");
  if (!existsSync(gi)) writeFileSync(gi, "# portage-graph working files (index build, graph snapshots): never committed\n*\n");
  return dir;
}

export async function prepareIndex(root: string, opts: PrepareOptions = {}): Promise<PrepareResult> {
  const log0 = opts.log ?? (() => {});
  const started = Date.now();
  const dir = ensurePortageDir(root);
  mkdirSync(join(dir, "logs"), { recursive: true });
  const log = join(dir, "logs", opts.recordPath ? `prepare-${basename(opts.recordPath, ".json")}.log` : "prepare.log");
  writeFileSync(log, `portage-graph prepare, ${new Date().toISOString()}\n`);
  const recordFile = opts.recordPath ?? indexRecordPath(root);
  const stallMs = (opts.stallMinutes ?? 10) * 60_000;
  const before = await gitChanges(root);
  // what a fresh clone needs before it builds (pods, a generated project, a configuration file from its template)
  const setup = opts.setup === false || opts.packageOnly ? { steps: [] as SetupResult[], notes: [] as string[] } : await runSetup(root, log, stallMs, opts);
  let facts = readProject(root);
  if (setup.steps.some((s) => s.kind === "xcodegen" || s.kind === "tuist")) {
    // a generated project is read only now: the configuration files it references and the repository lacks
    const t = templateSteps(root, facts);
    for (const st of t.steps) { opts.log?.(`prepare: setup: ${describeStep(st)} (${st.why})`); setup.steps.push(await runStep(root, st, log, stallMs, opts.signal)); }
    setup.notes.push(...t.cannot.map((c) => `setup: ${c}`));
    if (t.steps.length) facts = readProject(root);
  }
  const kind = classifyProject(facts);
  const record = (r: Omit<IndexRecord, "builtAt" | "durationSeconds" | "fileHashes"> & { fileHashes?: Record<string, string> }): PrepareResult => {
    const full: IndexRecord = { ...r, notes: [...setup.notes, ...r.notes], ...(setup.steps.length ? { setup: setup.steps } : {}), builtAt: new Date().toISOString(), durationSeconds: Math.round((Date.now() - started) / 1000), fileHashes: r.fileHashes ?? {} };
    writeFileSync(recordFile, JSON.stringify(full, null, 1));
    return { record: full, recordPath: recordFile, log };
  };

  const container = opts.packageOnly ? packageContainer(root, dir) : opts.workspace ? { args: ["-workspace", opts.workspace], label: opts.workspace } : opts.project ? { args: ["-project", opts.project], label: opts.project } : buildContainer(root, facts.xcodeprojs, kind.primary);
  if (!container) return record({ status: "failed", container: "-", scheme: "-", action: "-", errors: ["no Xcode workspace, project or Package.swift to build"], notes: [], projectChanged: [] });
  if ("bazel" in container && container.bazel) return record({ status: "failed", container: "Bazel", scheme: "-", action: "-", errors: ["a Bazel project: portage-graph does not run Bazel; build uses syntax only"], notes: [], projectChanged: [] });

  // schemes from the scheme files on disk (xcodebuild -list resolves every package first: minutes on large apps)
  const onlyProject = container.args[0] === "-project" ? container.args[1] : undefined;
  // a root Package.swift builds only its own schemes: scheme files of nested example projects name schemes it does not have
  const isPackage = container.label === "Package.swift";
  const coverage = isPackage ? new Map<string, number>() : schemeCoverage(root, facts, onlyProject);
  let schemes = [...coverage.keys()].sort();
  if (!schemes.length) {
    try {
      const { stdout } = await exec("xcodebuild", ["-list", "-json", ...container.args], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26, timeout: 900_000 });
      const j = JSON.parse(stdout) as { project?: { schemes?: string[] }; workspace?: { schemes?: string[] } };
      schemes = j.project?.schemes ?? j.workspace?.schemes ?? [];
    } catch (e) {
      return record({ status: "failed", container: container.label, scheme: "-", action: "-", errors: [`could not list schemes: ${String((e as { stderr?: string }).stderr ?? (e as Error).message).split("\n").find((l) => l.trim()) ?? ""}`], notes: [], projectChanged: [] });
    }
  }
  const shipped = kind.deliverables.filter((d) => d.role === "shipped").map((d) => d.name);
  const details0 = schemeDetails(root, facts, onlyProject);
  const appTargets = new Set(facts.targets.filter((t) => t.productType === "application").map((t) => t.name));
  const isAppScheme = (s: string) => { const first = details0.get(s)?.targets[0]; return !!first && appTargets.has(first); };
  const auto = container.label === "Package.swift" ? schemes.find((s) => s.endsWith("-Package")) ?? pickScheme(schemes, shipped, coverage, isAppScheme, kind.primary !== "sdk") : pickScheme(schemes, shipped, coverage, isAppScheme, kind.primary !== "sdk");
  let scheme = opts.scheme ?? auto;
  if (!opts.scheme && auto && opts.chooseScheme && schemes.length > 1) {
    const details = schemeDetails(root, facts, onlyProject);
    const candidates: SchemeCandidate[] = schemes.map((name) => ({ name, files: details.get(name)?.files ?? 0, targets: details.get(name)?.targets ?? [] }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
    scheme = await opts.chooseScheme(candidates, auto, new Set(facts.targets.flatMap((t) => t.sources.filter((f) => f.endsWith(".swift")))).size);
  }
  if (!scheme) return record({ status: "failed", container: container.label, scheme: "-", action: "-", errors: ["no scheme to build"], notes: [], projectChanged: [] });

  // A store holding records from two schemes mixes symbol identities: start clean when the scheme or container changes.
  // DerivedData lives outside the repository, as Xcode's own does: a build phase that walks the repository (SwiftLint,
  // SwiftGen, a `find .`) would otherwise see the package checkouts and build products and fail on them
  const derived = derivedDir(root);
  try {
    const prev = JSON.parse(readFileSync(recordFile, "utf8")) as IndexRecord;
    if (prev.scheme !== scheme || prev.container !== container.label) rmSync(derived, { recursive: true, force: true });
  } catch { /* first prepare */ }

  const notes: string[] = [];
  const common = [
    ...container.args, "-scheme", scheme, "-configuration", opts.configuration ?? "Debug", "-destination", "generic/platform=iOS Simulator",
    "-derivedDataPath", derived, "-clonedSourcePackagesDirPath", join(derived, "SourcePackages"),
    "-scmProvider", "system", // Xcode's built-in git client hung for 40 minutes on wikipedia-ios's packages (research round 2)
    "-onlyUsePackageVersionsFromResolvedFile", "CODE_SIGNING_ALLOWED=NO", ...indexSettings(derived),
    // a warning this Xcode adds (a new deprecation) must not stop a target the project builds with warnings as errors:
    // its sources would have no index (IGListKit's tests)
    "GCC_TREAT_WARNINGS_AS_ERRORS=NO", "SWIFT_TREAT_WARNINGS_AS_ERRORS=NO",
    ...(opts.trustMacros ? ["-skipMacroValidation", "-skipPackagePluginValidation"] : []),
  ];
  const RETRIES: { test: RegExp; fix: (a: string[], text: string) => string[] | undefined; note: string }[] = [
    { test: /resolved file is required|out-of-date resolved file/i, fix: (a) => a.filter((x) => x !== "-onlyUsePackageVersionsFromResolvedFile"), note: "Package.resolved missing or stale: packages resolved afresh (versions may differ from the project's pins)" },
    { test: /range of supported deployment target versions is ([\d.]+)/, fix: (a, t) => { const min = /range of supported deployment target versions is ([\d.]+)/.exec(t)?.[1]; return min ? [...a, `IPHONEOS_DEPLOYMENT_TARGET=${min}`] : undefined; }, note: "deployment target below what this Xcode supports: raised for the index build only" },
  ];
  log0(`prepare: xcodebuild ${scheme} (${container.label}) → ${derived} (log ${relative(root, log)})`);
  let action = "build-for-testing";
  let { code, lastLine } = await xcodebuild(root, [...common, action], log, stallMs, opts.signal);
  for (const r of RETRIES) {
    if (code === 0 || code === STALLED) break;
    const text = readFileSync(log, "utf8");
    const next = r.test.test(text) ? r.fix(common, text) : undefined;
    if (!next) continue;
    common.splice(0, common.length, ...next);
    notes.push(r.note);
    log0(`prepare: retrying (${r.note})`);
    ({ code, lastLine } = await xcodebuild(root, [...common, action], log, stallMs, opts.signal));
  }
  if (code !== 0 && code !== STALLED) {
    // the scheme may test in its own configuration ("Test"): a test host named after it is not found in Debug
    const tc = opts.configuration ? undefined : testConfiguration(root, facts.xcodeprojs, scheme);
    if (tc && tc !== "Debug") {
      log0(`prepare: build-for-testing failed in Debug; retrying in the scheme's test configuration ${tc}`);
      const inTest = common.map((x, i) => (common[i - 1] === "-configuration" ? tc : x));
      ({ code, lastLine } = await xcodebuild(root, [...inTest, action], log, stallMs, opts.signal));
      if (code === 0) notes.push(`built in the scheme's test configuration ${tc}`);
    }
  }
  if (code !== 0 && code !== STALLED) {
    // a scheme without a test action, or broken test targets: the plain build still indexes the shipped code
    action = "build";
    log0("prepare: build-for-testing failed; trying a plain build");
    // the last attempt keeps compiling after an error: one missing input (an app icon outside the repository, a
    // generated file) otherwise stops the target before its Swift compiles, and the index stays empty for it
    ({ code, lastLine } = await xcodebuild(root, [...common, "-IDEBuildingContinueBuildingAfterErrors=YES", action], log, stallMs, opts.signal));
    if (code !== 0) notes.push("the build failed; it continued past the errors, so the index covers what compiled");
  }
  if (code === 0 && action === "build-for-testing" && !findDataStore(derived)) {
    // seen with Xcode 27 on a scheme whose test action runs a test plan: build-for-testing succeeds and writes no index
    // store; a plain build (incremental here) does
    log0("prepare: build-for-testing wrote no index store; indexing with a plain build");
    action = "build";
    ({ code, lastLine } = await xcodebuild(root, [...common, action], log, stallMs, opts.signal));
    notes.push("build-for-testing wrote no index store (a scheme testing through a test plan): indexed with a plain build");
  }
  const text = readFileSync(log, "utf8");
  const untrusted = code !== 0 && !opts.trustMacros && /must be enabled before it can be used|Macro "[^"]+" from package|Validate plug-in/i.test(text);
  if (untrusted) notes.push("the project uses macros / package plugins Xcode wants trusted: run prepare with --trust-macros if you accept running them");
  if (code !== 0 && /missing Metal Toolchain/i.test(text)) notes.push("run `xcodebuild -downloadComponent MetalToolchain` once, then prepare again");
  // errors of the last attempt only: the log holds every attempt, and an earlier one's errors may be what a retry fixed
  const lastRun = text.slice(Math.max(0, text.lastIndexOf("\n$ xcodebuild ") + 1));
  const errors = code === 0 ? [] : code === STALLED ? [`the build stalled (no output, nothing downloaded for ${stallMs / 60_000} min) at "${lastLine.slice(0, 120)}": often a macOS prompt waiting for an answer`] : [...new Set(lastRun.split("\n").filter((l) => /\berror:/.test(l)).map((l) => l.replace(root + "/", "").trim()))].slice(0, 6);
  // a failing build script prints no `error:` line: report what it printed and which phase failed
  if (code !== 0 && code !== STALLED && !errors.length) errors.push(...scriptFailures(lastRun, root));
  // an untrusted plugin fails validation without an `error:` line
  if (untrusted && !errors.length) errors.push(...[...new Set(text.split("\n").filter((l) => /^\s*Validate plug-in/.test(l)).map((l) => `${l.trim()} failed: not trusted (--trust-macros)`))].slice(0, 3));
  // an SDK whose workspace or project does not build (an example app's package graph, a demo's setup) usually still
  // builds as its own package: that indexes the library itself
  if (code !== 0 && code !== STALLED && !opts.packageOnly && !opts.workspace && !opts.project && !opts.scheme && kind.primary === "sdk"
    && container.label !== "Package.swift" && existsSync(join(root, "Package.swift"))) {
    log0(`prepare: ${container.label} did not build; this is an SDK with a root Package.swift, building the package`);
    const r = await prepareIndex(root, { ...opts, packageOnly: true });
    r.record.notes.unshift(`${container.label} (scheme ${scheme}) did not build: ${errors[0] ?? "see the log"}; built the root Package.swift instead`);
    writeFileSync(recordFile, JSON.stringify(r.record, null, 1));
    return r;
  }
  // the code the chosen scheme does not compile (examples, test targets, extensions, packages of their own): more
  // schemes into the same store, each only when it compiles files nothing built so far does
  const extraBuilds: ExtraBuild[] = [];
  const maxExtra = opts.extraSchemes ?? 8;
  const cands = code === STALLED || maxExtra <= 0 ? [] : extraCandidates(root, facts, { args: container.args, scheme });
  if (cands.length) {
    const extraLog = log.replace(/\.log$/, "-extra.log");
    writeFileSync(extraLog, `portage-graph prepare, more schemes, ${new Date().toISOString()}\n`);
    // the settings the chosen scheme ended up building with (retries included), without its container and scheme
    const rest = common.slice(container.args.length + 2);
    const budgetMin = opts.extraMinutes ?? 60, budget = Date.now() + budgetMin * 60_000;
    const indexed = facts.files.filter((f) => INDEXED_SOURCE.test(f));
    const built = new Set<string>(), tried = new Set<string>();
    while (extraBuilds.length < maxExtra) {
      // what the index covers so far, measured: a scheme's predicted sources may already be compiled by another
      const st = findDataStore(derived);
      const covered = st ? await coveredFiles(st, root, indexed, log0) : new Set<string>();
      // sources an earlier extra build was expected to cover and did not (it failed there) count for nobody else
      for (const f of tried) covered.add(f);
      const n = nextExtra(cands, covered, built);
      if (!n) break;
      const x = n.cand;
      if (Date.now() > budget) { notes.push(`more schemes: stopped after ${budgetMin} min; next would have been ${x.scheme} (${n.gain} more source files)`); break; }
      built.add(`${x.label}\0${x.scheme}`);
      const t0 = Date.now();
      log0(`prepare: also building ${x.scheme} (${x.label}${x.destination.includes("macOS") ? ", macOS" : ""}): ${n.gain} more source files`);
      let settings = rest.map((a, i) => (rest[i - 1] === "-destination" ? x.destination : a));
      let args = x.args, xAction = "build-for-testing";
      const run = () => xcodebuild(root, [...args, "-scheme", x.scheme, ...settings, "-IDEBuildingContinueBuildingAfterErrors=YES", xAction], extraLog, stallMs, opts.signal);
      // a build, then the chosen scheme's retries (a stale Package.resolved, an old deployment target) as they apply
      const attempt = async () => {
        let r = await run();
        for (const rt of RETRIES) {
          if (r.code === 0 || r.code === STALLED) break;
          const t = lastRunOf(extraLog);
          const next = rt.test.test(t) ? rt.fix(settings, t) : undefined;
          if (!next || next.join("\0") === settings.join("\0")) continue;
          settings = next;
          r = await run();
        }
        return r;
      };
      let r = await attempt();
      // a workspace whose package graph does not resolve (TCA: two projects name one package by different URLs) may
      // still build the scheme from its own project
      if (r.code !== 0 && r.code !== STALLED && x.project && /Could not resolve package dependencies/i.test(lastRunOf(extraLog))) { args = x.project; r = await attempt(); }
      if (r.code !== 0 && r.code !== STALLED && /is not currently configured for the test action|has no tests to build|no test bundles/i.test(lastRunOf(extraLog))) { xAction = "build"; r = await run(); }
      for (const f of x.sources) if (!covered.has(f)) tried.add(f);
      extraBuilds.push({ container: args === x.args ? x.label : args[1]!, scheme: x.scheme, action: xAction, status: r.code === 0 ? "ok" : r.code === STALLED ? "stalled" : "failed", files: n.gain, seconds: Math.round((Date.now() - t0) / 1000) });
      if (r.code === STALLED) break;
    }
    const failed = extraBuilds.filter((b) => b.status !== "ok");
    if (extraBuilds.length) notes.push(`also built ${extraBuilds.length} more scheme(s) into the same index (${extraBuilds.length - failed.length} without errors; log ${relative(root, extraLog)})`);
  }
  const after = await gitChanges(root);
  const projectChanged = before && after ? after.filter((l) => !before.includes(l)) : [];
  // a failed build can still leave a partial index for the files it compiled: record it, build uses it
  const store = findDataStore(derived);
  if (code === 0 && opts.prune) { rmSync(join(derived, "Build"), { recursive: true, force: true }); notes.push("build products removed (--prune): the index is kept, the next prepare is not incremental"); }
  const commit = await gitCommit(root);
  const sources = facts.files.filter((f) => /\.(swift|m|mm|h)$/.test(f)); // Swift and Objective-C: the index covers both
  return record({
    status: code === 0 ? "ok" : "failed", ...(store ? { store } : {}), container: container.label, scheme, action, ...(commit ? { commit } : {}),
    fileHashes: store ? hashSources(root, sources) : {}, errors, notes, projectChanged, ...(extraBuilds.length ? { extraBuilds } : {}),
  });
}

/** The recorded index and the Swift files changed since it was built (their index data is not used). */
export function recordedIndex(root: string, currentFiles: string[]): { store: string; record: IndexRecord; stale: Set<string> } | undefined {
  let rec: IndexRecord;
  try { rec = JSON.parse(readFileSync(indexRecordPath(root), "utf8")) as IndexRecord; } catch { return undefined; }
  if (!rec.store || !existsSync(rec.store)) return undefined;
  const now = hashSources(root, currentFiles);
  const stale = new Set(currentFiles.filter((f) => rec.fileHashes[f] !== undefined && now[f] !== rec.fileHashes[f]));
  return { store: rec.store, record: rec, stale };
}

/** For build-script phases that failed: the phase and the last lines the script printed before failing. */
export function scriptFailures(text: string, root: string): string[] {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < 6; i++) {
    if (!/^Command PhaseScriptExecution failed/.test(lines[i]!)) continue;
    let j = i - 1;
    const said: string[] = [];
    while (j >= 0 && i - j < 5000 && !/^PhaseScriptExecution /.test(lines[j]!)) {
      const l = lines[j]!.trim();
      if (said.length < 3 && l && !/^(export |cd |\/bin\/sh -c )/.test(l)) said.unshift(l.split(root + "/").join(""));
      j--;
    }
    const phase = j >= 0 ? (lines[j]!.match(/^PhaseScriptExecution (.+?) \//)?.[1] ?? "script") : "script";
    const target = j >= 0 ? (lines[j]!.match(/\(in target '([^']+)'/)?.[1]) : undefined;
    const msg = `build script "${phase}"${target ? ` (target ${target})` : ""} failed: ${said.join(" | ")}`;
    if (!out.includes(msg)) out.push(msg);
  }
  return out;
}
