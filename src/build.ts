// The build pipeline: detect platforms → extract (each pack, one node registry) → classify (claims) → unify →
// reconcile (findings) → validate → materialise → snapshot.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { runClassifiers, withoutClassifiers, type Classifier, type OccurrenceLookup } from "./classifiers/contract.js";
import { WorkspaceGraph, type EdgeRecord, type MaterialEdge, type MaterialNode } from "./graph/workspace-graph.js";
import { parseGlobalId, readHeader, readSnapshot, writeSnapshot, type SnapshotHeader } from "./graph/snapshot.js";
import { deltaToNdjson, diffClaims, diffGraphs } from "./graph/delta.js";
import { factKey, isTrusted, type Claim, type EdgeFact, type Finding, type LabelFact, type Occurs } from "./model/claims.js";
import { ids, NodeRegistry } from "./model/nodes.js";
import v8 from "node:v8";
import { gunzipSync, gzipSync } from "node:zlib";
import { basisOf } from "./classifiers/catalog.js";
import { classifierSpec, familyOf, labelDisplay, concept, isConcept, isRelationship, isRuntimeRelationship, ONTOLOGY_VERSION, ontologyDigest, RELATIONSHIP_MAPPINGS, unifiedRelationship, validateOntology } from "./ontology/index.js";
import type { PlatformId } from "./ontology/types.js";
import { bindFacts, type PackOptions, type PlatformPack } from "./platform/pack.js";
import { detectPlatforms, PACKS, resolvePacks, validatePacks } from "./platform/registry.js";
import { ClaimStore } from "./reconcile/store.js";
import { agreement } from "./reconcile/agreement.js";
import { checkShapes } from "./ontology/shapes.js";
import { unifyClassifiers, type PackFacts } from "./unify/unify.js";
import { loadVotes, modelRolesClassifier, type VoteApplication } from "./llm/role-votes.js";
import { loadNavVotes, modelNavigationClassifier, type NavApplication } from "./llm/nav-votes.js";

/** Incremental caches by platform pack (each pack's own shape and version). */
export type BuildCache = Partial<Record<PlatformId, unknown>>;
const CACHE_FILE = (root: string) => join(root, ".portage", "cache", "build.v8.gz");

/**
 * An engineer's decision (.portage/decisions.json). For a cross-platform relationship (x.*) one endpoint may be a node
 * of another workspace, written as its global id `<workspace>:<id>`; it enters this graph as the foreign node
 * `xw:<workspace>:<id>`. `attrs` are the relationship's attributes (x.*: method, default human; confidence).
 */
export interface Decision { subject: string; label?: string; type?: string; object?: string; polarity?: "affirm" | "deny"; note?: string; attrs?: Record<string, string | number | boolean> }

/** Shared build options, plus every pack's own (PackOptions; iOS adds indexStore, useRecordedIndex, exclude). */
export interface BuildOptions extends PackOptions {
  log?: (m: string) => void;
  /** Incremental builds: an in-memory cache (kept by a long-running process), `true` for the one persisted in
   *  <root>/.portage/cache, or off (default). The graph is the same either way. */
  cache?: BuildCache | boolean;
  /** Write <out>/delta.ndjson: what changed since the snapshot already there (added, updated, removed). */
  delta?: boolean;
  /** The workspace's name: the first part of global node ids (`<workspace>:<id>`); default the root folder's name. */
  workspace?: string;
  /** Platforms to analyse; detected from the workspace when omitted (see platform/registry.ts). */
  platforms?: PlatformId[];
  /** Where to write the snapshot (default <root>/.portage/graph). `false` = do not write. */
  out?: string | false;
  decisions?: Decision[];
  /** Extra classifiers (plugins): reconciled with the built-ins as independent claim sources. They read the facts of
   *  every active pack, by platform id. */
  classifiers?: Classifier<PackFacts>[];
  /** Built-in classifiers to switch off by id. */
  disable?: string[];
  /**
   * Throw on data a build otherwise drops and reports (a malformed node, a claim about an unknown node, a confidence
   * out of range): for tests, so a bug stays visible. Default off: one bad fact loses itself, not the graph
   * (header stats.nodesDropped / claimsDropped). Also on with PORTAGE_GRAPH_STRICT=1.
   */
  strict?: boolean;
}

export interface Escalation { key: string; status: string; fact: LabelFact | EdgeFact; confidence: number; reason: string; claims: { classifier: string; polarity: string; confidence: number }[] }
/**
 * A trusted finding worth a reviewer's time because of its impact, not its disagreement: it touches a hub node (many
 * trusted edges) and rests on one independent group of classifiers, so unanimous agreement cannot catch a shared mistake.
 */
export interface ReviewItem { key: string; status: string; fact: LabelFact | EdgeFact; confidence: number; impact: number; reason: string; classifiers: string[] }

export interface BuildResult {
  /** Impact-ranked review queue (see ReviewItem). */
  review: ReviewItem[];
  graph: WorkspaceGraph;
  store: ClaimStore;
  nodes: NodeRegistry;
  /** The facts each active pack read, by platform. */
  facts: PackFacts;
  /** The active packs, bases first. */
  packs: PlatformPack[];
  header: SnapshotHeader;
  escalations: Escalation[];
  files?: { graphFile: string; claimsFile: string };
  timings: Record<string, number>;
  /** Label and relationship ids each classifier queried during this build (checked against declared inputs). */
  reads: Record<string, string[]>;
  /** Reads a classifier made that its catalog inputs do not declare (empty when the catalog is honest). */
  undeclaredReads: Record<string, string[]>;
}

/** Facts whose disputes are worth a model's or an engineer's time: the ones that decide migration seams (packs add their own). */
const IMPORTANT = ["app.screen", "app.component", "app.navigator", "app.state.holder.view-model", "app.state.holder.store", "app.navigation.coordinator", "app.service", "app.data.repository", "app.data.model", "app.navigates-to", "lang.inherits", "lang.conforms"];

export async function build(rootArg: string, opts: BuildOptions = {}): Promise<BuildResult> {
  const root = resolve(rootArg);
  const log = opts.log ?? (() => {});
  const issues = validateOntology().filter((i) => i.severity === "error");
  if (issues.length) throw new Error(`ontology invalid: ${issues.map((i) => `${i.where}: ${i.message}`).join("; ")}`);
  const packIssues = validatePacks();
  if (packIssues.length) throw new Error(`platform packs invalid: ${packIssues.join("; ")}`);
  const detection = opts.platforms ? undefined : detectPlatforms(root);
  for (const u of detection?.unsupported ?? []) log(`platform ${u.name} detected (${u.evidence}) but not supported yet: not analysed`);
  const ids = opts.platforms ?? detection!.packs.map((d) => d.pack);
  if (!ids.length) throw new Error(`no supported platform found in ${root}${detection?.unsupported.length ? ` (recognised but not supported: ${detection.unsupported.map((u) => u.name).join(", ")})` : ""}; supported: ${PACKS.map((p) => p.name).join("; ")}`);
  const packs = resolvePacks(ids);
  log(`platforms: ${packs.map((p) => p.id).join(", ")}${detection ? ` (${detection.packs.map((d) => `${d.pack}: ${d.evidence.slice(0, 2).join(", ")}`).join("; ")})` : ""}`);

  const t0 = performance.now();
  const cache: BuildCache | undefined = typeof opts.cache === "object" ? opts.cache : opts.cache === true ? loadCache(root) : undefined;
  const strict = opts.strict ?? process.env["PORTAGE_GRAPH_STRICT"] === "1";
  const nodes = new NodeRegistry({ languages: new Set(packs.flatMap((p) => p.languages)), strict });
  const facts: PackFacts = new Map();
  const { cache: _drop, classifiers: _extra, platforms: _p, decisions: _d, out: _o, disable: _x, workspace: _w, delta: _dl, ...options } = opts;
  void _drop; void _extra; void _p; void _d; void _o; void _x; void _w; void _dl;
  for (const p of packs) {
    if (!p.extract) { facts.set(p.id, facts.get(p.extends![0]!)); continue; } // an extension reads its base's facts
    if (cache && p.cache && !cache[p.id]) cache[p.id] = p.cache.empty();
    facts.set(p.id, await p.extract(root, { nodes, ...(cache?.[p.id] ? { cache: cache[p.id] } : {}), log, options: options as Record<string, unknown> }));
  }
  if (opts.cache === true && cache) { try { mkdirSync(join(root, ".portage", "cache"), { recursive: true }); ensureGitignore(root); writeFileSync(CACHE_FILE(root), gzipSync(v8.serialize(cache), { level: 1 })); } catch (e) { log(`cache not saved: ${(e as Error).message}`); } }
  const tExtract = performance.now() - t0;

  const store = new ClaimStore();
  const workspace = opts.workspace ?? basename(root);
  const decisions = foreignEndpoints(opts.decisions ?? loadDecisions(root), nodes, workspace, log);
  const human: Classifier<PackFacts> = {
    id: "human.assert",
    after: [...packs.flatMap((p) => p.classifiers.map((c) => c.id)), "unify.labels", "unify.reach"],
    run(ctx) {
      for (const d of decisions) {
        if (!nodes.has(d.subject)) { log(`decision skipped (unknown node ${d.subject})`); continue; }
        // one mistyped decision must not stop the build (it used to throw): it is skipped and said so (PG-091)
        if (d.label && !isConcept(d.label)) { log(`decision skipped (unknown label ${d.label} on ${d.subject})`); continue; }
        if (!d.label && d.type && !isRelationship(d.type)) { log(`decision skipped (unknown relationship ${d.type} from ${d.subject})`); continue; }
        if (!d.label && d.type && d.object && !nodes.has(d.object)) { log(`decision skipped (unknown node ${d.object})`); continue; }
        if (!d.label && !(d.type && d.object)) { log(`decision skipped (${d.subject}: neither a label nor a relationship type and object)`); continue; }
        const e = [{ construct: "engineer decision", ...(d.note ? { note: d.note } : {}) }];
        if (d.label) ctx.label(d.subject, d.label, 1, e, { polarity: d.polarity ?? "affirm" });
        else if (d.type && d.object && nodes.has(d.object)) {
          const attrs = { ...(familyOf(d.type) === "cross-platform" ? { method: "human" } : {}), ...(d.attrs ?? {}) };
          ctx.edge(d.subject, d.type, d.object, 1, e, { polarity: d.polarity ?? "affirm", ...(Object.keys(attrs).length ? { attrs } : {}) });
        }
      }
    },
  };
  const domains = loadDomains(root);
  const domainClassifier: Classifier<PackFacts> = {
    id: "model.domain",
    after: ["unify.labels"],
    run(ctx) {
      for (const d of domains) {
        if (!nodes.has(d.node)) { log(`domain skipped (unknown node ${d.node})`); continue; }
        ctx.label(d.node, "domain.feature", Math.min(1, Math.max(0, d.confidence)), [{ construct: `domain ${d.name}`, note: `by ${d.by ?? "llm"}${d.note ? `: ${d.note}` : ""}` }], { attrs: { name: d.name, by: d.by ?? "llm" } });
      }
    },
  };
  // model role votes (model.roles): cached answers only, never a model call (src/llm/role-votes.ts)
  const votes = opts.disable?.includes("model.roles") ? undefined : loadVotes(root);
  const voteStats: VoteApplication = { applied: 0, confirmed: 0, refined: 0, noRole: 0, disagreed: 0, split: 0, stale: 0, unknown: 0 };
  const navVotes = opts.disable?.includes("ios.model.navigation") || !packs.some((p) => p.id === "ios") ? undefined : loadNavVotes(root);
  const navStats: NavApplication = { emitted: 0, unknown: 0, split: 0, stale: 0, missingNode: 0, wrongKind: 0 };
  const disabled = new Set(opts.disable ?? []);
  // disabled ones are left out with the order kept across them (one list: a unify rule may run after a pack's classifier)
  const own = withoutClassifiers([...packs.flatMap((p) => p.classifiers.map((c) => bindFacts(c, facts.get(p.id)))) as Classifier<PackFacts>[], ...unifyClassifiers(packs)], disabled);
  const classifiers = [...own, ...(opts.classifiers ?? []), ...(decisions.length ? [human] : []), ...(domains.length ? [domainClassifier] : []), ...(votes?.entries.length ? [modelRolesClassifier<PackFacts>(root, votes, nodes, voteStats, log)] : []), ...(navVotes?.entries.length ? [modelNavigationClassifier<PackFacts>(root, navVotes, nodes, navStats, log)] : [])];
  const t1 = performance.now();
  const lookups = packs.flatMap((p) => (p.occurrence ? [p.occurrence(facts.get(p.id))] : [])) as OccurrenceLookup[];
  const occurrence: OccurrenceLookup = (file, line, col) => { for (const l of lookups) { const o = l(file, line, col); if (o) return o; } return undefined; };
  // mechanical evidence check: cited files exist and cited lines are within them
  const lineCounts = new Map<string, number>();
  const checkEvidence = (file: string, line?: number) => {
    let n = lineCounts.get(file);
    if (n === undefined) {
      const abs = isAbsolute(file) ? file : join(root, file);
      // a directory, bundle or asset folder exists without lines
      try { n = statSync(abs).isDirectory() ? Number.MAX_SAFE_INTEGER : readFileSync(abs, "utf8").split("\n").length; } catch { n = -1; }
      lineCounts.set(file, n);
    }
    return n >= 0 && (!line || line <= n);
  };
  const conds = packs.flatMap((p) => (p.completeness ? [p.completeness(facts.get(p.id))] : []));
  const completeness = (cond: string, file: string, line?: number) => { for (const c of conds) { const v = c[cond]?.(file, line); if (v !== undefined) return v; } return undefined; };
  const run = await runClassifiers(classifiers, facts, nodes, store, log, occurrence, checkEvidence, completeness, { strict });
  if (nodes.invalid.length) log(`  dropped: ${nodes.invalid.length} malformed node(s), first: ${nodes.invalid[0]!.id}: ${nodes.invalid[0]!.reason.slice(0, 200)} (stats.nodesDropped)`);
  const rejectedEvidence = Object.values(run.rejected).reduce((a, b) => a + b, 0);
  if (rejectedEvidence) log(`evidence check: ${rejectedEvidence} claim(s) set aside (cited file or line missing): ${JSON.stringify(run.rejected)}`);
  // truth maintenance: findings derived only from inputs that later lost trust become conditional (PG-007)
  const tms = store.settleDerivations();
  if (tms.conditional) log(`truth maintenance: ${tms.conditional} finding(s) conditional (every justification lost an input or a condition)`);
  if (tms.cycles) log(`acyclic relationships: ${tms.cycles} edge(s) disputed, each closing a cycle (PG-006)`);
  const tClassify = performance.now() - t1;

  const t2 = performance.now();
  const findings = store.allFindings();
  for (const f of findings) {
    const id = f.fact.kind === "label" ? f.fact.label : f.fact.type;
    if (!(f.fact.kind === "label" ? isConcept(id) : isRelationship(id))) throw new Error(`undeclared ${f.fact.kind} ${id}`);
  }
  const graph = materialise(nodes, findings, store);
  const important = new Set([...IMPORTANT, ...packs.flatMap((p) => p.important ?? [])]);
  const escalations: Escalation[] = findings.filter((f) => (f.status === "disputed" || f.status === "conditional") && important.has(f.fact.kind === "label" ? f.fact.label : unifiedRelationship(f.fact.type) ?? f.fact.type))
    .map((f) => ({ key: f.key, status: f.status, fact: f.fact as LabelFact | EdgeFact, confidence: f.confidence, reason: f.reason, claims: store.claimsFor(f.key).map((c) => ({ classifier: c.classifier, polarity: c.polarity, confidence: c.confidence })) }));
  const review = reviewQueue(findings, store, packs);
  const tMaterialise = performance.now() - t2;

  const stats = graphStats(graph, findings, store);
  // how often heuristic classifiers agree with the ones that check them, where a checker covers the file (PG-148)
  const checks = packs.flatMap((p) => p.crossChecks ?? []);
  const agreed = checks.length ? agreement(store, checks, (file) => nodes.get(`file:${file}`)?.attrs?.["fs.indexed"] as boolean | undefined) : {};
  // shapes (PG-006): cardinality checks over the trusted graph; violations are logged, counts go in the header
  const shapeResults = checkShapes(graph);
  for (const r of shapeResults) if (r.violations && r.severity !== "info") log(`shape ${r.shape} (${r.severity}): ${r.violations} of ${r.focus} nodes, e.g. ${r.examples.slice(0, 3).join(", ")}`);
  const header: SnapshotHeader = {
    format: "portage-graph/1", ontologyVersion: ONTOLOGY_VERSION, ontologyDigest: ontologyDigest(), createdAt: new Date().toISOString(), root, revision: 1, workspace, platforms: packs.map((p) => p.id),
    ...(detection?.unsupported.length ? { unsupported: detection.unsupported } : {}),
    stats: { ...stats, platforms: Object.fromEntries(packs.map((p) => [p.id, p.stats?.(facts.get(p.id)) ?? {}])), shapes: Object.fromEntries(shapeResults.filter((r) => r.violations).map((r) => [r.shape, r.violations])), ...(Object.keys(run.completenessDropped).length ? { completenessDropped: run.completenessDropped } : {}), ...(tms.cycles ? { cyclesBroken: tms.cycles } : {}), ...(Object.keys(run.failed).length ? { classifiersFailed: run.failed } : {}), ...(nodes.invalid.length ? { nodesDropped: { count: nodes.invalid.length, samples: nodes.invalid.slice(0, 5) } } : {}), ...(Object.keys(run.dropped.count).length ? { claimsDropped: run.dropped } : {}), ...(Object.keys(agreed).length ? { agreement: agreed } : {}), classifierTimingsMs: run.timings, claimsByClassifier: run.emitted, escalations: escalations.length, review: review.length, ...(votes?.entries.length ? { modelVotes: { ...voteStats } } : {}), ...(navVotes?.entries.length ? { modelNavigationVotes: { ...navStats } } : {}), ...(rejectedEvidence ? { evidenceRejected: run.rejected } : {}) },
  };
  const timings = { extract: Math.round(tExtract), classify: Math.round(tClassify), materialise: Math.round(tMaterialise) };
  const out = opts.out === false ? undefined : (opts.out ?? join(root, ".portage", "graph"));
  const previous = out ? readHeader(join(out, "graph.ndjson")) : undefined;
  // a new revision only when the content changed (SnapshotHeader.digest); an unchanged rebuild keeps its revision
  header.revision = (previous?.revision ?? 0) + 1;
  const revisionFor = (digest: string) => (previous?.digest === digest ? previous.revision : (previous?.revision ?? 0) + 1);
  const before = out && opts.delta && previous ? (await readSnapshot(join(out, "graph.ndjson"))).graph : undefined;
  const claimsBefore = before ? readClaimIds(join(out as string, "claims.ndjson")) : undefined;
  if (out && !opts.out) ensureGitignore(root);
  const claims = store.allClaims();
  const files = out ? writeSnapshot(out, header, graph, claims, { revisionFor }) : undefined;
  if (out && previous && files && files.revision === previous.revision) log(`unchanged: revision ${files.revision} kept (digest ${files.digest})`);
  else if (out && before && previous) {
    const d = diffGraphs(before, graph, previous.revision ?? 0, header.revision);
    if (previous.digest) d.fromDigest = previous.digest;
    d.toDigest = header.digest!;
    if (previous.ontologyDigest !== header.ontologyDigest) { d.ontologyChanged = true; log(`  warning: the previous snapshot was built with another ontology (${previous.ontologyDigest ?? "unknown"} → ${header.ontologyDigest}): the delta includes vocabulary changes`); }
    d.claims = diffClaims(claimsBefore ?? [], claims);
    const text = deltaToNdjson(d);
    writeFileSync(join(out, "delta.ndjson"), text);
    // the chain: one file per step, so a reader that missed a build can catch up (applyDeltas)
    mkdirSync(join(out, "deltas"), { recursive: true });
    writeFileSync(join(out, "deltas", `${d.fromRevision}-${d.toRevision}.ndjson`), text);
    log(`delta ${d.fromRevision} → ${d.toRevision}: nodes +${d.nodes.added.length} ~${d.nodes.updated.length} -${d.nodes.removed.length} renamed ${d.nodes.renamed.length}, edges +${d.edges.added.length} ~${d.edges.updated.length} -${d.edges.removed.length}, claims +${d.claims.added.length} -${d.claims.removed.length}`);
  }
  return { graph, store, nodes, facts, packs, header, escalations, review, ...(files ? { files } : {}), timings, reads: run.reads, undeclaredReads: run.undeclaredReads };
}

/** Core namespaces of structure (files, source-level code facts, build wiring); each pack adds its own (`structure`). */
const CORE_STRUCTURE = ["fs", "lang", "build"];
/** Is a label or relationship type structure, whose findings a reviewer does not need ranked (files, declarations, build wiring)? */
export function structural(packs: readonly PlatformPack[] = PACKS): (id: string) => boolean {
  const ns = new Set([...CORE_STRUCTURE, ...packs.flatMap((p) => p.structure ?? [])]);
  return (id) => { const dot = id.indexOf("."); return dot > 0 && ns.has(id.slice(0, dot)); };
}
/**
 * Impact-ranked review: trusted platform / architecture findings on hub nodes (top 2% by trusted edges, at least 20)
 * that rest on a single independent classifier group. Highest impact first, at most 100.
 */
export function reviewQueue(findings: Finding[], store: ClaimStore, packs: readonly PlatformPack[] = PACKS): ReviewItem[] {
  const isStructure = structural(packs);
  const degree = new Map<string, number>();
  for (const f of findings) if (f.fact.kind === "edge" && isTrusted(f)) { degree.set(f.fact.subject, (degree.get(f.fact.subject) ?? 0) + 1); degree.set(f.fact.object, (degree.get(f.fact.object) ?? 0) + 1); }
  const ds = [...degree.values()].sort((a, b) => b - a);
  const cut = Math.max(20, ds[Math.floor(ds.length * 0.02)] ?? 20);
  const out: ReviewItem[] = [];
  for (const f of findings) {
    if (!isTrusted(f) || f.groups.length > 1) continue;
    const id = f.fact.kind === "label" ? f.fact.label : f.fact.type;
    if (isStructure(id)) continue;
    const ends = f.fact.kind === "edge" ? [f.fact.subject, f.fact.object] : [f.fact.subject];
    const hubs = ends.filter((n) => (degree.get(n) ?? 0) >= cut);
    if (!hubs.length) continue;
    const impact = ends.reduce((a, n) => a + (degree.get(n) ?? 0), 0);
    const classifiers = [...new Set(store.claimsFor(f.key).filter((c) => f.support.includes(c.id)).map((c) => c.classifier))];
    out.push({ key: f.key, status: f.status, fact: f.fact as LabelFact | EdgeFact, confidence: f.confidence, impact, classifiers,
      reason: `hub ${hubs.map((h) => `${h} (${degree.get(h)} trusted edges)`).join(", ")}; one independent group (${f.groups.join(", ") || "none"})` });
  }
  // at most 5 items per hub, so one very connected node (an icon enum, a logger) does not fill the queue
  const perHub = new Map<string, number>();
  const kept: ReviewItem[] = [];
  for (const x of out.sort((a, b) => b.impact - a.impact || a.key.localeCompare(b.key))) {
    const ends = x.fact.kind === "edge" ? [x.fact.subject, x.fact.object] : [x.fact.subject];
    const hub = ends.sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0))[0]!;
    if ((perHub.get(hub) ?? 0) >= 5) continue;
    perHub.set(hub, (perHub.get(hub) ?? 0) + 1);
    kept.push(x);
    if (kept.length >= 100) break;
  }
  return kept;
}

/** .portage/ holds working files only: make sure it is never committed. */
function ensureGitignore(root: string) {
  const gi = join(root, ".portage", ".gitignore");
  if (!existsSync(gi)) { mkdirSync(join(root, ".portage"), { recursive: true }); writeFileSync(gi, "# portage-graph working files (index build, graph snapshots): never committed\n*\n"); }
}

/** The incremental caches persisted by CLI builds; a pack's entry is dropped when it is from another version. */
export function loadCache(root: string): BuildCache {
  let c: BuildCache = {};
  try { c = v8.deserialize(gunzipSync(readFileSync(CACHE_FILE(root)))) as BuildCache; } catch { return {}; }
  for (const p of PACKS) { const e = c[p.id] as { version?: number } | undefined; if (e && (!p.cache || e.version !== p.cache.version)) delete c[p.id]; }
  return c;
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

/**
 * Cross-platform decisions may name a node of another workspace by its global id (`<workspace>:<id>`, or the foreign
 * id `xw:<workspace>:<id>`): it is added as a foreign node (kind external) and the decision rewritten to it. This
 * workspace's own global ids resolve to its nodes. At least one endpoint must be local.
 */
function foreignEndpoints(decisions: Decision[], nodes: NodeRegistry, workspace: string, log: (m: string) => void): Decision[] {
  return decisions.map((d) => {
    if (!d.type || !d.object || familyOf(d.type) !== "cross-platform") return d;
    const resolve = (ref: string): { id: string; foreign: boolean } | undefined => {
      if (nodes.has(ref)) return { id: ref, foreign: ref.startsWith("xw:") };
      const g = parseGlobalId(ref);
      if (!g) return undefined;
      if (g.workspace === workspace) return nodes.has(g.id) ? { id: g.id, foreign: false } : undefined;
      return { id: ids.foreign(g.workspace, g.id), foreign: true };
    };
    const s = resolve(d.subject), o = resolve(d.object);
    if (!s || !o || (s.foreign && o.foreign)) { log(`decision skipped (${d.type}: ${d.subject} -> ${d.object} needs one node of this workspace and a known or foreign other end)`); return d; }
    for (const [x, ref] of [[s, d.subject], [o, d.object]] as const) {
      if (!x.foreign || nodes.has(x.id)) continue;
      const g = parseGlobalId(ref)!;
      nodes.add({ id: x.id, kind: "external", name: g.id, attrs: { "x.workspace": g.workspace, "x.id": g.id } });
    }
    return { ...d, subject: s.id, object: o.id };
  });
}

function loadDecisions(root: string): Decision[] {
  const p = join(root, ".portage", "decisions.json");
  if (!existsSync(p)) return [];
  try { return JSON.parse(readFileSync(p, "utf8")) as Decision[]; } catch { return []; }
}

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
    // denied classifications stay on the node, flagged (status denied, reason, the claims on both sides): a conflict is
    // kept visible, never averaged away; queries leave them out
    if (f.fact.kind !== "label") continue;
    const c = concept(f.fact.label)!;
    const support = store.claimsFor(f.key).filter((x) => f.support.includes(x.id));
    const classifiers = [...new Set(support.map((x) => x.classifier))].sort();
    const from = provenance(support.flatMap((x) => x.derivedFrom ?? []), f.fact.subject);
    (labels.get(f.fact.subject) ?? labels.set(f.fact.subject, []).get(f.fact.subject)!).push({
      label: f.fact.label, claims: [...f.support, ...f.against].sort(), term: f.fact.label === "domain.feature" && typeof f.attrs?.name === "string" ? `domain:${f.attrs.name}` : labelDisplay(f.fact.label), layer: c.layer, basis: basisFor(support), ...(from ? { from } : {}), status: f.status, confidence: round(f.confidence), classifiers,
      ...(f.status !== "single" && f.status !== "agreed" ? { reason: f.reason } : {}), ...(f.attrs ? { attrs: f.attrs } : {}),
    });
  }
  // nodes and edges go in in the order the snapshot writes them (by id), so a graph built here and the same graph read
  // back from its snapshot iterate alike (a traversal cut off at a limit answered differently for half of the nodes)
  for (const n of nodes.all().sort((a, b) => a.id.localeCompare(b.id))) g.addNode({ ...n, labels: labels.get(n.id) ?? [] });
  const edges: MaterialEdge[] = [];
  const occurs = occursOf(store);
  const MAPPING = new Map(RELATIONSHIP_MAPPINGS.map((m) => [m.platform, m])); // per build: a registered pack may add mappings
  for (const f of findings) {
    if (f.fact.kind !== "edge") continue;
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
      claims: [...f.support, ...f.against].sort(),
    };
    edges.push(e);
  }
  for (const e of edges.sort((a, b) => a.id.localeCompare(b.id))) g.addEdge(e);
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

/** Claim ids in a claims.ndjson (empty when there is none). */
function readClaimIds(file: string): string[] {
  if (!existsSync(file)) return [];
  const out: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) if (line) { const id = (JSON.parse(line) as { c?: { id?: string } }).c?.id; if (id) out.push(id); }
  return out;
}
