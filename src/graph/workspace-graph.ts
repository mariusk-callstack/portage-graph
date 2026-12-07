// The materialised graph: a typed property multigraph (Graphology) behind a small domain wrapper with secondary
// indexes (label + ancestors, kind, file). Nothing outside this file touches Graphology. Labels and edges carry their
// finding status; queries return trusted results by default and list what they left out.
import Graphology from "graphology";
import type { FindingStatus, Occurs } from "../model/claims.js";
import { factKey, TRUSTED } from "../model/claims.js";
import type { GraphNode } from "../model/nodes.js";
import { conceptAncestors, labelId, layerOfRelationship, relationshipAncestors, testLabels } from "../ontology/index.js";
import type { Layer } from "../ontology/types.js";

const { MultiDirectedGraph } = Graphology as unknown as { MultiDirectedGraph: new (opts?: object) => import("graphology-types").default };

/** fact: the compiler, SDK definitions, manifest or IB say so; inference: an interpretation; derived: a unified projection. */
export type Basis = "fact" | "inference" | "derived";
export interface NodeLabel { label: string; /** written form: `swiftui:View`, `StateHolder` */ term?: string; layer: Layer; basis?: Basis; /** the findings it was derived from (written forms; `@node` when on another node) */ from?: string[]; status: FindingStatus; confidence: number; classifiers: string[]; /** the claims behind it (ids in claims.ndjson: analyzer, sites, confidence) */ claims?: string[]; reason?: string; attrs?: Record<string, unknown> }
export interface MaterialNode extends GraphNode { labels: NodeLabel[] }
/** One site behind an edge: where, what was seen, by whom, how sure, and (runtime relationships) whether it always runs there. */
export interface EdgeRecord { file?: string; line?: number; col?: number; construct: string; classifier: string; confidence: number; basis: Basis; cond?: boolean; under?: string }
/**
 * An edge is one relationship: its type, endpoints and identity attributes (`variant`, e.g. presentation=sheet). Every
 * site that shows it is a record. `confidence`, `basis` and `occurs` are computed from the records: confidence combined
 * across independent sources, basis the strongest record's, occurs "always" when any site runs whenever its code runs,
 * "may" when every site is conditional, "unknown" when that cannot be told. Static analysis never proves a run-time
 * event: "always" means "whenever the enclosing code runs".
 */
export interface MaterialEdge { id: string; type: string; source: string; target: string; variant?: string; basis?: Basis; from?: string[]; status: FindingStatus; confidence: number; classifiers: string[]; unified?: string; occurs?: Occurs; attrs?: Record<string, unknown>; evidence?: EdgeRecord[]; /** the claims behind it (ids in claims.ndjson) */ claims?: string[] }

/**
 * The three logical graphs over the one store (no copies; a view shares node and edge objects with its graph):
 * - `source`: files, build structure, declarations and references (L0 filesystem + L1 language);
 * - `platform`: iOS framework constructs and their architectural reading (L2 framework + L3 architecture);
 * - `application`: unified, platform-independent semantics (L4), only ever derived from the layers below.
 */
export type GraphView = "source" | "platform" | "application";
export const VIEW_LAYERS: Record<GraphView, readonly Layer[]> = {
  source: ["L0.filesystem", "L1.language"],
  platform: ["L2.framework", "L3.architecture"],
  application: ["L4.application"],
};

export interface Neighbor { node: MaterialNode; edge: MaterialEdge; hop: number; direction: "out" | "in" }

export class WorkspaceGraph {
  private g = new MultiDirectedGraph({ allowSelfLoops: true });
  private byLabel = new Map<string, Set<string>>();
  private byKind = new Map<string, Set<string>>();
  private byFile = new Map<string, Set<string>>();

  // every mutation goes through these, so the label / kind / path indexes cannot go stale
  addNode(n: MaterialNode) {
    if (this.g.hasNode(n.id)) { this.unindex(this.node(n.id)!); this.g.replaceNodeAttributes(n.id, n); }
    else this.g.addNode(n.id, n);
    const put = (m: Map<string, Set<string>>, k: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(n.id);
    put(this.byKind, n.kind);
    if (n.file) put(this.byFile, n.file);
    for (const l of n.labels) for (const a of conceptAncestors(l.label)) put(this.byLabel, a);
  }
  private unindex(n: MaterialNode) {
    this.byKind.get(n.kind)?.delete(n.id);
    if (n.file) this.byFile.get(n.file)?.delete(n.id);
    for (const l of n.labels) for (const a of conceptAncestors(l.label)) this.byLabel.get(a)?.delete(n.id);
  }
  /** Remove a node and its edges. */
  dropNode(id: string) { const n = this.node(id); if (!n) return; this.unindex(n); this.g.dropNode(id); }
  addEdge(e: MaterialEdge) {
    if (!this.g.hasNode(e.source) || !this.g.hasNode(e.target)) return;
    if (this.g.hasEdge(e.id)) this.g.dropEdge(e.id);
    this.g.addEdgeWithKey(e.id, e.source, e.target, e);
  }
  dropEdge(id: string) { if (this.g.hasEdge(id)) this.g.dropEdge(id); }
  edge(id: string): MaterialEdge | undefined { return this.g.hasEdge(id) ? (this.g.getEdgeAttributes(id) as MaterialEdge) : undefined; }

  node(id: string): MaterialNode | undefined { return this.g.hasNode(id) ? (this.g.getNodeAttributes(id) as MaterialNode) : undefined; }
  nodes(): MaterialNode[] { return this.g.mapNodes((_, a) => a as MaterialNode); }
  edges(): MaterialEdge[] { return this.g.mapEdges((_, a) => a as MaterialEdge); }
  get order(): number { return this.g.order; }
  get size(): number { return this.g.size; }

  /** Nodes carrying `label` (or a descendant). Trusted by default; disputed ones are returned separately. */
  withLabel(labelOrTerm: string, opts: { includeUntrusted?: boolean } = {}): { items: MaterialNode[]; uncertain: MaterialNode[] } {
    const label = labelId(labelOrTerm) ?? labelOrTerm;
    const items: MaterialNode[] = [], uncertain: MaterialNode[] = [];
    for (const id of this.byLabel.get(label) ?? []) {
      const n = this.node(id)!;
      const ls = n.labels.filter((l) => conceptAncestors(l.label).includes(label));
      if (ls.some((l) => TRUSTED.has(l.status))) items.push(n);
      else if (ls.some((l) => l.status === "disputed" || l.status === "conditional")) (opts.includeUntrusted ? items : uncertain).push(n);
    }
    const by = (a: MaterialNode, b: MaterialNode) => a.id.localeCompare(b.id);
    return { items: items.sort(by), uncertain: uncertain.sort(by) };
  }
  /** Every screen (unified `Screen`, trusted); disputed ones are returned apart, denied ones never. */
  screens(): { items: MaterialNode[]; uncertain: MaterialNode[] } { return this.withLabel("app.screen"); }
  /** Typed breadth-first neighborhood: follow these relationship types (and refinements) outward for some hops. */
  neighborhood(start: string, follow: string[], hops = 3): Neighbor[] { return this.neighbors(start, { types: follow, depth: hops, direction: "out" }); }
  ofKind(kind: string): MaterialNode[] { return [...(this.byKind.get(kind) ?? [])].map((id) => this.node(id)!); }
  inFile(file: string): MaterialNode[] { return [...(this.byFile.get(file) ?? [])].map((id) => this.node(id)!); }

  /** Find by id, exact name or qualified name. */
  resolve(ref: string): MaterialNode[] {
    if (this.g.hasNode(ref)) return [this.node(ref)!];
    const out = this.nodes().filter((n) => n.name === ref || n.qname === ref);
    return out.sort((a, b) => (a.kind === "type" ? 0 : 1) - (b.kind === "type" ? 0 : 1) || a.id.localeCompare(b.id));
  }

  /** Typed breadth-first traversal: follow edge types (and their refinements) in a direction up to a depth. */
  neighbors(start: string, opts: { types?: string[]; direction?: "out" | "in" | "both"; depth?: number; includeUntrusted?: boolean; limit?: number } = {}): Neighbor[] {
    const depth = opts.depth ?? 1, dir = opts.direction ?? "out", limit = opts.limit ?? 500;
    const matches = (e: MaterialEdge) => (!opts.types?.length || relationshipAncestors(e.type).some((t) => opts.types!.includes(t))) && e.status !== "denied" && (opts.includeUntrusted || TRUSTED.has(e.status));
    const out: Neighbor[] = [];
    const seen = new Set([start]);
    let frontier = [start];
    for (let hop = 1; hop <= depth && frontier.length; hop++) {
      const next: string[] = [];
      for (const id of frontier) {
        const visit = (edgeKey: string, other: string, d: "out" | "in") => {
          const e = this.g.getEdgeAttributes(edgeKey) as MaterialEdge;
          if (!matches(e) || seen.has(other)) return;
          seen.add(other);
          out.push({ node: this.node(other)!, edge: e, hop, direction: d });
          next.push(other);
        };
        // edges in id order: the answer, when a limit cuts it, does not depend on the order edges were added in
        if (dir !== "in") for (const k of this.g.outEdges(id).sort()) visit(k, this.g.target(k), "out");
        if (dir !== "out") for (const k of this.g.inEdges(id).sort()) visit(k, this.g.source(k), "in");
        if (out.length >= limit) return out.slice(0, limit);
      }
      frontier = next.sort();
    }
    return out;
  }

  /** Shortest typed path. */
  path(from: string, to: string, opts: { types?: string[]; maxDepth?: number } = {}): MaterialEdge[] | undefined {
    const prev = new Map<string, MaterialEdge>();
    const seen = new Set([from]);
    let frontier = [from];
    for (let d = 0; d < (opts.maxDepth ?? 8) && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) this.g.forEachOutEdge(id, (k, _a, _s, t) => {
        const e = this.g.getEdgeAttributes(k) as MaterialEdge;
        if (seen.has(t) || !TRUSTED.has(e.status) || (opts.types?.length && !relationshipAncestors(e.type).some((x) => opts.types!.includes(x)))) return;
        seen.add(t); prev.set(t, e); next.push(t);
      });
      if (seen.has(to)) break;
      frontier = next;
    }
    if (!prev.has(to)) return undefined;
    const path: MaterialEdge[] = [];
    let cur = to;
    while (cur !== from) { const e = prev.get(cur)!; path.unshift(e); cur = e.source; }
    return path;
  }

  /**
   * One logical graph. Nodes keep only that view's labels. `source` keeps every node and the L0/L1 edges; `platform`
   * keeps nodes with a platform label and the L2/L3 edges between kept nodes; `application` keeps nodes with a unified
   * label and the edges between two of them that are unified (L4) or platform edges refining a unified type, read as
   * that type; a member endpoint reads as its type (`liftedFrom` keeps the original). Source edges never enter the
   * application view directly: source feeds platform, platform feeds unified.
   */
  view(name: GraphView, opts: { tests?: boolean } = {}): WorkspaceGraph {
    const layers = new Set(VIEW_LAYERS[name]);
    const v = new WorkspaceGraph();
    // test code (declared in a test source, or labelled test code on any layer) can be left out: `tests: false`
    const TEST = testLabels();
    const isTest = (n: MaterialNode) => [n, n.file ? this.node(`file:${n.file}`) : undefined].some((x) => x?.labels.some((l) => TEST.includes(l.label) && TRUSTED.has(l.status)));
    for (const n of this.nodes()) {
      if (opts.tests === false && isTest(n)) continue;
      const labels = n.labels.filter((l) => layers.has(l.layer) && l.status !== "denied");
      if (name !== "source" && !labels.length) continue;
      v.addNode({ ...n, labels });
    }
    if (name !== "application") {
      for (const e of this.edges()) {
        const layer = layerOfRelationship(e.type);
        if (layer && layers.has(layer) && e.status !== "denied" && v.g.hasNode(e.source) && v.g.hasNode(e.target)) v.addEdge(e);
      }
      return v;
    }
    // application: an endpoint that is a member (a method that pushes, a property that holds) reads as its type
    const owner = new Map<string, string>();
    for (const e of this.edges()) if (e.type === "lang.has-member") owner.set(e.target, e.source);
    const lift = (id: string) => { let x: string | undefined = id; for (let i = 0; x && !v.g.hasNode(x) && i < 4; i++) x = owner.get(x); return x && v.g.hasNode(x) ? x : undefined; };
    const kept = new Map<string, MaterialEdge>();
    for (const e of this.edges()) {
      const layer = layerOfRelationship(e.type);
      if ((layer !== "L4.application" && layer !== "L2.framework" && layer !== "L3.architecture") || e.status === "denied") continue;
      const unified = layer === "L4.application" ? e.type : relationshipAncestors(e.type).find((t) => layerOfRelationship(t) === "L4.application");
      const s = lift(e.source), t = lift(e.target);
      if (!unified || !s || !t || s === t) continue;
      const moved = s !== e.source || t !== e.target;
      // a lifted edge takes the id the same fact has when stated on the type itself (source|type|target|variant), so
      // a member's edge and its type's edge to one target are one edge, not two (PG-085: 111 duplicates in the corpus)
      const x: MaterialEdge = moved ? { ...e, id: factKey({ kind: "edge", subject: s, type: e.type, object: t, ...(e.variant ? { variant: e.variant } : {}) }).slice(2), source: s, target: t, unified, attrs: { ...(e.attrs ?? {}), liftedFrom: `${e.source} -> ${e.target}` } } : unified === e.type ? e : { ...e, unified };
      const prev = kept.get(x.id);
      if (!prev || (TRUSTED.has(x.status) && !TRUSTED.has(prev.status)) || (TRUSTED.has(x.status) === TRUSTED.has(prev.status) && x.confidence > prev.confidence)) kept.set(x.id, x);
    }
    for (const e of kept.values()) v.addEdge(e);
    return v;
  }

  outEdges(id: string): MaterialEdge[] { return this.g.hasNode(id) ? this.g.mapOutEdges(id, (_, a) => a as MaterialEdge) : []; }
  inEdges(id: string): MaterialEdge[] { return this.g.hasNode(id) ? this.g.mapInEdges(id, (_, a) => a as MaterialEdge) : []; }
}
