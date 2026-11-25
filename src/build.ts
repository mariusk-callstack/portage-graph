// The build pipeline: extract → classify (claims) → reconcile (findings) → validate → materialise → snapshot.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runClassifiers, type Classifier } from "./classifiers/contract.js";
import { OccurrenceIndex } from "./ios/occurrence.js";
import { WorkspaceGraph, type EdgeRecord, type MaterialEdge, type MaterialNode } from "./graph/workspace-graph.js";
import { writeSnapshot, type SnapshotHeader } from "./graph/snapshot.js";
import { IOS_CLASSIFIERS } from "./ios/classifiers/index.js";
import { extractIos, type IosFacts, type IosOptions } from "./ios/extract.js";
import { factKey, type Claim, type EdgeFact, type Finding, type LabelFact, type Occurs } from "./model/claims.js";
import type { NodeRegistry } from "./model/nodes.js";
import v8 from "node:v8";
import { gunzipSync, gzipSync } from "node:zlib";
import { basisOf } from "./classifiers/catalog.js";
import { CACHE_VERSION, emptyCache, type ExtractCache } from "./ios/extract.js";
import { classifierSpec, labelDisplay, concept, isConcept, isRelationship, isRuntimeRelationship, ONTOLOGY_VERSION, RELATIONSHIP_MAPPINGS, unifiedRelationship, validateOntology } from "./ontology/index.js";
import { ClaimStore } from "./reconcile/store.js";

/** An engineer's decision (.portage/decisions.json). */
export interface Decision { subject: string; label?: string; type?: string; object?: string; polarity?: "affirm" | "deny"; note?: string }

export interface BuildOptions extends Omit<IosOptions, "cache"> {
  /** Incremental builds: an in-memory cache (kept by a long-running process), `true` for the one persisted in
   *  <root>/.portage/cache, or off (default). The graph is the same either way. */
  cache?: ExtractCache | boolean;
  /** Where to write the snapshot (default <root>/.portage/graph). `false` = do not write. */
  out?: string | false;
  decisions?: Decision[];
  /** Extra classifiers (plugins): reconciled with the built-ins as independent claim sources. */
  classifiers?: Classifier<IosFacts>[];
  /** Built-in classifiers to switch off by id. */
  disable?: string[];
}

export interface Escalation { key: string; status: string; fact: LabelFact | EdgeFact; confidence: number; reason: string; claims: { classifier: string; polarity: string; confidence: number }[] }

export interface BuildResult {
  graph: WorkspaceGraph;
  store: ClaimStore;
  nodes: NodeRegistry;
  facts: IosFacts;
  header: SnapshotHeader;
  escalations: Escalation[];
  files?: { graphFile: string; claimsFile: string };
  timings: Record<string, number>;
}

/** Facts whose disputes are worth a model's or an engineer's time: the ones that decide migration seams. */
const IMPORTANT = new Set(["app.screen", "app.component", "app.navigator", "app.state.holder.view-model", "app.state.holder.store", "app.navigation.coordinator", "app.service", "app.data.repository", "app.data.model", "app.navigates-to", "ios.arch.screen", "lang.inherits", "lang.conforms"]);

export async function build(rootArg: string, opts: BuildOptions = {}): Promise<BuildResult> {
  const root = resolve(rootArg);
  const log = opts.log ?? (() => {});
  const issues = validateOntology().filter((i) => i.severity === "error");
  if (issues.length) throw new Error(`ontology invalid: ${issues.map((i) => `${i.where}: ${i.message}`).join("; ")}`);
  const t0 = performance.now();
  const cacheFile = join(root, ".portage", "cache", "extract.v8.gz");
  let cache: ExtractCache | undefined = typeof opts.cache === "object" ? opts.cache : undefined;
  if (opts.cache === true) cache = loadCache(root);
  const { cache: _drop, ...rest } = opts;
  void _drop;
  const { facts, nodes } = await extractIos(root, { ...rest, ...(cache ? { cache } : {}) });
  if (opts.cache === true && cache) { try { mkdirSync(join(root, ".portage", "cache"), { recursive: true }); ensureGitignore(root); writeFileSync(cacheFile, gzipSync(v8.serialize(cache), { level: 1 })); } catch (e) { log(`cache not saved: ${(e as Error).message}`); } }
  const tExtract = performance.now() - t0;

  const store = new ClaimStore();
  const decisions = opts.decisions ?? loadDecisions(root);
  const human: Classifier<IosFacts> = {
    id: "human.assert",
    after: IOS_CLASSIFIERS.map((c) => c.id),
    run(ctx) {
      for (const d of decisions) {
        if (!nodes.has(d.subject)) { log(`decision skipped (unknown node ${d.subject})`); continue; }
        const e = [{ construct: "engineer decision", ...(d.note ? { note: d.note } : {}) }];
        if (d.label) ctx.label(d.subject, d.label, 1, e, { polarity: d.polarity ?? "affirm" });
        else if (d.type && d.object && nodes.has(d.object)) ctx.edge(d.subject, d.type, d.object, 1, e, { polarity: d.polarity ?? "affirm" });
      }
    },
  };
  const domains = loadDomains(root);
  const domainClassifier: Classifier<IosFacts> = {
    id: "model.domain",
    after: ["unify.labels"],
    run(ctx) {
      for (const d of domains) {
        if (!nodes.has(d.node)) { log(`domain skipped (unknown node ${d.node})`); continue; }
        ctx.label(d.node, "domain.feature", Math.min(1, Math.max(0, d.confidence)), [{ construct: `domain ${d.name}`, note: `by ${d.by ?? "llm"}${d.note ? `: ${d.note}` : ""}` }], { attrs: { name: d.name, by: d.by ?? "llm" } });
      }
    },
  };
  const disabled = new Set(opts.disable ?? []);
  const classifiers = [...IOS_CLASSIFIERS.filter((c) => !disabled.has(c.id)), ...(opts.classifiers ?? []), ...(decisions.length ? [human] : []), ...(domains.length ? [domainClassifier] : [])];
  const t1 = performance.now();
  const occurrences = new OccurrenceIndex(facts.files.values());
  const run = await runClassifiers(classifiers, facts, nodes, store, log, (file, line, col) => occurrences.at(file, line, col));
  const tClassify = performance.now() - t1;

  const t2 = performance.now();
  const findings = store.allFindings();
  for (const f of findings) {
    const id = f.fact.kind === "label" ? f.fact.label : f.fact.type;
    if (!(f.fact.kind === "label" ? isConcept(id) : isRelationship(id))) throw new Error(`undeclared ${f.fact.kind} ${id}`);
  }
  const graph = materialise(nodes, findings, store);
  const escalations: Escalation[] = findings.filter((f) => (f.status === "disputed" || f.status === "conditional") && IMPORTANT.has(f.fact.kind === "label" ? f.fact.label : unifiedRelationship(f.fact.type) ?? f.fact.type))
    .map((f) => ({ key: f.key, status: f.status, fact: f.fact as LabelFact | EdgeFact, confidence: f.confidence, reason: f.reason, claims: store.claimsFor(f.key).map((c) => ({ classifier: c.classifier, polarity: c.polarity, confidence: c.confidence })) }));
  const tMaterialise = performance.now() - t2;

  const stats = graphStats(graph, findings, store);
  const header: SnapshotHeader = {
    format: "portage-graph/1", ontologyVersion: ONTOLOGY_VERSION, createdAt: new Date().toISOString(), root, platform: "ios",
    stats: { ...stats, projectKind: facts.kind.primary, index: facts.index ? { source: facts.index.source, files: facts.index.files, occurrences: facts.index.occurrences, staleFiles: facts.index.staleFiles.length, mangledNamesDemangled: facts.index.demangled.size } : null, classifierTimingsMs: run.timings, claimsByClassifier: run.emitted, escalations: escalations.length, extractTimingsMs: facts.timings },
  };
  const timings = { extract: Math.round(tExtract), classify: Math.round(tClassify), materialise: Math.round(tMaterialise) };
  const out = opts.out === false ? undefined : (opts.out ?? join(root, ".portage", "graph"));
  if (out && !opts.out) ensureGitignore(root);
  const files = out ? writeSnapshot(out, header, graph, store.allClaims()) : undefined;
  return { graph, store, nodes, facts, header, escalations, ...(files ? { files } : {}), timings };
}

/** .portage/ holds working files only: make sure it is never committed. */
function ensureGitignore(root: string) {
  const gi = join(root, ".portage", ".gitignore");
  if (!existsSync(gi)) { mkdirSync(join(root, ".portage"), { recursive: true }); writeFileSync(gi, "# portage-graph working files (index build, graph snapshots): never committed\n*\n"); }
}

/** The incremental cache persisted by CLI builds (empty when there is none or it is from another version). */
export function loadCache(root: string): ExtractCache {
  try { const c = v8.deserialize(gunzipSync(readFileSync(join(root, ".portage", "cache", "extract.v8.gz")))) as ExtractCache; if (c.version === CACHE_VERSION) return c; } catch { /* none yet, or unreadable */ }
  return emptyCache();
}

/** A domain classification recorded by an agent or an engineer (.portage/domains.json). */
export interface DomainClassification { node: string; name: string; confidence: number; by?: string; note?: string }
export function loadDomains(root: string): DomainClassification[] {
  const p = join(root, ".portage", "domains.json");
  if (!existsSync(p)) return [];
  try { return JSON.parse(readFileSync(p, "utf8")) as DomainClassification[]; } catch { return []; }
}
export function saveDomains(root: string, ds: DomainClassification[]) {
  mkdirSync(join(root, ".portage"), { recursive: true });
  ensureGitignore(root);
  writeFileSync(join(root, ".portage", "domains.json"), JSON.stringify(ds, null, 1));
}

function loadDecisions(root: string): Decision[] {
  const p = join(root, ".portage", "decisions.json");
  if (!existsSync(p)) return [];
  try { return JSON.parse(readFileSync(p, "utf8")) as Decision[]; } catch { return []; }
}

const MAPPING = new Map(RELATIONSHIP_MAPPINGS.map((m) => [m.platform, m]));

/** A finding's basis: a fact if any supporting classifier states facts, else an inference, else derived. */
function basisFor(claims: readonly { classifier: string; basis?: "fact" | "inference" }[]): "fact" | "inference" | "derived" {
  const bs = claims.map((c) => { if (c.basis) return c.basis; const s = classifierSpec(c.classifier); return s ? basisOf(s) : "inference"; });
  return bs.includes("fact") ? "fact" : bs.includes("inference") ? "inference" : "derived";
}
/** Provenance in written form: `swiftui:View` on the same node, `ios:Service @t:App/X` elsewhere, `ios.uikit.push A -> B` for edges. */
function provenance(keys: string[], subject: string): string[] | undefined {
  const out = [...new Set(keys.map((k) => {
    const p = k.split("|");
    if (p[0] === "L") return p[1] === subject ? labelDisplay(p[2]!) : `${labelDisplay(p[2]!)} @${p[1]}`;
    return `${p[2]} ${p[1]} -> ${p[3]}${p[4] ? ` [${p[4]}]` : ""}`;
  }))].slice(0, 6);
  return out.length ? out : undefined;
}

function materialise(nodes: NodeRegistry, findings: Finding[], store: ClaimStore): WorkspaceGraph {
  const g = new WorkspaceGraph();
  const labels = new Map<string, MaterialNode["labels"]>();
  for (const f of findings) {
    if (f.fact.kind !== "label" || f.status === "denied") continue;
    const c = concept(f.fact.label)!;
    const support = store.claimsFor(f.key).filter((x) => f.support.includes(x.id));
    const classifiers = [...new Set(support.map((x) => x.classifier))].sort();
    const from = provenance(support.flatMap((x) => x.derivedFrom ?? []), f.fact.subject);
    (labels.get(f.fact.subject) ?? labels.set(f.fact.subject, []).get(f.fact.subject)!).push({
      label: f.fact.label, term: f.fact.label === "domain.feature" && typeof f.attrs?.name === "string" ? `domain:${f.attrs.name}` : labelDisplay(f.fact.label), layer: c.layer, basis: basisFor(support), ...(from ? { from } : {}), status: f.status, confidence: round(f.confidence), classifiers,
      ...(f.status !== "single" && f.status !== "agreed" ? { reason: f.reason } : {}), ...(f.attrs ? { attrs: f.attrs } : {}),
    });
  }
  for (const n of nodes.all()) g.addNode({ ...n, labels: labels.get(n.id) ?? [] });
  const occurs = occursOf(store);
  for (const f of findings) {
    if (f.fact.kind !== "edge" || f.status === "denied") continue;
    const claims = store.claimsFor(f.key).filter((x) => f.support.includes(x.id));
    const oc = isRuntimeRelationship(f.fact.type) ? occurs(f.key) : undefined;
    const m = MAPPING.get(f.fact.type);
    const unified = unifiedRelationship(f.fact.type);
    const e: MaterialEdge = {
      id: factKey(f.fact).slice(2), type: f.fact.type, source: f.fact.subject, target: f.fact.object, ...(f.fact.variant ? { variant: f.fact.variant } : {}), basis: basisFor(claims),
      ...(provenance(claims.flatMap((x) => x.derivedFrom ?? []), f.fact.subject) ? { from: provenance(claims.flatMap((x) => x.derivedFrom ?? []), f.fact.subject) } : {}),
      status: f.status, confidence: round(f.confidence),
      classifiers: [...new Set(claims.map((x) => x.classifier))].sort(),
      ...(unified && unified !== f.fact.type ? { unified } : {}),
      ...(oc ? { occurs: oc } : {}),
      ...(f.attrs || m?.attrs ? { attrs: { ...(m?.attrs ?? {}), ...(f.attrs ?? {}) } } : {}),
      evidence: records(claims),
    };
    g.addEdge(e);
  }
  return g;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** The sites behind an edge, one record each (at most 8 per claim are kept; unconditional ones are preferred when full). */
function records(claims: readonly Claim[]): EdgeRecord[] {
  const out: EdgeRecord[] = [];
  const seen = new Set<string>();
  for (const c of claims) for (const x of c.evidence) {
    const k = `${x.file}|${x.line}|${x.col}|${x.construct}|${c.classifier}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      ...(x.file ? { file: x.file } : {}), ...(x.line ? { line: x.line } : {}), ...(x.col ? { col: x.col } : {}), construct: x.construct, classifier: c.classifier,
      confidence: round(x.confidence ?? c.confidence), basis: x.basis ?? basisFor([c]), ...(x.cond !== undefined ? { cond: x.cond } : {}), ...(x.under ? { under: x.under } : {}),
    });
  }
  return out;
}

/**
 * How a runtime edge can occur. Per supporting claim: its own sites (any unconditional → always; all conditional →
 * may; otherwise unknown; sites with no position are neutral), AND what it was derived from (a navigation through a
 * call happens only when both the call and the navigation it reaches happen), where several inputs combine with OR
 * (a roll-up holds whenever any member's edge does). Across claims: OR. Order: always > unknown > may.
 */
function occursOf(store: ClaimStore): (key: string) => Occurs | undefined {
  const memo = new Map<string, Occurs | undefined>();
  const rank = { may: 0, unknown: 1, always: 2 } as const;
  const or = (xs: (Occurs | undefined)[]) => xs.reduce<Occurs | undefined>((a, b) => (b === undefined ? a : a === undefined || rank[b] > rank[a] ? b : a), undefined);
  const and = (a: Occurs | undefined, b: Occurs | undefined): Occurs | undefined => (a === undefined ? b : b === undefined ? a : rank[a] < rank[b] ? a : b);
  const own = (o: Claim["occ"]): Occurs | undefined => (!o ? undefined : o.always ? "always" : o.unknown ? "unknown" : o.may ? "may" : undefined);
  const visit = (key: string): Occurs | undefined => {
    if (memo.has(key)) return memo.get(key);
    memo.set(key, undefined); // cycle guard
    const f = store.findingByKey(key);
    if (!f || f.fact.kind !== "edge" || !isRuntimeRelationship(f.fact.type)) return undefined;
    const claims = store.claimsFor(key).filter((c) => f.support.includes(c.id));
    const per = claims.map((c) => {
      const inputs = (c.derivedFrom ?? []).filter((k) => k.startsWith("E|")).map(visit);
      const from = or(inputs);
      const mine = own(c.occ);
      return mine === undefined && from === undefined ? "unknown" : and(mine, from);
    });
    const r = or(per) ?? "unknown";
    memo.set(key, r);
    return r;
  };
  return visit;
}

export function graphStats(g: WorkspaceGraph, findings: Finding[], store: ClaimStore): Record<string, unknown> {
  const status: Record<string, number> = {};
  for (const f of findings) status[`${f.fact.kind}:${f.status}`] = (status[`${f.fact.kind}:${f.status}`] ?? 0) + 1;
  const kinds: Record<string, number> = {};
  for (const n of g.nodes()) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1;
  const edgeTypes: Record<string, number> = {};
  for (const e of g.edges()) edgeTypes[e.type] = (edgeTypes[e.type] ?? 0) + 1;
  const labelCounts: Record<string, number> = {};
  for (const n of g.nodes()) for (const l of n.labels) if (l.status === "agreed" || l.status === "single" || l.status === "resolved") labelCounts[l.label] = (labelCounts[l.label] ?? 0) + 1;
  return { nodes: g.order, edges: g.size, claims: store.size.claims, facts: store.size.facts, findingStatus: status, nodeKinds: kinds, edgeTypes, labelCounts };
}
