// Value flow: which project types an expression can hold when its declared type is too weak (UIViewController, an array).
// Follows locals, assignments, arrays, stored properties and what functions return, back to a construction, a cast or
// a concrete declared type. Parameters are not followed here (presenting helpers handle their callers).
import type { IosFacts } from "../extract.js";
import { parseTypeText, type MemberSym, type TypeSym } from "../symbols.js";
import type { SArg, SBinding } from "../syntax/types.js";
import { chainValues, closureWithParam, type Val } from "./defuse.js";
import { findMember, localBinding, ownerTypeOf, typeOfIdent } from "./language.js";

const WRAPPER = /(NavigationController|HostingController)$/;
const MAX = 6;
/** More possibilities are kept when each is a controller built in the function itself (a menu screen's `switch` assigning
 * one controller per item to a local it then pushes): each is a destination the selection picks (PG-128). */
const MAX_DIRECT = 24;
// the def-use evaluator of the outermost call, shared by the calls it makes back into this function (one memo, one budget)
let active: ReturnType<typeof chainValues> | undefined;
let nest = 0;

export function flowTargets(facts: IosFacts, file: string, d: number, arg: SArg, accept: (id: string) => boolean, line = Infinity, ext?: Set<string>): Map<string, number> {
  if (nest > 6) return new Map();
  const own = !active;
  if (own) active = chainValues(facts, accept, (g, d2, a2, l2) => flowTargets(facts, g, d2, a2, accept, l2));
  nest++;
  try { return flowTargetsIn(facts, file, d, arg, accept, line, ext, active!); } finally { nest--; if (own) active = undefined; }
}

function flowTargetsIn(facts: IosFacts, file: string, d: number, arg: SArg, accept: (id: string) => boolean, line: number, ext: Set<string> | undefined, dv: ReturnType<typeof chainValues>): Map<string, number> {
  const { sym } = facts;
  const out = new Map<string, number>();
  const direct = new Set<string>();
  const seen = new Set<string>();
  const put = (id: string, conf: number) => out.set(id, Math.max(out.get(id) ?? 0, conf));
  const putVal = (v: Val, conf: number) => { for (const [id, c] of v.ids) put(id, conf * c); for (const x of v.ext) ext?.add(x); };
  const named = (name: string | undefined, f: string, at: number) => { const p = name ? parseTypeText(name.replace(/[?!]$/, "")) : undefined; const r = p ? sym.resolveName(p.base, p.qualifier, f, at) : undefined; return r && !r.external ? r.id : undefined; };
  const bindingArg = (b: SBinding): SArg => ({ text: b.ctor ? `${b.ctor}(` : b.call ?? "", ...(b.ctor ? { ctors: [b.ctor] } : {}), ...(b.cast ? { cast: b.cast } : {}), ...(b.call ? { call: b.call } : {}), ...(b.callBase && !b.callBase.startsWith("=") ? { callBase: b.callBase } : {}), ...(b.callBase?.startsWith("=") ? { ident: b.callBase.slice(1) } : {}) });

  const returns = (m: MemberSym, depth: number, conf: number) => {
    const key = `r:${m.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const id = named(m.decl.ret ?? m.decl.t, m.file, m.decl.i);
    if (id && accept(id) && !WRAPPER.test(sym.typeById.get(id)?.name ?? "")) { put(id, conf); return; }
    for (const x of facts.files.get(m.file)?.flows ?? []) if (x.k === "ret" && x.d === m.decl.i) { if (x.ch) putVal(dv.chain(m.file, x.d, x.ch, x.l), conf * 0.97); walk(m.file, m.decl.i, x.v, depth + 1, conf * 0.97, x.l); }
  };
  const property = (owner: TypeSym, name: string, depth: number, conf: number): boolean => {
    const m = findMember(facts, owner, name, undefined, ["var"]);
    if (!m) return false;
    const r = sym.propertyType(m);
    if (r && !r.external && accept(r.id)) { put(r.id, conf); return true; }
    if (seen.has(`p:${m.id}`)) return true;
    seen.add(`p:${m.id}`);
    const el = /^\[\s*([\w.]+)\s*\]/.exec((m.decl.t ?? "").trim())?.[1];
    const elId = named(el, m.file, m.decl.i);
    if (elId && accept(elId)) { put(elId, conf); return true; }
    if (m.decl.computed || (facts.files.get(m.file)?.flows ?? []).some((x) => x.k === "ret" && x.d === m.decl.i)) returns(m, depth, conf);
    if (m.decl.init?.k === "construct") { const id = named(m.decl.init.n, m.file, m.decl.i); if (id && accept(id)) put(id, conf); }
    const files = new Set([owner.file, ...owner.members.map((x) => x.file)]);
    for (const f of files) for (const x of facts.files.get(f)?.flows ?? []) if (x.k !== "ret" && x.n === name && ownerTypeOf(facts, f, x.d)?.id === owner.id) { if (x.ch) putVal(dv.chain(f, x.d, x.ch, x.l), conf * 0.95); walk(f, x.d, x.v, depth + 1, conf * 0.95, x.l); }
    return true;
  };
  const walk = (f: string, at: number, a: SArg, depth: number, conf: number, at_l: number) => {
    if (depth > 5 || out.size > MAX_DIRECT) return;
    const key = `${f}#${at}#${a.text}#${a.ident ?? ""}#${a.call ?? ""}#${a.ident ? at_l : ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    // alternatives (`c ? A() : B()`, `x ?? Y()`): each one
    if (a.ch) { putVal(dv.chain(f, at, a.ch, at_l), conf); return; }
    const castId = named(a.cast, f, at);
    if (castId && accept(castId)) { put(castId, conf); return; }
    const top = a.ctors?.[0];
    if (top && new RegExp(`^(try[?!]? |await )*(\\w+\\.)?${top}\\b`).test(a.text)) {
      const id = named(top, f, at);
      if (WRAPPER.test(top)) {
        // a navigation or hosting controller: what it wraps
        for (const c of a.ctors!.slice(1)) { const x = named(c, f, at); if (x && accept(x)) { put(x, conf * 0.95); return; } }
        const inner = /root(?:View|ViewController):\s*(?:self\.)?([a-z_]\w*)/.exec(a.text)?.[1];
        if (inner) walk(f, at, { text: inner, ident: inner }, depth + 1, conf * 0.95, at_l);
        if (!out.size && id && accept(id)) put(id, conf * 0.9);
        return;
      }
      if (id && accept(id)) { put(id, conf); if (f === file && at === d) direct.add(id); }
      return; // a construction is its own value; never look inside its arguments
    }
    const owner = ownerTypeOf(facts, f, at);
    if (a.call) {
      const base = a.callBase;
      let m: MemberSym | undefined;
      if (base && /^[A-Z]\w*$/.test(base)) { const id = named(base, f, at); const t = id ? sym.typeById.get(id) : undefined; m = t ? findMember(facts, t, a.call, undefined, ["func", "var"]) : undefined; if (m && /^Self\b/.test(m.decl.ret ?? "") && id && accept(id)) { put(id, conf); return; } }
      else if (!base || base === "self" || base === ".") {
        m = owner ? findMember(facts, owner, a.call, undefined, ["func", "var"]) : undefined;
        if (!m) { const fs = [...sym.ctx(f, at).visible].flatMap((mod) => sym.topLevelFunc(mod, a.call!)); if (fs.length === 1) m = fs[0]; }
      } else {
        const id = /^(?:self\.)?([a-z_]\w*)[?!]?$/.exec(base)?.[1];
        const t = id ? typeOfIdent(facts, f, at, id, at_l) : undefined;
        m = t ? findMember(facts, t, a.call, undefined, ["func", "var"]) : undefined;
      }
      if (m) returns(m, depth, conf);
      return;
    }
    if (!a.ident) return;
    const file0 = facts.files.get(f)!;
    // the latest binding of the name before the use (an earlier `vc` in another branch is a different variable), and
    // what is assigned or appended to it in between
    const b = localBinding(file0, at, a.ident, at_l);
    // a closure's parameter (`signal.observeValues { vc in … }`, `$0`): an element of what the closure is handed
    const clo = closureWithParam(file0, at, a.ident, at_l);
    if (clo && (!b || b.l < clo.c.l)) { putVal(dv.param(f, clo.c, clo.i), conf * 0.97); return; }
    const local = !!b;
    if (b?.ch) putVal(dv.chain(f, at, b.ch, b.l), conf * 0.98);
    if (b) {
      const t = named(b.t, f, at);
      if (t && accept(t)) put(t, conf); else walk(f, at, bindingArg(b), depth + 1, conf * 0.98, b.l - 1);
      for (const x of file0.flows ?? []) if (x.d === at && x.k !== "ret" && x.n === a.ident && x.l >= b.l && x.l <= at_l) { if (x.ch) putVal(dv.chain(f, at, x.ch, x.l), conf * 0.97); walk(f, at, x.v, depth + 1, conf * 0.97, x.l); }
    }
    if (local) return;
    const isParam = (at >= 0 ? file0.decls[at] : undefined)?.params?.some((p) => p.n === a.ident);
    if (!isParam && owner) property(owner, a.ident, depth, conf);
  };
  walk(file, d, arg, 0, 0.8, line);
  // too many possibilities is no information, unless every one is built right here
  if (out.size > MAX_DIRECT || (out.size > MAX && [...out.keys()].some((id) => !direct.has(id)))) out.clear();
  return out;
}

