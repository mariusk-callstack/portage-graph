// `portage-graph prepare`: build the compiler index into the repository's .portage/ folder (git-ignored), so that
// `portage-graph build` can use it without a flag. This is the only command that runs the project's own build:
// xcodebuild executes the project's build-phase scripts, package plugins and macros, and resolves (downloads)
// packages. `build` never does.
//
// Container and scheme choice, the retries and the stall watchdog follow research round 3, where they were measured
// on 11 real repositories (automatic preparation went from 3 to 8 of 11 buildable after these rules).
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { findDataStore } from "./index/indexstore.js";
import { classifyProject } from "./project/project-kind.js";
import { readProject, type ProjectFacts } from "./project/project.js";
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
}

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

/** Swift files each shared / user scheme compiles (its BuildAction targets through target membership). */
export function schemeCoverage(root: string, facts: ProjectFacts, onlyProject?: string): Map<string, number> {
  return new Map([...schemeDetails(root, facts, onlyProject)].map(([s, d]) => [s, d.files]));
}

export interface SchemeCandidate { name: string; files: number; targets: string[] }

/** Per scheme: the Swift files it compiles and the targets of its build action. */
export function schemeDetails(root: string, facts: ProjectFacts, onlyProject?: string): Map<string, { files: number; targets: string[] }> {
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
      for (const f of t.sources) if (f.endsWith(".swift")) files.add(f);
      const deps = [...t.dependsOnTargets, ...t.packageProducts.flatMap((p) => productTargets.get(p) ?? [p])];
      for (const d of deps) for (const f of closure(d, seen)) files.add(f);
    }
    if (!byName.has(name)) for (const pt of productTargets.get(name) ?? []) for (const f of closure(pt, seen)) files.add(f);
    filesOf.set(name, files);
    return files;
  };
  const out = new Map<string, { files: number; targets: string[] }>();
  const containers = [...facts.xcodeprojs.filter((p) => !onlyProject || p === onlyProject), ...readdirSync(root).filter((e) => e.endsWith(".xcworkspace"))];
  for (const c of containers) {
    const dirs = [join(root, c, "xcshareddata", "xcschemes")];
    try { for (const u of readdirSync(join(root, c, "xcuserdata"))) dirs.push(join(root, c, "xcuserdata", u, "xcschemes")); } catch { /* no user schemes */ }
    for (const dir of dirs) {
      let names: string[];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".xcscheme")); } catch { continue; }
      for (const n of names) {
        const xml = readFileSync(join(dir, n), "utf8");
        // prepare runs build-for-testing: the build action's targets plus the test action's testables
        const buildAction = /<BuildAction[\s\S]*?<\/BuildAction>/.exec(xml)?.[0] ?? "";
        const testAction = /<TestAction[\s\S]*?<\/TestAction>/.exec(xml)?.[0] ?? "";
        const testables = [...(/<Testables>[\s\S]*?<\/Testables>/.exec(testAction)?.[0] ?? "").matchAll(/<TestableReference(?![^>]*skipped = "YES")[\s\S]*?BlueprintName = "([^"]+)"/g)].map((m) => m[1]!);
        const files = new Set<string>();
        const targets = [...new Set([...[...buildAction.matchAll(/BlueprintName = "([^"]+)"/g)].map((m) => m[1]!), ...testables])];
        for (const t of targets) for (const f of closure(t)) files.add(f);
        const scheme = n.replace(/\.xcscheme$/, "");
        const prev = out.get(scheme);
        if (!prev || files.size > prev.files) out.set(scheme, { files: files.size, targets });
      }
    }
  }
  return out;
}

/** The scheme to build: an iOS app scheme that compiles the most Swift files; ties go to the shipped deliverable's name. */
export function pickScheme(all: string[], shipped: string[], coverage: ReadonlyMap<string, number> = new Map(), isAppScheme: (s: string) => boolean = () => false): string | undefined {
  const OTHER_PLATFORM = /(^|[\s_-])(mac|macos|osx|watch|watchos|tv|tvos|vision|visionos|catalyst)([\s_-]|$)|mac(os)?$|watch(os)?$|tvos$|visionos$/i;
  const named = all.filter((s) => /(^|[\s_-])i(pad|phone)?os([\s_-]|$)|ios$/i.test(s) && !/test/i.test(s));
  const ios0 = named.length ? named : all.filter((s) => !OTHER_PLATFORM.test(s));
  const EXTENSION = /extension|widget|intents?(ui)?\b|share|notification|clip|sticker|keyboard|tests?\b|testing|uitests?|screenshots?|automation|snapshots?|benchmarks?|perf(ormance)?\b/i; // non-shipping schemes too (Pocket Casts "Screenshot Automation")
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

/** Run xcodebuild; stop it when it neither prints nor downloads for `stallMs` (an authorisation prompt or a dead download). */
function xcodebuild(root: string, args: string[], log: string, stallMs: number, signal?: AbortSignal): Promise<{ code: number; lastLine: string }> {
  return new Promise((resolveP) => {
    const out = createWriteStream(log, { flags: "a" });
    out.write(`\n$ xcodebuild ${args.join(" ")}\n`);
    const p = spawn("xcodebuild", args, { cwd: root, ...(signal ? { signal } : {}) });
    let lastLine = "", stalled = false, finished = false, seen = 0;
    let quiet: NodeJS.Timeout;
    const stop = () => { stalled = true; p.kill("SIGKILL"); };
    const check = async () => {
      const b = p.pid === undefined ? undefined : await bytesIn(p.pid);
      if (finished) return;
      if (b !== undefined && b > seen) { out.write(`[portage-graph] quiet for ${Math.round(stallMs / 60_000)} min but still downloading (${(b / 1e6).toFixed(0)} MB)\n`); seen = b; arm(); }
      else stop();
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
  const log = join(dir, "logs", "prepare.log");
  writeFileSync(log, `portage-graph prepare, ${new Date().toISOString()}\n`);
  const facts = readProject(root);
  const kind = classifyProject(facts);
  const record = (r: Omit<IndexRecord, "builtAt" | "durationSeconds" | "fileHashes"> & { fileHashes?: Record<string, string> }): PrepareResult => {
    const full: IndexRecord = { ...r, builtAt: new Date().toISOString(), durationSeconds: Math.round((Date.now() - started) / 1000), fileHashes: r.fileHashes ?? {} };
    writeFileSync(indexRecordPath(root), JSON.stringify(full, null, 1));
    return { record: full, recordPath: indexRecordPath(root), log };
  };

  const container = opts.workspace ? { args: ["-workspace", opts.workspace], label: opts.workspace } : opts.project ? { args: ["-project", opts.project], label: opts.project } : buildContainer(root, facts.xcodeprojs, kind.primary);
  if (!container) return record({ status: "failed", container: "-", scheme: "-", action: "-", errors: ["no Xcode workspace, project or Package.swift to build"], notes: [], projectChanged: [] });
  if ("bazel" in container && container.bazel) return record({ status: "failed", container: "Bazel", scheme: "-", action: "-", errors: ["a Bazel project: portage-graph does not run Bazel; build uses syntax only"], notes: [], projectChanged: [] });

  // schemes from the scheme files on disk (xcodebuild -list resolves every package first: minutes on large apps)
  const onlyProject = container.args[0] === "-project" ? container.args[1] : undefined;
  const coverage = schemeCoverage(root, facts, onlyProject);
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
  const auto = container.label === "Package.swift" ? schemes.find((s) => s.endsWith("-Package")) ?? pickScheme(schemes, shipped, coverage, isAppScheme) : pickScheme(schemes, shipped, coverage, isAppScheme);
  let scheme = opts.scheme ?? auto;
  if (!opts.scheme && auto && opts.chooseScheme && schemes.length > 1) {
    const details = schemeDetails(root, facts, onlyProject);
    const candidates: SchemeCandidate[] = schemes.map((name) => ({ name, files: details.get(name)?.files ?? 0, targets: details.get(name)?.targets ?? [] }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
    scheme = await opts.chooseScheme(candidates, auto, new Set(facts.targets.flatMap((t) => t.sources.filter((f) => f.endsWith(".swift")))).size);
  }
  if (!scheme) return record({ status: "failed", container: container.label, scheme: "-", action: "-", errors: ["no scheme to build"], notes: [], projectChanged: [] });

  // A store holding records from two schemes mixes symbol identities: start clean when the scheme or container changes.
  const derived = join(dir, "derived");
  try {
    const prev = JSON.parse(readFileSync(indexRecordPath(root), "utf8")) as IndexRecord;
    if (prev.scheme !== scheme || prev.container !== container.label) rmSync(derived, { recursive: true, force: true });
  } catch { /* first prepare */ }

  const before = await gitChanges(root);
  const notes: string[] = [];
  const common = [
    ...container.args, "-scheme", scheme, "-configuration", opts.configuration ?? "Debug", "-destination", "generic/platform=iOS Simulator",
    "-derivedDataPath", derived, "-clonedSourcePackagesDirPath", join(derived, "SourcePackages"),
    "-scmProvider", "system", // Xcode's built-in git client hung for 40 minutes on wikipedia-ios's packages (research round 2)
    "-onlyUsePackageVersionsFromResolvedFile", "CODE_SIGNING_ALLOWED=NO", "COMPILER_INDEX_STORE_ENABLE=YES",
    ...(opts.trustMacros ? ["-skipMacroValidation", "-skipPackagePluginValidation"] : []),
  ];
  const RETRIES: { test: RegExp; fix: (a: string[], text: string) => string[] | undefined; note: string }[] = [
    { test: /resolved file is required|out-of-date resolved file/i, fix: (a) => a.filter((x) => x !== "-onlyUsePackageVersionsFromResolvedFile"), note: "Package.resolved missing or stale: packages resolved afresh (versions may differ from the project's pins)" },
    { test: /range of supported deployment target versions is ([\d.]+)/, fix: (a, t) => { const min = /range of supported deployment target versions is ([\d.]+)/.exec(t)?.[1]; return min ? [...a, `IPHONEOS_DEPLOYMENT_TARGET=${min}`] : undefined; }, note: "deployment target below what this Xcode supports: raised for the index build only" },
  ];
  const stallMs = (opts.stallMinutes ?? 10) * 60_000;
  log0(`prepare: xcodebuild ${scheme} (${container.label}) → ${relative(root, derived)} (log ${relative(root, log)})`);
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
    ({ code, lastLine } = await xcodebuild(root, [...common, action], log, stallMs, opts.signal));
  }
  const after = await gitChanges(root);
  const projectChanged = before && after ? after.filter((l) => !before.includes(l)) : [];
  const text = readFileSync(log, "utf8");
  if (code !== 0 && !opts.trustMacros && /must be enabled before it can be used|Macro "[^"]+" from package/i.test(text)) notes.push("the project uses macros / package plugins Xcode wants trusted: run prepare with --trust-macros if you accept running them");
  if (code !== 0 && /missing Metal Toolchain/i.test(text)) notes.push("run `xcodebuild -downloadComponent MetalToolchain` once, then prepare again");
  const errors = code === 0 ? [] : code === STALLED ? [`the build stalled (no output, nothing downloaded for ${stallMs / 60_000} min) at "${lastLine.slice(0, 120)}": often a macOS prompt waiting for an answer`] : [...new Set(text.split("\n").filter((l) => /\berror:/.test(l)).map((l) => l.replace(root + "/", "").trim()))].slice(0, 6);
  // a failing build script prints no `error:` line: report what it printed and which phase failed
  if (code !== 0 && code !== STALLED && !errors.length) errors.push(...scriptFailures(text, root));
  // a failed build can still leave a partial index for the files it compiled: record it, build uses it
  const store = findDataStore(derived);
  if (code === 0 && opts.prune) { rmSync(join(derived, "Build"), { recursive: true, force: true }); notes.push("build products removed (--prune): the index is kept, the next prepare is not incremental"); }
  const commit = await gitCommit(root);
  const swift = facts.files.filter((f) => f.endsWith(".swift"));
  return record({
    status: code === 0 ? "ok" : "failed", ...(store ? { store } : {}), container: container.label, scheme, action, ...(commit ? { commit } : {}),
    fileHashes: store ? hashSources(root, swift) : {}, errors, notes, projectChanged,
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
