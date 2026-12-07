// Macro expansion table: what each known Swift macro generates when the compiler expands it. Macros hide real
// declarations (types, members, conformances) that the compiler — and the compiler index — sees but the source does
// not show. This table materialises them as generated nodes, linked to the declaration that carries the macro, so
// compiler facts about them have a node and a migration sees what the macro stands for.
//
// Expansions follow the macros' documented / observed output (Swift 6, iOS 18/26 SDKs; TCA 1.x). Names are the
// readable form; where the compiler uses mangled names (#Preview, @Test) index definitions are matched by position.
import { ids } from "../model/nodes.js";
import type { MemberSym, SymbolTable, TypeSym } from "./symbols.js";
import type { SDecl, SFile } from "./syntax/types.js";

export interface GeneratedDecl {
  id: string;
  kind: "type" | "property" | "function";
  /** struct / enum / var / func / init */
  declKind: string;
  name: string;
  qname: string;
  module: string;
  file: string;
  /** Line of the macro site. */
  line: number;
  /** Lines of the annotated declaration: the compiler reports expansions at the attribute's line, inside this range. */
  range: [number, number];
  macro: string;
  /** Node that carries the macro: a type, member, or the file (freestanding). */
  source: string;
  /** Project type (or generated type) the declaration is a member of, if any. */
  owner?: string;
  /** External protocols the generated type conforms to. */
  conformsTo: string[];
  /** How a compiler-index definition at the same position is recognised as this declaration. */
  indexName: RegExp;
  /** "table" (predicted by the expansion table) or "index" (discovered in the compiler index). */
  origin?: "table" | "index";
  /** For index-discovered declarations: how the macro was identified. */
  how?: string;
}

export interface AddedConformance { type: string; protocol: string; macro: string; file: string; line: number }
export interface MacroExpansion { generated: GeneratedDecl[]; conformances: AddedConformance[]; unknown: { source: string; macro: string; file: string; line: number }[] }

/** Macros that only mark declarations for another macro (no expansion of their own here). */
const MARKERS = new Set(["ObservationIgnored", "ObservationTracked", "Attribute", "Relationship", "Transient", "Unique", "Previewable", "ObservationStateIgnored", "CasePathable",
  "Guide", "AnimatableIgnored", "PerceptionIgnored", "Init", "InitWrapper", "InitRaw", "MockableIgnored", "Index"]);
/** Attached macros this table knows (the rest of a declaration's attributes are wrappers or language attributes). */
export const KNOWN_MACROS = new Set(["Entry", "Observable", "Model", "ObservableState", "Perceptible", "Reducer", "CasePathable", "DependencyClient", "Presents", "ViewAction", "Test", "Suite",
  "State", "ModelActor", "Generable", "Animatable", "DebugDescription", "TaskLocal", "DependencyEndpoint", "Mockable", "Spyable", "MemberwiseInit"]);

/** @Entry: the extended values type → the key protocol of its generated key struct. */
const ENTRY_KEYS: Record<string, string> = { EnvironmentValues: "EnvironmentKey", FocusedValues: "FocusedValueKey", Transaction: "TransactionKey", ContainerValues: "ContainerValueKey" };

const attr = (d: SDecl, ...names: string[]) => (d.attrs ?? []).some((a) => names.includes(a.n.replace(/^(SwiftUI|Observation|SwiftData|ComposableArchitecture|Perception|CasePaths|Dependencies|DependenciesMacros|Testing)\./, "")));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function expandMacros(sym: SymbolTable, files: Map<string, SFile>): MacroExpansion {
  const out: MacroExpansion = { generated: [], conformances: [], unknown: [] };
  const seen = new Set<string>();
  const rangeOf = (source: string, line: number): [number, number] => {
    const t = sym.typeById.get(source); if (t) return [t.line, t.endLine];
    const m = sym.memberById.get(source); if (m) return [m.decl.l, m.decl.el];
    return [line - 1, line + 2];
  };
  const add = (g0: Omit<GeneratedDecl, "id" | "range"> & { id?: string; range?: [number, number] }) => {
    const g = { ...g0, range: g0.range ?? rangeOf(g0.source, g0.line) };
    const id = g.id ?? (g.kind === "type" ? ids.type(g.module, g.qname) : g.kind === "property" ? `p:${g.module}/${g.qname.replace(/\.([^.]+)$/, "#$1")}` : `f:${g.module}/${g.qname.replace(/\.([^.]+)$/, "#$1")}`);
    if (seen.has(id) || sym.typeById.has(id) || sym.memberById.has(id)) return id;
    seen.add(id);
    out.generated.push({ ...g, id });
    return id;
  };
  const member = (owner: TypeSym, m: { kind: "property" | "function"; declKind: string; name: string; sig?: string }, macro: string, line: number, indexName?: RegExp) =>
    add({ kind: m.kind, declKind: m.declKind, name: m.sig ?? m.name, qname: `${owner.q}.${m.sig ?? m.name}`, module: owner.module, file: owner.file, line, macro, source: owner.id, owner: owner.id, conformsTo: [], indexName: indexName ?? new RegExp(`^${esc(m.sig ?? m.name)}$`) });
  const conform = (t: TypeSym, protocol: string, macro: string) => out.conformances.push({ type: t.id, protocol, macro, file: t.file, line: t.line });
  const storedVars = (t: TypeSym) => t.members.filter((m) => m.kind === "var" && !m.decl.computed && !(m.decl.mods ?? []).some((x) => x === "static" || x === "class" || x === "let") && !attr(m.decl, "ObservationIgnored", "Transient"));
  const observationMembers = (t: TypeSym, macro: string, registrar = "_$observationRegistrar") => {
    member(t, { kind: "property", declKind: "var", name: registrar }, macro, t.line);
    member(t, { kind: "function", declKind: "func", name: "access", sig: "access(keyPath:)" }, macro, t.line);
    member(t, { kind: "function", declKind: "func", name: "withMutation", sig: "withMutation(keyPath:_:)" }, macro, t.line);
    if (macro === "@Observable") member(t, { kind: "function", declKind: "func", name: "shouldNotifyObservers", sig: "shouldNotifyObservers(_:_:)" }, macro, t.line);
    for (const v of storedVars(t)) member(t, { kind: "property", declKind: "var", name: `_${v.name}` }, macro, v.decl.l);
  };

  // ---- attached macros on types
  for (const t of sym.types) {
    if (t.language !== "swift") continue;
    const own = files.get(t.file)?.decls[t.parts[0]?.decl ?? -1];
    if (!own) continue;
    if (attr(own, "Observable")) { conform(t, "Observable", "@Observable"); observationMembers(t, "@Observable"); }
    if (attr(own, "Model")) {
      conform(t, "PersistentModel", "@Model"); conform(t, "Observable", "@Model");
      member(t, { kind: "property", declKind: "var", name: "_$backingData" }, "@Model", t.line);
      member(t, { kind: "property", declKind: "var", name: "persistentBackingData" }, "@Model", t.line);
      member(t, { kind: "property", declKind: "var", name: "schemaMetadata" }, "@Model", t.line);
      member(t, { kind: "function", declKind: "init", name: "init", sig: "init(backingData:)" }, "@Model", t.line);
      add({ kind: "type", declKind: "struct", name: "_SwiftDataNoType", qname: `${t.q}._SwiftDataNoType`, module: t.module, file: t.file, line: t.line, macro: "@Model", source: t.id, owner: t.id, conformsTo: [], indexName: /^_SwiftDataNoType$/ });
      observationMembers(t, "@Model");
    }
    if (attr(own, "ObservableState")) {
      conform(t, "ObservableState", "@ObservableState"); conform(t, "Observable", "@ObservableState");
      member(t, { kind: "property", declKind: "var", name: "_$id" }, "@ObservableState", t.line);
      member(t, { kind: "property", declKind: "var", name: "_$observationRegistrar" }, "@ObservableState", t.line);
      member(t, { kind: "function", declKind: "func", name: "_$willModify", sig: "_$willModify()" }, "@ObservableState", t.line);
    }
    if (attr(own, "Perceptible")) { conform(t, "Perceptible", "@Perceptible"); observationMembers(t, "@Perceptible", "_$perceptionRegistrar"); }
    if (attr(own, "ViewAction")) conform(t, "ViewActionSending", "@ViewAction");
    if (attr(own, "CasePathable")) casePathable(t, "@CasePathable");
    if (attr(own, "Reducer")) {
      conform(t, "Reducer", "@Reducer");
      const nested = (n: string) => sym.types.find((x) => x.parent === t.id && x.name === n);
      if (t.declKind === "enum") {
        // enum reducers: the macro generates State and Action enums mirroring the cases, and the body
        for (const n of ["State", "Action"]) if (!nested(n)) {
          const id = add({ kind: "type", declKind: "enum", name: n, qname: `${t.q}.${n}`, module: t.module, file: t.file, line: t.line, macro: "@Reducer", source: t.id, owner: t.id, conformsTo: ["CasePathable"], indexName: new RegExp(`^${n}$`) });
          void id;
        }
        member(t, { kind: "property", declKind: "var", name: "body" }, "@Reducer", t.line);
      } else {
        const action = nested("Action");
        if (action && action.declKind === "enum") casePathable(action, "@Reducer");
      }
    }
    if (attr(own, "DependencyClient")) {
      member(t, { kind: "function", declKind: "init", name: "init", sig: "init()" }, "@DependencyClient", t.line);
      const props = storedVars(t).map((v) => `${v.name}:`).join("");
      if (props) member(t, { kind: "function", declKind: "init", name: "init", sig: `init(${props})` }, "@DependencyClient", t.line);
    }
    if (attr(own, "ModelActor")) {
      // SwiftData: an actor with a model executor and container (conformance ModelActor)
      conform(t, "ModelActor", "@ModelActor");
      member(t, { kind: "property", declKind: "var", name: "modelExecutor" }, "@ModelActor", t.line);
      member(t, { kind: "property", declKind: "var", name: "modelContainer" }, "@ModelActor", t.line);
    }
    if (attr(own, "Generable")) {
      // Foundation Models: guided-generation schema, the generated content, a partially generated mirror type
      conform(t, "Generable", "@Generable");
      member(t, { kind: "property", declKind: "var", name: "generationSchema" }, "@Generable", t.line);
      member(t, { kind: "property", declKind: "var", name: "generatedContent" }, "@Generable", t.line);
      if (!t.members.some((m) => m.name === "id")) member(t, { kind: "property", declKind: "var", name: "id" }, "@Generable", t.line);
      add({ kind: "type", declKind: "struct", name: "PartiallyGenerated", qname: `${t.q}.PartiallyGenerated`, module: t.module, file: t.file, line: t.line, macro: "@Generable", source: t.id, owner: t.id, conformsTo: [], indexName: /^PartiallyGenerated$/ });
    }
    if (attr(own, "Animatable")) {
      // SwiftUI (iOS 26): animatableData over the animatable stored properties
      conform(t, "Animatable", "@Animatable");
      member(t, { kind: "property", declKind: "var", name: "animatableData" }, "@Animatable", t.line);
    }
    if (attr(own, "DebugDescription")) member(t, { kind: "property", declKind: "var", name: "_lldb_summary" }, "@DebugDescription", t.line, /_lldb_summary/);
    if (attr(own, "MemberwiseInit")) {
      const props = storedVars(t).map((v) => `${v.name}:`).join("");
      member(t, { kind: "function", declKind: "init", name: "init", sig: `init(${props})` }, "@MemberwiseInit", t.line, /^init\(/);
    }
    if ((attr(own, "Mockable") || attr(own, "Spyable")) && t.declKind === "protocol") {
      // test doubles generated next to the protocol: MockX (Mockable), XSpy (Spyable)
      const mock = attr(own, "Mockable");
      const name = mock ? `Mock${t.name}` : `${t.name}Spy`;
      const id = add({ kind: "type", declKind: "class", name, qname: t.parent ? `${sym.typeById.get(t.parent)?.q ?? ""}.${name}`.replace(/^\./, "") : name, module: t.module, file: t.file, line: t.line, macro: mock ? "@Mockable" : "@Spyable", source: t.id, conformsTo: [], indexName: new RegExp(`^${esc(name)}$`) });
      out.conformances.push({ type: id, protocol: t.id, macro: mock ? "@Mockable" : "@Spyable", file: t.file, line: t.line });
    }
    if (attr(own, "Suite")) {
      // Swift Testing: a file-scope test content record and its generator (mangled `$s…<Type>…5SuitefMp_…`)
      for (const [part, kind, declKind] of [["testContentRecord", "property", "var"], ["generator", "function", "free-func"]] as const) {
        add({ id: kind === "property" ? ids.prop(t.module, undefined, `$suite_${part}(${t.q})`) : ids.func(t.module, undefined, `$suite_${part}(${t.q})`), kind, declKind, name: `$suite_${part}(${t.name})`, qname: `$suite_${part}(${t.q})`, module: t.module, file: t.file, line: t.line, macro: "@Suite", source: t.id, conformsTo: [], indexName: new RegExp(`^\\$s.*5SuitefMp_.*${part}`) });
      }
    }
  }

  function casePathable(t: TypeSym, macro: string) {
    conform(t, "CasePathable", macro);
    add({ kind: "type", declKind: "struct", name: "AllCasePaths", qname: `${t.q}.AllCasePaths`, module: t.module, file: t.file, line: t.line, macro, source: t.id, owner: t.id, conformsTo: [], indexName: /^AllCasePaths$/ });
    member(t, { kind: "property", declKind: "var", name: "allCasePaths" }, macro, t.line);
  }

  // ---- attached macros on members
  for (const m of sym.members) {
    const d = m.decl;
    const owner = m.owner ? sym.typeById.get(m.owner) : undefined;
    if (d.k === "var" && attr(d, "Entry") && m.ownerQ && ENTRY_KEYS[m.ownerQ]) {
      // `extension EnvironmentValues { @Entry var isCompact = false }` → `struct __Key_isCompact: EnvironmentKey { static var defaultValue }`
      const keyQ = `${m.ownerQ}.__Key_${m.name}`;
      const keyId = add({ kind: "type", declKind: "struct", name: `__Key_${m.name}`, qname: keyQ, module: m.module, file: m.file, line: d.l, macro: "@Entry", source: m.id, conformsTo: [ENTRY_KEYS[m.ownerQ]!], indexName: new RegExp(`^__Key_${esc(m.name)}$`) });
      add({ kind: "property", declKind: "var", name: "defaultValue", qname: `${keyQ}.defaultValue`, module: m.module, file: m.file, line: d.l, macro: "@Entry", source: m.id, owner: keyId, conformsTo: [], indexName: /^defaultValue$/ });
    }
    if (d.k === "var" && attr(d, "Presents") && owner) member(owner, { kind: "property", declKind: "var", name: `_${m.name}` }, "@Presents", d.l);
    // SwiftUI's @State is a macro in the current SDK: it stores the initial value of a private state property in a peer
    // static `_initialStoredValue_`. Measured on the evaluation apps: generated exactly for private / fileprivate
    // properties that have an initial value — explicit, or the implicit nil of an optional.
    const statePeer = (dd: SDecl) => (dd.mods ?? []).some((x) => x === "private" || x === "fileprivate") && (!!dd.hasInit || /[?!]\s*$/.test(dd.t ?? ""));
    if (d.k === "var" && attr(d, "State") && owner && statePeer(d)) {
      add({ id: ids.prop(owner.module, owner.q, `$State._initialStoredValue_(${m.name})`), kind: "property", declKind: "var", name: `$State._initialStoredValue_(${m.name})`, qname: `${owner.q}.$State._initialStoredValue_(${m.name})`, module: owner.module, file: m.file, line: d.l, macro: "@State", source: m.id, owner: owner.id, conformsTo: [], indexName: /_initialStoredValue_/, range: [d.l, d.el] });
    }
    if (d.k === "var" && attr(d, "TaskLocal")) {
      // Swift 6: `@TaskLocal static var x` → peer storage `$x: TaskLocal<T>`
      add({ id: owner ? ids.prop(owner.module, owner.q, `$${m.name}`) : ids.prop(m.module, undefined, `$${m.name}`), kind: "property", declKind: "var", name: `$${m.name}`, qname: `${m.ownerQ ? `${m.ownerQ}.` : ""}$${m.name}`, module: m.module, file: m.file, line: d.l, macro: "@TaskLocal", source: m.id, ...(owner ? { owner: owner.id } : {}), conformsTo: [], indexName: new RegExp(`^\\$${esc(m.name)}$`), range: [d.l, d.el] });
    }
    if (d.k === "var" && attr(d, "DependencyEndpoint") && owner) member(owner, { kind: "property", declKind: "var", name: `_${m.name}` }, "@DependencyEndpoint", d.l);
    if (d.k === "func" && attr(d, "Test")) {
      // Swift Testing: each @Test function gets a static test content record and generator on its type (mangled `$s…<func>4TestfMp_…`)
      for (const [part, kind, declKind] of [["testContentRecord", "property", "var"], ["generator", "function", owner ? "func" : "free-func"], ["helper", "function", owner ? "func" : "free-func"]] as const) {
        const name = `$test_${part}(${m.name})`;
        add({ id: kind === "property" ? ids.prop(m.module, m.ownerQ, name) : ids.func(m.module, m.ownerQ, name), kind, declKind, name, qname: `${m.ownerQ ? `${m.ownerQ}.` : ""}${name}`, module: m.module, file: m.file, line: d.l, macro: "@Test", source: m.id, ...(owner ? { owner: owner.id } : {}), conformsTo: [], indexName: part === "helper" ? /4TestfMp_\d+Z?[0-9a-f]{12,}fMu_/ : new RegExp(`^\\$s.*4TestfMp_.*${part}`) }); // matched within this test's lines: its mangled name may compress the function name; the helper has a hash-only name
      }
    }
    for (const a of d.attrs ?? []) {
      const n = a.n.replace(/^\w+\./, "");
      if (!KNOWN_MACROS.has(n) && !MARKERS.has(n) && MACRO_LIKE.test(n) && d.k !== "var") out.unknown.push({ source: m.id, macro: `@${n}`, file: m.file, line: d.l });
    }
  }

  // ---- freestanding declaration macros
  // a freestanding #Preview / #Playground is named by its file and its ordinal there (1, 2, …), as the compiler numbers
  // the expansions (`…PreviewfMf_`, `…PreviewfMf0_`): not by its line, which every edit above it would change (the
  // old harness measured 10.6 renames per 1,000 symbol changes over 600 commits with line-based names)
  for (const [file, f] of files) {
    const nth = new Map<string, number>();
    for (const mac of [...f.macros].sort((a, b) => a.l - b.l)) {
      if (mac.n !== "Playground" && mac.n !== "Preview") continue;
      const n = (nth.get(mac.n) ?? 0) + 1;
      nth.set(mac.n, n);
      const name = `$${mac.n}(${file.split("/").pop()}#${n})`;
      if (mac.n === "Playground") {
        add({ kind: "type", declKind: "struct", name, qname: name, module: sym.moduleOf(file), file, line: mac.l, macro: "#Playground", source: ids.file(file), conformsTo: [], indexName: /Playground/ });
        continue;
      }
      // `#Preview { ... }` → a file-scope struct conforming to PreviewRegistry (mangled `$s…PreviewfMf_15PreviewRegistryfMu_`)
      add({ kind: "type", declKind: "struct", name, qname: name, module: sym.moduleOf(file), file, line: mac.l, macro: "#Preview", source: ids.file(file), conformsTo: ["PreviewRegistry"], indexName: /PreviewRegistry/ });
    }
  }
  return out;
}

/** Attribute names that look like third-party attached macros we do not model (heuristic, for reporting only). */
const MACRO_LIKE = /^(Memberwise|Init|Codable|Mock|AutoMock|Spyable|Copyable|Builder|AddCompletionHandler|Equatable|Hashable)\w*$/;

export type { MemberSym };
