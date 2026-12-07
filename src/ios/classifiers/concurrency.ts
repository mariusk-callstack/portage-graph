// Swift concurrency, read from declarations and call sites: where code is isolated (a global actor such as
// @MainActor on a type, an extension or a member; an actor type; nonisolated members), which functions are async,
// which awaited calls cross into another isolation domain, and which code starts tasks. Everything is written in the
// source; nothing is inferred from names. Isolation inherited through protocols or superclasses, and the build's
// default actor isolation (Swift 6.2 `-default-isolation MainActor`), are not followed: where the source does not
// say, isolation is unknown and no crossing is claimed.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact } from "../../model/claims.js";
import type { IosFacts } from "../extract.js";
import type { MemberSym, TypeSym } from "../symbols.js";
import type { SDecl } from "../syntax/types.js";
import { sourceOf } from "./language.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;
const attrSet = (d: { attrs?: { n: string }[] } | undefined) => new Set((d?.attrs ?? []).map((a) => a.n.replace(/\(.*$/, "")));

/** Global actors the workspace can name: MainActor and its own @globalActor types. */
export function globalActors(facts: IosFacts): Set<string> {
  const out = new Set(["MainActor"]);
  for (const t of facts.sym.types) if (t.language === "swift" && t.attrs.some((a) => a.n === "globalActor")) out.add(t.name);
  return out;
}
/** The global actor an attribute list names. */
const actorAttr = (attrs: Set<string>, actors: Set<string>) => [...attrs].find((a) => actors.has(a));

/**
 * The declared isolation of a member: its own global-actor attribute or `nonisolated`, else its extension's attribute,
 * else its type's (a global actor, or the actor itself for an actor type). Undefined when the source does not say.
 */
export function isolationOf(facts: IosFacts, m: MemberSym, actors: Set<string>): string | undefined {
  const d = m.decl;
  const own = actorAttr(attrSet(d), actors);
  if (own) return own;
  if ((d.mods ?? []).some((x) => /^nonisolated/.test(x))) return "nonisolated";
  const f = facts.files.get(m.file);
  for (let p = d.p; f && p >= 0; p = f.decls[p]!.p) {
    const pd: SDecl = f.decls[p]!;
    const a = actorAttr(attrSet(pd), actors);
    if (a) return a;
    if (pd.k === "actor") return `actor ${pd.n}`;
    if (pd.k === "extension") {
      // an extension of an actor or of a global-actor type: the type's isolation
      const t = m.owner ? facts.sym.typeById.get(m.owner) : undefined;
      return t ? typeIsolation(t, actors) : undefined;
    }
    if (pd.k !== "func" && pd.k !== "var") return undefined; // a nested type's member does not inherit the outer type's isolation
  }
  return undefined;
}
export function typeIsolation(t: TypeSym, actors: Set<string>): string | undefined {
  const a = actorAttr(new Set(t.attrs.map((x) => x.n.replace(/\(.*$/, ""))), actors);
  if (a) return a;
  return t.declKind === "actor" ? `actor ${t.name}` : undefined;
}

export const concurrency: Classifier<IosFacts> = {
  id: "swift.concurrency",
  after: ["swift.syntax.decls", "swift.index.references", "swift.syntax.references", "swift.dynamic-references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const actors = globalActors(facts);
    // tasks: Task { }, Task(priority:) { }, Task.detached { } — the Swift Task, not a project type named Task
    for (const [file, f] of facts.files) for (const s of f.sites) {
      const detached = s.callee === ".detached" && /^(_Concurrency\.)?Task(<.*>)?$/.test(s.base ?? "");
      if (!(s.callee === "Task" || detached) || !s.args.some((a) => a.closure || a.label === "operation")) continue;
      const r = sym.resolveTypeText("Task", file, s.d);
      if (r && !r.external) continue;
      const src = sourceOf(facts, file, s.d);
      if (!ctx.nodes.has(src)) continue;
      ctx.label(src, detached ? "swift.creates-detached-task" : "swift.creates-task", 1, [ev(file, s, detached ? "Task.detached { }" : "Task { }")]);
    }
    // awaited calls: the call positions of trusted lang.calls edges, joined with the calls the parser saw inside `await`
    const calleeAt = new Map<string, Set<string>>();
    for (const fnd of ctx.edges("lang.calls")) {
      const fact = fnd.fact as EdgeFact;
      if (!sym.memberById.has(fact.object)) continue;
      for (const c of ctx.claimsOf(fnd.key)) for (const e of c.evidence) if (e.file && e.line) {
        const k = `${fact.subject}|${e.file}:${e.line}:${e.col ?? 0}`;
        (calleeAt.get(k) ?? calleeAt.set(k, new Set()).get(k)!).add(fact.object);
      }
    }
    const memberIso = new Map<string, string | undefined>();
    const iso = (id: string) => { if (!memberIso.has(id)) { const m = sym.memberById.get(id); memberIso.set(id, m?.decl.i !== undefined && m.decl.i >= 0 ? isolationOf(facts, m, actors) : undefined); } return memberIso.get(id); };
    for (const [file, f] of facts.files) for (const r of f.refs) {
      if (!r.aw || (r.k !== "call" && r.k !== "mcall" && r.k !== "static")) continue;
      const src = sourceOf(facts, file, r.d);
      const callees = calleeAt.get(`${src}|${file}:${r.l}:${r.c}`);
      if (!callees || callees.size !== 1) continue;
      const callee = [...callees][0]!;
      const m = sym.memberById.get(callee);
      if (!m || m.decl.i < 0) continue;
      const to = iso(callee);
      // the caller's isolation is the declaration's, except inside a closure (a Task, an action), which may run elsewhere
      const from = !r.cl && sym.memberById.has(src) ? iso(src) : undefined;
      // an actor's own isolation is entered only from outside the actor: code of another type always hops in; a
      // nonisolated async callee runs on the caller's actor or the generic executor depending on the language mode (unknown)
      const ownerOf = (id: string) => sym.memberById.get(id)?.owner;
      const intoActor = to?.startsWith("actor ") && m.owner && src !== m.owner && ownerOf(src) !== m.owner ? true : undefined;
      const crosses = intoActor ?? (to !== undefined && from !== undefined && !(to === "nonisolated" && m.decl.async) ? to !== from : undefined);
      // a synchronous call inside an `await` suspends only when it enters another isolation domain
      if (!m.decl.async && crosses !== true) continue;
      ctx.edge(src, "swift.awaits", callee, 1, [ev(file, { l: r.l, c: r.c }, m.decl.async ? "await of an async function" : "await across isolation", r.n)], {
        attrs: { ...(m.decl.async ? { async: true } : {}), ...(to ? { isolation: to } : {}), ...(from ? { from } : {}), ...(crosses !== undefined ? { crosses } : {}) },
      });
    }
  },
};
