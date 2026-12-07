// L1 classifiers: declarations, supertypes and references, from two independent sources (syntax with name
// resolution; the compiler index). Where the index covers a file it is complete: it confirms syntax edges (agreed)
// and denies the ones it does not see (an edge in an inactive #if branch, a name syntax resolved to the wrong type).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { factKey } from "../../model/claims.js";
import { ids } from "../../model/nodes.js";
import { ensureExternal, type IosFacts } from "../extract.js";
import { DATA_API, externalType, knownExternal } from "../frameworks.js";
import { accessTypes, has, ROLE, TYPE_SYMBOL_KINDS } from "../index/indexstore.js";
import { parseTypeText, type MemberSym, type Resolution, type TypeSym } from "../symbols.js";
import type { SBinding, SDecl, SFile, SRef } from "../syntax/types.js";
import { accessModel, exportAttrs, exportConstruct } from "../access.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;

/** Declaration attributes; anything else on a variable is a property wrapper. */
const DECL_ATTRS = new Set(["available", "objc", "nonobjc", "MainActor", "discardableResult", "inlinable", "usableFromInline", "IBOutlet", "IBAction", "IBInspectable",
  "IBSegueAction", "IBOutletCollection", "NSManaged", "ViewBuilder", "escaping", "Sendable", "preconcurrency", "frozen", "dynamic", "objcMembers", "GKInspectable",
  "warn_unqualified_access", "Entry", "ObservationIgnored", "ObservationTracked", "Transient", "Attribute", "Relationship", "Unique", "unchecked", "_spi",
  "backDeployed", "Test", "Suite", "MainActor", "nonisolated", "globalActor", "SceneBuilder", "ToolbarContentBuilder", "CommandsBuilder", "resultBuilder",
  "ObservableState", "Presents", "CasePathable", "Shared", "_disfavoredOverload", "_implements", "_exported", "testable", "unknown", "retroactive", "Model"]);
export const MACRO_ATTRS = new Set(["Observable", "Model", "Reducer", "DependencyClient", "ObservableState", "Perceptible", "CasePathable", "Entry", "Observation", "ViewAction", "Shared", "Presents"]);

export const attrNames = (d: { attrs?: { n: string }[] } | undefined) => new Set((d?.attrs ?? []).map((a) => a.n.replace(/^SwiftUI\./, "").replace(/\(.*$/, "")));
export const wrappersOf = (d: SDecl) => (d.attrs ?? []).map((a) => a.n.replace(/^SwiftUI\./, "")).filter((n) => !DECL_ATTRS.has(n) && !/^(available|objc)/.test(n));

export const syntaxDecls: Classifier<IosFacts> = {
  id: "swift.syntax.decls",
  run(ctx: Ctx) {
    const { sym, files } = ctx.facts;
    const access = accessModel(ctx.facts);
    // global actors: MainActor and the workspace's own @globalActor types
    const actors = new Set(["MainActor", ...sym.types.filter((t) => t.language === "swift" && t.attrs.some((a) => a.n === "globalActor")).map((t) => t.name)]);
    const isolation = (id: string, attrs: Set<string>, e: ReturnType<typeof ev>[]) => {
      const a = [...attrs].find((x) => actors.has(x));
      if (a === "MainActor") ctx.label(id, "swift.main-actor", 1, e);
      else if (a) ctx.label(id, "swift.global-actor", 1, e, { attrs: { actor: a } });
    };
    for (const t of sym.types) {
      if (t.language !== "swift") continue;
      const e = [ev(t.file, t.line, `${t.declKind} declaration`)];
      ctx.label(t.id, `swift.${t.declKind}`, 1, e, { complete: true });
      const a = new Set(t.attrs.map((x) => x.n));
      if (a.has("main") || a.has("UIApplicationMain") || a.has("NSApplicationMain")) ctx.label(t.id, "swift.main-entry", 1, [ev(t.file, t.line, "@main")]);
      isolation(t.id, a, [ev(t.file, t.line, `@${[...a].find((x) => actors.has(x))}`)]);
      if (a.has("globalActor")) ctx.label(t.id, "swift.global-actor-type", 1, [ev(t.file, t.line, "@globalActor")]);
      const unchecked = t.inherits.find((i) => /^@unchecked\s+(Swift\.)?Sendable$/.test(i.text.trim()));
      if (unchecked) ctx.label(t.id, "swift.sendable.unchecked", 1, [ev(unchecked.file, unchecked.line, "@unchecked Sendable")]);
      if (a.has("objc") || a.has("objcMembers")) ctx.label(t.id, "swift.objc-exposed", 1, [ev(t.file, t.line, "@objc")]);
      if (a.has("propertyWrapper")) ctx.label(t.id, "swift.property-wrapper-type", 1, [ev(t.file, t.line, "@propertyWrapper")]);
      if (a.has("resultBuilder")) ctx.label(t.id, "swift.result-builder", 1, [ev(t.file, t.line, "@resultBuilder")]);
      if ([...a].some((x) => MACRO_ATTRS.has(x))) ctx.label(t.id, "swift.macro-expanded", 0.95, [ev(t.file, t.line, "attached macro", [...a].filter((x) => MACRO_ATTRS.has(x)).join(", "))]);
      for (const p of t.parts) {
        const d = files.get(p.file)?.decls[p.decl];
        if (!d) continue;
        if (d.k === "extension") ctx.edge(ids.file(p.file), "swift.extends-type", t.id, 1, [ev(p.file, d.l, `extension ${d.n}`)]);
        else ctx.edge(ids.file(p.file), "lang.declares", t.id, 1, [ev(p.file, d.l, "declaration")]);
      }
      if (t.parent && ctx.nodes.has(t.parent) && !sym.isForeignMember(t)) ctx.edge(t.parent, "lang.has-member", t.id, 1, [ev(t.file, t.line, "nested type")]);
      // the module's public interface (Swift public / open, enclosing types exported too)
      const x = access.typeExport(t.id);
      if (x && ctx.nodes.has(ids.module(t.module))) ctx.edge(ids.module(t.module), "lang.exports", t.id, 1, [ev(t.file, t.line, exportConstruct(x))], { attrs: exportAttrs(x) });
    }
    for (const m of sym.members) {
      const d = m.decl;
      const e = [ev(m.file, d.l, `${d.k} declaration`)];
      const lab = d.k === "func" ? (m.owner || m.ownerQ ? "swift.method" : "swift.function") : d.k === "init" ? "swift.initializer" : d.k === "var" ? "swift.property" : d.k === "case" ? "swift.enum-case" : "swift.method";
      ctx.label(m.id, lab, 1, e, { complete: true });
      if (d.k === "var") {
        const isStatic = (d.mods ?? []).some((x) => x === "static" || x === "class");
        ctx.label(m.id, d.computed ? "swift.property.computed" : "swift.property.stored", 1, e);
        if (isStatic) ctx.label(m.id, "swift.property.static", 1, e);
        if (wrappersOf(d).length) ctx.label(m.id, "swift.property.wrapped", 1, [ev(m.file, d.l, `@${wrappersOf(d)[0]}`)]);
        const a = attrNames(d);
        if ([...a].some((x) => MACRO_ATTRS.has(x))) ctx.label(m.id, "swift.macro-expanded", 0.95, [ev(m.file, d.l, "attached macro")]);
      }
      if (m.owner && !sym.isForeignMember(m)) ctx.edge(m.owner, "lang.has-member", m.id, 1, e);
      else ctx.edge(ids.file(m.file), "lang.declares", m.id, 1, e);
      // concurrency: an isolation written on the member or on its extension (a type's own isolation is the type's label)
      const own = attrNames(d);
      const parent = d.p >= 0 ? files.get(m.file)?.decls[d.p] : undefined;
      if ([...own].some((x) => actors.has(x))) isolation(m.id, own, [ev(m.file, d.l, `@${[...own].find((x) => actors.has(x))}`)]);
      else if (parent?.k === "extension" && (parent.attrs ?? []).some((x) => actors.has(x.n))) isolation(m.id, attrNames(parent), [ev(m.file, parent.l, `member of an @${(parent.attrs ?? []).find((x) => actors.has(x.n))!.n} extension`)]);
      const nonisolated = (d.mods ?? []).find((x) => /^nonisolated/.test(x));
      if (nonisolated) ctx.label(m.id, "swift.nonisolated", 1, [ev(m.file, d.l, nonisolated)], /unsafe/.test(nonisolated) ? { attrs: { unsafe: true } } : {});
      if (d.async) ctx.label(m.id, "swift.async", 1, [ev(m.file, d.l, "async")]);
      // member-level public interface and Objective-C visibility
      if (access.swiftMemberObjc(m)) ctx.label(m.id, "swift.objc-exposed", 1, [ev(m.file, d.l, "@objc")]);
      const x = access.swiftMemberExport(m);
      if (x && ctx.nodes.has(ids.module(m.module))) ctx.edge(ids.module(m.module), "lang.exports", m.id, 1, [ev(m.file, d.l, exportConstruct(x))], { attrs: exportAttrs(x) });
    }
    for (const [file, f] of files) for (const i of f.imports) {
      const mod = i.m.split(".")[0]!;
      const target = sym.projectModules.has(mod) && ctx.nodes.has(ids.module(mod)) ? ids.module(mod) : ids.externalModule(mod);
      if (ctx.nodes.has(target)) ctx.edge(ids.file(file), "lang.imports", target, 1, [ev(file, i.l, "import")]);
    }
  },
};

const INDEX_DECL_KIND: Record<string, string> = {
  class: "swift.class", struct: "swift.struct", enum: "swift.enum", protocol: "swift.protocol", typealias: "swift.typealias",
  instanceMethod: "swift.method", staticMethod: "swift.method", classMethod: "swift.method", constructor: "swift.initializer",
  instanceProperty: "swift.property", staticProperty: "swift.property", classProperty: "swift.property", enumConstant: "swift.enum-case", function: "swift.function", variable: "swift.property",
};

export const indexSymbols: Classifier<IosFacts> = {
  id: "swift.index.symbols",
  run(ctx: Ctx) {
    const { index, sym } = ctx.facts;
    if (!index) return;
    for (const [file, occs] of index.byFile) for (const o of occs) {
      if (!has(o.roles, ROLE.definition)) continue;
      // accessors (getter:/setter:/_modify) are mapped to their property: they never label it
      if (o.rels.some((r) => has(r.roles, ROLE.accessorOf)) || /^(getter|setter|_modify|_read|willSet|didSet|init):/.test(o.name)) continue;
      const node = sym.nodeOfUsr(o.usr);
      // macro expansions are indexed as implicit definitions: expected for generated nodes, skipped otherwise
      if (has(o.roles, ROLE.implicit) && !(node && ctx.nodes.get(node)?.attrs?.["swift.generated"])) continue;
      const lab = INDEX_DECL_KIND[o.kind];
      if (!node || !lab) continue;
      const n = ctx.nodes.get(node);
      if (!n) continue;
      // actors are indexed as classes, subscripts as properties: keep the syntax kind there
      if (lab === "swift.class" && n.declKind === "actor") continue;
      if (n.declKind === "subscript") continue;
      if ((n.kind === "type") !== TYPE_SYMBOL_KINDS.has(o.kind)) continue;
      if (lab === "swift.function" && n.kind === "function" && n.qname?.includes(".")) continue;
      ctx.label(node, lab, 1, [ev(file, o.line, `index definition (${o.kind})`)], { complete: true });
    }
  },
};

export const objcDecls: Classifier<IosFacts> = {
  id: "objc.text.decls",
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    for (const t of sym.types) {
      if (t.language !== "objc") continue;
      const e = [ev(t.file, t.line, t.declKind === "protocol" ? "@protocol" : t.declKind === "class" ? "@interface" : t.declKind)];
      // the module's Objective-C interface: declared in a public header of a framework or library target
      const x = accessModel(ctx.facts).typeExport(t.id);
      const mod = ids.module(x?.module ?? t.module);
      if (x && ctx.nodes.has(mod)) ctx.edge(mod, "lang.exports", t.id, 0.95, [ev(x.file, x.line, exportConstruct(x))], { attrs: exportAttrs(x) });
      ctx.label(t.id, t.declKind === "protocol" ? "objc.protocol" : t.declKind === "enum" ? "objc.enum" : t.declKind === "struct" ? "objc.struct" : "objc.class", 0.95, e);
      ctx.edge(ids.file(t.file), "lang.declares", t.id, 0.95, e);
      t.inherits.forEach((s) => {
        const r = sym.resolveName(s.text, undefined, s.file, -1);
        if (!r) return;
        // the superclass of its own `@interface X : Base` (a type declared in several files, as each demo app's
        // ViewController, has one per declaration; only the first used to count)
        const isSuper = t.declKind === "class" && !!s.superclass && !(knownExternal(s.text)?.kind === "protocol");
        // a protocol list names protocols: `<NSObject>` is the NSObject protocol (NSObjectProtocol), as the index has it
        const target = r.external ? ensureExternal(ctx.nodes, sym, isSuper || externalType(s.text)?.kind !== "class" ? r.id : sym.externalId(s.text, undefined, "protocol")) : r.id;
        const added = s.viaExtension ? sym.addedIn(t.id, s.file) : undefined;
        ctx.edge(t.id, isSuper ? "lang.inherits" : "lang.conforms", target, 0.9 * r.confidence, [ev(s.file, s.line, isSuper ? "@interface superclass" : "protocol list")], added ? { attrs: { addedIn: added } } : {});
      });
    }
    // module imports (`@import X;`, `#import <X/…>`): a project module when one has that name, else an external one
    for (const [file, list] of ctx.facts.objcImports) for (const i of list) {
      const target = sym.projectModules.has(i.m) && ctx.nodes.has(ids.module(i.m)) ? ids.module(i.m) : ids.externalModule(i.m);
      if (ctx.nodes.has(target)) ctx.edge(ids.file(file), "lang.imports", target, 0.95, [ev(file, i.l, "#import")]);
    }
  },
};

const PROTOCOLISH = /(Protocol|Delegate|DataSource|Type|able|ible|ing|Representable|Convertible|Provider|Handler|Observer|Listener)$/;

/** Supertype edge kind for one inheritance-clause entry. */
// A type conforms only to a protocol (or a typealias of protocols) and inherits only a class. Not supertypes: an enum's
// raw-value type (`enum E: String`), a protocol's class-only constraint (`: AnyObject`) and a protocol's superclass
// requirement (`protocol P: UIViewController`). The compiler records none of them as a base; syntax had read them as
// conformances (PG-148: 300 of the 1,504 checked Swift conformances on 4 apps).
function supertypeKind(owner: TypeSym, idx: number, s: { viaExtension: boolean }, r: Resolution, sym: IosFacts["sym"], text: string): "lang.inherits" | "lang.conforms" | undefined {
  if (!r.external) {
    const t = sym.typeById.get(r.id)!;
    if (t.declKind === "protocol") return "lang.conforms";
    if (t.declKind === "class" && owner.declKind === "class") return "lang.inherits";
    if (t.declKind === "typealias") return "lang.conforms";
    return undefined;
  }
  const base = parseTypeText(text)?.base ?? text;
  if (base === "AnyObject") return undefined;
  const ext = knownExternal(base);
  if (ext) return ext.kind === "protocol" ? "lang.conforms" : ext.kind === "class" && owner.declKind === "class" ? "lang.inherits" : undefined;
  if (owner.declKind === "protocol") return "lang.conforms";
  if (owner.declKind !== "class" || s.viaExtension || idx > 0) return "lang.conforms";
  return PROTOCOLISH.test(text) ? "lang.conforms" : "lang.inherits";
}

export const syntaxSupertypes: Classifier<IosFacts> = {
  id: "swift.syntax.supertypes",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    // `extension Alias: P` conforms the aliased project type, as the compiler records it (Realm's `extension Object:
    // ObservableObject` on `typealias Object = RealmSwiftObject`): PG-097
    for (const a of sym.types) {
      if (a.declKind !== "typealias" || !a.inherits.length) continue;
      for (const { r: tr } of sym.throughAlias({ id: a.id, external: false, confidence: 0.95, via: "syntax" }, a.name)) {
        const target = tr.external || tr.id === a.id ? undefined : sym.typeById.get(tr.id);
        if (!target || target.declKind === "typealias") continue;
        for (const s of a.inherits) {
          const p = parseTypeText(s.text);
          const r0 = p && sym.resolveName(p.base, p.qualifier, s.file, s.decl ?? -1);
          if (!r0) continue;
          for (const { r, text } of sym.throughAlias(r0, s.text)) {
            if (r.id === target.id || r.id === a.id) continue;
            const kind = supertypeKind(target, 1, s, r, sym, text);
            if (!kind) continue;
            const to = r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id;
            const known = !r.external || !!knownExternal(parseTypeText(text)?.base ?? text);
            const added = sym.addedIn(target.id, s.file);
            ctx.edge(target.id, kind, to, known ? Math.min(r.confidence, tr.confidence) : 0.7, [ev(s.file, s.line, "extension inheritance clause", `extension ${a.name} (= ${a.aliasOf}): ${text}`)], added ? { attrs: { addedIn: added } } : {});
          }
        }
      }
    }
    for (const t of sym.types) {
      if (t.language !== "swift") continue;
      let ownIdx = 0;
      for (const s of t.inherits) {
        const idx = s.viaExtension ? 1 : ownIdx++;
        const p = parseTypeText(s.text);
        if (!p) continue;
        const r0 = sym.resolveName(p.base, p.qualifier, s.file, s.decl ?? -1);
        if (!r0 || r0.id === t.id) continue;
        // a supertype written through a project typealias is the aliased type (each side of a composition): PG-097
        for (const { r, text } of sym.throughAlias(r0, s.text)) {
          if (r.id === t.id) continue;
          const kind = supertypeKind(t, idx, s, r, sym, text);
          if (!kind) continue;
          const target = r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id;
          const known = !r.external || !!knownExternal(parseTypeText(text)?.base ?? text);
          const written = text === s.text ? s.text : `${s.text} = ${text}`;
          const added = s.viaExtension ? sym.addedIn(t.id, s.file) : undefined;
          ctx.edge(t.id, kind, target, known ? 0.95 * r.confidence / 0.95 : 0.7, [ev(s.file, s.line, s.viaExtension ? "extension inheritance clause" : "inheritance clause", written)], added ? { attrs: { addedIn: added } } : {});
        }
      }
    }
  },
};

export const indexRelations: Classifier<IosFacts> = {
  id: "swift.index.relations",
  after: ["swift.syntax.supertypes", "objc.text.decls", "objc.index.references"],
  // its supertype check must not see macro-added conformances: the index records none, so it would deny them (measured: 6 @Observable conformances in icecubes)
  before: ["swift.macro.expansion"],
  run(ctx: Ctx) {
    const { index, sym } = ctx.facts;
    if (!index) return;
    const seen = new Set<string>();
    for (const [file, occs] of index.byFile) for (const o of occs) {
      for (const r of o.rels) {
        if (has(r.roles, ROLE.baseOf)) {
          const derived = sym.nodeOfUsr(r.usr);
          if (!derived || !sym.typeById.has(derived)) continue;
          if (o.kind !== "protocol" && o.kind !== "class") continue;
          const base = sym.nodeForUsr(o.usr, o.name, o.kind);
          if (!base || base.id === derived) continue;
          const target = base.external ? ensureExternal(ctx.nodes, sym, base.id) : base.id;
          const type = o.kind === "protocol" ? "lang.conforms" : "lang.inherits";
          const added = sym.addedIn(derived, file);
          ctx.edge(derived, type, target, 1, [ev(file, o.line, "index baseOf relation", o.name)], { complete: true, ...(added ? { attrs: { addedIn: added } } : {}) });
          seen.add(`${derived}|${target}`);
        } else if (has(r.roles, ROLE.overrideOf) && has(o.roles, ROLE.definition)) {
          const a = sym.nodeOfUsr(o.usr), b = sym.nodeOfUsr(r.usr);
          // the compiler records both a superclass override and a protocol witness as overrideOf: the owner of B says which
          if (a && b && a !== b) ctx.edge(a, sym.isRequirement(b, r.usr) ? "lang.implements-requirement" : "lang.overrides", b, 1, [ev(file, o.line, "index overrideOf relation")], { complete: true });
        }
      }
    }
    // deny syntax supertypes of fully indexed types that the compiler does not see. Only for types whose definition the
    // index matched: a local type (declared in a function body or #Preview) the join missed would be denied out of ignorance.
    const matched = new Set(sym.usrNode.values());
    for (const t of sym.types) {
      // generated types (intent definitions) have no source in the workspace: the index's silence about them proves nothing
      if (t.language !== "swift" || !t.parts.length || !t.parts.every((p) => sym.indexedFiles.has(p.file)) || !ctx.nodes.has(t.id)) continue;
      if (!matched.size) break;
      if (!matched.has(t.id)) continue;
      for (const f of ctx.edges("lang.specializes", { from: t.id, includeUntrusted: true })) {
        const fact = f.fact as { object: string; type: string };
        if (seen.has(`${t.id}|${fact.object}`)) continue;
        // the index resolved this very name in the inheritance clause: it confirms the supertype even where it records no
        // baseOf relation (an empty extension of an @objc enum)
        const named = t.inherits.some((s) => (index.byFile.get(s.file) ?? []).some((o) => o.line >= s.line && o.line <= s.line + 6 && o.name === parseTypeText(s.text)?.base && sym.nodeForUsr(o.usr, o.name, o.kind)?.id === fact.object));
        if (named) continue;
        if (!sym.isProjectType(fact.object) && !knownExternal(ctx.nodes.get(fact.object)?.name ?? "")) continue;
        ctx.edge(t.id, fact.type, fact.object, 0.95, [ev(t.file, t.line, "compiler index: no such supertype")], { polarity: "deny", complete: true });
      }
    }
  },
};

// ------------------------------------------------------------------------------------------------ references
interface RefCtx { ctx: Ctx; facts: IosFacts }

/** The node a syntax declaration index stands for (member, type, extended type), or the file for top-level code. */
export function sourceOf(facts: IosFacts, file: string, d: number): string {
  if (d < 0) return ids.file(file);
  return facts.sym.declNode.get(`${file}#${d}`) ?? ids.file(file);
}

/** Enclosing project type of a declaration (for member lookup). */
export function ownerTypeOf(facts: IosFacts, file: string, d: number): TypeSym | undefined {
  const f = facts.files.get(file);
  let decl = d >= 0 ? f?.decls[d] : undefined;
  while (decl) {
    if (["class", "struct", "enum", "actor", "protocol", "extension"].includes(decl.k)) {
      const id = facts.sym.declNode.get(`${file}#${decl.i}`);
      return id ? facts.sym.typeById.get(id) : undefined;
    }
    decl = decl.p >= 0 ? f!.decls[decl.p] : undefined;
  }
  return undefined;
}

/** Project supertypes (syntax-resolved), transitively, for inherited member lookup. */
export function projectSupers(facts: IosFacts, t: TypeSym, depth = 0, out: TypeSym[] = []): TypeSym[] {
  if (depth > 8) return out;
  // conformances written on an alias's extensions are the aliased type's (PG-097)
  for (const s of [...t.inherits, ...facts.sym.aliasesOf(t.id).flatMap((a) => a.inherits)]) {
    const r0 = facts.sym.resolveTypeText(s.text, s.file, s.decl ?? -1);
    for (const { r } of r0 ? facts.sym.throughAlias(r0, s.text) : []) {
      if (!r.external) { const st = facts.sym.typeById.get(r.id); if (st && st !== t && !out.includes(st)) { out.push(st); projectSupers(facts, st, depth + 1, out); } }
    }
  }
  return out;
}

/** Find a member by name (and argument labels when given) on a type and its project supertypes. */
/** `from`: the file the name is used in; a `private` / `fileprivate` member of another file is not visible there, and
 *  of same-named members the one declared in that file is meant (two extensions each with a private `setup()`, PG-107). */
export function findMember(facts: IosFacts, t: TypeSym, name: string, lbl?: string, kinds?: MemberSym["kind"][], from?: string): MemberSym | undefined {
  // members of `extension Alias` belong to the aliased type: each type is searched with its aliases (PG-097)
  for (const ty of [t, ...projectSupers(facts, t)].flatMap((x) => [x, ...facts.sym.aliasesOf(x.id)])) {
    // a private or fileprivate supertype declared in another file is not visible where the receiver's type lives
    if (ty !== t && ty.file !== t.file && ty.mods.some((m) => m === "private" || m === "fileprivate")) continue;
    let ms = facts.sym.membersNamed(ty.id, name);
    if (kinds) ms = ms.filter((m) => kinds.includes(m.kind));
    if (from) ms = visibleFrom(ms, from);
    if (lbl !== undefined && ms.length > 1) { const sig = `${name}(${lbl})`; const exact = ms.filter((m) => m.sig === sig); if (exact.length) ms = exact; }
    if (ms.length === 1) return ms[0];
    if (ms.length > 1) return lbl !== undefined ? ms.find((m) => m.sig === `${name}(${lbl})`) : undefined;
  }
  return undefined;
}

/** Members as a file sees them: none private to another file; the file's own first. */
export function visibleFrom(ms: MemberSym[], from: string): MemberSym[] {
  if (!ms.length) return ms;
  const v = ms.filter((m) => m.file === from || !(m.decl.mods ?? []).some((x) => x === "private" || x === "fileprivate"));
  if (v.length < 2) return v;
  const own = v.filter((m) => m.file === from);
  return own.length ? own : v;
}

/** The local binding a name means at a line: the latest one before it whose scope still holds the line. */
export function localBinding(f: SFile, d: number, name: string, line: number): SBinding | undefined {
  let best: SBinding | undefined;
  for (const b of f.bindings) if (b.d === d && b.n === name && b.l <= line && line <= b.e && (!best || b.l >= best.l)) best = b;
  return best;
}

/** The type of an identifier used at a line inside a declaration: a property of the enclosing type, a local binding, or a parameter. */
export function typeOfIdent(facts: IosFacts, file: string, d: number, ident: string, line: number, depth = 0): TypeSym | undefined {
  const { sym } = facts;
  const f = facts.files.get(file)!;
  const name = ident.replace(/^[$_]/, "");
  // local binding in the same member
  const b = localBinding(f, d, name, line);
  if (b) {
    const text = b.cast ?? b.t ?? (b.ctor ? (b.ctorQ ? `${b.ctorQ}.${b.ctor}` : b.ctor) : undefined);
    if (text) { const r = sym.resolveTypeText(text, file, d); if (r && !r.external) return sym.typeById.get(r.id); }
    // `let vc = Factory.make(...)`: the static member's declared return type (`Self` is the type itself) (PG-108)
    if (!text && b.ch?.length === 2 && b.ch[0]!.k === "type" && b.ch[0]!.n && b.ch[1]!.k === "call" && b.ch[1]!.n) {
      const r = sym.resolveName(b.ch[0]!.n, undefined, file, d);
      const t = r && !r.external ? sym.typeById.get(r.id) : undefined;
      const m = t ? findMember(facts, t, b.ch[1]!.n, b.ch[1]!.lb ? b.ch[1]!.lb.map((x) => `${x || "_"}:`).join("") : undefined, ["func"], file) : undefined;
      const ret = m?.decl.ret?.trim();
      if (t && m && ret) {
        if (/^Self[?!]?$/.test(ret)) return t;
        const rt = sym.resolveTypeText(ret, m.file, m.decl.i);
        if (rt && !rt.external) return sym.typeById.get(rt.id);
      }
    }
    // `let x = y` / `if let x = self.y`: the type of what it aliases (looked up where the binding is made)
    if (!text && b.callBase?.startsWith("=") && b.callBase.slice(1) !== name && depth < 4) { const t = typeOfIdent(facts, file, d, b.callBase.slice(1), b.l - 1 >= 0 ? b.l - 1 : b.l, depth + 1); if (t) return t; }
    if (!text && b.callBase === `=${name}` && depth < 4) { const owner = ownerTypeOf(facts, file, d); const m = owner ? findMember(facts, owner, name, undefined, ["var"], file) : undefined; if (m) { const r = sym.propertyType(m); if (r && !r.external) return sym.typeById.get(r.id); } }
  }
  // parameter of the member
  const decl = d >= 0 ? f.decls[d] : undefined;
  const p = decl?.params?.find((x) => x.n === name);
  if (p?.t) { const r = sym.resolveTypeText(p.t, file, d); if (r && !r.external) return sym.typeById.get(r.id); }
  // property of the enclosing type (or its supertypes)
  const owner = ownerTypeOf(facts, file, d);
  if (owner) {
    const m = findMember(facts, owner, name, undefined, ["var"], file);
    if (m) { const r = sym.propertyType(m); if (r && !r.external) return sym.typeById.get(r.id); }
  }
  return undefined;
}

/** Resolve a call reference to a project function member (precision-first: unique by name and labels). */
export function resolveCall(facts: IosFacts, file: string, r: SRef): MemberSym | undefined {
  const { sym } = facts;
  if (r.k === "call") {
    const owner = ownerTypeOf(facts, file, r.d);
    if (r.q === "super" && owner) { for (const st of projectSupers(facts, owner)) { const m = findMember(facts, st, r.n, r.lbl ?? "", ["func"], file); if (m) return m; } return undefined; }
    if (owner) { const m = findMember(facts, owner, r.n, r.lbl ?? "", ["func"], file); if (m) return m; }
    if (r.q === "self") return undefined;
    const ctx = sym.ctx(file, r.d);
    const cands = visibleFrom([...ctx.visible].flatMap((mod) => sym.topLevelFunc(mod, r.n)), file);
    const exact = cands.filter((m) => m.sig === `${r.n}(${r.lbl ?? ""})`);
    if (exact.length === 1) return exact[0];
    if (cands.length === 1) return cands[0];
    return undefined;
  }
  if (r.k === "mcall" && r.q && /^[a-z_$][\w]*$/.test(r.q)) {
    const t = typeOfIdent(facts, file, r.d, r.q, r.l);
    if (t) return findMember(facts, t, r.n, r.lbl ?? "", ["func"], file);
    return undefined;
  }
  if (r.k === "static" && r.q) {
    const res = sym.resolveName(r.q, undefined, file, r.d);
    if (res && !res.external) { const t = sym.typeById.get(res.id)!; return findMember(facts, t, r.n, r.lbl ?? "", ["func"], file); }
  }
  return undefined;
}

const isInheritanceRef = (f: SFile, r: SRef) => {
  const d = r.d >= 0 ? f.decls[r.d] : undefined;
  return !!d && ["class", "struct", "enum", "actor", "protocol", "extension"].includes(d.k) && r.l === d.l;
};

export const syntaxReferences: Classifier<IosFacts> = {
  id: "swift.syntax.references",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const keepExternal = (name: string) => !!externalType(name) || DATA_API.api.has(name) || DATA_API.database.has(name) || DATA_API.keyValue.has(name) || DATA_API.file.has(name);
    for (const [file, f] of facts.files) {
      for (const r of f.refs) {
        const src = sourceOf(facts, file, r.d);
        if (r.k === "type" || r.k === "expr" || r.k === "construct") {
          if (r.k === "type" && isInheritanceRef(f, r)) continue;
          const res = sym.resolveName(r.n, r.q, file, r.d);
          if (!res || res.id === src) continue;
          if (res.external && !keepExternal(r.n)) continue;
          const target = res.external ? ensureExternal(ctx.nodes, sym, res.id) : res.id;
          const type = r.k === "construct" ? "lang.instantiates" : "lang.references";
          ctx.edge(src, type, target, 0.9 * res.confidence, [ev(file, r, r.k === "construct" ? "construction" : "type name", r.n)]);
          continue;
        }
        if (r.k === "member" && r.q) continue; // the qualifier was recorded as an expr ref
        if (r.k === "static" && r.q) {
          const res = sym.resolveName(r.q, undefined, file, r.d);
          if (res && res.id !== src && (!res.external || keepExternal(r.q))) ctx.edge(src, "lang.references", res.external ? ensureExternal(ctx.nodes, sym, res.id) : res.id, 0.9 * res.confidence, [ev(file, r, "static member access", `${r.q}.${r.n}`)]);
        }
        if (r.k === "call" || r.k === "mcall" || r.k === "static") {
          const m = resolveCall(facts, file, r);
          if (m && m.id !== src) ctx.edge(src, "lang.calls", m.id, 0.85, [ev(file, r, "call", r.n)]);
        }
      }
      // property declared types
      for (const d of f.decls) {
        if (d.k !== "var" || (!d.t && d.init?.k !== "construct")) continue;
        const p = sym.declNode.get(`${file}#${d.i}`);
        const m = p ? sym.memberById.get(p) : undefined;
        if (!m) continue;
        const res = sym.propertyType(m);
        if (res && !res.external) ctx.edge(m.id, "lang.has-type", res.id, 0.9 * res.confidence, [ev(file, d.l, d.t ? "type annotation" : "initializer construction", d.t ?? d.init?.n)]);
      }
    }
  },
};

const FUNC_KINDS = new Set(["instanceMethod", "staticMethod", "classMethod", "function", "constructor"]);
const PROPERTY_KINDS = new Set(["instanceProperty", "classProperty", "staticProperty", "variable"]);

/**
 * The compiler gives a subscript on a stored collection property read and write roles even when it only reads it
 * (`if let x = cache[key]`, `brightness[i]`: the access goes through the property's modify accessor). Read the site:
 * a subscript followed by no assignment and no further member or subscript access is a read. A mutating call
 * (`cache.removeAll()`) and anything the line does not settle keep the compiler's roles.
 */
export function subscriptOnlyReads(line: string | undefined, byteCol: number, name: string): boolean {
  if (!line) return false;
  const col = Buffer.from(line, "utf8").subarray(0, Math.max(0, byteCol - 1)).toString("utf8").length;
  if (line.slice(col, col + name.length) !== name) return false;
  let i = col + name.length;
  if (line[i] !== "[") return false;
  for (let depth = 0; i < line.length; i++) { if (line[i] === "[") depth++; else if (line[i] === "]" && --depth === 0) break; }
  if (i >= line.length) return false;
  const rest = line.slice(i + 1);
  return !/^\s*(?:[-+*\/%&|^]|<<|>>|&[-+*])?=(?!=)/.test(rest) && !/^[?!]?[.[]/.test(rest);
}

export const indexReferences: Classifier<IosFacts> = {
  id: "swift.index.references",
  after: ["swift.syntax.references", "swift.index.symbols", "objc.index.references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { index, sym } = facts;
    if (!index) return;
    const affirmed = new Set<string>();
    const lines = new Map<string, string[]>();
    const textOf = (file: string) => { let l = lines.get(file); if (!l) { try { l = readFileSync(join(facts.root, file), "utf8").split("\n"); } catch { l = []; } lines.set(file, l); } return l; };
    for (const [file, occs] of index.byFile) {
      const f = facts.files.get(file);
      if (!f) continue;
      const ctorAt = new Set(occs.filter((o) => o.kind === "constructor" && has(o.roles, ROLE.call) && !has(o.roles, ROLE.implicit)).map((o) => `${o.line}:${o.col}`));
      const refD = new Map<string, number>();
      for (const r of f.refs) refD.set(`${r.l}:${r.c}`, r.d);
      const innermost = (line: number): number => {
        let best = -1, span = Infinity;
        for (const d of f.decls) if (line >= d.l && line <= d.el && d.k !== "extension" && !["class", "struct", "enum", "actor", "protocol"].includes(d.k) && d.el - d.l < span) { best = d.i; span = d.el - d.l; }
        return best;
      };
      for (const o of occs) {
        if (!has(o.roles, ROLE.reference) || has(o.roles, ROLE.implicit) || has(o.roles, ROLE.definition) || has(o.roles, ROLE.declaration)) continue;
        if (o.rels.some((r) => has(r.roles, ROLE.baseOf) || has(r.roles, ROLE.extendedBy))) continue;
        const d = refD.get(`${o.line}:${o.col}`) ?? innermost(o.line);
        const src = sourceOf(facts, file, d);
        let type: string | undefined, target: string | undefined;
        if (TYPE_SYMBOL_KINDS.has(o.kind) && o.kind !== "extension") {
          const res = sym.nodeForUsr(o.usr, o.name, o.kind);
          if (!res) continue;
          if (res.external && !externalType(o.name) && !DATA_API.api.has(o.name) && !DATA_API.database.has(o.name) && !DATA_API.keyValue.has(o.name) && !DATA_API.file.has(o.name)) continue;
          target = res.external ? ensureExternal(ctx.nodes, sym, res.id) : res.id;
          type = ctorAt.has(`${o.line}:${o.col}`) ? "lang.instantiates" : "lang.references";
        } else if (FUNC_KINDS.has(o.kind) && has(o.roles, ROLE.call)) {
          const node = sym.nodeOfUsr(o.usr);
          if (!node) continue;
          if (o.kind === "constructor") { const m = sym.memberById.get(node); if (!m?.owner) continue; target = m.owner; type = "lang.instantiates"; }
          else { target = node; type = "lang.calls"; }
        } else if (PROPERTY_KINDS.has(o.kind) || o.kind === "enumConstant") {
          // a property access (the compiler's read / write roles; a compound assignment is both) or an enum case used
          // as a value: project members only, as in Objective-C (objc.index.references)
          const node = sym.nodeOfUsr(o.usr, file);
          const k = node ? ctx.nodes.get(node)?.kind : undefined;
          if (!node || node === src || (k !== "property" && k !== "enum-case")) continue;
          const at = [ev(file, { l: o.line, c: o.col }, "index occurrence", o.name)];
          const roles = k === "property" && has(o.roles, ROLE.read) && has(o.roles, ROLE.write) && subscriptOnlyReads(textOf(file)[o.line - 1], o.col, o.name) ? ROLE.read : o.roles;
          for (const t of k === "enum-case" ? ["lang.reads" as const] : accessTypes(roles)) ctx.edge(src, t, node, 1, at, { complete: true });
          continue;
        } else continue;
        if (!target || target === src) continue;
        // a dynamically dispatched call (an overridable method, a protocol requirement): the index names the declaration
        // the receiver's static type resolves to; the implementation that runs may be an override or a conformance
        const dyn = type === "lang.calls" && has(o.roles, ROLE.dynamic);
        ctx.edge(src, type, target, 1, [ev(file, { l: o.line, c: o.col }, dyn ? "index occurrence (dynamic dispatch)" : "index occurrence", o.name)], { complete: true, ...(dyn ? { basis: "inference" as const, attrs: { dispatch: "dynamic" } } : {}) });
        affirmed.add(factKey({ kind: "edge", subject: src, type, object: target }));
      }
    }
    // deny project→project syntax edges whose every site lies in indexed files and that the compiler never saw; a site
    // inside an #if clause proves nothing (the configuration the index was built with may have compiled it out)
    const inIfConfig = new Set<string>();
    for (const [file, f] of facts.files) for (const r of f.refs) if (r.pp) inIfConfig.add(`${file}:${r.l}`);
    // names the compiler recorded at a line but that resolve to no workspace node (an inheritance clause, a symbol we
    // could not map): the index saw a reference there, so its silence about our edge is not a "no"
    const seenUnmapped = new Set<string>();
    for (const [file, occs] of index.byFile) for (const o of occs) if (!sym.nodeOfUsr(o.usr) || o.rels.some((r) => has(r.roles, ROLE.baseOf))) seenUnmapped.add(`${file}:${o.line}:${o.name.replace(/\(.*$/, "")}`);
    const baseName = (id: string) => (ctx.nodes.get(id)?.name ?? id.split(/[/#.]/).pop() ?? id).replace(/\(.*$/, "");
    for (const type of ["lang.references", "lang.instantiates", "lang.calls"]) {
      for (const fnd of ctx.edges(type, { includeUntrusted: true })) {
        const fact = fnd.fact as { subject: string; object: string; type: string };
        if (fact.type !== type || affirmed.has(fnd.key)) continue;
        if (!(sym.isProjectType(fact.object) || sym.memberById.has(fact.object))) continue;
        const claims = ctx.claimsOf(fnd.key).filter((c) => c.classifier === "swift.syntax.references");
        if (!claims.length) continue;
        if (!claims.every((c) => c.evidence.length && c.evidence.every((e) => e.file && sym.indexedFiles.has(e.file) && !inIfConfig.has(`${e.file}:${e.line}`) && !seenUnmapped.has(`${e.file}:${e.line}:${baseName(fact.object)}`)))) continue;
        ctx.edge(fact.subject, type, fact.object, 0.9, [ev(claims[0]!.evidence[0]!.file, claims[0]!.evidence[0]!.line, "compiler index: no such reference here")], { polarity: "deny", complete: true });
      }
    }
  },
};

const GENERATED_DECL_LABEL: Record<string, string> = { struct: "swift.struct", enum: "swift.enum", class: "swift.class", var: "swift.property", func: "swift.method", "free-func": "swift.function", init: "swift.initializer" };

/** Materialise macro expansions: generated declarations, their link to the macro site, their conformances. */
export const macroExpansion: Classifier<IosFacts> = {
  id: "swift.macro.expansion",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const exp = sym.macroExpansion;
    if (!exp) return;
    for (const g of exp.generated) {
      const e = [ev(g.file, g.line, `${g.macro} expansion`, g.name)];
      ctx.label(g.id, "swift.macro-generated", 0.95, e, { attrs: { macro: g.macro } });
      const kind = GENERATED_DECL_LABEL[g.declKind];
      if (kind) ctx.label(g.id, kind, 0.95, e);
      if (ctx.nodes.has(g.source)) ctx.edge(g.source, "swift.expands-to", g.id, 0.95, e, { attrs: { macro: g.macro } });
      if (g.owner && ctx.nodes.has(g.owner)) ctx.edge(g.owner, "lang.has-member", g.id, 0.95, e);
      else if (g.kind === "type") ctx.edge(ids.file(g.file), "lang.declares", g.id, 0.95, e);
      for (const p of g.conformsTo) ctx.edge(g.id, "lang.conforms", ensureExternal(ctx.nodes, sym, sym.externalId(p)), 0.95, e, { attrs: { generatedBy: g.macro } });
    }
    // conformances a macro adds to the annotated type (@Observable → Observable, @Model → PersistentModel, @Reducer → Reducer)
    for (const c of exp.conformances) {
      if (!ctx.nodes.has(c.type)) continue;
      ctx.edge(c.type, "lang.conforms", ensureExternal(ctx.nodes, sym, sym.externalId(c.protocol)), 0.95, [ev(c.file, c.line, `${c.macro} adds conformance`, c.protocol)], { attrs: { generatedBy: c.macro } });
    }
  },
};

/**
 * Macro expansions as the compiler recorded them (any macro): index-discovered declarations, and a verdict on every
 * table prediction in an indexed file (confirmed, or denied: the compiler never produced it, so the table is out of
 * date for this SDK / library version).
 */
export const indexMacros: Classifier<IosFacts> = {
  id: "swift.index.macros",
  after: ["swift.macro.expansion"],
  run(ctx: Ctx) {
    const { sym, index } = ctx.facts;
    if (!index) return;
    for (const g of sym.indexGenerated) {
      const e = [ev(g.file, g.line, `compiler index: ${g.macro} expansion`, g.how)];
      ctx.label(g.id, "swift.macro-generated", 1, e, { complete: true, attrs: { macro: g.macro, origin: "index" } });
      if (ctx.nodes.has(g.source) && g.source !== g.id) ctx.edge(g.source, "swift.expands-to", g.id, 1, e, { complete: true, attrs: { macro: g.macro } });
      if (g.owner && ctx.nodes.has(g.owner) && g.owner !== g.id) ctx.edge(g.owner, "lang.has-member", g.id, 1, e, { complete: true });
      else ctx.edge(ids.file(g.file), "lang.declares", g.id, 1, e, { complete: true });
    }
    for (const g of sym.generated) {
      if (!sym.indexedFiles.has(g.file)) continue; // outside the index the table is the only source
      const confirmed = sym.indexConfirmed.has(g.id);
      ctx.label(g.id, "swift.macro-generated", confirmed ? 1 : 0.95, [ev(g.file, g.line, confirmed ? "compiler index records this expansion" : "compiler index: no such expansion here (table out of date for this SDK?)", g.macro)], { complete: true, polarity: confirmed ? "affirm" : "deny" });
    }
  },
};
