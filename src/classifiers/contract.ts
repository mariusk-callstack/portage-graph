// The classifier contract. A classifier reads facts (extractor output) and/or trusted findings of earlier classifiers,
// and emits claims through the context. It never mutates the graph or another classifier's claims. Classifiers are
// independently replaceable: two implementations of the same question coexist as two claim sources and are
// reconciled; the catalog says which correlation group each belongs to.
import type { Claim, Evidence, Fact, Finding, Occ, Polarity } from "../model/claims.js";
import type { GraphNode, NodeRegistry } from "../model/nodes.js";
import { classifierSpec, emissionsOf, identityOf, isConcept, isRelationship, isRuntimeRelationship, onlyWhenOf } from "../ontology/index.js";
import { basisOf } from "./catalog.js";
import { ClaimInputSchema } from "../graph/schema.js";
import type { ClaimStore } from "../reconcile/store.js";

export interface EmitOptions {
  polarity?: Polarity;
  complete?: boolean;
  derivedFrom?: string[];
  /** Basis of this claim when it differs from the classifier's. */
  basis?: "fact" | "inference";
  attrs?: Record<string, string | number | boolean>;
  /**
   * Runtime relationships: overrides what the code positions say about every site of this claim. A string means "only
   * sometimes" and names why (a cell renders only when there are rows, one of several possible targets); false means
   * "whenever the enclosing code runs" (a storyboard's root relationship, an Info.plist entry point).
   */
  conditional?: false | string;
}

/** Control-flow facts for one site; undefined = none for that file. */
export type OccurrenceLookup = (file: string, line: number, col?: number) => { cond?: boolean; under?: string } | undefined;

export interface ClassifierContext<F> {
  readonly facts: F;
  readonly nodes: NodeRegistry;
  /** Assert (or deny / mark unknown) a label on a node. */
  label(subject: string, label: string, confidence: number, evidence: Evidence[], opts?: EmitOptions): void;
  /** Assert (or deny / mark unknown) a typed relationship. */
  edge(subject: string, type: string, object: string, confidence: number, evidence: Evidence[], opts?: EmitOptions): void;
  /** Reads (trusted findings by default). */
  hasLabel(node: string, label: string): boolean;
  labels(node: string, includeUntrusted?: boolean): Finding[];
  nodesWithLabel(label: string): string[];
  edges(type: string, opts?: { from?: string; to?: string; includeUntrusted?: boolean }): Finding[];
  finding(f: Fact): Finding | undefined;
  /** The claims behind a finding (read-only): lets a complete classifier deny only what it could have seen. */
  claimsOf(key: string): readonly Claim[];
}

export interface Classifier<F> {
  /** Must exist in the classifier catalog. */
  id: string;
  /** Classifiers that must run before this one (their findings are inputs). */
  after?: string[];
  run(ctx: ClassifierContext<F>): void | Promise<void>;
}

export class ContractViolation extends Error {}

/** Runs classifiers in dependency order against one claim store, enforcing that each emits only what the ontology says it may. */
/** Does cited evidence exist (the file, and the line within it)? Claims whose every cited position fails are set aside. */
export type EvidenceCheck = (file: string, line?: number) => boolean;

export async function runClassifiers<F>(classifiers: Classifier<F>[], facts: F, nodes: NodeRegistry, store: ClaimStore, log: (m: string) => void = () => {}, occurrence?: OccurrenceLookup, checkEvidence?: EvidenceCheck): Promise<{ order: string[]; timings: Record<string, number>; emitted: Record<string, number>; rejected: Record<string, number> }> {
  const order = topoSort(classifiers);
  const timings: Record<string, number> = {};
  const emitted: Record<string, number> = {};
  const rejected: Record<string, number> = {};
  for (const k of order) {
    const spec = classifierSpec(k.id);
    if (!spec) throw new ContractViolation(`classifier ${k.id} is not in the catalog`);
    const allowed = emissionsOf(k.id);
    const allowedLabels = new Set(allowed.labels), allowedRels = new Set(allowed.relationships);
    let count = 0;
    const emit = (fact: Fact, confidence: number, evidence: Evidence[], opts: EmitOptions = {}) => {
      if (!nodes.has(fact.subject)) throw new ContractViolation(`${k.id}: unknown subject node ${fact.subject}`);
      if (fact.kind === "edge" && !nodes.has(fact.object)) throw new ContractViolation(`${k.id}: unknown object node ${fact.object}`);
      if (!(confidence >= 0 && confidence <= 1)) throw new ContractViolation(`${k.id}: confidence ${confidence} out of range`);
      // mechanical evidence check: a cited file or line that does not exist cannot support a claim
      if (checkEvidence && evidence.some((e) => e.file)) {
        const ok = evidence.filter((e) => !e.file || checkEvidence(e.file, e.line));
        if (!ok.some((e) => e.file)) { rejected[k.id] = (rejected[k.id] ?? 0) + 1; return; }
        evidence = ok;
      }
      if (fact.kind === "edge") {
        // one record per site: its own confidence and basis, and for runtime relationships whether it always runs
        const basis = opts.basis ?? basisOf(spec);
        const runtime = isRuntimeRelationship(fact.type) && (opts.polarity ?? "affirm") === "affirm";
        const occ: Occ = {};
        const onlyWhen = onlyWhenOf(fact.type);
        if (runtime && onlyWhen && opts.conditional === undefined) opts = { ...opts, conditional: onlyWhen };
        evidence = evidence.map((e) => {
          const r: Evidence = { ...e, confidence, basis };
          if (runtime) {
            if (opts.conditional !== undefined) { if (opts.conditional === false) r.cond = false; else { r.cond = true; r.under = opts.conditional; } }
            else if (e.file && e.line) { const o = occurrence?.(e.file, e.line, e.col); if (o?.cond !== undefined) r.cond = o.cond; if (o?.under) r.under = o.under; }
            if (r.cond === false) occ.always = true; else if (r.cond === true) occ.may = true; else if (e.file || opts.conditional !== undefined) occ.unknown = true;
          }
          return r;
        });
        if (runtime && opts.conditional !== undefined && !evidence.length) { if (opts.conditional === false) occ.always = true; else occ.may = true; }
        if (runtime) opts = { ...opts, occ } as EmitOptions & { occ: Occ };
      }
      const c: Omit<Claim, "id"> = { fact, classifier: k.id, group: spec.group, polarity: opts.polarity ?? "affirm", confidence, evidence };
      const occ = (opts as { occ?: Occ }).occ;
      if (occ && Object.keys(occ).length) c.occ = occ;
      const v = ClaimInputSchema.safeParse(c);
      if (!v.success) throw new ContractViolation(`${k.id}: invalid claim about ${fact.subject}: ${v.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      if (opts.complete) c.complete = true;
      if (opts.derivedFrom?.length) c.derivedFrom = opts.derivedFrom;
      if (opts.basis) c.basis = opts.basis;
      if (opts.attrs) c.attrs = opts.attrs;
      store.add(c);
      count++;
    };
    const ctx: ClassifierContext<F> = {
      facts, nodes,
      label: (subject, label, confidence, evidence, opts) => {
        if (!isConcept(label)) throw new ContractViolation(`${k.id}: label ${label} is not in the ontology`);
        if (!allowedLabels.has(label) && k.id !== "human.assert") throw new ContractViolation(`${k.id}: may not emit ${label} (ontology lists other classifiers)`);
        emit({ kind: "label", subject, label }, confidence, evidence, opts);
      },
      edge: (subject, type, object, confidence, evidence, opts) => {
        if (!isRelationship(type)) throw new ContractViolation(`${k.id}: relationship ${type} is not in the ontology`);
        if (!allowedRels.has(type) && k.id !== "human.assert") throw new ContractViolation(`${k.id}: may not emit ${type}`);
        // self-loops carry no information except recursion: calls, and a screen that pushes a new instance of itself
        if (subject === object && type !== "lang.calls" && opts?.attrs?.recursive !== "true") return;
        const ids = identityOf(type).filter((a) => opts?.attrs?.[a] !== undefined);
        const variant = ids.map((a) => `${a}=${opts!.attrs![a]}`).join(",");
        emit({ kind: "edge", subject, type, object, ...(variant ? { variant } : {}) }, confidence, evidence, opts);
      },
      hasLabel: (n, l) => store.hasLabel(n, l),
      labels: (n, u) => store.labelFindings(n, u),
      nodesWithLabel: (l) => store.nodesWithLabel(l),
      edges: (t, o) => store.edges(t, o),
      finding: (f) => store.finding(f),
      claimsOf: (key) => store.claimsFor(key),
    };
    const t0 = performance.now();
    await k.run(ctx);
    timings[k.id] = Math.round(performance.now() - t0);
    emitted[k.id] = count;
    log(`  ${k.id}: ${count} claims, ${timings[k.id]} ms`);
  }
  return { order: order.map((k) => k.id), timings, emitted, rejected };
}

export function topoSort<F>(cs: Classifier<F>[]): Classifier<F>[] {
  const byId = new Map(cs.map((c) => [c.id, c]));
  const out: Classifier<F>[] = [];
  const state = new Map<string, number>();
  const visit = (c: Classifier<F>, path: string[]) => {
    const s = state.get(c.id);
    if (s === 2) return;
    if (s === 1) throw new ContractViolation(`classifier cycle: ${[...path, c.id].join(" → ")}`);
    state.set(c.id, 1);
    for (const d of c.after ?? []) { const dep = byId.get(d); if (dep) visit(dep, [...path, c.id]); }
    state.set(c.id, 2);
    out.push(c);
  };
  for (const c of cs) visit(c, []);
  return out;
}

export type { GraphNode };
