// The claim store: append-only claims, findings reconciled lazily per fact (only facts touched since the last read are
// recomputed), and ontology constraints applied per node after per-fact fusion.
import { createHash } from "node:crypto";
import { factKey, isTrusted, parseCondition, type Claim, type EdgeFact, type Fact, type Finding, type LabelFact } from "../model/claims.js";
import { conceptAncestors, excludes, relationship, RELATIONSHIPS, relationshipAncestors } from "../ontology/index.js";
import { MARGIN, reconcileFact } from "./reconcile.js";

/** Edge types that cannot both hold between the same two artifacts: the ontology's disjointWith axioms (symmetric). */
const exclusiveEdges = (): [string, string][] => {
  const out: [string, string][] = [];
  for (const r of RELATIONSHIPS) for (const d of r.disjointWith ?? []) if (!out.some(([a, b]) => (a === r.id && b === d) || (a === d && b === r.id))) out.push([r.id, d]);
  return out;
};
/** Functional relationships (at most one target per source), most specific first. */
const functionalTypes = () => RELATIONSHIPS.filter((r) => r.functional).map((r) => r.id);

export class ClaimStore {
  private claims = new Map<string, Claim[]>();
  private findings = new Map<string, Finding>();
  private dirty = new Set<string>();
  /** Findings whose status a constraint changed (recomputed from claims whenever their node or pair is touched). */
  private constrained = new Set<string>();
  /** Findings the last settleDerivations() marked conditional (reverted to their pure status on the next change). */
  private conditional = new Map<string, Finding>();
  private labelKeysByNode = new Map<string, Set<string>>();
  private edgeKeysBySubject = new Map<string, Set<string>>();
  private edgeKeysByObject = new Map<string, Set<string>>();
  private edgeKeysByType = new Map<string, Set<string>>();
  private claimCount = 0;
  private claimIds = new Set<string>();

  /**
   * A claim's id is a hash of what makes it one claim (its fact, classifier and polarity), not its insertion number: a
   * rebuild after a one-file edit gives every unchanged claim the same id, so nodes and edges that cite unchanged
   * claims are unchanged in the delta (insertion numbers shifted every later claim: one added function updated 6,690
   * nodes and 28,418 edges in NetNewsWire). A (practically impossible) hash collision gets a suffix.
   */
  private claimId(key: string, classifier: string, polarity: string): string {
    this.claimCount++;
    const base = `c${createHash("sha1").update(`${key}\u0000${classifier}\u0000${polarity}`).digest("base64url").slice(0, 10)}`;
    let id = base;
    for (let i = 2; this.claimIds.has(id); i++) id = `${base}-${i}`;
    this.claimIds.add(id);
    return id;
  }

  add(c: Omit<Claim, "id">): Claim {
    const key = factKey(c.fact);
    let list = this.claims.get(key);
    if (!list) {
      list = [];
      this.claims.set(key, list);
      this.index(key, c.fact);
    }
    // one claim per (classifier, polarity) per fact: repeated sites merge their evidence
    const same = list.find((x) => x.classifier === c.classifier && x.polarity === c.polarity);
    if (same) {
      for (const e of c.evidence) {
        if (same.evidence.some((x) => x.file === e.file && x.line === e.line && x.col === e.col && x.construct === e.construct)) continue;
        if (same.evidence.length < 8) same.evidence.push(e);
        // full: still keep one site that runs unconditionally, if this is the first such site
        else if (e.cond === false && !same.evidence.some((x) => x.cond === false)) same.evidence[same.evidence.length - 1] = e;
      }
      if (c.occ) same.occ = { ...(same.occ ?? {}), ...c.occ };
      if (c.confidence > same.confidence) same.confidence = c.confidence;
      if (c.complete) same.complete = true;
      // repeated sites: the claim is as factual as its most direct site (an unset basis is the classifier default)
      if (same.basis && c.basis !== same.basis) { if (c.basis === "fact") same.basis = "fact"; else if (!c.basis) delete same.basis; }
      if (c.attrs) same.attrs = { ...c.attrs, ...same.attrs };
      if (c.derivedFrom) same.derivedFrom = [...new Set([...(same.derivedFrom ?? []), ...c.derivedFrom])].slice(0, 16);
      // each site is its own justification: only the conditions every site shares still bind the merged claim
      for (const k of ["requires", "unless"] as const) {
        const both = (same[k] ?? []).filter((q) => c[k]?.includes(q));
        if (both.length) same[k] = both; else delete same[k];
      }
      this.dirty.add(key);
      return same;
    }
    const claim: Claim = { ...c, id: this.claimId(key, c.classifier, c.polarity) };
    list.push(claim);
    this.dirty.add(key);
    return claim;
  }

  private index(key: string, f: Fact) {
    const put = (m: Map<string, Set<string>>, k: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(key);
    if (f.kind === "label") put(this.labelKeysByNode, f.subject);
    else {
      put(this.edgeKeysBySubject, f.subject);
      put(this.edgeKeysByObject, f.object);
      for (const t of relationshipAncestors(f.type)) put(this.edgeKeysByType, t);
    }
  }

  /**
   * Recompute dirty facts, then constraints on the nodes and pairs they touch. A finding's status is a pure function of
   * its own claims plus the constraint set over its node (or pair): every finding a constraint changed is recomputed
   * from its claims before the constraints run again, so a constraint whose winner was later overturned leaves nothing
   * behind (PG-001).
   */
  flush(): void {
    if (!this.dirty.size) return;
    // a change invalidates the derivation pass: every finding it marked goes back to what its claims say
    for (const [k, base] of this.conditional) this.findings.set(k, base);
    this.conditional.clear();
    const nodes = new Set<string>();
    const pairs = new Set<string>();
    for (const key of this.dirty) {
      const f = this.claims.get(key)?.[0]?.fact;
      if (f?.kind === "label") nodes.add(f.subject);
      else if (f?.kind === "edge") pairs.add(`${f.subject}|${f.object}`);
    }
    const recompute = (key: string) => {
      const f = reconcileFact(this.claims.get(key) ?? []);
      if (f) this.findings.set(key, f);
      else this.findings.delete(key);
      this.constrained.delete(key);
    };
    const dirtyKeys = [...this.dirty];
    for (const key of dirtyKeys) recompute(key);
    this.dirty.clear();
    // functional relationships compare every target of the subject: when an edge of a functional type changed, the
    // subject's other edges of that type are recomputed too, with their pair constraints, before the functional pass
    const functional = functionalTypes();
    const fsubjects = new Set<string>();
    if (functional.length) for (const key of dirtyKeys) {
      const f = this.claims.get(key)?.[0]?.fact;
      if (f?.kind === "edge" && functional.some((t) => relationshipAncestors(f.type).includes(t))) fsubjects.add(f.subject);
    }
    for (const sbj of fsubjects) for (const k of this.edgeKeysBySubject.get(sbj) ?? []) {
      const f = this.claims.get(k)?.[0]?.fact as EdgeFact | undefined;
      if (!f || !functional.some((t) => relationshipAncestors(f.type).includes(t))) continue;
      pairs.add(`${f.subject}|${f.object}`);
    }
    for (const n of nodes) for (const k of this.labelKeysByNode.get(n) ?? []) if (this.constrained.has(k)) recompute(k);
    // a pair touched by any edge (a reference to the losing superclass) recomputes every constrained finding on it,
    // functional denials included: their subject's functional pass must run again, or the denial is lost (PG-084)
    for (const p of pairs) for (const k of this.pairKeys(p)) if (this.constrained.has(k)) {
      recompute(k);
      const f = this.claims.get(k)?.[0]?.fact;
      if (f?.kind === "edge" && functional.some((t) => relationshipAncestors(f.type).includes(t))) fsubjects.add(f.subject);
    }
    for (const n of nodes) this.applyLabelConstraints(n);
    for (const p of pairs) this.applyEdgeConstraints(p);
    for (const sbj of fsubjects) this.applyFunctional(sbj);
  }

  /**
   * A functional relationship (PG-006: lang.inherits, a class has one superclass) with several trusted targets from one
   * subject: the same priority pass as exclusive labels picks one, the rest are denied (or disputed within the margin).
   * A wrongly resolved supertype name is the usual cause; edges with an identity variant are distinct facts and exempt.
   */
  private applyFunctional(subject: string) {
    const types = functionalTypes();
    if (!types.length) return;
    const typ = (f: Finding) => (f.fact as EdgeFact).type;
    for (const t of types) {
      const cands = [...(this.edgeKeysBySubject.get(subject) ?? [])].map((k) => this.findings.get(k)!).filter((f) => f && isTrusted(f) && relationshipAncestors(typ(f)).includes(t) && !(f.fact as EdgeFact).variant);
      if (new Set(cands.map((f) => (f.fact as EdgeFact).object)).size < 2) continue;
      const comp = (f: Finding) => (this.claims.get(f.key) ?? []).some((c) => c.complete && c.polarity === "affirm");
      const human = (f: Finding) => f.decidedBy === "human.assert";
      const obj = (f: Finding) => (f.fact as EdgeFact).object;
      // two resolutions of one written name (an unresolved x:ext placeholder and the resolved type, or the same class
      // seen from two modules) are one superclass, not two: only differently named targets compete
      const written = (f: Finding) => obj(f).replace(/^[a-z]+:/, "").split(/[/.#]/).pop();
      this.resolveExclusive(
        cands,
        (a, b) => obj(a) !== obj(b) && written(a) !== written(b),
        (a, b) => (human(a) && !human(b) ? true : human(b) && !human(a) ? false : comp(a) && !comp(b) ? true : comp(b) && !comp(a) ? false : a.confidence - b.confidence >= MARGIN / 2 ? true : undefined),
        {
          denied: (win) => `${relationship(t)?.name ?? t} is functional (one target per source): ${obj(win)} holds instead`,
          disputed: (other) => `${relationship(t)?.name ?? t} is functional: competes with ${obj(other)}, within margin`,
        },
      );
    }
  }

  private pairKeys(pair: string): string[] {
    const [s, o] = pair.split("|") as [string, string];
    const byObject = this.edgeKeysByObject.get(o);
    return [...(this.edgeKeysBySubject.get(s) ?? [])].filter((k) => byObject?.has(k));
  }

  /** Replace a finding with a constrained copy (callers may hold the old object; it is never mutated). */
  private constrain(f: Finding, status: Finding["status"], reason: string) {
    this.findings.set(f.key, { ...f, status, reason });
    this.constrained.add(f.key);
  }

  /**
   * One pass in a fixed priority order (an engineer's finding first, then confidence, then fact key): a candidate is
   * denied when a stronger exclusive alternative that is still standing leads it by the margin (or is an engineer's and
   * it is not), disputed together with that alternative when within the margin, and kept otherwise. This picks the
   * preferred consistent subset by priority (Brewka 1989, preferred subtheories), so the result does not depend on the
   * order claims arrived in.
   */
  private resolveExclusive(
    candidates: Finding[],
    rivals: (a: Finding, b: Finding) => boolean,
    beats: (a: Finding, b: Finding) => boolean | undefined,
    why: { denied: (win: Finding, lose: Finding) => string; disputed: (other: Finding) => string },
  ) {
    const human = (f: Finding) => f.decidedBy === "human.assert";
    const order = [...candidates].sort((a, b) => Number(human(b)) - Number(human(a)) || b.confidence - a.confidence || a.key.localeCompare(b.key));
    const outcome = new Map<string, { status: "kept" | "denied" | "disputed"; reason?: string }>();
    for (const c of order) {
      const standing = order.filter((r) => outcome.has(r.key) && outcome.get(r.key)!.status !== "denied" && rivals(r, c));
      if (!standing.length) { outcome.set(c.key, { status: "kept" }); continue; }
      const winner = standing.find((r) => beats(r, c) === true);
      if (winner) { outcome.set(c.key, { status: "denied", reason: why.denied(winner, c) }); continue; }
      // a later candidate that beats every standing rival on priority (a complete or human claim against a heuristic
      // one of equal confidence) wins: the order is by confidence, so it can arrive second
      if (standing.every((r) => beats(c, r) === true)) {
        outcome.set(c.key, { status: "kept" });
        for (const r of standing) outcome.set(r.key, { status: "denied", reason: why.denied(c, r) });
        continue;
      }
      outcome.set(c.key, { status: "disputed", reason: why.disputed(standing[0]!) });
      for (const r of standing) if (outcome.get(r.key)!.status === "kept") outcome.set(r.key, { status: "disputed", reason: why.disputed(c) });
    }
    for (const c of order) {
      const o = outcome.get(c.key)!;
      if (o.status !== "kept") this.constrain(c, o.status, o.reason!);
    }
  }

  private applyLabelConstraints(node: string) {
    const trusted = [...(this.labelKeysByNode.get(node) ?? [])].map((k) => this.findings.get(k)!).filter((f) => f && isTrusted(f));
    if (trusted.length < 2) return;
    const lab = (f: Finding) => (f.fact as LabelFact).label;
    const human = (f: Finding) => f.decidedBy === "human.assert";
    this.resolveExclusive(
      trusted,
      (a, b) => excludes(lab(a), lab(b)),
      (a, b) => (human(a) && !human(b) ? true : human(b) && !human(a) ? false : a.confidence - b.confidence >= MARGIN / 2 ? true : undefined),
      {
        denied: (win, lose) => `excluded by ${lab(win)} (${win.confidence.toFixed(2)} vs ${lose.confidence.toFixed(2)}): ontology constraint`,
        disputed: (other) => `contradicts ${lab(other)} (exclusive labels, confidences within margin)`,
      },
    );
  }

  private applyEdgeConstraints(pair: string) {
    const typ = (f: Finding) => (f.fact as EdgeFact).type;
    const EXCLUSIVE_EDGES = exclusiveEdges();
    const exclusive = new Set(EXCLUSIVE_EDGES.flat());
    const trusted = this.pairKeys(pair).map((k) => this.findings.get(k)!).filter((f) => f && isTrusted(f) && exclusive.has(typ(f)) && !(f.fact as EdgeFact).variant);
    if (trusted.length < 2) return;
    const comp = (f: Finding) => (this.claims.get(f.key) ?? []).some((c) => c.complete && c.polarity === "affirm");
    const human = (f: Finding) => f.decidedBy === "human.assert";
    this.resolveExclusive(
      trusted,
      (a, b) => EXCLUSIVE_EDGES.some(([x, y]) => (typ(a) === x && typ(b) === y) || (typ(a) === y && typ(b) === x)),
      (a, b) => (human(a) && !human(b) ? true : human(b) && !human(a) ? false : comp(a) && !comp(b) ? true : comp(b) && !comp(a) ? false : a.confidence - b.confidence >= MARGIN / 2 ? true : undefined),
      {
        denied: (win, lose) => `excluded by ${typ(win)}: ${typ(win)} and ${typ(lose)} are disjoint (ontology axiom)`,
        disputed: (other) => `${typ(other)} is disjoint with it, within margin`,
      },
    );
  }

  /**
   * PG-007 truth maintenance, run once after the last classifier. A trusted finding is well-founded when one of its
   * supporting claims was not derived from other findings, or was derived from at least one well-founded finding (any
   * one reason is enough: merged claims list alternative inputs). Computed as a least fixpoint, so findings that only
   * support each other do not keep each other alive (justification-based truth maintenance, Doyle 1979). Every trusted
   * finding that is not well-founded becomes `conditional`: kept and shown, not trusted, its lost inputs named.
   */
  settleDerivations(): { conditional: number; cycles: number } {
    this.flush();
    const cycles = this.breakCycles();
    const claimById = new Map<string, Claim>();
    for (const list of this.claims.values()) for (const c of list) claimById.set(c.id, c);
    const trusted = [...this.findings.values()].filter((f) => isTrusted(f));
    const supportOf = new Map(trusted.map((f) => [f.key, f.support.map((id) => claimById.get(id)!).filter(Boolean)]));
    // Well-founded support (Doyle 1979), computed as a least fixpoint. A claim holds when one of its sources is grounded
    // (or it has none), every precondition is answered by a grounded finding, and nothing in its out-list is trusted.
    // Out-lists are read against the reconciled status, not against groundedness, so the iteration stays monotone
    // (stratified negation); a human assertion is grounded by itself.
    const grounded = new Set<string>();
    const answerCache = new Map<string, string[]>();
    const answers = (q: string): string[] => answerCache.get(q) ?? answerCache.set(q, this.answers(q)).get(q)!;
    const held = new Map<string, boolean>();
    // an out-list query answered only by the claim's own finding ("not yet labelled" before it labelled) is not violated
    const outOk = (c: Claim) => !(c.unless ?? []).some((q) => answers(q).some((k) => k !== factKey(c.fact)));
    const holds = (c: Claim) =>
      (!c.derivedFrom?.length || c.derivedFrom.some((k) => grounded.has(k))) &&
      (c.requires ?? []).every((q) => answers(q).some((k) => grounded.has(k))) &&
      (held.get(c.id) ?? (held.set(c.id, outOk(c)), held.get(c.id)!));
    let pending = trusted.filter((f) => {
      const support = supportOf.get(f.key)!;
      if (f.decidedBy === "human.assert" || !support.length || support.some((c) => !c.derivedFrom?.length && !c.requires?.length && !c.unless?.length)) { grounded.add(f.key); return false; }
      return true;
    });
    for (let changed = true; changed && pending.length;) {
      changed = false;
      pending = pending.filter((f) => {
        if (!supportOf.get(f.key)!.some(holds)) return true;
        grounded.add(f.key); changed = true; return false;
      });
    }
    for (const f of pending) {
      const support = supportOf.get(f.key)!;
      const why = [...new Set(support.flatMap((c) => [
        ...(c.derivedFrom ?? []).filter((k) => !grounded.has(k)).map((k) => `${k} (${this.findings.get(k)?.status ?? "no finding"})`),
        ...(c.requires ?? []).filter((q) => !answers(q).some((k) => grounded.has(k))).map((q) => `${q} (no longer holds)`),
        ...(c.unless ?? []).filter((q) => answers(q).some((k) => k !== factKey(c.fact))).map((q) => `${q} (now holds)`),
      ]))];
      this.findings.set(f.key, { ...f, status: "conditional", reason: `every justification lost an input no longer trusted or a condition that changed: ${why.slice(0, 3).join(", ")}${why.length > 3 ? ` and ${why.length - 3} more` : ""}` });
      this.conditional.set(f.key, f);
    }
    return { conditional: this.conditional.size - cycles, cycles };
  }

  /**
   * PG-006 acyclic relationships (lang.inherits, lang.specializes, fs.contains, lang.overrides): a cycle through trusted
   * edges cannot be real code (it would not compile), so one of its edges is wrong. In each strongly connected component
   * the weakest edge (an engineer's or a complete source's last, then lowest confidence, then key) becomes disputed,
   * until no cycle is left. Like the derivation pass, this is an overlay: the next change reverts it and it runs again.
   */
  private breakCycles(): number {
    let n = 0;
    const human = (f: Finding) => f.decidedBy === "human.assert";
    const comp = (f: Finding) => (this.claims.get(f.key) ?? []).some((c) => c.complete && c.polarity === "affirm");
    for (const t of RELATIONSHIPS.filter((r) => r.acyclic).map((r) => r.id)) {
      for (let round = 0; round < 50; round++) {
        const es = [...(this.edgeKeysByType.get(t) ?? [])].map((k) => this.findings.get(k)!).filter((f) => f && isTrusted(f));
        const out = new Map<string, Finding[]>();
        for (const f of es) { const e = f.fact as EdgeFact; if (e.subject !== e.object) (out.get(e.subject) ?? out.set(e.subject, []).get(e.subject)!).push(f); }
        const sccs = stronglyConnected(out);
        if (!sccs.length) break;
        for (const comp_ of sccs) {
          const inside = comp_.flatMap((v) => (out.get(v) ?? []).filter((f) => comp_.includes((f.fact as EdgeFact).object)));
          const weakest = inside.sort((a, b) => Number(human(a)) - Number(human(b)) || Number(comp(a)) - Number(comp(b)) || a.confidence - b.confidence || a.key.localeCompare(b.key))[0]!;
          this.findings.set(weakest.key, { ...weakest, status: "disputed", reason: `${t} is acyclic: this edge closes the cycle ${comp_.slice(0, 4).join(" → ")}${comp_.length > 4 ? " …" : ""} (weakest edge in it)` });
          this.conditional.set(weakest.key, weakest);
          n++;
        }
      }
    }
    return n;
  }

  /** Keys of the trusted findings that answer a condition query (`L|node|label`, `E|type|from|to`; see parseCondition). */
  answers(q: string): string[] {
    this.flush();
    const c = parseCondition(q);
    if (!c) return [];
    const trusted = (k: string) => { const g = this.findings.get(k); return !!g && isTrusted(g); };
    if (c.kind === "label") return [...(this.labelKeysByNode.get(c.node) ?? [])].filter((k) => trusted(k) && conceptAncestors((this.findings.get(k)!.fact as LabelFact).label).includes(c.label));
    let keys = [...(this.edgeKeysByType.get(c.type) ?? [])];
    if (c.from !== "*") { const s = this.edgeKeysBySubject.get(c.from); keys = keys.filter((k) => s?.has(k)); }
    if (c.to !== "*") { const o = this.edgeKeysByObject.get(c.to); keys = keys.filter((k) => o?.has(k)); }
    return keys.filter(trusted);
  }

  finding(f: Fact): Finding | undefined { this.flush(); return this.findings.get(factKey(f)); }
  findingByKey(k: string): Finding | undefined { this.flush(); return this.findings.get(k); }
  claimsFor(key: string): Claim[] { return this.claims.get(key) ?? []; }

  /** Trusted labels of a node (as findings). */
  labelFindings(node: string, includeUntrusted = false): Finding[] {
    this.flush();
    return [...(this.labelKeysByNode.get(node) ?? [])].map((k) => this.findings.get(k)!).filter((f) => f && (includeUntrusted || isTrusted(f)));
  }

  /** Does the node carry `label` or a descendant of it, trusted? */
  hasLabel(node: string, label: string): boolean {
    return this.labelFindings(node).some((f) => conceptAncestors((f.fact as LabelFact).label).includes(label));
  }

  /** Trusted edges of `type` or its refinements, optionally constrained by endpoint. */
  edges(type: string, opts: { from?: string; to?: string; includeUntrusted?: boolean } = {}): Finding[] {
    this.flush();
    let keys: Iterable<string> = this.edgeKeysByType.get(type) ?? [];
    if (opts.from) keys = [...keys].filter((k) => this.edgeKeysBySubject.get(opts.from!)?.has(k));
    if (opts.to) keys = [...keys].filter((k) => this.edgeKeysByObject.get(opts.to!)?.has(k));
    const out: Finding[] = [];
    for (const k of keys) { const f = this.findings.get(k); if (f && (opts.includeUntrusted || isTrusted(f))) out.push(f); }
    return out;
  }

  /** Nodes that carry a label (trusted), including descendants. */
  nodesWithLabel(label: string): string[] {
    this.flush();
    const out = new Set<string>();
    for (const [node, keys] of this.labelKeysByNode) for (const k of keys) {
      const f = this.findings.get(k);
      if (f && isTrusted(f) && conceptAncestors((f.fact as LabelFact).label).includes(label)) { out.add(node); break; }
    }
    return [...out].sort();
  }

  allFindings(): Finding[] { this.flush(); return [...this.findings.values()]; }
  allClaims(): Claim[] { return [...this.claims.values()].flat(); }
  get size(): { claims: number; facts: number } { return { claims: this.claimCount, facts: this.claims.size }; }
}

/** Strongly connected components with a cycle (Tarjan 1972), iterative. */
function stronglyConnected(out: Map<string, Finding[]>): string[][] {
  const index = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), stack: string[] = [], res: string[][] = [];
  let i = 0;
  const succ = (v: string) => (out.get(v) ?? []).map((f) => (f.fact as EdgeFact).object);
  for (const root of out.keys()) {
    if (index.has(root)) continue;
    const work: { v: string; it: number }[] = [{ v: root, it: 0 }];
    index.set(root, i); low.set(root, i); i++; stack.push(root); on.add(root);
    while (work.length) {
      const top = work[work.length - 1]!;
      const ns = succ(top.v);
      if (top.it < ns.length) {
        const w = ns[top.it++]!;
        if (!index.has(w)) { index.set(w, i); low.set(w, i); i++; stack.push(w); on.add(w); work.push({ v: w, it: 0 }); }
        else if (on.has(w)) low.set(top.v, Math.min(low.get(top.v)!, index.get(w)!));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1]!.v; low.set(p, Math.min(low.get(p)!, low.get(top.v)!)); }
        if (low.get(top.v) === index.get(top.v)) {
          const c: string[] = [];
          let w: string;
          do { w = stack.pop()!; on.delete(w); c.push(w); } while (w !== top.v);
          if (c.length > 1) res.push(c.reverse());
        }
      }
    }
  }
  return res;
}
