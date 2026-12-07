// What static analysis cannot settle stays visible instead of being guessed. Code that reaches classes, selectors,
// keys, nibs or resources by runtime names is marked (swift.dynamic-reference); a literal name is linked to what it
// names; type names the index cannot explain are marked unresolved, with the reason.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import type { SFile } from "../syntax/types.js";
import { ensureExternal, stringTable, type IosFacts } from "../extract.js";
import { ev } from "./structure.js";
import { findMember, ownerTypeOf, sourceOf, typeOfIdent } from "./language.js";
import { parseSelector } from "./events.js";
import { objcSites, swiftNameOf } from "./objc-index.js";
import { externalType, guessModule, knownExternal } from "../frameworks.js";
import type { TypeSym } from "../symbols.js";
import type { SArg, SSite } from "../syntax/types.js";

type Ctx = ClassifierContext<IosFacts>;

/** Swift `viewDidAppear(_:)` / `load(url:)` as an Objective-C selector (viewDidAppear:, loadWithUrl:). */
function objcSelector(name: string, labels?: string): string {
  const ls = (labels ?? "").split(":").filter((x, i, a) => i < a.length - 1);
  if (!ls.length) return name;
  return ls.map((l, i) => (i === 0 ? (l === "_" ? `${name}:` : `${name}With${l[0]!.toUpperCase()}${l.slice(1)}:`) : `${l === "_" ? "" : l}:`)).join("");
}
/**
 * Method swizzling (method_exchangeImplementations, class_replaceMethod, method_setImplementation), in Objective-C and
 * Swift: the code that swizzles → the method whose implementation it replaces (a project method, or an SDK method by
 * class and selector), with the replacing selector. A class or selector known only at run time is an explicit unknown.
 */
function swizzling(ctx: Ctx, objc: ReturnType<typeof objcSites>) {
  const facts = ctx.facts;
  const { sym } = facts;
  const external = (cls: string, sel: string, classSide: boolean) => {
    const name = `${swiftNameOf(cls)}.${classSide ? "+" : ""}${sel}`;
    const mod = knownExternal(cls)?.module ?? knownExternal(swiftNameOf(cls))?.module ?? guessModule(cls);
    const id = ids.external(mod, name);
    if (!ctx.nodes.has(id)) ctx.nodes.add({ id, kind: "external", name, module: mod, declKind: "func" });
    return id;
  };
  const target = (cls: string | undefined, sel: string, classSide: boolean): string | undefined => {
    if (!cls) return undefined;
    const project = objc.unique(cls);
    if (project) return objc.method(cls, sel, classSide);
    return /^(UI|NS|AV|WK|MK|CA|PH|SK|CL|UN)[A-Z]/.test(cls) || externalType(cls) ? external(cls, sel, classSide) : undefined;
  };
  const emit = (src: string, e: ReturnType<typeof ev>, how: string, original: { cls?: string; sel: string; classSide: boolean } | undefined, replacement?: string) => {
    if (!ctx.nodes.has(src)) return;
    const t = original ? target(original.cls, original.sel, original.classSide) : undefined;
    if (t && ctx.nodes.has(t)) ctx.edge(src, "objc.swizzles", t, 0.9, [e], { attrs: { how, ...(replacement ? { with: replacement } : {}) } });
    else ctx.label(src, "swift.dynamic-reference", 1, [e], { attrs: { kind: "swizzled method", ...(original ? { name: `${original.cls ? `${original.cls}.` : ""}${original.sel}` } : {}), resolved: false } });
  };
  for (const s of facts.objcRuntime) if (s.kind === "swizzle") emit(objc.source(s), ev(s.file, s.line, s.construct, s.original?.sel), s.how!, s.original, s.replacement?.sel);
  // Swift: `let o = class_getInstanceMethod(UIViewController.self, #selector(UIViewController.viewDidAppear(_:)))` … `method_exchangeImplementations(o, s)`
  for (const [file, f] of facts.files) {
    const getters = f.sites.filter((s) => s.callee === ".class_getInstanceMethod" || s.callee === ".class_getClassMethod");
    if (!getters.length) continue;
    const methodOf = (text: string | undefined, d: number, line: number, argIndex = 0): { cls?: string; sel: string; classSide: boolean } | undefined => {
      const t = text?.trim().replace(/!$/, "");
      if (!t) return undefined;
      const b = /^[a-z_]\w*$/i.test(t) ? f.bindings.filter((x) => x.d === d && x.n === t && x.l <= line).at(-1) : undefined;
      // a name bound where no binding is recorded (`if let lhs = class_getClassMethod(…), let rhs = …`): the getters of
      // the same declaration before the call, in order (one per argument), when there are exactly as many
      const before = getters.filter((x) => x.d === d && x.l <= line).sort((p, q) => p.l - q.l || p.c - q.c);
      const byOrder = !b && /^[a-z_]\w*$/i.test(t) && argIndex < before.length && before.length <= 2 ? before[argIndex] : undefined;
      const g = getters.find((x) => x.d === d && (b ? x.l === b.l : t.startsWith("class_get") && x.l === line)) ?? byOrder;
      if (!g) return undefined;
      const sel = parseSelector(g.args[1]?.text ?? "");
      if (!sel) return undefined;
      const clsText = /^([A-Z][\w.]*)\.self$/.exec(g.args[0]?.text.trim() ?? "")?.[1] ?? sel.type;
      const r = clsText ? sym.resolveTypeText(clsText, file, d) : undefined;
      const ty = r && !r.external ? sym.typeById.get(r.id) : undefined;
      const cls = ty?.name ?? clsText?.split(".").pop();
      return { ...(cls ? { cls } : {}), sel: objcSelector(sel.name, sel.labels), classSide: g.callee === ".class_getClassMethod" };
    };
    for (const s of f.sites) {
      if (s.callee !== ".method_exchangeImplementations" && s.callee !== ".method_setImplementation" && s.callee !== ".class_replaceMethod") continue;
      const src = sourceOf(facts, file, s.d);
      const e = ev(file, s, s.callee.slice(1));
      if (s.callee === ".class_replaceMethod") {
        const sel = parseSelector(s.args[1]?.text ?? "");
        const cls = /^([A-Z][\w.]*)\.self$/.exec(s.args[0]?.text.trim() ?? "")?.[1];
        emit(src, e, "replace", sel ? { ...(cls ? { cls } : {}), sel: objcSelector(sel.name, sel.labels), classSide: false } : undefined);
        continue;
      }
      const a = methodOf(s.args[0]?.text, s.d, s.l, 0), b = s.callee === ".method_exchangeImplementations" ? methodOf(s.args[1]?.text, s.d, s.l, 1) : undefined;
      emit(src, e, s.callee === ".method_exchangeImplementations" ? "exchange" : "set", a, b?.sel);
    }
  }
}

/** A Swift call that performs a selector later: the selector argument and the object it is performed on. */
function performSite(s: SSite): { selector: SArg; receiver?: string; label: string } | undefined {
  const a0 = s.args[0];
  const arg = (l: string) => s.args.find((x) => x.label === l);
  switch (s.callee) {
    case ".perform":
      // perform(_:), perform(_:with:), perform(_:with:afterDelay:) — not context.perform { } or a request performer
      if (!a0 || a0.label || a0.closure || !/^(#selector|NSSelectorFromString|Selector)\(/.test(a0.text.trim())) return undefined;
      return { selector: a0, ...(s.base ? { receiver: s.base } : {}), label: "_:" };
    case ".performSelector": {
      const a = arg("onMainThread") ?? arg("inBackground") ?? arg("on");
      return a ? { selector: a, ...(s.base ? { receiver: s.base } : {}), label: `${a.label}:` } : undefined;
    }
    case ".scheduledTimer": case "Timer": case "Thread": {
      const sel = arg("selector"), target = arg("target");
      return sel && target ? { selector: sel, receiver: target.text, label: "target:selector:" } : undefined;
    }
    case ".detachNewThreadSelector": { const t = arg("toTarget"); return a0 && t ? { selector: a0, receiver: t.text, label: "_:toTarget:" } : undefined; }
  }
  return undefined;
}
const KEYWORDS = new Set(["Self", "Any", "AnyObject", "Never", "Type", "Protocol"]);
/** Generic parameters visible in a declaration: its own and its enclosing declarations' (`<T: View, Value>`). */
function genericParams(f: SFile, d: number): Set<string> {
  const out = new Set<string>();
  for (let i = d; i >= 0; i = f.decls[i]?.p ?? -1) {
    const g = f.decls[i]?.gen;
    if (g) for (const m of g.matchAll(/(?:^|[<,])\s*(?:each\s+)?([A-Z]\w*)/g)) out.add(m[1]!);
    if (f.decls[i]!.p === i) break;
  }
  return out;
}
/** A name fixed in the source: a string literal, or `String(describing: X.self)` (the type's name). */
const literal = (text: string | undefined) => (text ? /^"((?:[^"\\]|\\.)*)"$/.exec(text.trim())?.[1] ?? /^String\(describing:\s*([A-Z]\w*)\.self\)$/.exec(text.trim())?.[1] : undefined);

export const dynamicReferences: Classifier<IosFacts> = {
  id: "swift.dynamic-references",
  after: ["swift.syntax.decls", "swift.index.symbols", "swift.index.references", "swift.syntax.references", "ios.resources.contents", "ios.fs.files"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym, resources } = facts;
    const assets = new Map<string, string[]>();
    for (const a of resources.assets) (assets.get(a.name) ?? assets.set(a.name, []).get(a.name)!).push(ids.resource(a.catalog, a.name));
    const keys = new Map<string, string[]>();
    for (const s of resources.strings) { const id = ids.resource(stringTable(s.file), s.key); const l = keys.get(s.key) ?? keys.set(s.key, []).get(s.key)!; if (!l.includes(id)) l.push(id); }
    const nibs = new Map(facts.project.files.filter((f) => f.endsWith(".xib")).map((f) => [f.split("/").pop()!.replace(/\.xib$/, ""), ids.file(f)]));
    const typesByName = (n: string) => sym.types.filter((t) => t.name === n || t.q === n || `${t.module}.${t.q}` === n);

    // selectors the runtime performs later (perform(_:with:afterDelay:), performSelector(onMainThread:…), timers and threads
    // on a target): a call of the method the selector names on the receiver's class. A #selector literal names it exactly;
    // a literal selector string (NSSelectorFromString("x")) is matched by selector. Dispatch stays dynamic: an inference.
    const performed = new Set<string>(); // file:line:literal of selector strings resolved to a method
    for (const [file, f] of facts.files) for (const s of f.sites) {
      const p = performSite(s);
      if (!p) continue;
      const owner = ownerTypeOf(facts, file, s.d);
      const text = p.selector.text.trim();
      const lit = /^(?:NSSelectorFromString|Selector)\(\(?\s*"([\w:]+)"\s*\)?\)$/.exec(text)?.[1];
      const sel = /^#selector/.test(text) ? parseSelector(text) : lit ? { name: lit.split(":")[0]! } : undefined;
      if (!sel) continue;
      const recv = p.receiver?.trim().replace(/^self\./, "");
      let t: TypeSym | undefined;
      if (sel.type) { const r = sym.resolveTypeText(sel.type, file, s.d); t = r && !r.external ? sym.typeById.get(r.id) : undefined; }
      else if (!recv || recv === "self" || recv === "super") t = owner;
      else if (/^[a-z_]\w*$/.test(recv)) t = typeOfIdent(facts, file, s.d, recv, s.l);
      const m = t ? findMember(facts, t, sel.name, sel.labels?.replace(/\s+/g, ""), ["func"]) ?? (sel.labels === undefined ? findMember(facts, t, sel.name, undefined, ["func"]) : undefined) : undefined;
      const src = sourceOf(facts, file, s.d);
      if (!m || !ctx.nodes.has(src) || !ctx.nodes.has(m.id)) continue;
      if (lit) performed.add(`${file}:${s.l}:${lit}`);
      ctx.edge(src, "lang.calls", m.id, 0.9, [ev(file, s, `${s.callee}(${p.label})`, text.slice(0, 80))], { basis: "inference", attrs: { dispatch: "selector" } });
    }
    // Objective-C: performSelector:… on a receiver, NSTimer / NSThread targets
    const objc = objcSites(facts);
    swizzling(ctx, objc);
    for (const s of facts.objcRuntime) {
      if (s.kind !== "perform") continue;
      const src = objc.source(s);
      if (!ctx.nodes.has(src)) continue;
      if (!s.sel) { ctx.label(src, "swift.dynamic-reference", 1, [ev(s.file, s.line, `${s.construct} with a selector known only at run time`, s.name?.text)], { attrs: { kind: "selector by name", ...(s.name?.text ? { name: s.name.text.slice(0, 80) } : {}), resolved: false } }); continue; }
      const m = s.receiverType ? objc.method(s.receiverType, s.sel) : undefined;
      if (m && ctx.nodes.has(m)) ctx.edge(src, "lang.calls", m, 0.9, [ev(s.file, s.line, s.construct, s.sel)], { basis: "inference", attrs: { dispatch: "selector" } });
    }

    for (const [file, f] of facts.files) for (const s of f.sites) {
      const a0 = s.args[0];
      const lbl = a0?.label;
      let kind: string | undefined, name: string | undefined, targets: string[] = [], rel = "lang.loads-resource";
      switch (s.callee) {
        case "NSClassFromString": kind = "class by name"; name = literal(a0?.text); targets = name ? typesByName(name).map((t) => t.id) : []; rel = "lang.references-by-name"; break;
        case "NSSelectorFromString": kind = "selector by name"; name = literal(a0?.text); if (name && performed.has(`${file}:${s.l}:${name}`)) kind = undefined; break;
        case ".perform": case ".responds": {
          // NSObject perform(_:with:afterDelay:on:) / responds(to:) with a selector that is not a #selector literal
          // (context.perform { } and request performers are not selector calls)
          const sel = s.callee === ".responds" ? lbl === "to" : !!a0 && !a0.closure && !a0.label && (s.args.some((x) => ["with", "afterDelay", "on", "onThread", "waitUntilDone"].includes(x.label ?? "")) || /Selector/.test(a0.text));
          if (sel && a0 && !/^#selector/.test(a0.text)) { kind = "selector by name"; name = literal(/NSSelectorFromString\((.*)\)/.exec(a0.text)?.[1]); if (name && performed.has(`${file}:${s.l}:${name}`)) kind = undefined; }
          break;
        }
        case ".value": case ".setValue": { const k = s.args.find((x) => x.label === "forKey" || x.label === "forKeyPath"); if (k) { kind = "key-value coding"; name = literal(k.text); } break; }
        case "Mirror": if (lbl === "reflecting") kind = "reflection"; break;
        case "UINib": case ".loadNibNamed": { const n = s.args.find((x) => x.label === "nibName") ?? (s.callee === ".loadNibNamed" ? a0 : undefined); if (n) { kind = "nib by name"; name = literal(n.text); const t = name ? nibs.get(name) : undefined; targets = t ? [t] : []; } break; }
        case "UIImage": case "UIColor": if (lbl === "named") { kind = "asset by name"; name = literal(a0!.text); targets = name ? assets.get(name) ?? [] : []; } break;
        case "Image": case "Color": if (a0 && (!lbl || lbl === "decorative") && !a0.closure) { kind = "asset by name"; name = literal(a0.text); targets = name ? assets.get(name) ?? [] : []; } break;
        case "NSLocalizedString": if (a0 && !lbl) { kind = "localized key"; name = literal(a0.text); targets = name ? keys.get(name) ?? [] : []; } break;
        case "String": if (lbl === "localized") { kind = "localized key"; name = literal(a0!.text); targets = name ? keys.get(name) ?? [] : []; } break;
      }
      if (!kind) continue;
      const src = sourceOf(facts, file, s.d);
      if (!ctx.nodes.has(src)) continue;
      const resolved = targets.length > 0;
      const e = [ev(file, s, `${s.callee}(${a0?.text ?? ""})`.slice(0, 120))];
      for (const t of targets) ctx.edge(src, rel, t, targets.length > 1 ? 0.8 : 0.95, e, { ...(targets.length > 1 ? { attrs: { ambiguous: "true" } } : {}) });
      // what stays unknown: a computed name, or a literal that names nothing in the workspace
      if (!resolved) ctx.label(src, "swift.dynamic-reference", 1, e, { attrs: { kind, ...(name !== undefined ? { name } : {}), resolved: false } });
    }

    // type names the index cannot explain
    if (!facts.index) return;
    const seen = new Map<string, { reason: string; n: number; file: string; line: number }>();
    const declared = new Set(sym.types.map((t) => t.name));
    for (const [file, f] of facts.files) {
      if (!sym.indexedFiles.has(file) || facts.generatedFiles.has(file)) continue;
      for (const r of f.refs) {
        if (r.pp || !(r.k === "type" || r.k === "construct" || r.k === "static") || !/^[A-Z]/.test(r.n) || r.q && !/^[A-Z]/.test(r.q)) continue;
        if (KEYWORDS.has(r.n) || genericParams(f, r.d).has(r.k === "static" ? r.q! : r.n)) continue;
        if (r.k === "static" && !r.q) continue;
        const v = sym.indexVerdict(file, r.l, r.c);
        // only positive evidence: the compiler resolved the name to a workspace module, yet no workspace file declares it.
        // Index silence ("none") is a gap of the index at that position (patterns, generic clauses), not missing code.
        if (v !== "outside-workspace") continue;
        const name = r.k === "static" ? r.q! : r.n;
        if (declared.has(name)) continue; // a workspace file declares it: a file shared by several targets, indexed under another module
        const cur = seen.get(name) ?? seen.set(name, { reason: "declared in a workspace module outside the workspace files (generated at build time)", n: 0, file, line: r.l }).get(name)!;
        cur.n++;
      }
    }
    for (const [name, x] of seen) {
      const id = ensureExternal(ctx.nodes, sym, sym.externalId(name));
      ctx.label(id, "swift.unresolved", 1, [ev(x.file, x.line, name, x.reason)], { attrs: { reason: x.reason, uses: x.n } });
    }
  },
};
