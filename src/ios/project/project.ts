// Project structure: everything knowable without reading Swift. Xcode's project.pbxproj is an old-style plist that
// `plutil` (ships with macOS) converts to JSON; Package.swift is read as text (never executed). Produces targets with
// their files, modules, product types, configuration files, and the file → module map used for symbol identity.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from "node:path";
import { parsePackageManifest } from "./package-manifest.js";
import { SKIP, walk } from "./walk.js";

const OTHER_PLATFORM_TARGET = /(^|[\s_-])(mac|macos|osx|watch|watchos|watchkit|tv|tvos|vision|visionos|catalyst)([\s_-]|$)|(macOS|watchOS|tvOS|visionOS)$/i;

export interface Target {
  id: string;
  name: string;
  /** Project-relative path of the .xcodeproj or package directory. */
  project: string;
  origin: "xcode" | "swiftpm";
  moduleName: string;
  /** Xcode product type without the com.apple.product-type. prefix; swiftpm: package.<kind>. */
  productType: string;
  bundleId?: string;
  infoPlist?: string;
  entitlements?: string;
  xcconfigs: string[];
  sources: string[];
  resources: string[];
  syncedFolders: string[];
  packageProducts: string[];
  dependsOnTargets: string[];
  dependsOnProducts: string[];
  /** Xcode SDKROOT (iphoneos, macosx, watchos, appletvos, xros), the target's or else the project's. */
  sdk?: string;
  /** For app extensions: the NSExtensionPointIdentifier from the Info.plist. */
  extensionPoint?: string;
  principalClass?: string;
  sceneDelegateClass?: string;
  mainStoryboard?: string;
  urlSchemes: string[];
  /** Headers the target installs, with their visibility: Xcode `Public` / `Private` header attributes (else project), SwiftPM: under `publicHeadersPath` (default `include/`) public. */
  headers?: { file: string; visibility: HeaderVisibility }[];
}

export type HeaderVisibility = "public" | "private" | "project";

export interface PackageInfo { path: string; name: string; targets: { name: string; type: string; path?: string; exclude?: string[]; dependencies: string[]; publicHeadersPath?: string }[]; products: { name: string; type: string; targets: string[] }[]; dependencies: { url?: string; path?: string; requirement?: string }[]; productPackages?: { product: string; package: string }[]; issues?: string[] }

export interface ProjectFacts {
  root: string;
  files: string[];
  dirs: string[];
  xcodeprojs: string[];
  swiftPackages: PackageInfo[];
  podspecs: string[];
  xcframeworkScripts: string[];
  targets: Target[];
  remotePackages: { url: string; requirement: string }[];
  /** SwiftPM pins (Package.resolved, v1 and v2+): what a fresh resolve gets */
  resolvedPins: { identity: string; location: string; version?: string; revision?: string; file: string }[];
  /** CocoaPods pins (Podfile.lock `PODS:`): pod name (subspecs folded into their pod) and version */
  podPins: { name: string; version: string; file: string }[];
  /** which package a product a target links comes from: the Xcode package reference's URL, or a manifest's package name */
  productPackages: { product: string; url?: string; package?: string }[];
  /** file → ids of targets that compile it. */
  fileTargets: Map<string, string[]>;
  /** file → module its declarations belong to. Unclaimed files get `unclaimedModule`. */
  fileModule: Map<string, string>;
  unclaimedModule: string;
  /** module → modules it may import (from target dependencies), plus itself. */
  moduleDeps: Map<string, Set<string>>;
  /** Header → its visibility in a framework or library target (the most visible one when several install it): `public` headers are the module's Objective-C interface. */
  headerVisibility: Map<string, HeaderVisibility>;
  issues: string[];
  /** Build-phase sources of Xcode targets that are not in the repository (a secrets file to copy, a generated file). */
  missingSources?: { file: string; targets: string[] }[];
  timingsMs: Record<string, number>;
}

type Obj = Record<string, unknown> & { isa: string };

const plutilJson = (path: string): any => JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8", maxBuffer: 1 << 30 }));

/** Replace $(SRCROOT) / $(PROJECT_DIR) / $(TARGET_NAME) and similar in a build setting path. */
function expand(v: string | undefined, vars: Record<string, string>): string | undefined {
  if (!v) return v;
  return v.replace(/\$[({]([A-Z_]+)(?::[^)}]*)?[)}]/g, (_, k: string) => vars[k] ?? "").replace(/^\/+/, "");
}

function parseXcodeproj(root: string, projPath: string, issues: string[]): { targets: Target[]; remotePackages: { url: string; requirement: string }[]; productPackages?: { product: string; url: string }[] } {
  const pbx = join(projPath, "project.pbxproj");
  if (!existsSync(pbx)) { issues.push(`${relative(root, projPath)}: no project.pbxproj (generated project?), skipped`); return { targets: [], remotePackages: [] }; }
  let objects: Record<string, Obj>;
  try { objects = plutilJson(pbx).objects; } catch (e) { issues.push(`${relative(root, projPath)}: unreadable project.pbxproj (${(e as Error).message.slice(0, 80)})`); return { targets: [], remotePackages: [] }; }
  const get = (id: unknown) => objects[id as string];
  const projDir = dirname(projPath);
  const projRel = relative(root, projPath);
  const parent = new Map<string, string>();
  for (const [id, o] of Object.entries(objects)) for (const c of (o.children as string[] | undefined) ?? []) parent.set(c, id);
  const pathOf = (id: string): string => {
    const o = objects[id];
    if (!o) return "";
    const own = (o.path as string | undefined) ?? "";
    const tree = o.sourceTree as string | undefined;
    if (tree === "SOURCE_ROOT" || tree === "<absolute>") return own;
    const p = parent.get(id);
    return p ? join(pathOf(p), own) : own;
  };
  const rel = (p: string) => relative(root, join(projDir, p));
  const targets: Target[] = [];
  // the project-level SDKROOT, which targets inherit unless they set their own
  const pobj = Object.values(objects).find((o) => o.isa === "PBXProject");
  const pcfgs = (((get(pobj?.buildConfigurationList)?.buildConfigurations as string[]) ?? []).map(get));
  const projectSdk = ((pcfgs.find((c) => c?.name === "Debug") ?? pcfgs[0])?.buildSettings as Record<string, string> | undefined)?.SDKROOT;
  for (const [, o] of Object.entries(objects)) {
    if (o.isa !== "PBXNativeTarget") continue;
    const sources: string[] = [], resources: string[] = [];
    const headers: { file: string; visibility: HeaderVisibility }[] = [];
    for (const phaseId of (o.buildPhases as string[]) ?? []) {
      const phase = get(phaseId);
      if (phase?.isa === "PBXHeadersBuildPhase") {
        // header visibility: settings = { ATTRIBUTES = (Public, ); } — Private, or none (Project)
        for (const bf of (phase.files as string[]) ?? []) {
          const b = get(bf), ref = b?.fileRef as string | undefined;
          if (!ref) continue;
          const attrs = ((b!.settings as { ATTRIBUTES?: string[] } | undefined)?.ATTRIBUTES ?? []).map(String);
          headers.push({ file: rel(pathOf(ref)), visibility: attrs.includes("Public") ? "public" : attrs.includes("Private") ? "private" : "project" });
        }
        continue;
      }
      const into = phase?.isa === "PBXSourcesBuildPhase" ? sources : phase?.isa === "PBXResourcesBuildPhase" ? resources : undefined;
      if (!into) continue;
      for (const bf of (phase!.files as string[]) ?? []) {
        const ref = get(bf)?.fileRef as string | undefined;
        if (!ref) continue;
        const r = get(ref);
        if (r?.isa === "PBXVariantGroup") for (const ch of (r.children as string[]) ?? []) into.push(rel(pathOf(ch)));
        else into.push(rel(pathOf(ref)));
      }
    }
    // Xcode 16 synchronized folders. An exception set on folder G for target X toggles membership: it excludes the
    // listed files when X owns G, and includes them when X does not (IceCubes: ShareViewController.swift).
    const syncedFolders: string[] = [];
    const excluded = new Set<string>();
    const targetId = Object.entries(objects).find(([, x]) => x === o)?.[0];
    const own = new Set((o.fileSystemSynchronizedGroups as string[] | undefined) ?? []);
    for (const g of own) syncedFolders.push(rel(pathOf(g)));
    for (const [gid, g] of Object.entries(objects)) {
      if (g.isa !== "PBXFileSystemSynchronizedRootGroup") continue;
      const folder = rel(pathOf(gid));
      for (const exId of (g.exceptions as string[] | undefined) ?? []) {
        const ex = get(exId);
        if (ex?.isa !== "PBXFileSystemSynchronizedBuildFileExceptionSet" || ex.target !== targetId) continue;
        for (const m of (ex.membershipExceptions as string[] | undefined) ?? []) {
          const f = join(folder, m);
          if (own.has(gid)) excluded.add(f);
          else if (/\.(swift|m|mm|c|cpp)$/.test(m)) sources.push(f);
          else resources.push(f);
        }
      }
    }
    const cfgList = get(o.buildConfigurationList);
    const cfgs = ((cfgList?.buildConfigurations as string[]) ?? []).map(get);
    const debug = cfgs.find((c) => c?.name === "Debug") ?? cfgs[0];
    const bs = (debug?.buildSettings ?? {}) as Record<string, string>;
    const name = o.name as string;
    const vars = { SRCROOT: relative(root, projDir), PROJECT_DIR: relative(root, projDir), TARGET_NAME: name, PRODUCT_NAME: bs.PRODUCT_NAME ?? name, PROJECT_NAME: basename(projPath, ".xcodeproj") };
    // a path setting is relative to the project's folder (SRCROOT) unless it starts from a variable that names a folder:
    // without that, a project nested below the workspace root pointed at the wrong Info.plist / entitlements
    const settingPath = (v: string | undefined) => {
      const x = expand(v, vars);
      if (!x || !v) return x;
      return /^\$[({][A-Z_]+/.test(v.trim()) || isAbsolute(v) ? normalize(x) : normalize(join(vars.SRCROOT, x));
    };
    const infoPlist = settingPath(bs.INFOPLIST_FILE);
    const ent = settingPath(bs.CODE_SIGN_ENTITLEMENTS);
    const xcconfigs: string[] = [];
    for (const c of cfgs) { const ref = c?.baseConfigurationReference as string | undefined; if (ref) xcconfigs.push(rel(pathOf(ref))); }
    const moduleName = bs.PRODUCT_MODULE_NAME && !bs.PRODUCT_MODULE_NAME.includes("$") ? bs.PRODUCT_MODULE_NAME
      : (bs.PRODUCT_NAME && !bs.PRODUCT_NAME.includes("$") ? bs.PRODUCT_NAME : name).replace(/[^A-Za-z0-9_]/g, "_");
    const t: Target = {
      id: `target:${projRel}#${name}`, name, project: projRel, origin: "xcode",
      productType: String(o.productType ?? "").replace("com.apple.product-type.", ""),
      moduleName, bundleId: bs.PRODUCT_BUNDLE_IDENTIFIER, xcconfigs: [...new Set(xcconfigs)].sort(),
      sources: [...new Set(sources)].sort(), resources: [...new Set(resources)].sort(), syncedFolders,
      packageProducts: ((o.packageProductDependencies as string[]) ?? []).map((d) => get(d)?.productName as string).filter(Boolean),
      dependsOnTargets: ((o.dependencies as string[]) ?? []).map((d) => get(get(d)?.target)?.name as string).filter(Boolean),
      dependsOnProducts: [], urlSchemes: [], ...(headers.length ? { headers } : {}),
    };
    const sdk = bs.SDKROOT ?? projectSdk;
    if (sdk && /^[a-z]+$/.test(sdk)) t.sdk = sdk;
    if (infoPlist) t.infoPlist = infoPlist;
    if (ent) t.entitlements = ent;
    (t as Target & { excluded?: Set<string> }).excluded = excluded;
    targets.push(t);
  }
  const remotePackages = Object.values(objects).filter((o) => o.isa === "XCRemoteSwiftPackageReference").map((o) => ({ url: o.repositoryURL as string, requirement: JSON.stringify(o.requirement) }));
  // a linked package product and the remote package it comes from (XCSwiftPackageProductDependency → XCRemoteSwiftPackageReference)
  const productPackages = Object.values(objects).filter((o) => o.isa === "XCSwiftPackageProductDependency" && o.productName && get(o.package as string)?.repositoryURL)
    .map((o) => ({ product: o.productName as string, url: get(o.package as string)!.repositoryURL as string }));
  return { targets, remotePackages, productPackages };
}

function findDirs(root: string, pred: (name: string) => boolean, out: string[] = [], dir = root): string[] {
  let entries: string[];
  try { entries = readdirSync(dir).sort(); } catch { return out; }
  for (const e of entries) {
    if (SKIP.has(e)) continue;
    const p = join(dir, e);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (!st.isDirectory()) continue;
    if (pred(e)) out.push(p);
    else if (!e.endsWith(".xcassets") && !e.endsWith(".xcdatamodeld") && !e.endsWith(".bundle") && !e.endsWith(".framework") && !e.endsWith(".xcframework")) findDirs(root, pred, out, p);
  }
  return out;
}

const PRODUCT_RANK = (t: Target): number => {
  const p = t.productType;
  if (p === "application") return 0;
  if (p.startsWith("framework") || p.startsWith("library") || p === "package.library") return 1;
  if (p.startsWith("application")) return 2;
  if (p.startsWith("app-extension") || p.includes("extension")) return 3;
  if (p.includes("test")) return 9;
  return 5;
};

/**
 * A file only macOS targets compile (Xcode SDKROOT macosx): AppKit code that shares names with UIKit through macros
 * (`#define CHUIViewController NSViewController` under `#if TARGET_OS_OSX`). A header takes its implementation file's targets.
 */
export function macOnlyFile(p: ProjectFacts, file: string): boolean {
  const ids = fileTargetIds(p, file);
  return ids.length > 0 && ids.every((id) => p.targets.find((t) => t.id === id)?.sdk === "macosx");
}
/**
 * A file only targets of another Apple platform compile (macOS, watchOS, tvOS, visionOS): a same-named declaration in
 * iOS code is the one iOS code means (precision audit: chanify's iOS cell resolved CHLogic to the watchOS header).
 */
export function otherPlatformOnlyFile(p: ProjectFacts, file: string): boolean {
  const ids = fileTargetIds(p, file);
  return ids.length > 0 && ids.every((id) => { const sdk = p.targets.find((t) => t.id === id)?.sdk; return !!sdk && !/^iphone/.test(sdk); });
}
/** Targets compiling a file; a header takes its implementation file's. */
export function fileTargetIds(p: ProjectFacts, file: string): string[] {
  return p.fileTargets.get(file) ?? (/\.h$/.test(file) ? p.fileTargets.get(file.replace(/\.h$/, ".m")) ?? p.fileTargets.get(file.replace(/\.h$/, ".mm")) : undefined) ?? [];
}

/** Read the whole project structure. `platformFilter` drops targets for other Apple platforms (iOS only). */
export function readProject(root: string, opts: { exclude?: RegExp } = {}): ProjectFacts {
  const t: Record<string, number> = {};
  const issues: string[] = [];
  let t0 = performance.now();
  const files = walk(root, (p) => !opts.exclude?.test(relative(root, p))).map((p) => relative(root, p));
  const isManifest = (f: string) => basename(f) === "Package.swift" || /^Package@swift-[\d.]+\.swift$/.test(basename(f));
  const fileSet = new Set(files);
  const dirs = [...new Set(files.flatMap((f) => { const out: string[] = []; let d = dirname(f); while (d !== "." && d !== "") { out.push(d); d = dirname(d); } return out; }))].sort();
  const projs = findDirs(root, (n) => n.endsWith(".xcodeproj"));
  t.walk = performance.now() - t0;

  t0 = performance.now();
  const parsed = projs.map((p) => parseXcodeproj(root, p, issues));
  const targets = parsed.flatMap((p) => p.targets);
  t.pbxproj = performance.now() - t0;

  t0 = performance.now();
  const manifests = files.filter((f) => basename(f) === "Package.swift");
  const swiftPackages: PackageInfo[] = manifests.map((m) => {
    const facts = parsePackageManifest(readFileSync(join(root, m), "utf8"), basename(dirname(m)) || "Package");
    return { path: dirname(m) === "." ? "" : dirname(m), name: facts.name, targets: facts.targets, products: facts.products, dependencies: facts.dependencies, productPackages: facts.productPackages, issues: facts.issues };
  });
  const packageDirs = swiftPackages.map((p) => p.path).filter(Boolean);
  for (const pkg of swiftPackages) {
    // SwiftPM's predefined target folders, in its search order (test targets may live in Sources/: Kickstarter KsApiTests)
    const dirOf = (pt: (typeof pkg.targets)[number]) => {
      const candidates = pt.path ? [pt.path] : (pt.type === "test" ? ["Tests", "Sources", "Source", "src", "srcs"] : pt.type === "plugin" ? ["Plugins"] : ["Sources", "Source", "src", "srcs"]).map((d) => `${d}/${pt.name}`);
      return join(pkg.path, candidates.find((c) => existsSync(join(root, pkg.path, c))) ?? candidates[0]!);
    };
    const dirs = pkg.targets.filter((pt) => pt.type !== "binary" && pt.type !== "system").map(dirOf);
    for (const pt of pkg.targets) {
      if (pt.type === "binary" || pt.type === "system") continue;
      const isTest = pt.type === "test";
      const dir = dirOf(pt);
      const excluded = (pt.exclude ?? []).map((x) => join(dir, x));
      // a file belongs to the most specific target folder of its package (SwiftPM rejects overlaps unless the outer target
      // excludes the inner one), never to a target folder whose `exclude:` names it, nor to a nested package
      const inside = (f: string) => f.startsWith(dir + "/") && !excluded.some((x) => f === x || f.startsWith(x + "/"))
        && !dirs.some((d) => d.length > dir.length && d.startsWith(dir + "/") && f.startsWith(d + "/"))
        && !packageDirs.some((pd) => pd !== pkg.path && pd.startsWith(pkg.path ? pkg.path + "/" : "") && pd.length > pkg.path.length && f.startsWith(pd + "/"));
      const srcs = files.filter((f) => inside(f) && /\.(swift|m|mm|c|cpp)$/.test(f) && !isManifest(f));
      const res = files.filter((f) => inside(f) && !/\.(swift|m|mm|c|cpp|h)$/.test(f));
      // C-family headers: those under publicHeadersPath (default include/) are the module's public interface
      const pub = join(dir, pt.publicHeadersPath ?? "include") + "/";
      const headers = isTest ? [] : files.filter((f) => inside(f) && /\.(h|hh|hpp)$/.test(f)).map((f) => ({ file: f, visibility: (f.startsWith(pub) ? "public" : "project") as HeaderVisibility }));
      const productType = `package.${pt.type === "regular" || pt.type === "target" ? "library" : pt.type}`;
      targets.push({
        id: `target:${pkg.path || "."}#${pt.name}`, name: pt.name, project: pkg.path || ".", origin: "swiftpm", moduleName: pt.name.replace(/[^A-Za-z0-9_]/g, "_"),
        productType, xcconfigs: [], sources: srcs, resources: res, syncedFolders: [], packageProducts: [], dependsOnTargets: pt.dependencies, dependsOnProducts: [], urlSchemes: [], ...(headers.length ? { headers } : {}),
      });
    }
  }
  t.packages = performance.now() - t0;

  // resolve synchronized folders into sources / resources
  const missing = new Map<string, string[]>();
  for (const tg of targets) {
    const excluded = (tg as Target & { excluded?: Set<string> }).excluded ?? new Set<string>();
    for (const folder of tg.syncedFolders) for (const f of files) {
      if (!f.startsWith(folder + "/") || excluded.has(f)) continue;
      if (/\.(swift|m|mm|c|cpp)$/.test(f)) tg.sources.push(f);
      else if (!/\.(h|plist|entitlements|xcconfig)$/.test(f)) tg.resources.push(f);
    }
    if (tg.origin === "xcode") for (const f of new Set(tg.sources)) if (!fileSet.has(f)) (missing.get(f) ?? missing.set(f, []).get(f)!).push(tg.name);
    tg.sources = [...new Set(tg.sources)].filter((f) => fileSet.has(f)).sort();
    delete (tg as Target & { excluded?: Set<string> }).excluded;
  }

  // Info.plist facts: extension point, principal class, scene delegate, main storyboard, URL schemes
  t0 = performance.now();
  for (const tg of targets) {
    if (!tg.infoPlist || !fileSet.has(tg.infoPlist)) continue;
    try {
      const pl = plutilJson(join(root, tg.infoPlist));
      const ext = pl.NSExtension ?? {};
      if (ext.NSExtensionPointIdentifier) tg.extensionPoint = ext.NSExtensionPointIdentifier;
      if (ext.EXExtensionPointIdentifier) tg.extensionPoint = ext.EXExtensionPointIdentifier;
      const strip = (s: unknown) => (typeof s === "string" ? s.replace(/^\$\(PRODUCT_MODULE_NAME\)\./, "").replace(/^[A-Za-z0-9_]+\./, "") : undefined);
      if (ext.NSExtensionPrincipalClass) tg.principalClass = strip(ext.NSExtensionPrincipalClass);
      if (ext.NSExtensionMainStoryboard) tg.mainStoryboard = ext.NSExtensionMainStoryboard;
      if (pl.UIMainStoryboardFile) tg.mainStoryboard = pl.UIMainStoryboardFile;
      const scenes = pl.UIApplicationSceneManifest?.UISceneConfigurations?.UIWindowSceneSessionRoleApplication ?? [];
      for (const s of scenes) { if (s.UISceneDelegateClassName) tg.sceneDelegateClass = strip(s.UISceneDelegateClassName); if (s.UISceneStoryboardFile) tg.mainStoryboard = s.UISceneStoryboardFile; }
      for (const u of pl.CFBundleURLTypes ?? []) for (const s of u.CFBundleURLSchemes ?? []) if (typeof s === "string" && !s.includes("$")) tg.urlSchemes.push(s);
    } catch { issues.push(`${tg.infoPlist}: unreadable Info.plist`); }
  }
  t.plists = performance.now() - t0;

  // file → targets → module
  const fileTargets = new Map<string, string[]>();
  for (const tg of targets) for (const f of tg.sources) (fileTargets.get(f) ?? fileTargets.set(f, []).get(f)!).push(tg.id);
  const byId = new Map(targets.map((x) => [x.id, x]));
  const unclaimedModule = (basename(root) || "App").replace(/[^A-Za-z0-9_]/g, "_");
  const fileModule = new Map<string, string>();
  for (const f of files) {
    if (!/\.(swift|m|mm|h)$/.test(f) || isManifest(f)) continue;
    const ts = (fileTargets.get(f) ?? []).map((id) => byId.get(id)!)
      // a file several targets compile belongs to the iOS one first (not a TV / Watch / Mac app), then to the largest
      .sort((a, b) => Number(OTHER_PLATFORM_TARGET.test(a.name)) - Number(OTHER_PLATFORM_TARGET.test(b.name)) || PRODUCT_RANK(a) - PRODUCT_RANK(b) || b.sources.length - a.sources.length || a.name.localeCompare(b.name));
    fileModule.set(f, ts[0]?.moduleName ?? unclaimedModule);
  }
  // module dependencies (by target dependencies, package products and package target deps)
  const productTargets = new Map<string, string[]>();
  for (const p of swiftPackages) for (const pr of p.products) productTargets.set(pr.name, pr.targets);
  const moduleOfTargetName = new Map(targets.map((x) => [x.name, x.moduleName]));
  const moduleDeps = new Map<string, Set<string>>();
  for (const tg of targets) {
    const s = moduleDeps.get(tg.moduleName) ?? moduleDeps.set(tg.moduleName, new Set([tg.moduleName])).get(tg.moduleName)!;
    for (const d of tg.dependsOnTargets) s.add(moduleOfTargetName.get(d) ?? d.replace(/[^A-Za-z0-9_]/g, "_"));
    for (const p of tg.packageProducts) { s.add(p.replace(/[^A-Za-z0-9_]/g, "_")); for (const pt of productTargets.get(p) ?? []) s.add(moduleOfTargetName.get(pt) ?? pt); }
  }

  // headers of framework and library targets (an app's headers are no module interface): the most visible wins
  const RANK: Record<HeaderVisibility, number> = { public: 2, private: 1, project: 0 };
  const headerVisibility = new Map<string, HeaderVisibility>();
  for (const tg of targets) {
    if (!/^(framework|library|package\.library)/.test(tg.productType)) continue;
    for (const h of tg.headers ?? []) { const cur = headerVisibility.get(h.file); if (!cur || RANK[h.visibility] > RANK[cur]) headerVisibility.set(h.file, h.visibility); }
  }

  const resolvedPins: ProjectFacts["resolvedPins"] = [];
  for (const f of [...files.filter((x) => basename(x) === "Package.resolved"), ...projs.map((p) => relative(root, join(p, "project.xcworkspace/xcshareddata/swiftpm/Package.resolved"))).filter((x) => existsSync(join(root, x)))]) {
    try {
      const j = JSON.parse(readFileSync(join(root, f), "utf8"));
      // v2+: { pins: [{ identity, location, state }] }; v1: { object: { pins: [{ package, repositoryURL, state }] } }
      for (const p of j.pins ?? []) resolvedPins.push({ identity: p.identity, location: p.location, ...(p.state?.version ? { version: p.state.version } : {}), ...(p.state?.revision ? { revision: p.state.revision } : {}), file: f });
      for (const p of j.object?.pins ?? []) resolvedPins.push({ identity: String(p.package ?? "").toLowerCase(), location: p.repositoryURL, ...(p.state?.version ? { version: p.state.version } : {}), ...(p.state?.revision ? { revision: p.state.revision } : {}), file: f });
    } catch { issues.push(`${f}: unreadable Package.resolved`); }
  }
  const podPins: ProjectFacts["podPins"] = [];
  for (const f of files.filter((x) => basename(x) === "Podfile.lock")) {
    let inPods = false;
    try {
      for (const line of readFileSync(join(root, f), "utf8").split("\n")) {
        if (/^\S/.test(line)) { inPods = line.startsWith("PODS:"); continue; }
        // `  - Name (1.2.3)` or `  - Name/Subspec (1.2.3):` at the top level of PODS (deeper lines are its dependencies)
        const m = inPods ? /^  - "?([^\s/("]+)(?:\/[^\s("]+)?"? \(([^)]+)\)/.exec(line) : null;
        if (m && !podPins.some((p) => p.name === m[1] && p.file === f)) podPins.push({ name: m[1]!, version: m[2]!, file: f });
      }
    } catch { issues.push(`${f}: unreadable Podfile.lock`); }
  }
  return {
    root, files, dirs, xcodeprojs: projs.map((p) => relative(root, p)), swiftPackages,
    podspecs: files.filter((f) => f.endsWith(".podspec") || f.endsWith(".podspec.json")),
    xcframeworkScripts: files.filter((f) => /\.(sh|rb|yml|yaml|mk)$|(^|\/)(Makefile|Fastfile)$/.test(f)).filter((f) => { try { return statSync(join(root, f)).size < 512_000 && readFileSync(join(root, f), "utf8").includes("-create-xcframework"); } catch { return false; } }),
    targets, remotePackages: parsed.flatMap((p) => p.remotePackages), resolvedPins, podPins,
    productPackages: [...parsed.flatMap((p) => p.productPackages ?? []), ...swiftPackages.flatMap((p) => p.productPackages ?? [])], fileTargets, fileModule, unclaimedModule, moduleDeps, headerVisibility, issues,
    ...(missing.size ? { missingSources: [...missing].map(([file, ts]) => ({ file, targets: ts.sort() })).sort((a, b) => a.file.localeCompare(b.file)) } : {}),
    timingsMs: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)])),
  };
}

export const extOf = (f: string) => extname(f).toLowerCase();
