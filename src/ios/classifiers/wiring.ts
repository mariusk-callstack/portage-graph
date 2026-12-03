// L2 runtime wiring that call edges miss: delegate / data-source assignments (B calls back its delegate A through a protocol) and
// I/O facilities (the network, databases, key-value stores, the keychain, the file system) a type uses directly.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { Finding } from "../../model/claims.js";
import { ids } from "../../model/nodes.js";
import { ensureExternal, type IosFacts } from "../extract.js";
import { DATA_API, externalType } from "../frameworks.js";
import type { Resolution, SymbolTable } from "../symbols.js";
import { findMember, localBinding, ownerTypeOf, typeOfIdent, wrappersOf } from "./language.js";
import { ev } from "./structure.js";
import { objcReceiverCalls, objcSelectorsByOwner, swiftNameOf } from "./objc-index.js";
import { has, ROLE, type IOcc } from "../index/indexstore.js";

type Ctx = ClassifierContext<IosFacts>;

const WIRING = /^(delegate|dataSource|searchResultsUpdater|\w+Delegate|\w+DataSource)$/;
/** Properties a UIKit controller inherits, by name: `tableView.dataSource = self` inside a UITableViewController. */
const INHERITED: Record<string, string> = { tableView: "UITableView", collectionView: "UICollectionView", navigationController: "UINavigationController", tabBarController: "UITabBarController", splitViewController: "UISplitViewController", searchBar: "UISearchBar", webView: "WKWebView", popoverPresentationController: "UIPopoverPresentationController", presentationController: "UIPresentationController", sheetPresentationController: "UISheetPresentationController", view: "UIView", window: "UIWindow", scrollView: "UIScrollView", textView: "UITextView", textField: "UITextField", pageViewController: "UIPageViewController" };

/** The type an expression (`tableView`, `self.searchController.searchBar`, `cell.field`) has; Apple types included. */
export function exprType(ctx: Ctx, file: string, d: number, expr: string, line: number): Resolution | undefined {
  const facts = ctx.facts;
  const { sym } = facts;
  // a shared instance: `UNUserNotificationCenter.current()`, `WCSession.default`, `CLLocationManager.shared`
  const single = /^([A-Z]\w*)\.(current|shared|default|standard|main|sharedInstance)(\(\))?[?!]?$/.exec(expr.trim());
  if (single) return sym.resolveName(single[1]!, undefined, file, d);
  const parts = expr.replace(/[?!]/g, "").split(".").filter(Boolean);
  if (parts[0] === "self") parts.shift();
  if (!parts.length) { const o = ownerTypeOf(facts, file, d); return o ? { id: o.id, external: false, confidence: 1, via: "syntax" } : undefined; }
  const f = facts.files.get(file)!;
  let cur: Resolution | undefined;
  const first = parts[0]!;
  const b = localBinding(f, d, first, line);
  const btext = b ? (b.cast ?? b.t ?? (b.ctor ? (b.ctorQ ? `${b.ctorQ}.${b.ctor}` : b.ctor) : undefined)) : undefined;
  if (btext) cur = sym.resolveTypeText(btext, file, d);
  if (!cur && !b) { const p = f.decls[d]?.params?.find((x) => x.n === first); if (p?.t) cur = sym.resolveTypeText(p.t, file, d); }
  if (!cur && !b) {
    const o = ownerTypeOf(facts, file, d);
    const m = o ? findMember(facts, o, first, undefined, ["var"], file) : undefined;
    if (m) cur = sym.propertyType(m);
    else if (o && INHERITED[first] && ctx.hasLabel(o.id, "ios.uikit.view-controller")) cur = sym.resolveTypeText(INHERITED[first]!, file, d);
  }
  if (!cur) { const t = typeOfIdent(facts, file, d, first, line); if (t) cur = { id: t.id, external: false, confidence: 0.9, via: "syntax" }; }
  // the chain's start cannot be typed (`segue.destination.popoverPresentationController`): a UIKit property it ends with
  // still names the type (`popoverPresentationController` is always a UIPopoverPresentationController)
  const tail = parts.length > 1 ? INHERITED[parts[parts.length - 1]!] : undefined;
  for (const p of parts.slice(1)) {
    if (!cur) return tail ? sym.resolveTypeText(tail, file, d) : undefined;
    if (cur.external) { cur = INHERITED[p] ? sym.resolveTypeText(INHERITED[p]!, file, d) : undefined; continue; }
    const t = sym.typeById.get(cur.id);
    const m = t ? findMember(facts, t, p, undefined, ["var"]) : undefined;
    // a UIKit property the project type inherits (`navController.popoverPresentationController` on a UINavigationController subclass)
    cur = m ? sym.propertyType(m) : INHERITED[p] && t?.declKind === "class" ? sym.resolveTypeText(INHERITED[p]!, file, d) : undefined;
  }
  return cur;
}

const OBJC_PROP_USR = /^c:(?:@M@[^@]+@)?objc\((cs|pl)\)([A-Za-z_]\w*)\((?:py|im)\)/;

/**
 * Whose delegate property a wiring site sets, from the compiler index: the occurrence of the property (`delegate`, or
 * the `setDelegate:` message in Objective-C) on the site's line names the receiver's static type (`receivedBy`) and
 * the type that declares the property (its USR). Resolves receivers the syntax cannot type (`$0`, a local returned by a
 * call, an instance variable declared in another file).
 */
export function indexWiring(sym: SymbolTable, occs: IOcc[], line: number, prop: string, fromCol: number, objcOwner: Map<string, string>): { receiver?: Resolution; declarer?: Resolution } | undefined {
  const setter = `set${prop[0]!.toUpperCase()}${prop.slice(1)}:`;
  const o = occs.find((x) => x.line === line && x.col >= fromCol && !has(x.roles, ROLE.implicit) && ((x.kind === "instanceProperty" && x.name === prop) || (x.kind === "instanceMethod" && x.name === setter)));
  if (!o) return undefined;
  const rel = o.rels.find((r) => has(r.roles, ROLE.receivedBy));
  const receiver = rel ? sym.nodeForUsr(rel.usr, swiftNameOf(rel.name), rel.kind) : undefined;
  let declarer: Resolution | undefined;
  const own = sym.nodeOfUsr(o.usr);
  const owner = own ? sym.memberById.get(own)?.owner ?? objcOwner.get(own) : undefined;
  if (owner) declarer = { id: owner, external: false, confidence: 1, via: "index" };
  else {
    const m = OBJC_PROP_USR.exec(o.usr);
    if (m) declarer = sym.nodeForUsr(`c:objc(${m[1]})${m[2]}`, swiftNameOf(m[2]!), m[1] === "pl" ? "protocol" : "class");
  }
  return { ...(receiver ? { receiver } : {}), ...(declarer ? { declarer } : {}) };
}

export const delegateWiring: Classifier<IosFacts> = {
  id: "ios.delegate.wiring",
  after: ["swift.syntax.decls", "ios.rule.framework-supertypes", "swift.index.relations", "swift.syntax.supertypes", "objc.text.decls"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const node = (r: Resolution) => (r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id);
    const objcOwner = new Map<string, string>();
    for (const m of sym.objcMembers) if (m.owner) objcOwner.set(m.id, m.owner);
    const ix = (file: string, line: number, prop: string, col: number) => {
      const occs = facts.index?.byFile.get(file) ?? facts.index?.objcByFile.get(file);
      return occs ? indexWiring(sym, occs, line, prop, col, objcOwner) : undefined;
    };
    // a type made its own delegate (`self.delegate = self` in a UITextField subclass): the object is the type itself, and
    // what calls it back is the class that declares the property, its nearest superclass that does (an SDK class
    // declares it if no project superclass does)
    const declaringSuper = (id: string, prop: string): Resolution | undefined => {
      const declares = (t: string) => !!sym.typeById.get(t)?.members.some((m) => m.name === prop) || sym.objcMembers.some((m) => m.owner === t && m.name === prop);
      if (declares(id)) return undefined; // its own property: nothing else calls it back through it
      let cur = id;
      for (let i = 0; i < 8; i++) {
        const sup = ctx.edges("lang.inherits", { from: cur }).map((f) => (f.fact as { object: string }).object)[0];
        if (!sup) return undefined;
        const t = sym.typeById.get(sup);
        if (!t) return ctx.nodes.get(sup)?.kind === "external" ? { id: sup, external: true, confidence: 0.9, via: "syntax" } : undefined;
        if (declares(sup)) return { id: sup, external: false, confidence: 0.9, via: "syntax" };
        cur = sup;
      }
      return undefined;
    };
    // the object whose delegate `del` becomes, when the syntax gave none or gave `del` itself
    const viaIndex = (del: string, file: string, line: number, prop: string, col: number, selfObject: boolean): Resolution | undefined => {
      const r = ix(file, line, prop, col);
      if (r?.receiver && r.receiver.id !== del) return r.receiver;
      // no receiver recorded (a Swift property of a Swift type), or the receiver is `del` itself: the declaring class
      if (r?.declarer && r.declarer.id !== del) return r.declarer;
      // without index data for the file, the supertypes: an indexed file that records no such property names none
      const indexed = !!(facts.index?.byFile.get(file)?.length || facts.index?.objcByFile.get(file)?.length);
      if (r?.receiver?.id === del || (selfObject && !indexed)) return declaringSuper(del, prop);
      return undefined;
    };
    // 1. Swift assignments `x.delegate = y`
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if (!s.callee.startsWith("=") || !WIRING.test(s.callee.slice(1))) continue;
      const prop = s.callee.slice(1);
      const a = s.args[0];
      if (!a) continue;
      const owner = ownerTypeOf(facts, file, s.d);
      if (!owner) continue;
      // the delegate: self, a local / property, or a construction
      let del: string | undefined;
      const text = a.text.trim();
      if (text === "self" || a.ident === "self") del = owner.id;
      else if (a.ctors?.length) { const r = sym.resolveName(a.ctors[0]!, undefined, file, s.d); if (r && !r.external) del = r.id; }
      else if (a.ident) del = typeOfIdent(facts, file, s.d, a.ident, s.l)?.id;
      if (!del) continue;
      // whose delegate it is: the receiver expression, or the owner itself (`delegate = other`)
      let recv = s.base && s.base !== "self" ? exprType(ctx, file, s.d, s.base, s.l) : { id: owner.id, external: false, confidence: 1, via: "syntax" as const };
      // `delegate = self` on a local of that name is no wiring of `self`; a value typed only by a protocol (`vc.delegate = delegate`)
      // names no type that is called back
      if ((!recv || recv.id === del) && !(!s.base && localBinding(f, s.d, prop, s.l)) && sym.typeById.get(del)?.declKind !== "protocol") recv = viaIndex(del, file, s.l, prop, s.c, recv?.id === del && s.base === "self");
      if (!recv || recv.id === del) continue;
      ctx.edge(del, "ios.uikit.delegate-wired", node(recv), recv.external ? 0.88 : 0.9, [ev(file, s, `${s.base ? `${s.base}.` : ""}${prop} = ${text}`, ctx.nodes.get(del)?.name)],
        { basis: "fact", attrs: { property: prop, ...(del !== owner.id ? { setter: owner.id } : {}) } });
    }
    // 2. Objective-C `self.tableView.delegate = self;` / `[x setDelegate:self]`
    const objcClass = new Map<string, string>();
    for (const t of sym.types) if (t.language === "objc" && t.declKind === "class" && !objcClass.has(t.name)) objcClass.set(t.name, t.id);
    for (const s of facts.objcDelegates ?? []) {
      const del = objcClass.get(s.owner);
      if (!del) continue;
      const proj = s.objectType ? objcClass.get(s.objectType) : undefined;
      let recv: string | undefined;
      if (proj) recv = proj;
      else if (s.objectType && !/^(id|NSObject)$/.test(s.objectType)) recv = ensureExternal(ctx.nodes, sym, sym.externalId(s.objectType)); // an SDK or package class
      if (!recv || recv === del) { const r = viaIndex(del, s.file, s.line, s.property, 0, s.object === "self"); recv = r ? node(r) : undefined; }
      if (!recv || recv === del) continue;
      ctx.edge(del, "ios.uikit.delegate-wired", recv, 0.85, [ev(s.file, s.line, `${s.object}.${s.property} = self`, s.owner)], { basis: "fact", attrs: { property: s.property, language: "objc" } });
    }
    // 3. delegate properties: `weak var delegate: ComposerDelegate?`
    for (const t of sym.types) {
      if (t.declKind === "protocol") continue;
      for (const m of t.members) {
        if (m.kind !== "var" || !WIRING.test(m.name) || !m.decl.t) continue;
        const r = sym.resolveTypeText(m.decl.t, m.file, m.decl.i);
        if (!r) continue;
        const isProto = r.external ? externalType(r.id.split("/").pop()!)?.kind === "protocol" : sym.typeById.get(r.id)?.declKind === "protocol";
        if (!isProto || r.id === t.id) continue;
        ctx.edge(t.id, "ios.uikit.declares-delegate", node(r), 0.9, [ev(m.file, m.decl.l, `${m.name}: ${m.decl.t}`)], { basis: "fact", attrs: { property: m.name } });
      }
    }
  },
};

const KEYCHAIN = new Set(["KeychainSwift", "Keychain", "SecItemAdd", "SecItemCopyMatching", "SecItemUpdate", "SecItemDelete", "KeychainWrapper", "Valet", "SAMKeychain", "SSKeychain", "UICKeyChainStore", "KeychainItemWrapper"]);
const WRITE = /^(set|setValue|setObject|setBool|setInteger|setDouble|setFloat|setURL|removeObject|removePersistentDomain|save|insert|delete|write|createFile|createDirectory|removeItem|moveItem|copyItem|replaceItemAt|SecItemAdd|SecItemUpdate|SecItemDelete|add|update|execute|synchronize)$/;
const READ = /^(object|string|bool|integer|double|float|url|data|array|dictionary|stringArray|value|fetch|fetchCount|count|contentsOfDirectory|contents|fileExists|attributesOfItem|SecItemCopyMatching|get|read|objects|existingObject|enumerator|urls)$/;

/** Class names of data libraries distinctive enough to recognise when the library is vendored as project code. */
const VENDORED = /^(FMDatabase(Queue|Pool)?|AFHTTPSessionManager|AFURLSessionManager|AFHTTPRequestOperationManager|RLMRealm|YapDatabase(Connection)?|SAMKeychain|SSKeychain|UICKeyChainStore|KeychainItemWrapper|KeychainSwift|KeychainWrapper|MoyaProvider|ApolloClient|DatabaseQueue|DatabasePool)$/;

export const ioFacilities: Classifier<IosFacts> = {
  id: "ios.io.facilities",
  after: ["swift.index.references", "objc.index.references", "swift.syntax.references", "swift.syntax.decls", "swift.dynamic-references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // code outside any project type (top-level Swift, an Objective-C category on a class the project does not declare) is its file
    // (a computed property of an extension on an SDK type, `extension URL { static var logsDirectory … }`, has no project
    // owner either, and the relationship's domain has no property: its file is the source, PG-104)
    const ownerOf = (id: string): string | undefined => { const m = sym.memberById.get(id); const k = ctx.nodes.get(id)?.kind; return m ? m.owner ?? (k === "function" ? id : k === "property" && m.file ? ids.file(m.file) : undefined) : sym.isProjectType(id) || id.startsWith("file:") ? id : undefined; };
    const facility = (name: string): [string, string] | undefined =>
      DATA_API.api.has(name) ? ["ios.io.network", "network"] : DATA_API.database.has(name) ? ["ios.io.database", "database"] : KEYCHAIN.has(name) ? ["ios.io.keychain", "keychain"] : DATA_API.keyValue.has(name) ? ["ios.io.key-value", "key-value"] : DATA_API.file.has(name) ? ["ios.io.file", "file"] : undefined;
    // calls each source makes (for read / write), by method name
    const called = new Map<string, Set<string>>();
    for (const [file, f] of facts.files) for (const r of f.refs) {
      if (r.k !== "mcall" && r.k !== "call" && r.k !== "static") continue;
      const o = ownerTypeOf(facts, file, r.d)?.id;
      if (o) (called.get(o) ?? called.set(o, new Set()).get(o)!).add(r.n);
    }
    // Objective-C: selectors sent to SDK classes, from the index
    for (const [o, names] of objcSelectorsByOwner(facts)) { const set = called.get(o) ?? called.set(o, new Set()).get(o)!; for (const n of names) set.add(n); }
    const access = (src: string) => {
      const names = [...(called.get(src) ?? [])];
      const w = names.some((n) => WRITE.test(n)), rd = names.some((n) => READ.test(n));
      return w && rd ? "read-write" : w ? "write" : rd ? "read" : undefined;
    };
    const seen = new Map<string, Finding>();
    for (const type of ["lang.references", "lang.calls", "lang.instantiates", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const { subject, object } = f.fact as { subject: string; object: string };
      const n = ctx.nodes.get(object);
      if (n?.kind !== "external") continue;
      const fac = facility(n.name);
      const src = ownerOf(subject);
      if (!fac || !src) continue;
      const key = `${src}|${fac[0]}|${object}`;
      if (!seen.has(key)) seen.set(key, f);
    }
    // a vendored data library is project code: its distinctive class names still mean I/O for the code that uses them
    for (const type of ["lang.references", "lang.calls", "lang.instantiates", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const { subject, object } = f.fact as { subject: string; object: string };
      const owner = sym.memberById.get(object)?.owner ?? object;
      const t = sym.typeById.get(owner);
      if (!t || !VENDORED.test(t.name)) continue;
      const fac = facility(t.name);
      const src = ownerOf(subject);
      if (!fac || !src || src === owner) continue;
      const key = `${src}|${fac[0]}|${owner}`;
      if (!seen.has(key)) seen.set(key, f);
    }
    for (const [key, f] of seen) {
      const [src, type, target] = key.split("|") as [string, string, string];
      const fac = type.slice("ios.io.".length);
      const acc = fac === "network" ? undefined : access(src);
      const e = ctx.claimsOf(f.key).flatMap((c) => c.evidence).find((x) => x.file);
      ctx.edge(src, type, target, 0.9, [ev(e?.file, e?.line, `uses ${ctx.nodes.get(target)?.name}`, ctx.nodes.get(target)?.name)], { basis: "fact", derivedFrom: [f.key], attrs: { facility: fac, ...(acc ? { access: acc } : {}) } });
    }
    // Objective-C messages to an instance of an SDK data class (`[_fileManager removeItemAtPath:]`, `[defaults setObject:…]`)
    const recvSeen = new Set<string>();
    for (const c of objcReceiverCalls(facts)) {
      const fac = facility(c.cls);
      if (!fac || seen.has(`${c.owner}|${fac[0]}|${sym.externalId(c.cls, externalType(c.cls)?.module)}`)) continue;
      const target = ensureExternal(ctx.nodes, sym, sym.externalId(c.cls, externalType(c.cls)?.module, "class"));
      const key = `${c.owner}|${fac[0]}|${target}`;
      if (recvSeen.has(key) || !ctx.nodes.has(c.owner)) continue;
      recvSeen.add(key);
      const acc = fac[1] === "network" ? undefined : access(c.owner);
      ctx.edge(c.owner, fac[0], target, 0.9, [ev(c.file, c.line, `message to ${c.cls}`, c.selector)], { basis: "fact", attrs: { facility: fac[1], ...(acc ? { access: acc } : {}) } });
    }
    // property wrappers: @AppStorage (key-value), @FetchRequest / @Query (database reads)
    for (const m of sym.members) {
      if (m.kind !== "var" || !m.owner) continue;
      for (const w of wrappersOf(m.decl)) {
        const hit = w === "AppStorage" ? (["ios.io.key-value", "key-value", "read-write"] as const) : w === "FetchRequest" || w === "SectionedFetchRequest" || w === "Query" ? (["ios.io.database", "database", "read"] as const) : undefined;
        if (!hit) continue;
        const r = sym.resolveTypeText(w, m.file, m.decl.i);
        if (!r?.external) continue; // a project wrapper of that name is not the SDK's
        ctx.edge(m.owner, hit[0], ensureExternal(ctx.nodes, sym, r.id), 0.92, [ev(m.file, m.decl.l, `@${w}`, m.name)], { basis: "fact", attrs: { facility: hit[1], access: hit[2] } });
      }
    }
  },
};
