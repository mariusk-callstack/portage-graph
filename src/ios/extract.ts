// Extraction: read the project, parse Swift, read Objective-C and Interface Builder files, join the compiler index,
// and create the graph's nodes (identity only). Classification happens afterwards, as claims.
import { basename } from "node:path";
import { ids, NodeRegistry, type GraphNode } from "../model/nodes.js";
import { isAppleModule } from "./frameworks.js";
import { demangle } from "./index/demangle.js";
import { findDataStore, readIndex, type IOcc } from "./index/indexstore.js";
import { readObjc, readObjcImports, type ObjcDecl, type ObjcImport } from "./objc/reader.js";
import { readObjcNavigation, type ObjcNavSite } from "./objc/navigation.js";
import { readObjcDelegates, type ObjcDelegateSite } from "./objc/delegates.js";
import { readObjcReferences, type ObjcRefSite } from "./objc/references.js";
import { readObjcRuntime, readObjcStringConstants, type ObjcRuntimeSite } from "./objc/runtime.js";
import { recordedIndex } from "./prepare.js";
import { classifyProject, type ProjectKind } from "./project/project-kind.js";
import { readProject, type ProjectFacts } from "./project/project.js";
import { readIb, type IbDoc } from "./resources/ib.js";
import { readResourceContents, type ResourceContents } from "./resources/contents.js";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import v8 from "node:v8";
import { buildPhaseOutputs, detectGenerated, readHead, type GeneratedSource } from "./generated.js";
import { expandMacros } from "./macros.js";
import { SymbolTable } from "./symbols.js";
import { parseSwift } from "./syntax/run.js";
import type { SFile } from "./syntax/types.js";

/** Objective-C, Objective-C++, C and C++ sources and headers (clang): language "objc" in the graph. */
export const C_FAMILY = /\.(h|hh|hpp|hxx|m|mm|c|cc|cpp|cxx)$/;

export interface IosOptions {
  /** Path to an index DataStore (or a DerivedData folder containing one). */
  indexStore?: string;
  /** Use the index `portage-graph prepare` recorded in .portage/ when no indexStore is given (default true). */
  useRecordedIndex?: boolean;
  /** Skip paths matching (relative to root). */
  exclude?: RegExp;
  log?: (m: string) => void;
  /** Reuse work from an earlier build (incremental): unchanged files are not re-parsed and an unchanged index store is
   *  not re-read. The cache is updated in place. The result is the same as a build without it. */
  cache?: ExtractCache;
  /** The build's shared node registry (several platform packs add to one graph); a new one when omitted. */
  nodes?: NodeRegistry;
}

/**
 * What an incremental build reuses. Syntax per file, keyed by a hash of its contents; the index as read for a store
 * fingerprint (the units folder's entries, sizes and times), with the content hash each file had when it was read: a
 * file edited since then has its index data dropped (stale), as for an index recorded by `prepare`. Values are kept
 * serialized so a build can never see another build's mutations.
 */
export interface ExtractCache {
  version: number;
  syntax: Map<string, { hash: string; data: Buffer }>;
  index?: { key: string; hashes: Map<string, string>; data: Buffer };
  /** What the last build reused (for logs and tests). */
  last?: { parsed: number; reusedSyntax: number; index: "read" | "reused" | "none"; stale: number };
}
export const CACHE_VERSION = 11; // 2: conditional-code spans; 3: closure-result bindings; 4: event and notification sites; 5-6: event-name initializers, string constants, raw values; 7: attributes and modifiers of subscripts and enum cases; 8: generic and where clauses of functions and initializers; 9: value chains, closures and function arguments (def-use); 10: async declarations, awaited calls, runtime and task sites; 11: awaited calls inside closures
export const emptyCache = (): ExtractCache => ({ version: CACHE_VERSION, syntax: new Map() });

function storeFingerprint(store: string): string {
  const units = join(store, "v5", "units");
  let n = 0, size = 0, latest = 0;
  try { for (const e of readdirSync(units)) { const s = statSync(join(units, e)); n++; size += s.size; latest = Math.max(latest, s.mtimeMs); } } catch { return `${store}|none`; }
  return `${store}|${n}|${size}|${Math.round(latest)}`;
}
const hashFile = (root: string, f: string) => { try { return createHash("sha1").update(readFileSync(join(root, f))).digest("hex"); } catch { return "missing"; } };

export interface IosFacts {
  root: string;
  project: ProjectFacts;
  kind: ProjectKind;
  files: Map<string, SFile>;
  objc: ObjcDecl[];
  /** Module imports of each Objective-C file (`@import`, `#import <Module/…>`). */
  objcImports: Map<string, ObjcImport[]>;
  /** Objective-C push / present / show sites, with the shown controller when the method makes it plain. */
  objcNav: ObjcNavSite[];
  /** `self.tableView.delegate = self;` in Objective-C implementations */
  objcDelegates: ObjcDelegateSite[];
  /** Capitalised names each Objective-C method mentions (lexical references; the index gives exact ones). */
  objcRefs: ObjcRefSite[];
  /** Objective-C runtime sites: notifications, key-value observing, performed selectors, swizzling. */
  objcRuntime: ObjcRuntimeSite[];
  /** NSString constants of the workspace's Objective-C (`NSString *const kX = @"…"`): name → value, undefined when only declared. */
  objcStrings: Map<string, string | undefined>;
  ib: IbDoc[];
  /** Asset catalog entries, localized string keys, Core Data entities. */
  resources: ResourceContents;
  sym: SymbolTable;
  index?: { store: string; files: number; occurrences: number; byFile: Map<string, IOcc[]>; demangled: Map<string, string>; source: "explicit" | "recorded"; staleFiles: string[];
    /** Occurrences in Objective-C files (.m / .mm / .h): clang indexes them in the same store. */
    objcByFile: Map<string, IOcc[]> };
  /** Files compiled only into test targets, or test-named when unclaimed. */
  testFiles: Set<string>;
  /** Generated sources (Swift and the C family) and the generator of each. */
  generatedFiles: Map<string, GeneratedSource>;
  timings: Record<string, number>;
}

const TEST_DIR = /(^|\/)([^/]*Tests?|UITests?|[^/]*Specs?|Tests?_common|TestHelpers?|[^/]*TestHelpers|[^/]*TestMocks|Mocks?|Fixtures?)\//i;
const TEST_FILE = /(Tests?|Spec|Mock|Mocks|Stub|Fake)\.swift$/;

export async function extractIos(root: string, opts: IosOptions = {}): Promise<{ facts: IosFacts; nodes: NodeRegistry }> {
  const log = opts.log ?? (() => {});
  const timings: Record<string, number> = {};
  let t0 = performance.now();
  const project = readProject(root, opts.exclude ? { exclude: opts.exclude } : {});
  const kind = classifyProject(project);
  timings.project = Math.round(performance.now() - t0);
  log(`project: ${project.targets.length} targets, ${project.files.length} files, kind ${kind.primary}`);

  t0 = performance.now();
  const isManifest = (f: string) => /(^|\/)Package(@swift-[\d.]+)?\.swift$/.test(f);
  const swiftFiles = project.files.filter((f) => f.endsWith(".swift") && !isManifest(f));
  const cache = opts.cache;
  const hashes = new Map(swiftFiles.map((f) => [f, hashFile(root, f)]));
  let files: Map<string, SFile>;
  const last: NonNullable<ExtractCache["last"]> = { parsed: 0, reusedSyntax: 0, index: "none", stale: 0 };
  // the index is read before the symbol table: member identity follows the compiler's USRs where it has them
  const objcFiles = project.files.filter((f) => C_FAMILY.test(f)); // Objective-C, C and C++: clang indexes them all
  const objcHashes = new Map(objcFiles.map((f) => [f, hashFile(root, f)]));
  // an explicit store, else the one `prepare` recorded in .portage/ (index data of files changed since then is dropped)
  let source: "explicit" | "recorded" = "explicit";
  let stale = new Set<string>();
  let storeArg = opts.indexStore;
  if (!storeArg && opts.useRecordedIndex !== false) {
    const rec = recordedIndex(root, [...swiftFiles, ...objcFiles]);
    if (rec) { storeArg = rec.store; source = "recorded"; stale = rec.stale; log(`index: using the one prepared ${rec.record.builtAt} (${rec.record.scheme})${stale.size ? `; ${stale.size} file(s) changed since, their index data is not used` : ""}`); }
  }
  // read alongside Swift parsing (both are external helpers working on their own): awaited before the symbol table
  type Read = { store: string; byFile: Map<string, IOcc[]>; objcByFile: Map<string, IOcc[]>; ms: number };
  const readP = (async (): Promise<Read | undefined> => {
    if (!storeArg) return undefined;
    const store = findDataStore(storeArg);
    if (!store) { log(`index: no DataStore under ${storeArg}; continuing with syntax only`); return undefined; }
    const t0 = performance.now();
    let byFile: Map<string, IOcc[]>;
    const key = cache ? storeFingerprint(store) : "";
    if (cache?.index?.key === key) {
      byFile = v8.deserialize(cache.index.data) as Map<string, IOcc[]>;
      // edited since the index was read: its index data no longer describes the file
      for (const f of byFile.keys()) if (cache.index.hashes.get(f) !== (hashes.get(f) ?? objcHashes.get(f))) stale.add(f);
      last.index = "reused";
      log(`index: reused (store unchanged)${stale.size ? `; ${stale.size} edited file(s) left to syntax` : ""}`);
    } else {
      byFile = await readIndex(store, root, [...swiftFiles, ...objcFiles].map((f) => `${root}/${f}`), log);
      if (cache) { cache.index = { key, hashes: new Map([...hashes, ...objcHashes]), data: v8.serialize(byFile) }; last.index = "read"; }
    }
    for (const f of stale) byFile.delete(f);
    last.stale = stale.size;
    const objcByFile = new Map<string, IOcc[]>();
    for (const [f, occs] of byFile) if (C_FAMILY.test(f)) { objcByFile.set(f, occs); byFile.delete(f); }
    return { store, byFile, objcByFile, ms: performance.now() - t0 };
  })();
  readP.catch(() => {}); // a failure surfaces where it is awaited, not as an unhandled rejection meanwhile
  if (cache) {
    const todo = swiftFiles.filter((f) => cache.syntax.get(f)?.hash !== hashes.get(f));
    const parsed = todo.length ? await parseSwift(root, todo, log) : new Map<string, SFile>();
    files = new Map();
    for (const f of swiftFiles) {
      const p = parsed.get(f);
      if (p) { cache.syntax.set(f, { hash: hashes.get(f)!, data: v8.serialize(p) }); files.set(f, p); }
      else if (!todo.includes(f)) files.set(f, v8.deserialize(cache.syntax.get(f)!.data) as SFile);
    }
    for (const f of [...cache.syntax.keys()]) if (!hashes.has(f)) cache.syntax.delete(f);
    last.parsed = todo.length; last.reusedSyntax = swiftFiles.length - todo.length;
    log(`syntax: ${todo.length} file(s) parsed, ${last.reusedSyntax} reused`);
  } else files = await parseSwift(root, swiftFiles, log);
  timings.syntax = Math.round(performance.now() - t0);

  t0 = performance.now();
  const objc = project.files.filter((f) => C_FAMILY.test(f)).flatMap((f) => readObjc(root, f));
  const objcNav = project.files.filter((f) => /\.(m|mm)$/.test(f)).flatMap((f) => readObjcNavigation(root, f));
  const objcDelegates = project.files.filter((f) => /\.(m|mm)$/.test(f)).flatMap((f) => readObjcDelegates(root, f));
  const objcRefs = project.files.filter((f) => /\.(m|mm)$/.test(f)).flatMap((f) => readObjcReferences(root, f));
  const objcRuntime = project.files.filter((f) => /\.(m|mm)$/.test(f)).flatMap((f) => readObjcRuntime(root, f));
  const objcStrings = new Map<string, string | undefined>();
  for (const f of project.files.filter((x) => /\.(h|m|mm)$/.test(x))) for (const [k, v] of readObjcStringConstants(root, f)) if (objcStrings.get(k) === undefined) objcStrings.set(k, v);
  // every C-family file: C++ headers and sources import modules too (Realm's .hpp / .mm import its C++ core, PG-100)
  const objcImports = new Map(project.files.filter((f) => C_FAMILY.test(f)).map((f) => [f, readObjcImports(root, f)] as const).filter(([, v]) => v.length));
  const ib = project.files.filter((f) => /\.(storyboard|xib)$/.test(f)).map((f) => readIb(root, f)).filter((x): x is IbDoc => !!x);
  const resources = readResourceContents(root, project.files);
  timings.objcIb = Math.round(performance.now() - t0);

  let index: IosFacts["index"];
  const read = await readP;

  t0 = performance.now();
  const sym = new SymbolTable(project, files, objc, read?.byFile);
  // types Xcode generates from intent definitions: Swift when a target compiling the definition also compiles Swift
  const swiftTargets = new Set(swiftFiles.flatMap((f) => project.fileTargets.get(f) ?? []));
  sym.addIntentTypes(resources.intents, (f) => { const ts = project.fileTargets.get(f) ?? []; return ts.length ? (ts.some((t) => swiftTargets.has(t)) ? "swift" : "objc") : (swiftFiles.length ? "swift" : "objc"); });
  sym.addGenerated(expandMacros(sym, files));
  timings.symbols = Math.round(performance.now() - t0);
  log(`macros: ${sym.generated.length} generated declarations (${sym.generatedTypes.length} types)`);
  { const st = sym.identityStats; log(`identity: ${st.members} Swift members; parameter-type suffixes ${st.typeSuffixed}, file suffixes ${st.fileSuffixed}${read ? `; by spelling alone ${st.bySpelling.typeSuffixed} / ${st.bySpelling.fileSuffixed}, with ${st.bySpelling.mergedDistinct} distinct symbols (USRs) merged into another's id; the index split ${st.splitByUsr}, merged ${st.mergedByUsr}` : ""}`); }

  if (read) {
    {
      const { store, byFile, objcByFile } = read;
      t0 = performance.now() - read.ms;
      sym.attachIndex(byFile);
      sym.attachObjcIndex(objcByFile);
      let n = 0;
      for (const o of byFile.values()) n += o.length;
      timings.index = Math.round(performance.now() - t0);
      // one batched demangle per build: readable names for the compiler's mangled symbols (macro expansions and other
      // synthesised declarations); recorded, not used for matching
      t0 = performance.now();
      const mangled = new Set<string>();
      for (const occs of byFile.values()) for (const o of occs) if (o.name.startsWith("$s") && (o.roles & 2)) mangled.add(o.name.replace(/\(\)$/, ""));
      const demangled = demangle([...mangled]);
      timings.demangle = Math.round(performance.now() - t0);
      log(`demangle: ${demangled.size}/${mangled.size} mangled names`);
      // index-first macro discovery (any macro), then the table is checked against it
      sym.discoverExpansions(byFile, demangled);
      log(`macros from the index: ${sym.indexGenerated.length} discovered beyond the table; table predictions confirmed ${sym.indexConfirmed.size}`);
      index = { store, files: byFile.size, occurrences: n, byFile, demangled, source, staleFiles: [...stale].sort(), objcByFile };
      log(`index: ${byFile.size}/${swiftFiles.length} Swift files covered, ${n} occurrences; ${objcByFile.size}/${objcFiles.length} Objective-C files, ${sym.objcMembers.length} Objective-C members`);
    }
  }

  const byId = new Map(project.targets.map((t) => [t.id, t]));
  const testFiles = new Set<string>();
  for (const f of [...swiftFiles, ...project.files.filter((x) => C_FAMILY.test(x))]) {
    const ts = (project.fileTargets.get(f) ?? []).map((id) => byId.get(id)!);
    if (ts.length) { if (ts.every((t) => /test/.test(t.productType) || /Test(s|Helpers?|Mocks?|Support|Utils|ing)$|Mocks?$|^Mock/.test(t.name))) testFiles.add(f); }
    else if (TEST_DIR.test(f) || TEST_FILE.test(f)) testFiles.add(f);
  }
  const generatedFiles = new Map<string, GeneratedSource>();
  for (const f of [...swiftFiles, ...objcFiles]) { const g = detectGenerated(f, readHead(root, f)); if (g) generatedFiles.set(f, g); }
  const sources = new Set([...swiftFiles, ...objcFiles]);
  for (const [f, g] of buildPhaseOutputs(root, project.files.filter((f) => f.endsWith("project.pbxproj")), sources)) if (!generatedFiles.has(f) || generatedFiles.get(f)!.generator === "unknown") generatedFiles.set(f, g);

  if (cache) cache.last = last;
  const facts: IosFacts = { root, project, kind, files, objc, objcImports, objcNav, objcDelegates, objcRefs, objcRuntime, objcStrings, ib, resources, sym, ...(index ? { index } : {}), testFiles, generatedFiles, timings };
  const nodes = createNodes(facts, opts.nodes);
  return { facts, nodes };
}

/** Localized keys are one node per table and key across languages; the table is its path without the .lproj folder. */
export const stringTable = (file: string) => file.replace(/[^/]+\.lproj\//, "").replace(/\.(strings|stringsdict|xcstrings)$/, "");
/** The file that declares a key: the development language's (en / Base) when it has the key, else the first. */
export function stringDeclarers(res: ResourceContents): Map<string, { file: string; table: string; key: string; languages: Set<string> }> {
  const out = new Map<string, { file: string; table: string; key: string; languages: Set<string> }>();
  const rank = (lang?: string) => (lang === "en" || lang === "Base" ? 0 : lang?.startsWith("en") ? 1 : 2);
  for (const s of res.strings) {
    const id = ids.resource(stringTable(s.file), s.key);
    const cur = out.get(id);
    if (!cur) out.set(id, { file: s.file, table: stringTable(s.file), key: s.key, languages: new Set(s.language ? [s.language] : []) });
    else { if (s.language) cur.languages.add(s.language); if (rank(s.language) < rank(/([^/]+)\.lproj\//.exec(cur.file)?.[1])) cur.file = s.file; }
  }
  return out;
}
function resourceNodes(res: ResourceContents): GraphNode[] {
  const out: GraphNode[] = [];
  for (const a of res.assets) out.push({ id: ids.resource(a.catalog, a.name), kind: "resource", name: a.name, file: a.catalog, attrs: { "fs.element": `${a.kind} asset`, "fs.path": a.path } });
  for (const [id, s] of stringDeclarers(res)) out.push({ id, kind: "resource", name: s.key, file: s.file, attrs: { "fs.element": "localized string", "fs.table": s.table, "fs.languages": s.languages.size } });
  for (const e of res.entities) out.push({ id: ids.resource(e.model, e.name), kind: "resource", name: e.name, file: e.model, attrs: { "fs.element": "Core Data entity", ...(e.className ? { "fs.className": e.className } : {}) } });
  return out;
}

function createNodes(f: IosFacts, nodes = new NodeRegistry()): NodeRegistry {
  const { project, sym } = f;
  const usr = (id: string) => { const u = sym.nodeUsr.get(id); return u ? { usr: u } : {}; };
  nodes.add({ id: ids.workspace(), kind: "workspace", name: basename(f.root) || f.root, attrs: { "build.projectKind": f.kind } });
  for (const d of project.dirs) nodes.add({ id: ids.dir(d), kind: "directory", name: d.split("/").pop()!, file: d });
  // coverage facet: with a compiler index, whether each source file is in it (an unindexed file's facts come from
  // syntax or the lexical reader only, which recall less), so answers over it can say how firm they are
  // (headers too: clang indexes the ones an indexed translation unit includes, and their declarations are the classes')
  const indexed = (file: string) => !!f.index && (file.endsWith(".swift") ? f.index.byFile.has(file) : C_FAMILY.test(file) ? f.index.objcByFile.has(file) : undefined);
  // a Swift file the parser could not read cleanly: its declarations and references may be incomplete
  for (const file of project.files) {
    const ix = indexed(file);
    const attrs = { ...(f.index && ix !== undefined ? { "fs.indexed": ix } : {}), ...(f.files.get(file)?.errors ? { "fs.parse-errors": true } : {}) };
    nodes.add({ id: ids.file(file), kind: "file", name: file.split("/").pop()!, file, ...(file.endsWith(".swift") ? { language: "swift" as const } : C_FAMILY.test(file) ? { language: "objc" as const } : {}), ...(Object.keys(attrs).length ? { attrs } : {}) });
  }
  for (const p of project.xcodeprojs) nodes.add({ id: ids.project(p), kind: "project", name: p.split("/").pop()!, file: p, attrs: { "build.origin": "xcode" } });
  for (const p of project.swiftPackages) nodes.add({ id: ids.project(p.path || "."), kind: "project", name: p.name, file: p.path ? `${p.path}/Package.swift` : "Package.swift", attrs: { "build.origin": "swiftpm" } });
  for (const t of project.targets) {
    nodes.add({ id: t.id, kind: "target", name: t.name, module: t.moduleName, file: t.project, attrs: { "build.productType": t.productType, "build.origin": t.origin, ...(t.bundleId ? { "build.bundleId": t.bundleId } : {}), ...(t.extensionPoint ? { "build.extensionPoint": t.extensionPoint } : {}) } });
    nodes.add({ id: ids.module(t.moduleName), kind: "module", name: t.moduleName });
  }
  for (const t of sym.types) {
    const n: GraphNode = { id: t.id, kind: "type", name: t.name, qname: t.q, module: t.module, file: t.file, line: t.line, endLine: t.endLine, language: t.language, declKind: t.declKind,
      ...(t.generatedBy === "intentdefinition" ? { attrs: { "build.generatedFrom": t.file } } : {}), ...usr(t.id) };
    nodes.add(n);
  }
  for (const m of sym.members) {
    nodes.add({
      id: m.id, kind: m.kind === "var" ? "property" : m.kind === "case" ? "enum-case" : "function", name: m.kind === "func" || m.kind === "init" ? (m.sig ?? m.name) : m.name,
      qname: m.ownerQ ? `${m.ownerQ}.${m.name}` : m.name, module: m.module, file: m.file, line: m.decl.l, endLine: m.decl.el, language: "swift", declKind: m.kind, ...usr(m.id),
    });
  }
  for (const m of sym.objcMembers) {
    nodes.add({ id: m.id, kind: m.kind === "var" ? "property" : m.kind === "case" ? "enum-case" : "function", name: m.name, qname: m.ownerQ ? `${m.ownerQ}.${m.name}` : m.name, module: m.module, file: m.file, line: m.line, endLine: m.endLine, language: "objc", declKind: m.kind, ...usr(m.id) });
  }
  for (const g of [...sym.generated, ...sym.indexGenerated]) {
    nodes.add({ id: g.id, kind: g.kind, name: g.name, qname: g.qname, module: g.module, file: g.file, line: g.line, endLine: g.line, language: "swift", declKind: g.declKind, ...usr(g.id), attrs: { "swift.generated": true, "swift.macro": g.macro, "swift.origin": g.origin ?? "table", ...(g.how ? { "swift.how": g.how } : {}) } });
  }
  for (const r of resourceNodes(f.resources)) nodes.add(r);
  for (const e of f.resources.entitlements) nodes.add({ id: ids.resource(e.file, e.key), kind: "resource", name: e.key, file: e.file, attrs: { "fs.element": "entitlement", ...(e.values.length ? { "fs.values": e.values.join(" ") } : {}), ...(e.on !== undefined ? { "fs.enabled": e.on } : {}) } });
  for (const d of f.resources.intents) nodes.add({ id: ids.resource(d.file, d.name), kind: "resource", name: d.name, file: d.file, attrs: { "fs.element": `intent ${d.kind}` } });
  for (const doc of f.ib) for (const s of doc.scenes) nodes.add({ id: ids.resource(doc.file, s.id), kind: "resource", name: s.storyboardId ?? s.customClass ?? `${s.element} ${s.id}`, file: doc.file, attrs: { "ib.element": s.element, ...(s.customClass ? { "ib.customClass": s.customClass } : {}), ...(s.storyboardId ? { "ib.storyboardIdentifier": s.storyboardId } : {}) } });
  // imported external modules
  const imported = new Set<string>();
  for (const [, s] of f.files) for (const i of s.imports) imported.add(i.m.split(".")[0]!);
  for (const [, list] of f.objcImports) for (const i of list) imported.add(i.m);
  // a project module has a module node (its target's); the module of files no target claims is named after the root
  // folder and is not importable, so an import of that name is external (Realm's C++ core `<realm/…>`, PG-100)
  for (const m of imported) if (!nodes.has(ids.module(m))) nodes.add({ id: ids.externalModule(m), kind: "external", name: m, module: m, attrs: { "build.apple": isAppleModule(m) } });
  return nodes;
}

/** Add an external type node on demand (classifiers resolve to externals lazily). */
export function ensureExternal(nodes: NodeRegistry, sym: SymbolTable, id: string): string {
  if (nodes.has(id)) return id;
  const e = sym.externals.get(id);
  const m = /^x:([^/]+)\/(.+)$/.exec(id);
  nodes.add({ id, kind: "external", name: e?.name ?? m?.[2] ?? id, module: e?.module ?? m?.[1] ?? "_", ...(e?.kind ? { declKind: e.kind } : {}) });
  return id;
}
