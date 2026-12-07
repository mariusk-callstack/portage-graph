// The classifier contract. A classifier reads facts (extractor output) and/or trusted findings of earlier classifiers,
// and emits claims through the context. It never mutates the graph or another classifier's claims. Classifiers are
// independently replaceable: two implementations of the same question coexist as two claim sources and are
// reconciled; the catalog says which correlation group each belongs to.
import { parseCondition, type Claim, type Evidence, type Fact, type Finding, type Occ, type Polarity } from "../model/claims.js";
import type { GraphNode, NodeRegistry } from "../model/nodes.js";
import { classifierSpec, concept, conceptAncestors, conceptDescendants, emissionsOf, identityOf, isConcept, isRelationship, isRuntimeRelationship, onlyWhenOf, relationship, relationshipAncestors, relationshipDescendants } from "../ontology/index.js";
import { UNIFICATION_RULES } from "../ontology/unification.js";
import { basisOf } from "./catalog.js";
import { ClaimInputSchema } from "../graph/schema.js";
import type { ClaimStore } from "../reconcile/store.js";

export interface EmitOptions {
  polarity?: Polarity;
  complete?: boolean;
  derivedFrom?: string[];
  /** The claim's conditions as label queries `L|node|label` or edge queries `E|type|from|to` (see Claim.requires /
   *  unless and parseCondition); given, they replace the conditions the context records from this classifier's queries. */
  requires?: string[];
  unless?: string[];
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
  /** Run `fn` and return its result with the label and endpoint edge queries it made: answered true, and answered false. */
  queries<T>(fn: () => T): { value: T; held: string[]; failed: string[] };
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
  /**
   * Classifiers this one deliberately runs before, although they emit something it reads: it must not see their output
   * (the index's supertype check runs before macro expansion, whose conformances it does not record).
   */
  before?: string[];
  run(ctx: ClassifierContext<F>): void | Promise<void>;
}

export class ContractViolation extends Error {}

/**
 * The classifiers without the disabled ones, keeping the order the full set implies: a classifier that ran after a
 * disabled one now runs after what that one ran after (and likewise for `before`), so disabling the middle of a chain
 * (ios.arch.tests → ios.arch.services → ios.naming.roles) does not leave its ends unordered.
 */
export function withoutClassifiers<C extends { id: string; after?: string[]; before?: string[] }>(all: readonly C[], disabled: ReadonlySet<string>): C[] {
  if (!disabled.size) return [...all];
  const byId = new Map(all.map((c) => [c.id, c]));
  const bridge = (ids: string[] | undefined, dir: "after" | "before"): string[] | undefined => {
    if (!ids) return ids;
    const out = new Set<string>(), seen = new Set<string>();
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (!disabled.has(id)) { out.add(id); return; }
      for (const next of byId.get(id)?.[dir] ?? []) visit(next);
    };
    for (const id of ids) visit(id);
    return [...out];
  };
  return all.filter((c) => !disabled.has(c.id)).map((c) => {
    const touches = (xs?: string[]) => xs?.some((x) => disabled.has(x));
    return touches(c.after) || touches(c.before) ? { ...c, ...(c.after ? { after: bridge(c.after, "after") } : {}), ...(c.before ? { before: bridge(c.before, "before") } : {}) } : c;
  });
}

/** Runs classifiers in dependency order against one claim store, enforcing that each emits only what the ontology says it may. */
/** Does cited evidence exist (the file, and the line within it)? Claims whose every cited position fails are set aside. */
export type EvidenceCheck = (file: string, line?: number) => boolean;

/**
 * The label queries a claim depends on: those about the fact's own nodes asked since the classifier's previous claim
 * about that node (a loop's guards for this candidate, or a rule's conditions checked in an earlier pass). Queries about the emitted label's own family on its subject are
 * "already labelled?" checks, not conditions. Under-recording only weakens truth maintenance; it never invents a
 * dependency between nodes the claim is not about.
 */
function conditionsOf(fact: Fact, recent: Map<string, Map<string, boolean>>): { requires: string[]; unless: string[] } {
  const requires = new Set<string>(), unless = new Set<string>();
  const nodes = fact.kind === "edge" ? [fact.subject, fact.object] : [fact.subject];
  const family = fact.kind === "label" ? conceptAncestors(fact.label) : relationshipAncestors(fact.type);
  for (const [q, v] of nodes.flatMap((n) => [...(recent.get(n) ?? [])])) {
    const c = parseCondition(q);
    if (!c) continue;
    if (c.kind === "label" && fact.kind === "label" && c.node === fact.subject && (family.includes(c.label) || conceptAncestors(c.label).includes(fact.label))) continue;
    // "is there already such an edge?" checks on the emitted edge's own family and endpoints are not conditions
    if (c.kind === "edge" && fact.kind === "edge" && (family.includes(c.type) || relationshipAncestors(c.type).includes(fact.type)) && (c.from === "*" || c.from === fact.subject) && (c.to === "*" || c.to === fact.object)) continue;
    (v ? requires : unless).add(q);
  }
  return { requires: [...requires].slice(0, 16), unless: [...unless].slice(0, 16) };
}

export const edgeQuery = (type: string, from?: string, to?: string) => `E|${type}|${from ?? "*"}|${to ?? "*"}`;

/** Does one evidence site satisfy a named completeness condition? undefined: no pack judges that site. */
export type CompletenessCheck = (condition: string, file: string, line?: number) => boolean | undefined;

/** Claims a classifier made that the data cannot hold (an unknown node, a confidence out of range, a malformed claim). */
export interface DroppedClaims { count: Record<string, number>; /** up to DROPPED_SAMPLES messages per classifier */ samples: Record<string, string[]> }
const DROPPED_SAMPLES = 5;

export async function runClassifiers<F>(classifiers: Classifier<F>[], facts: F, nodes: NodeRegistry, store: ClaimStore, log: (m: string) => void = () => {}, occurrence?: OccurrenceLookup, checkEvidence?: EvidenceCheck, completeness?: CompletenessCheck, opts: { strict?: boolean } = {}): Promise<{ order: string[]; timings: Record<string, number>; emitted: Record<string, number>; rejected: Record<string, number>; reads: Record<string, string[]>; undeclaredReads: Record<string, string[]>; completenessDropped: Record<string, number>; failed: Record<string, string>; dropped: DroppedClaims }> {
  const failed: Record<string, string> = {};
  // a claim the data cannot hold is dropped and reported (strict: it throws): one bad fact loses itself, not the build.
  // The catalog's and ontology's own invariants (an unknown label, an emission the catalog does not allow) still throw.
  const dropped: DroppedClaims = { count: {}, samples: {} };
  const drop = (classifier: string, message: string) => {
    if (opts.strict) throw new ContractViolation(`${classifier}: ${message}`);
    dropped.count[classifier] = (dropped.count[classifier] ?? 0) + 1;
    const s = dropped.samples[classifier] ?? (dropped.samples[classifier] = []);
    if (s.length < DROPPED_SAMPLES) { s.push(message.slice(0, 300)); log(`  warning: ${classifier}: ${message.slice(0, 300)}; claim dropped`); }
  };
  const order = topoSort(classifiers);
  const unordered = orderIssues(classifiers);
  if (unordered.length) throw new ContractViolation(`classifier order: ${unordered.join("; ")}`);
  /** What each classifier actually read (label and relationship ids it queried): checked against its declared inputs. */
  const reads: Record<string, string[]> = {};
  /** Reads the catalog does not declare: the order check above cannot see them. */
  const undeclaredReads: Record<string, string[]> = {};
  const timings: Record<string, number> = {};
  const emitted: Record<string, number> = {};
  const rejected: Record<string, number> = {};
  /** Claims marked complete whose evidence fails a declared completeness condition (they lose the mark). */
  const completenessDropped: Record<string, number> = {};
  for (const k of order) {
    const spec = classifierSpec(k.id);
    if (!spec) throw new ContractViolation(`classifier ${k.id} is not in the catalog`);
    const allowed = emissionsOf(k.id);
    const allowedLabels = new Set(allowed.labels), allowedRels = new Set(allowed.relationships);
    let count = 0;
    const read = new Set<string>();
    /** Per node, label queries since this classifier's last claim about that node, and their answers. */
    const recent = new Map<string, Map<string, boolean>>();
    let tracking: Map<string, boolean> | undefined;
    const emit = (fact: Fact, confidence: number, evidence: Evidence[], opts: EmitOptions = {}) => {
      if (!nodes.has(fact.subject)) return drop(k.id, `unknown subject node ${fact.subject}`);
      if (fact.kind === "edge" && !nodes.has(fact.object)) return drop(k.id, `unknown object node ${fact.object}`);
      if (!(confidence >= 0 && confidence <= 1)) return drop(k.id, `confidence ${confidence} out of range (${fact.subject})`);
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
      if (!v.success) return drop(k.id, `invalid claim about ${fact.subject}: ${v.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      if (opts.complete) {
        // completeness is a declared predicate (ClassifierSpec.completeFor), checked at the claim's evidence: an
        // affirmation needs one site where every condition holds, a denial (an absence) needs all of them
        const id = fact.kind === "label" ? fact.label : fact.type;
        const anc = fact.kind === "label" ? conceptAncestors(id) : relationshipAncestors(id);
        const cf = spec.completeFor;
        // completeness for a fact the catalog does not declare is a catalog gap: the mark is dropped and reported
        // (stats.completenessDropped, key "<classifier> undeclared <fact>"), never silently kept
        if (!cf || !cf.facts.some((x) => anc.includes(x))) {
          const key = `${k.id} undeclared ${id}`;
          if (!completenessDropped[key]) log(`  warning: ${k.id} claims completeness for ${id}, which its catalog completeFor does not declare; the mark is dropped`);
          completenessDropped[key] = (completenessDropped[key] ?? 0) + 1;
        } else {
          const conds = ((c.polarity === "deny" ? cf.deny : cf.affirm) ?? []);
          const sites = evidence.filter((e) => e.file);
          const holds = (e: Evidence) => conds.every((x) => completeness?.(x, e.file!, e.line) !== false);
          const ok = !conds.length || !sites.length || (c.polarity === "deny" ? sites.every(holds) : sites.some(holds));
          if (ok) c.complete = true;
          else completenessDropped[k.id] = (completenessDropped[k.id] ?? 0) + 1;
        }
      }
      if (opts.derivedFrom?.length) c.derivedFrom = opts.derivedFrom;
      if (k.id !== "human.assert") {
        const auto = opts.requires || opts.unless ? undefined : conditionsOf(fact, recent);
        const requires = opts.requires ?? auto?.requires ?? [], unless = opts.unless ?? auto?.unless ?? [];
        if (requires.length) c.requires = requires;
        if (unless.length) c.unless = unless;
      }
      recent.delete(fact.subject);
      if (fact.kind === "edge") recent.delete(fact.object);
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
      hasLabel: (n, l) => { read.add(l); const v = store.hasLabel(n, l); (recent.get(n) ?? recent.set(n, new Map()).get(n)!).set(`L|${n}|${l}`, v); tracking?.set(`L|${n}|${l}`, v); return v; },
      queries: (fn) => {
        const outer = tracking, mine = new Map<string, boolean>();
        tracking = mine;
        try { const value = fn(); return { value, held: [...mine].filter(([, v]) => v).map(([q]) => q), failed: [...mine].filter(([, v]) => !v).map(([q]) => q) }; }
        finally { if (outer) for (const [q, v] of mine) outer.set(q, v); tracking = outer; }
      },
      labels: (n, u) => { read.add("*label"); return store.labelFindings(n, u); },
      nodesWithLabel: (l) => { read.add(l); return store.nodesWithLabel(l); },
      edges: (t, o) => {
        read.add(t);
        const out = store.edges(t, o);
        // a read about specific endpoints is a condition of what the classifier then says about them (untrusted reads are not)
        if ((o?.from || o?.to) && !o.includeUntrusted) {
          const q = edgeQuery(t, o.from, o.to), v = out.length > 0;
          for (const n of [o.from, o.to]) if (n) (recent.get(n) ?? recent.set(n, new Map()).get(n)!).set(q, v);
          tracking?.set(q, v);
        }
        return out;
      },
      finding: (f) => { read.add(f.kind === "label" ? f.label : f.type); return store.finding(f); },
      claimsOf: (key) => store.claimsFor(key),
    };
    const t0 = performance.now();
    // a classifier that throws (a bug, or input it was not written for) loses its own claims, not the whole graph: the
    // error is logged and recorded (held-out run: one def-use crash on Habitica failed the build). Contract
    // violations still throw: they are the library's own invariants.
    try { await k.run(ctx); }
    catch (e) {
      if (e instanceof ContractViolation) throw e;
      failed[k.id] = String((e as Error)?.stack ?? e).split("\n").slice(0, 3).join(" | ").slice(0, 400);
      log(`  error: ${k.id} failed and was skipped: ${failed[k.id]}`);
    }
    timings[k.id] = Math.round(performance.now() - t0);
    emitted[k.id] = count;
    reads[k.id] = [...read].sort();
    const declared = declaredReads(k.id);
    const undeclared = reads[k.id]!.filter((x) => !readCovered(declared, x));
    if (undeclared.length) { undeclaredReads[k.id] = undeclared; log(`  warning: ${k.id} read ${undeclared.join(", ")}, which its catalog inputs do not declare`); }
    log(`  ${k.id}: ${count} claims, ${timings[k.id]} ms`);
  }
  for (const [id, n] of Object.entries(completenessDropped)) log(`  completeness: ${id} marked ${n} claim(s) complete outside its declared conditions; the mark was dropped`);
  for (const [id, n] of Object.entries(dropped.count)) log(`  dropped: ${id} made ${n} claim(s) the data cannot hold (stats.claimsDropped)`);
  return { order: order.map((k) => k.id), timings, emitted, rejected, reads, undeclaredReads, completenessDropped, failed, dropped };
}

/** Run-order edges: `after`, plus the reverse of `before`. Ids not in the catalog are errors; known but absent ones (disabled, another pack) are skipped. */
function predecessors<F>(cs: Classifier<F>[]): Map<string, string[]> {
  const ids = new Set(cs.map((c) => c.id));
  const preds = new Map<string, string[]>(cs.map((c) => [c.id, []]));
  for (const c of cs) {
    for (const d of c.after ?? []) {
      if (!classifierSpec(d)) throw new ContractViolation(`${c.id}: after names ${d}, which is not in the classifier catalog`);
      if (ids.has(d)) preds.get(c.id)!.push(d);
    }
    for (const d of c.before ?? []) {
      if (!classifierSpec(d)) throw new ContractViolation(`${c.id}: before names ${d}, which is not in the classifier catalog`);
      if (ids.has(d)) preds.get(d)!.push(c.id);
    }
  }
  return preds;
}

export function topoSort<F>(cs: Classifier<F>[]): Classifier<F>[] {
  const byId = new Map(cs.map((c) => [c.id, c]));
  const preds = predecessors(cs);
  const out: Classifier<F>[] = [];
  const state = new Map<string, number>();
  const visit = (c: Classifier<F>, path: string[]) => {
    const s = state.get(c.id);
    if (s === 2) return;
    if (s === 1) throw new ContractViolation(`classifier cycle: ${[...path, c.id].join(" → ")}`);
    state.set(c.id, 1);
    for (const d of preds.get(c.id)!) visit(byId.get(d)!, [...path, c.id]);
    state.set(c.id, 2);
    out.push(c);
  };
  for (const c of cs) visit(c, []);
  return out;
}

/** The label and relationship ids a classifier declares it reads (unify.labels reads every unification rule's sources). */
export function declaredReads(id: string): string[] {
  const spec = classifierSpec(id);
  if (!spec) return [];
  if (id === "unify.labels") return [...new Set([...spec.inputs.labels, ...spec.inputs.relationships, ...UNIFICATION_RULES.flatMap((u) => u.from)])];
  return [...spec.inputs.labels, ...spec.inputs.relationships];
}

const descendantsOf = (x: string) => (concept(x) ? conceptDescendants(x) : relationship(x) ? relationshipDescendants(x) : []);
const ancestorsOf = (x: string) => (concept(x) ? conceptAncestors(x) : relationship(x) ? relationshipAncestors(x) : [x]);
/** Is reading `x` covered by a declared input (the input itself or one of its refinements)? */
export const readCovered = (declared: readonly string[], x: string): boolean => x === "*label" || ancestorsOf(x).some((a) => declared.includes(a));

/**
 * PG-002: every classifier that emits something another reads (its declared inputs, refinements included) must be
 * ordered against the reader, either way: before it (`after`), or deliberately after it (`before`, or the emitter's own
 * `after` naming the reader). An unordered pair is correct only by the accident of array order.
 */
export function orderIssues<F>(cs: Classifier<F>[]): string[] {
  const preds = predecessors(cs);
  const closure = new Map<string, Set<string>>();
  const up = (id: string): Set<string> => {
    let s = closure.get(id);
    if (s) return s;
    s = new Set();
    closure.set(id, s);
    for (const d of preds.get(id) ?? []) { s.add(d); for (const x of up(d)) s.add(x); }
    return s;
  };
  const present = new Set(cs.map((c) => c.id));
  const issues: string[] = [];
  for (const c of cs) {
    for (const input of declaredReads(c.id)) {
      const emitters = new Set(descendantsOf(input).flatMap((d) => concept(d)?.classifiers ?? relationship(d)?.classifiers ?? []));
      for (const e of emitters) {
        if (e === c.id || !present.has(e) || up(c.id).has(e) || up(e).has(c.id)) continue;
        issues.push(`${c.id} reads ${input}, which ${e} emits, but the two are not ordered (add ${e} to its after, or to its before if it must not see that output)`);
      }
    }
  }
  return issues;
}

export type { GraphNode };
