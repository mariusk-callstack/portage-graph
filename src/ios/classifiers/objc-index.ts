// Objective-C from the compiler index. clang records .m / .mm / .h files in the same index store as Swift: every
// message send, class reference, property access and supertype, each attributed to the method (or class) that contains
// it. This classifier gives Objective-C what swift.index.references gives Swift: members, calls, references,
// constructions, property reads / writes and supertypes, all exact where the index covers the file.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import { ensureExternal, type IosFacts } from "../extract.js";
import { DATA_API, externalType } from "../frameworks.js";
import { accessTypes, has, ROLE, TYPE_SYMBOL_KINDS, type IOcc } from "../index/indexstore.js";
import { accessModel, exportAttrs, exportConstruct } from "../access.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;

/** Foundation classes Swift imports without the NS prefix (NSURLSession → URLSession): one external node for both languages. */
export function swiftNameOf(objcName: string): string {
  if (!objcName.startsWith("NS")) return objcName;
  const bare = objcName.slice(2);
  return externalType(bare)?.module === "Foundation" || OBJC_RENAMED.has(bare) ? bare : objcName;
}
const OBJC_RENAMED = new Set(["URLSession", "URLSessionDataTask", "URLSessionTask", "URLSessionConfiguration", "URLRequest",
  "UserDefaults", "FileManager", "FileHandle", "NotificationCenter", "Bundle", "JSONSerialization", "PropertyListSerialization", "URLCache", "HTTPCookieStorage", "URLSessionUploadTask", "URLSessionDownloadTask",
  "InputStream", "OutputStream"]);
/** C functions of the SDK that are I/O (keychain, SQLite): an edge to them is what ios.io.facilities reads. */
const IO_FUNCTIONS: Record<string, string> = {
  SecItemAdd: "Security", SecItemCopyMatching: "Security", SecItemUpdate: "Security", SecItemDelete: "Security",
  sqlite3_open: "SQLite3", sqlite3_open_v2: "SQLite3", sqlite3_exec: "SQLite3", sqlite3_prepare_v2: "SQLite3", sqlite3_prepare: "SQLite3", sqlite3_step: "SQLite3",
};
const ALLOC = new Set(["alloc", "new", "allocWithZone:"]);
const KEEP_EXTERNAL = (name: string) => !!externalType(name) || DATA_API.api.has(name) || DATA_API.database.has(name) || DATA_API.keyValue.has(name) || DATA_API.file.has(name);

/**
 * Objective-C references read lexically: the project and SDK type names each method mentions, and `[X alloc]`. Works
 * without an index (files the indexed scheme does not compile); where the index covers the file it is a second,
 * independent source that objc.index.references confirms or denies.
 */
export const objcTextReferences: Classifier<IosFacts> = {
  id: "objc.text.references",
  after: ["objc.text.decls"],
  run(ctx: Ctx) {
    const { sym, objcRefs } = ctx.facts;
    const byName = new Map<string, string[]>();
    for (const t of sym.types) (byName.get(t.name) ?? byName.set(t.name, []).get(t.name)!).push(t.id);
    const unique = (name: string) => { const xs = byName.get(name) ?? []; if (xs.length === 1) return xs[0]; const o = xs.filter((x) => sym.typeById.get(x)?.language === "objc"); return o.length === 1 ? o[0] : undefined; };
    const memberOf = new Map<string, string>();
    for (const m of sym.objcMembers) memberOf.set(`${m.ownerQ}|${m.name}`, m.id);
    const found = new Map<string, { src: string; type: string; target: string; ev: ReturnType<typeof ev>[] }>();
    for (const s of objcRefs) {
      const ownerType = s.category && !unique(s.owner) ? undefined : unique(s.owner);
      const src = (s.selector && memberOf.get(`${s.owner}|${s.selector}`)) || ownerType || ids.file(s.file);
      if (s.call) {
        if (!IO_FUNCTIONS[s.name]) continue;
        const target = ensureExternal(ctx.nodes, sym, sym.externalId(s.name, IO_FUNCTIONS[s.name], "function"));
        const key = `${src}|lang.calls|${target}`;
        const cur = found.get(key) ?? found.set(key, { src, type: "lang.calls", target, ev: [] }).get(key)!;
        if (cur.ev.length < 3) cur.ev.push(ev(s.file, s.line, `${s.name}()`, s.name));
        continue;
      }
      let target = unique(s.name);
      if (!target) {
        const n = swiftNameOf(s.name);
        if (byName.has(s.name) || !KEEP_EXTERNAL(n)) continue;
        target = ensureExternal(ctx.nodes, sym, sym.externalId(n, externalType(n)?.module, externalType(n)?.kind ?? "class"));
      }
      if (target === src || target === ownerType) continue;
      const type = s.alloc ? "lang.instantiates" : "lang.references";
      const key = `${src}|${type}|${target}`;
      const cur = found.get(key) ?? found.set(key, { src, type, target, ev: [] }).get(key)!;
      if (cur.ev.length < 3) cur.ev.push(ev(s.file, s.line, s.alloc ? `[${s.name} alloc]` : "name in method body", s.name));
    }
    for (const f of found.values()) ctx.edge(f.src, f.type, f.target, sym.typeById.has(f.target) ? 0.85 : 0.8, f.ev);
  },
};

export const objcIndexReferences: Classifier<IosFacts> = {
  id: "objc.index.references",
  after: ["objc.text.decls", "objc.text.references"],
  // it re-checks only references every claim of which is Objective-C text; Swift syntax output is irrelevant to it
  before: ["swift.syntax.references"],
  run(ctx: Ctx) {
    const { index, sym } = ctx.facts;
    if (!index) return;
    const access = accessModel(ctx.facts);
    for (const m of sym.objcMembers) {
      const e = [ev(m.file, m.line, m.kind === "var" ? "@property (index)" : m.kind === "case" ? "enum constant (index)" : m.c ? "C function (index)" : "method (index)", m.name)];
      ctx.label(m.id, m.kind === "var" ? "objc.property" : m.kind === "case" ? "objc.enum-case" : m.c ? "objc.function" : "objc.method", 1, e, { complete: true });
      const foreign = sym.isForeignMember(m); // a category in another module
      if (m.owner && !foreign) ctx.edge(m.owner, "lang.has-member", m.id, 1, e, { complete: true });
      if (m.c || foreign) ctx.edge(ids.file(m.file), "lang.declares", m.id, 1, e, { complete: true });
      // the module's Objective-C interface: a public header of a framework or library target declares it
      const x = access.objcMemberExport(m, sym.objcDeclSites.get(m.id) ?? []);
      const mod = ids.module(x?.module ?? m.module);
      if (x && ctx.nodes.has(mod)) ctx.edge(mod, "lang.exports", m.id, 1, [ev(x.file, x.line, exportConstruct(x), m.name)], { attrs: exportAttrs(x) });
    }
    // class / category extension usr → class usr, for protocols a category adopts
    const extOf = new Map<string, string>();
    for (const occs of index.objcByFile.values()) for (const o of occs) for (const r of o.rels) if (has(r.roles, ROLE.extendedBy)) extOf.set(r.usr, o.usr);
    const external = (name: string, kind: string) => {
      const n = swiftNameOf(name);
      if (!KEEP_EXTERNAL(n)) return undefined;
      return ensureExternal(ctx.nodes, sym, sym.externalId(n, externalType(n)?.module, kind === "protocol" ? "protocol" : "class"));
    };
    const typeTarget = (o: IOcc, file?: string) => {
      const n = sym.nodeOfUsr(o.usr, file);
      if (n && sym.typeById.has(n)) return n;
      if (n) return undefined;
      return external(o.name, o.kind);
    };
    for (const [file, occs] of index.objcByFile) {
      const container = (o: IOcc): string => {
        const r = o.rels.find((x) => has(x.roles, ROLE.containedBy) || has(x.roles, ROLE.calledBy));
        if (!r) return ids.file(file);
        const n = sym.nodeOfUsr(r.usr) ?? sym.nodeOfUsr(extOf.get(r.usr) ?? "");
        return n && ctx.nodes.has(n) ? n : ids.file(file);
      };
      // class references per line (a message to a class, `[Foo alloc]`, names the class just before the selector)
      const classRefs = new Map<number, IOcc[]>();
      for (const o of occs) if (o.kind === "class" && has(o.roles, ROLE.reference)) (classRefs.get(o.line) ?? classRefs.set(o.line, []).get(o.line)!).push(o);
      for (const o of occs) {
        // supertypes: `@interface X : Base <P>` and `@interface X (Cat) <P>`
        const base = o.rels.find((r) => has(r.roles, ROLE.baseOf));
        if (base) {
          const derived = sym.nodeOfUsr(base.usr) ?? sym.nodeOfUsr(extOf.get(base.usr) ?? "");
          const dt = derived ? sym.typeById.get(derived) : undefined;
          if (!dt || (o.kind !== "class" && o.kind !== "protocol")) continue;
          const target = typeTarget(o) ?? (sym.nodeOfUsr(o.usr) ? undefined : ensureExternal(ctx.nodes, sym, sym.externalId(swiftNameOf(o.name), undefined, o.kind)));
          if (!target || target === dt.id) continue;
          const type = o.kind === "protocol" ? "lang.conforms" : dt.declKind === "class" ? "lang.inherits" : undefined;
          const added = sym.addedIn(dt.id, file);
          if (type) ctx.edge(dt.id, type, target, 1, [ev(file, { l: o.line, c: o.col }, "index baseOf relation", o.name)], { complete: true, ...(added ? { attrs: { addedIn: added } } : {}) });
          continue;
        }
        // overrides and protocol implementations: clang records overrideOf on a method's declaration and definition (Swift parity, PG-090)
        if (o.roles & (ROLE.definition | ROLE.declaration)) for (const r of o.rels) {
          if (!has(r.roles, ROLE.overrideOf)) continue;
          const a = sym.nodeOfUsr(o.usr), b = sym.nodeOfUsr(r.usr);
          if (a && b && a !== b && ctx.nodes.has(a) && ctx.nodes.has(b)) ctx.edge(a, sym.isRequirement(b, r.usr) ? "lang.implements-requirement" : "lang.overrides", b, 1, [ev(file, { l: o.line, c: o.col }, "index overrideOf relation", o.name)], { complete: true });
        }
        if (!has(o.roles, ROLE.reference) || has(o.roles, ROLE.implicit) || (o.roles & (ROLE.definition | ROLE.declaration))) continue;
        if (o.rels.some((r) => has(r.roles, ROLE.extendedBy))) continue;
        const src = container(o);
        const at = [ev(file, { l: o.line, c: o.col }, "index occurrence", o.name)];
        const srcNode = ctx.nodes.get(src);
        if (TYPE_SYMBOL_KINDS.has(o.kind) && o.kind !== "extension") {
          const target = typeTarget(o, file);
          if (!target || target === src) continue;
          ctx.edge(src, srcNode?.kind === "property" ? "lang.has-type" : "lang.references", target, 1, at, { complete: true });
        } else if (o.kind === "constructor" && has(o.roles, ROLE.call)) {
          // C++ construction `Foo f(…)` / `new Foo(…)`
          const node = sym.nodeOfUsr(o.usr);
          const owner = node ? sym.memberById.get(node)?.owner : undefined;
          if (owner && owner !== src) ctx.edge(src, "lang.instantiates", owner, 1, at, { complete: true });
        } else if ((o.kind === "instanceMethod" || o.kind === "classMethod" || o.kind === "staticMethod") && has(o.roles, ROLE.call)) {
          if (ALLOC.has(o.name)) {
            const cls = (classRefs.get(o.line) ?? []).filter((c) => c.col < o.col).at(-1);
            const target = cls ? typeTarget(cls) : undefined;
            if (target && target !== src) ctx.edge(src, "lang.instantiates", target, 1, [ev(file, { l: o.line, c: o.col }, `[${cls!.name} ${o.name}]`, cls!.name)], { complete: true });
            continue;
          }
          const node = sym.nodeOfUsr(o.usr);
          if (!node || node === src || !ctx.nodes.has(node)) continue;
          const k = ctx.nodes.get(node)!.kind;
          if (k === "property") ctx.edge(src, /^set[A-Z]\w*:$/.test(o.name) ? "lang.writes" : "lang.reads", node, 1, at, { complete: true });
          // a message send is dispatched at run time: the index resolves it to the receiver's declared type, and
          // performSelector:, swizzling and responder-chain targets are invisible to it (basis inference, not fact)
          else if (k === "function") ctx.edge(src, "lang.calls", node, 1, at, { complete: true, ...(has(o.roles, ROLE.dynamic) ? { basis: "inference" as const, attrs: { dispatch: "dynamic" } } : {}) });
        } else if (o.kind === "instanceProperty" || o.kind === "classProperty") {
          const node = sym.nodeOfUsr(o.usr);
          if (!node || node === src || ctx.nodes.get(node)?.kind !== "property") continue;
          for (const t of accessTypes(o.roles)) ctx.edge(src, t, node, 1, at, { complete: true });
        } else if (o.kind === "function" && has(o.roles, ROLE.call)) {
          const node = sym.nodeOfUsr(o.usr);
          if (node && node !== src && ctx.nodes.get(node)?.kind === "function") ctx.edge(src, "lang.calls", node, 1, at, { complete: true });
          else if (!node && IO_FUNCTIONS[o.name]) ctx.edge(src, "lang.calls", ensureExternal(ctx.nodes, sym, sym.externalId(o.name, IO_FUNCTIONS[o.name], "function")), 1, at, { complete: true });
        } else if (o.kind === "enumConstant") {
          const node = sym.nodeOfUsr(o.usr, file);
          if (node && ctx.nodes.get(node)?.kind === "enum-case") ctx.edge(src, "lang.reads", node, 1, at, { complete: true });
        }
      }
    }
    // lexical references in files the index covers that the compiler did not record (a name in an inactive #if branch,
    // a local variable spelled like a class, a C function attributed to the method before it): denied
    const indexed = new Set([...index.objcByFile].filter(([, o]) => o.length).map(([f]) => f));
    for (const type of ["lang.references", "lang.instantiates"]) for (const fnd of ctx.edges(type, { includeUntrusted: true })) {
      const fact = fnd.fact as { subject: string; object: string; type: string };
      if (fact.type !== type) continue;
      const claims = ctx.claimsOf(fnd.key);
      if (claims.some((c) => c.classifier === "objc.index.references")) continue;
      const text = claims.filter((c) => c.classifier === "objc.text.references");
      if (!text.length || claims.length !== text.length) continue;
      if (!text.every((c) => c.evidence.length && c.evidence.every((e) => e.file && indexed.has(e.file)))) continue;
      if (text.some((c) => c.evidence.some((e) => inIfBranch(ctx.facts, e.file!, e.line ?? 0)))) continue;
      ctx.edge(fact.subject, type, fact.object, 0.9, [ev(text[0]!.evidence[0]!.file, text[0]!.evidence[0]!.line, "compiler index: no such reference here")], { polarity: "deny", complete: true });
    }
  },
};

/** Inside `#if … #endif` in an Objective-C file: the indexed configuration may have compiled the line out. */
const ifSpans = new Map<string, [number, number][]>();
function inIfBranch(facts: IosFacts, file: string, line: number): boolean {
  let spans = ifSpans.get(`${facts.root}|${file}`);
  if (!spans) {
    spans = [];
    let text = "";
    try { text = readFileSync(join(facts.root, file), "utf8"); } catch { /* unreadable */ }
    const stack: number[] = [];
    text.split("\n").forEach((l, i) => {
      if (/^\s*#\s*if/.test(l)) stack.push(i + 1);
      else if (/^\s*#\s*endif/.test(l) && stack.length) spans!.push([stack.pop()!, i + 1]);
    });
    ifSpans.set(`${facts.root}|${file}`, spans);
  }
  return spans.some(([a, b]) => line > a && line < b);
}

/**
 * Where a lexical Objective-C site belongs, as objc.text.references attributes it: the method (an index node), else
 * its class (a category on a class only when the name is unique), else the file. Also the method a selector names on
 * a class or its project superclasses (`Class|selector`; class methods `+selector`).
 */
export function objcSites(facts: IosFacts) {
  const { sym } = facts;
  const byName = new Map<string, string[]>();
  for (const t of sym.types) (byName.get(t.name) ?? byName.set(t.name, []).get(t.name)!).push(t.id);
  const unique = (name: string) => { const xs = byName.get(name) ?? []; if (xs.length === 1) return xs[0]; const o = xs.filter((x) => sym.typeById.get(x)?.language === "objc"); return o.length === 1 ? o[0] : undefined; };
  const memberOf = new Map<string, string>();
  for (const m of sym.objcMembers) if (m.kind === "func" && !m.c) {
    if (m.static) memberOf.set(`${m.ownerQ}|+${m.name}`, m.id);
    if (!memberOf.has(`${m.ownerQ}|${m.name}`) || !m.static) memberOf.set(`${m.ownerQ}|${m.name}`, m.id);
  }
  const source = (s: { owner: string; category: boolean; selector?: string; file: string }) => (s.selector && memberOf.get(`${s.owner}|${s.selector}`)) || (s.category && !unique(s.owner) ? undefined : unique(s.owner)) || ids.file(s.file);
  /** The method `selector` names on class `cls` (Objective-C, or a Swift @objc method by its selector), walking project superclasses. */
  const method = (cls: string, selector: string, classSide = false): string | undefined => {
    for (let c: string | undefined = cls, n = 0; c && n < 12; n++) {
      const id = memberOf.get(`${c}|${classSide ? "+" : ""}${selector}`) ?? memberOf.get(`${c}|${selector}`);
      if (id) return id;
      const t = unique(c);
      const ty = t ? sym.typeById.get(t) : undefined;
      if (ty?.language === "swift") return swiftSelectorMethod(facts, ty.id, selector);
      c = ty?.inherits.find((i) => /^[A-Z]\w*$/.test(i.text) && sym.typeById.get(unique(i.text) ?? "")?.declKind === "class")?.text;
    }
    return undefined;
  };
  return { source, method, unique };
}

/** A Swift method of type `typeId` (or its project superclasses) by Objective-C selector: `reload` → reload(), `didTap:` → didTap(_:), `loadWithURL:` → load(url:) / loadWithURL(_:). */
export function swiftSelectorMethod(facts: IosFacts, typeId: string, selector: string): string | undefined {
  const { sym } = facts;
  const parts = selector.split(":");
  const base = parts[0]!, args = parts.length - 1;
  const withArg = /^(\w+?)With([A-Z]\w*)$/.exec(base);
  for (let t = sym.typeById.get(typeId), n = 0; t && n < 12; n++) {
    const cands = t.members.filter((m) => m.kind === "func" && ((m.name === base && (m.decl.params?.length ?? 0) === args) || (withArg && m.name === withArg[1] && (m.decl.params?.length ?? 0) === args && (m.decl.params?.[0]?.l ?? m.decl.params?.[0]?.n)?.toLowerCase() === withArg[2]!.toLowerCase())));
    if (cands.length === 1) return cands[0]!.id;
    if (cands.length > 1) return undefined; // overloads: which one the selector names is not decidable here
    const sup = t.inherits.map((i) => sym.resolveTypeText(i.text, i.file, -1)).find((r) => r && !r.external && sym.typeById.get(r.id)?.declKind === "class");
    t = sup ? sym.typeById.get(sup.id) : undefined;
  }
  return undefined;
}

/** Selector names (first keyword, `setObject:forKey:` → setObject) each Objective-C owner sends to SDK classes, for I/O access. */
export function objcSelectorsByOwner(facts: IosFacts): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!facts.index) return out;
  const { sym } = facts;
  for (const occs of facts.index.objcByFile.values()) for (const o of occs) {
    if ((o.kind !== "instanceMethod" && o.kind !== "classMethod") || !has(o.roles, ROLE.call) || sym.nodeOfUsr(o.usr)) continue;
    const r = o.rels.find((x) => has(x.roles, ROLE.calledBy));
    const n = r ? sym.nodeOfUsr(r.usr) : undefined;
    const owner = n ? (sym.memberById.get(n)?.owner ?? (sym.typeById.has(n) ? n : undefined)) : undefined;
    if (!owner) continue;
    const first = o.name.split(":")[0]!;
    const set = out.get(owner) ?? out.set(owner, new Set()).get(owner)!;
    set.add(first);
    set.add(first.replace(/(For|With|At|From|In|To|Of|Using)[A-Z]\w*$/, ""));
  }
  return out;
}

/** Objective-C messages whose receiver is an SDK class (`[_fileManager removeItemAtPath:]`): owner, receiver class (Swift name), position. */
export function objcReceiverCalls(facts: IosFacts): { owner: string; cls: string; file: string; line: number; selector: string }[] {
  const out: { owner: string; cls: string; file: string; line: number; selector: string }[] = [];
  if (!facts.index) return out;
  const { sym } = facts;
  for (const [file, occs] of facts.index.objcByFile) for (const o of occs) {
    if ((o.kind !== "instanceMethod" && o.kind !== "classMethod") || !has(o.roles, ROLE.call) || sym.nodeOfUsr(o.usr)) continue;
    const recv = o.rels.find((x) => has(x.roles, ROLE.receivedBy));
    const by = o.rels.find((x) => has(x.roles, ROLE.calledBy));
    if (!recv || !by) continue;
    const n = sym.nodeOfUsr(by.usr);
    const owner = n ? (sym.memberById.get(n)?.owner ?? (sym.typeById.has(n) ? n : n)) : undefined;
    if (!owner) continue;
    out.push({ owner, cls: swiftNameOf(recv.name), file, line: o.line, selector: o.name });
  }
  return out;
}
