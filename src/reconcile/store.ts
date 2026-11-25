// The claim store: append-only claims, findings reconciled lazily per fact (only facts touched since the last read are
// recomputed), and ontology constraints applied per node after per-fact fusion.
import { factKey, isTrusted, type Claim, type EdgeFact, type Fact, type Finding, type LabelFact } from "../model/claims.js";
import { conceptAncestors, excludes, relationshipAncestors } from "../ontology/index.js";
import { MARGIN, reconcileFact } from "./reconcile.js";

/** Edge types that cannot both hold between the same two artifacts. */
const EXCLUSIVE_EDGES: [string, string][] = [["lang.inherits", "lang.conforms"]];

export class ClaimStore {
  private claims = new Map<string, Claim[]>();
  private findings = new Map<string, Finding>();
  private dirty = new Set<string>();
  private labelKeysByNode = new Map<string, Set<string>>();
  private edgeKeysBySubject = new Map<string, Set<string>>();
  private edgeKeysByObject = new Map<string, Set<string>>();
  private edgeKeysByType = new Map<string, Set<string>>();
  private claimCount = 0;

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
      this.dirty.add(key);
      return same;
    }
    const claim: Claim = { ...c, id: `c${++this.claimCount}` };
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

  /** Recompute dirty facts, then constraints on the nodes they touch. */
  flush(): void {
    if (!this.dirty.size) return;
    const nodes = new Set<string>();
    const pairs = new Set<string>();
    for (const key of this.dirty) {
      const f = reconcileFact(this.claims.get(key) ?? []);
      if (f) this.findings.set(key, f);
      else this.findings.delete(key);
      if (f?.fact.kind === "label") nodes.add(f.fact.subject);
      if (f?.fact.kind === "edge") pairs.add(`${f.fact.subject}|${f.fact.object}`);
    }
    this.dirty.clear();
    for (const n of nodes) this.applyLabelConstraints(n);
    for (const p of pairs) this.applyEdgeConstraints(p);
  }

  private applyLabelConstraints(node: string) {
    const keys = [...(this.labelKeysByNode.get(node) ?? [])];
    const trusted = keys.map((k) => this.findings.get(k)!).filter((f) => f && isTrusted(f));
    for (let i = 0; i < trusted.length; i++) for (let j = i + 1; j < trusted.length; j++) {
      const a = trusted[i]!, b = trusted[j]!;
      if (!isTrusted(a) || !isTrusted(b)) continue;
      const la = (a.fact as LabelFact).label, lb = (b.fact as LabelFact).label;
      if (!excludes(la, lb)) continue;
      const ha = a.decidedBy === "human.assert", hb = b.decidedBy === "human.assert";
      const [win, lose] = ha && !hb ? [a, b] : hb && !ha ? [b, a] : a.confidence - b.confidence >= MARGIN / 2 ? [a, b] : b.confidence - a.confidence >= MARGIN / 2 ? [b, a] : [undefined, undefined];
      if (win && lose) {
        lose.status = "denied";
        lose.reason = `excluded by ${(win.fact as LabelFact).label} (${win.confidence.toFixed(2)} vs ${lose.confidence.toFixed(2)}): ontology constraint`;
      } else {
        for (const [x, y] of [[a, b], [b, a]] as const) {
          x.status = "disputed";
          x.reason = `contradicts ${(y.fact as LabelFact).label} (exclusive labels, confidences within margin)`;
        }
      }
    }
  }

  private applyEdgeConstraints(pair: string) {
    const [s, o] = pair.split("|") as [string, string];
    const keys = [...(this.edgeKeysBySubject.get(s) ?? [])].filter((k) => k.endsWith(`|${o}`));
    for (const [ta, tb] of EXCLUSIVE_EDGES) {
      const a = this.findings.get(`E|${s}|${ta}|${o}`), b = this.findings.get(`E|${s}|${tb}|${o}`);
      if (!a || !b || !isTrusted(a) || !isTrusted(b) || !keys.length) continue;
      const comp = (f: Finding) => (this.claims.get(f.key) ?? []).some((c) => c.complete && c.polarity === "affirm");
      const [win, lose] = comp(a) && !comp(b) ? [a, b] : comp(b) && !comp(a) ? [b, a] : a.confidence - b.confidence >= MARGIN / 2 ? [a, b] : b.confidence - a.confidence >= MARGIN / 2 ? [b, a] : [undefined, undefined];
      if (win && lose) { lose.status = "denied"; lose.reason = `excluded by ${(win.fact as EdgeFact).type}: a type cannot both inherit from and conform to the same type`; }
      else { a.status = "disputed"; b.status = "disputed"; a.reason = b.reason = "inherits vs conforms, within margin"; }
    }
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
