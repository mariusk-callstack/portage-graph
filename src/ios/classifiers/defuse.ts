// Def-use value flow over the value chains the SwiftSyntax extractor records (`ch` on bindings and flows, closures
// with their receiver chains and returned values, function values handed to initializers). It answers "which project
// types can this value be" for values that pass through:
//   - closure parameters: `signal.observeValues { vc in nav.push(vc) }`, `.map { $0 as UIViewController }` — the
//     parameter of a closure handed to an element operator is an element of the receiver;
//   - element operators: `.map(f)` / `.map { … }` give what f returns, `.skipNil()` / `.observeForUI()` / `.filter`
//     hand elements on, `Signal.merge(a, b)` is the union;
//   - properties, through protocols to the types adopting them (`viewModel.outputs.x`, assigned in the adopter's init);
//   - functions: declared return types, then their returned values, including unapplied functions
//     (`X.viewController(for:)`, `UINavigationController.init(rootViewController:)`, which wraps its input) and an
//     initializer's function-typed parameter, followed to the function values its constructions pass;
//   - ternaries, `??`, if / switch expressions (alternatives), casts, and `|>` configuration pipes.
// Leaves the chains do not describe (a binding written as a plain construction) go back to `leaf` (valueflow.ts).
import type { IosFacts } from "../extract.js";
import { parseTypeText, type MemberSym, type TypeSym } from "../symbols.js";
import type { SArg, SClosure, SFArg, SFile, SStep } from "../syntax/types.js";
import { findMember, localBinding, ownerTypeOf } from "./language.js";

export interface Val { ids: Map<string, number>; /** external types the value can be (UIAlertController, …) */ ext: Set<string>; /** the value's project type, for member lookups */ t?: TypeSym }
export type Leaf = (file: string, d: number, arg: SArg, line: number) => Map<string, number>;

const WRAPPER = /(NavigationController|HostingController)$/;
const MAX_DEPTH = 14;
/** Operators that hand on the elements of what they are called on (ReactiveSwift, Combine, RxSwift, collections). */
const PASS = new Set(["observeForUI", "observeForControllerAction", "observe", "receive", "subscribe", "skipNil", "ignoreNil", "skipRepeats", "filter",
  "take", "takeWhen", "takeUntil", "takeFirst", "takeLast", "skip", "skipWhile", "skipUntil", "skipFirst", "delay", "debounce", "throttle", "ksr_debounce",
  "ksr_delay", "ksr_throttle", "compact", "compacted", "uniqueValues", "removeDuplicates", "distinctUntilChanged", "dropFirst", "drop", "prefix", "first",
  "last", "share", "replayLazily", "values", "sorted", "reversed", "shuffled", "wrapInOptional", "demoteErrors", "promoteError", "on", "handleEvents",
  "eraseToAnyPublisher", "asObservable", "asSignal", "asDriver", "logEvents", "retry", "replaceError", "assertNoErrors", "skipErrors"]);
const PASS_PROPS = new Set(["signal", "producer", "value", "wrappedValue", "projectedValue", "publisher"]);
const MAP = new Set(["map", "compactMap", "flatMap", "switchMap", "flatMapLatest", "concatMap", "mergeMap"]);
/** Calls whose closure parameter is an element of the receiver. */
const ELEMENT_CALLS = new Set([".observeValues", ".observe", ".sink", ".map", ".compactMap", ".flatMap", ".switchMap", ".flatMapLatest", ".concatMap",
  ".filter", ".forEach", ".startWithValues", ".on", ".subscribe", ".drive", ".bind", ".first", ".contains", ".onNext", ".observeNext", ".then"]);

const empty = (): Val => ({ ids: new Map(), ext: new Set() });
function union(into: Val, v: Val, k = 1) {
  for (const [id, c] of v.ids) into.ids.set(id, Math.max(into.ids.get(id) ?? 0, c * k));
  for (const x of v.ext) into.ext.add(x);
  if (!into.t && v.t) into.t = v.t;
  return into;
}

interface Cx { facts: IosFacts; accept: (id: string) => boolean; leaf: Leaf; memo: Map<string, Val>; budget: number }

const conformerCache = new WeakMap<IosFacts, Map<string, TypeSym[]>>();
/** Concrete project types adopting a project protocol (directly, through refining protocols, or by extension). */
function conformers(facts: IosFacts, proto: TypeSym): TypeSym[] {
  let m = conformerCache.get(facts);
  if (!m) {
    const direct = new Map<string, TypeSym[]>();
    for (const t of facts.sym.types) for (const s of t.inherits) {
      const r = facts.sym.resolveTypeText(s.text, s.file, s.decl ?? -1);
      if (r && !r.external && r.id !== t.id && facts.sym.typeById.get(r.id)?.declKind === "protocol") (direct.get(r.id) ?? direct.set(r.id, []).get(r.id)!).push(t);
    }
    m = new Map();
    for (const id of direct.keys()) {
      const out = new Set<TypeSym>(), seen = new Set<string>([id]), todo = [id];
      while (todo.length) for (const t of direct.get(todo.pop()!) ?? []) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        if (t.declKind === "protocol") todo.push(t.id); else out.add(t);
      }
      m.set(id, [...out]);
    }
    conformerCache.set(facts, m);
  }
  return m.get(proto.id) ?? [];
}

const fargCache = new WeakMap<IosFacts, Map<string, { file: string; x: SFArg }[]>>();
function fargsNamed(facts: IosFacts, name: string): { file: string; x: SFArg }[] {
  let m = fargCache.get(facts);
  if (!m) {
    m = new Map();
    for (const [file, f] of facts.files) for (const x of f.fargs ?? []) { const k = x.n.split(".").pop()!; (m.get(k) ?? m.set(k, []).get(k)!).push({ file, x }); }
    fargCache.set(facts, m);
  }
  return m.get(name) ?? [];
}

function resolve(cx: Cx, text: string | undefined, file: string, d: number): { id: string; t?: TypeSym; name: string } | undefined {
  const p = text ? parseTypeText(text.replace(/[?!]$/, "")) : undefined;
  if (!p) return undefined;
  const r = cx.facts.sym.resolveName(p.base, p.qualifier, file, d);
  if (!r) return undefined;
  return { id: r.id, ...(r.external ? {} : { t: cx.facts.sym.typeById.get(r.id) }), name: p.base };
}

/** The innermost closure of `d` around `line` that has a parameter `name`. */
export function closureWithParam(f: SFile, d: number, name: string, line: number): { c: SClosure; i: number } | undefined {
  let best: { c: SClosure; i: number } | undefined;
  (f.clos ?? []).forEach((c, i) => { if (c.d === d && c.l <= line && line <= c.el && c.ps?.includes(name) && (!best || c.l >= best.c.l)) best = { c, i }; });
  return best;
}

class Eval {
  constructor(private cx: Cx) {}
  private get f() { return this.cx.facts; }

  chain(file: string, d: number, ch: SStep[] | undefined, line: number, depth: number): Val {
    if (!ch?.length || depth > MAX_DEPTH || --this.cx.budget < 0) return empty();
    const key = `${file}#${d}#${line}#${JSON.stringify(ch)}`;
    const hit = this.cx.memo.get(key);
    if (hit) return hit;
    this.cx.memo.set(key, empty()); // a cycle gives nothing
    let v = this.root(file, d, ch[0]!, line, depth);
    for (let i = 1; i < ch.length; i++) v = this.apply(file, d, v, ch[i]!, line, depth);
    this.cx.memo.set(key, v);
    return v;
  }

  /** Values of a closure's parameter: elements of the receiver of the element operator it is handed to. */
  param(file: string, c: SClosure, i: number, depth: number): Val {
    if (!c.on || !c.call || !ELEMENT_CALLS.has(c.call) || (c.ps?.length ?? 0) > 1) return empty();
    const key = `${file}#clo${i}`;
    const hit = this.cx.memo.get(key);
    if (hit) return hit;
    this.cx.memo.set(key, empty());
    const v = this.chain(file, c.d, c.on, c.l, depth + 1);
    this.cx.memo.set(key, v);
    return v;
  }

  private decay(v: Val, k = 0.97): Val { const o = empty(); return union(o, v, k); }

  private root(file: string, d: number, s: SStep, line: number, depth: number): Val {
    const f = this.f.files.get(file)!;
    switch (s.k) {
      case "self": { const o = ownerTypeOf(this.f, file, d); return { ...empty(), ...(o ? { t: o } : {}) }; }
      case "type": { const r = resolve(this.cx, s.n, file, d); return { ...empty(), ...(r?.t ? { t: r.t } : {}) }; }
      case "id": return this.ident(file, d, s.n!, line, depth);
      case "ctor": return this.ctor(file, d, s, line, depth);
      case "call": {
        const owner = ownerTypeOf(this.f, file, d);
        let m = owner ? findMember(this.f, owner, s.n!, undefined, ["func"]) : undefined;
        if (!m) {
          // a free function: the one visible, else the one in this file (two files may each have a private one)
          const fs = [...this.f.sym.ctx(file, d).visible].flatMap((mod) => this.f.sym.topLevelFunc(mod, s.n!));
          const here = fs.filter((x) => x.file === file);
          m = fs.length === 1 ? fs[0] : here.length === 1 ? here[0] : undefined;
        }
        return m ? this.returns(m, owner, depth) : empty();
      }
      case "run": { const c = s.cl !== undefined ? f.clos?.[s.cl] : undefined; return c ? this.rets(file, c, depth) : empty(); }
      case "alt": { const o = empty(); for (const a of s.a ?? []) union(o, this.chain(file, d, a, line, depth + 1)); return o; }
      default: return empty();
    }
  }

  private ident(file: string, d: number, name: string, line: number, depth: number): Val {
    const f = this.f.files.get(file)!;
    const b = localBinding(f, d, name, line);
    const c = closureWithParam(f, d, name, line);
    if (c && (!b || b.l < c.c.l)) return this.decay(this.param(file, c.c, c.i, depth));
    if (b) {
      const o = empty();
      if (b.ch) union(o, this.chain(file, d, b.ch, b.l, depth + 1), 0.98);
      // the plain description, assignments after the binding (and their chains)
      union(o, { ids: this.cx.leaf(file, d, { text: name, ident: name }, line), ext: new Set() });
      for (const x of f.flows ?? []) if (x.d === d && x.k !== "ret" && x.n === name && x.ch && x.l >= b.l && x.l <= line) union(o, this.chain(file, d, x.ch, x.l, depth + 1), 0.97);
      for (const n of [b.ctor, b.cast, b.t, b.callBase]) if (n === "UIAlertController") o.ext.add(n);
      if (!o.t) { const r = resolve(this.cx, b.cast ?? b.t ?? b.ctor, file, d); if (r?.t) o.t = r.t; }
      return o;
    }
    const decl = d >= 0 ? f.decls[d] : undefined;
    const p = decl?.params?.find((x) => x.n === name);
    if (p) { const r = resolve(this.cx, p.t, file, d); const o = empty(); if (r?.t) { o.t = r.t; if (this.cx.accept(r.id) && !WRAPPER.test(r.name)) o.ids.set(r.id, 1); } if (r?.name === "UIAlertController") o.ext.add(r.name); return o; }
    const owner = ownerTypeOf(this.f, file, d);
    return owner ? this.member(owner, name, depth) : empty();
  }

  /** A property's values: its declared type, its initializer, what is assigned to it in its type (or the types adopting a protocol). */
  private member(owner: TypeSym, name: string, depth: number): Val {
    const key = `m:${owner.id}#${name}`;
    const hit = this.cx.memo.get(key);
    if (hit) return hit;
    this.cx.memo.set(key, empty());
    const o = empty();
    const types = owner.declKind === "protocol" ? [owner, ...conformers(this.f, owner).slice(0, 9)] : [owner];
    if (owner.declKind === "protocol" && conformers(this.f, owner).length > 8) { this.cx.memo.set(key, o); return o; }
    for (const T of types) {
      const m = findMember(this.f, T, name, undefined, ["var"]);
      if (!m) continue;
      const r = resolve(this.cx, m.decl.t, m.file, m.decl.i) ?? (m.decl.init?.k === "construct" ? resolve(this.cx, m.decl.init.q ? `${m.decl.init.q}.${m.decl.init.n}` : m.decl.init.n, m.file, m.decl.i) : undefined);
      if (r?.t) { if (!o.t || T === owner) o.t = r.t; if (this.cx.accept(r.id) && !WRAPPER.test(r.name)) o.ids.set(r.id, 1); }
      if (r?.name === "UIAlertController") o.ext.add(r.name);
      if (m.decl.computed) union(o, this.returns(m, T, depth));
      const files = new Set([T.file, ...T.members.map((x) => x.file), ...T.parts.map((x) => x.file)]);
      for (const g of files) for (const x of this.f.files.get(g)?.flows ?? []) {
        if (x.k !== "set" || x.n !== name || ownerTypeOf(this.f, g, x.d)?.id !== T.id) continue;
        if (x.ch) union(o, this.chain(g, x.d, x.ch, x.l, depth + 1), 0.97);
        else union(o, { ids: this.cx.leaf(g, x.d, x.v, x.l), ext: new Set() }, 0.97);
      }
    }
    this.cx.memo.set(key, o);
    return o;
  }

  /** What a function returns: its declared type, else the values its return statements give. */
  returns(m: MemberSym, selfT: TypeSym | undefined, depth: number): Val {
    const key = `r:${m.id}`;
    const hit = this.cx.memo.get(key);
    if (hit) return hit;
    this.cx.memo.set(key, empty());
    const o = empty();
    const ret = m.decl.ret ?? (m.decl.k === "var" ? m.decl.t : undefined);
    const owner = m.owner ? this.f.sym.typeById.get(m.owner) : selfT;
    if (ret && /^Self\b/.test(ret) && owner) { o.t = owner; if (this.cx.accept(owner.id)) o.ids.set(owner.id, 1); }
    const r = ret ? resolve(this.cx, ret, m.file, m.decl.i) : undefined;
    if (r?.t) { o.t = r.t; if (this.cx.accept(r.id) && !WRAPPER.test(r.name)) o.ids.set(r.id, 1); }
    if (r?.name === "UIAlertController") o.ext.add(r.name);
    if (!o.ids.size && !o.ext.size) for (const x of this.f.files.get(m.file)?.flows ?? []) {
      if (x.k !== "ret" || x.d !== m.decl.i) continue;
      if (x.ch) union(o, this.chain(m.file, x.d, x.ch, x.l, depth + 1), 0.97);
      else union(o, { ids: this.cx.leaf(m.file, x.d, x.v, x.l), ext: new Set() }, 0.97);
    }
    this.cx.memo.set(key, o);
    return o;
  }

  private rets(file: string, c: SClosure, depth: number): Val {
    const o = empty();
    for (const r of c.rets ?? []) union(o, this.chain(file, c.d, r, c.el, depth + 1), 0.98);
    return o;
  }

  private ctor(file: string, d: number, s: SStep, line: number, depth: number): Val {
    const r = resolve(this.cx, s.n, file, d);
    const o = empty();
    if (!r) return o;
    if (r.t) o.t = r.t;
    if (WRAPPER.test(r.name)) {
      // a navigation / hosting controller shows the controller or view it wraps
      const i = s.lb ? s.lb.findIndex((x) => x === "rootViewController" || x === "rootView") : 0;
      const inner = this.chain(file, d, s.a?.[i < 0 ? 0 : i], line, depth + 1);
      union(o, inner, 0.95);
      if (!o.ids.size && r.t && this.cx.accept(r.id)) o.ids.set(r.id, 0.9);
      return o;
    }
    if (r.t && this.cx.accept(r.id)) o.ids.set(r.id, 1);
    if (!r.t && r.name === "UIAlertController") o.ext.add(r.name);
    return o;
  }

  private apply(file: string, d: number, v: Val, s: SStep, line: number, depth: number): Val {
    switch (s.k) {
      case "prop":
        if (v.t) return this.decay(this.member(v.t, s.n!, depth));
        return PASS_PROPS.has(s.n!) ? { ids: v.ids, ext: v.ext } : empty();
      case "cast": {
        const r = resolve(this.cx, s.t, file, d);
        if (r?.t) { const o = empty(); o.t = r.t; if (this.cx.accept(r.id) && !WRAPPER.test(r.name)) o.ids.set(r.id, 1); else if (!this.cx.accept(r.id)) return o; else union(o, v); return o; }
        const o = { ids: v.ids, ext: new Set(v.ext) };
        if (r?.name === "UIAlertController") o.ext.add(r.name);
        return o; // an upcast (`as UIViewController`) keeps what the value is
      }
      case "call": {
        const n = s.n!;
        if (MAP.has(n)) {
          const fn: SStep[] | undefined = s.cl !== undefined ? [{ k: "clo", cl: s.cl }] : s.a?.[0];
          return fn?.length ? this.decay(this.fn(file, d, fn, v, line, depth)) : empty();
        }
        if (n === "merge") { const o = v.t ? empty() : { ids: new Map(v.ids), ext: new Set(v.ext) }; for (const a of s.a ?? []) union(o, this.chain(file, d, a, line, depth + 1), 0.97); return o; }
        if (v.t) {
          const m = findMember(this.f, v.t, n, s.lb ? s.lb.map((x) => `${x}:`).join("") : undefined, ["func"]) ?? findMember(this.f, v.t, n, undefined, ["func"]);
          if (m) return this.decay(this.returns(m, v.t, depth));
        }
        return PASS.has(n) ? { ids: v.ids, ext: v.ext } : empty();
      }
      default: return empty();
    }
  }

  /** What a function value returns when applied to elements `input`. */
  private fn(file: string, d: number, fn: SStep[], input: Val, line: number, depth: number): Val {
    const f = this.f.files.get(file)!;
    if (!fn.length) return empty(); // an argument the extractor recorded no chain for (held-out run: Habitica crashed here)
    const last = fn[fn.length - 1]!;
    if (fn.length === 1 && last.k === "clo") { const c = last.cl !== undefined ? f.clos?.[last.cl] : undefined; return c ? this.rets(file, c, depth) : empty(); }
    if (last.k === "fnref" || (last.k === "prop" && fn.length === 2 && fn[0]!.k === "type")) {
      const base = fn.slice(0, -1);
      if (!base.length || (base.length === 1 && base[0]!.k === "self")) return this.root(file, d, { k: "call", n: last.n! }, line, depth);
      const bv = base.length === 1 && base[0]!.k === "type" ? undefined : this.chain(file, d, base, line, depth + 1);
      const r = base.length === 1 && base[0]!.k === "type" ? resolve(this.cx, base[0]!.n, file, d) : undefined;
      if (r && last.n === "init") {
        if (WRAPPER.test(r.name)) return { ids: input.ids, ext: input.ext }; // `UINavigationController.init(rootViewController:)` wraps its input
        const o = empty(); if (r.t) { o.t = r.t; if (this.cx.accept(r.id)) o.ids.set(r.id, 1); } return o;
      }
      const t = r?.t ?? bv?.t;
      const m = t ? findMember(this.f, t, last.n!, undefined, ["func"]) : undefined;
      return m ? this.returns(m, t, depth) : empty();
    }
    if (fn.length === 1 && last.k === "id") {
      const name = last.n!;
      const b = localBinding(f, d, name, line);
      if (b?.ch) return this.fn(file, d, b.ch, input, b.l, depth + 1);
      if (b) return empty();
      const decl = d >= 0 ? f.decls[d] : undefined;
      const pi = decl?.params?.findIndex((x) => x.n === name) ?? -1;
      if (decl && pi >= 0) {
        // an initializer's function parameter: the function values its constructions pass for it
        if (decl.k !== "init") return empty();
        const owner = ownerTypeOf(this.f, file, d);
        if (!owner) return empty();
        const label = decl.params![pi]!.l;
        const o = empty();
        for (const { file: g, x } of fargsNamed(this.f, owner.name)) {
          if (label ? x.lb !== label : x.lb || x.i !== pi) continue;
          const r = resolve(this.cx, x.n, g, x.d);
          if (r?.id !== owner.id) continue;
          union(o, this.fn(g, x.d, x.ch, input, x.l, depth + 1), 0.97);
        }
        return o;
      }
      const owner = ownerTypeOf(this.f, file, d);
      const m = owner ? findMember(this.f, owner, name, undefined, ["func"]) : undefined;
      return m ? this.returns(m, owner, depth) : empty();
    }
    return empty();
  }
}

/**
 * The project types a value can be, from its value chains (see the header). `accept` filters the types reported in
 * `ids` (controllers, views); `ext` collects external types such as UIAlertController.
 */
export function chainValues(facts: IosFacts, accept: (id: string) => boolean, leaf: Leaf) {
  const cx: Cx = { facts, accept, leaf, memo: new Map(), budget: 4000 };
  const ev = new Eval(cx);
  return {
    chain: (file: string, d: number, ch: SStep[], line: number) => ev.chain(file, d, ch, line, 0),
    param: (file: string, c: SClosure, i: number) => ev.param(file, c, i, 0),
    returns: (m: MemberSym) => ev.returns(m, undefined, 0),
  };
}
