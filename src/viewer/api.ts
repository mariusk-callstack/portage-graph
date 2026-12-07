// The viewer's query layer: pure functions over a WorkspaceGraph (and, when present, claims.ndjson and the workspace's
// source files). The HTTP server and the self-contained HTML export answer through the same functions, so the live
// viewer and an export show the same thing. Read-only: nothing here changes the graph.
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, relative } from "node:path";
import { TRUSTED } from "../model/claims.js";
import type { SnapshotHeader } from "../graph/snapshot.js";
import { VIEW_LAYERS, WorkspaceGraph as Graph, type GraphView, type MaterialEdge, type MaterialNode, type NodeLabel, type WorkspaceGraph } from "../graph/workspace-graph.js";
import { concept, DIMENSIONS, dimensionOf, edgeMarks, familyOf, GRAPH_OF_LAYER, labelDisplay, layerOfConcept, layerOfRelationship, relationship, relationshipAncestors, relationshipDisplay as written } from "../ontology/index.js";

/** The written form, or the id when the written form comes out empty (`swift.expands-to` reads `swift:`). */
const relationshipDisplay = (id: string) => { const d = written(id); return d.endsWith(":") ? id : d; };
import type { Layer } from "../ontology/types.js";

export type ViewName = "full" | GraphView;
export const VIEW_NAMES: readonly ViewName[] = ["full", ...(Object.keys(VIEW_LAYERS) as GraphView[])];

const LAYER_RANK: Record<Layer, number> = { "L0.filesystem": 0, "L1.language": 1, "L2.framework": 2, "L3.architecture": 3, "L4.application": 4 };
/** Relationship types that are numerous and rarely what a reader expands for first (still listed and expandable by type). */
const LOW_SIGNAL = new Set(["lang.has-member", "swift.expands-to", "lang.has-type", "lang.references", "lang.imports", "build.compiles", "lang.overrides", "lang.implements-requirement"]);
const STATUS_RANK: Record<string, number> = { agreed: 0, resolved: 1, single: 2, unknown: 3, conditional: 4, disputed: 5, denied: 6 };

/** A node as the canvas draws it and lists show it. */
export interface NodeBrief {
  id: string; name: string; qname?: string; kind: string; declKind?: string; module?: string; file?: string; line?: number;
  /** Highest layer among its trusted labels (fill colour). */
  layer?: Layer;
  /** Weakest status among its non-denied labels (ring). */
  status: string;
  /** Up to four labels worth reading: unified first, then architecture, framework, language. */
  top: string[];
}
export interface EdgeBrief {
  id: string; type: string; display: string; source: string; target: string; status: string; confidence: number;
  basis?: string; occurs?: string; marks: string; variant?: string; family?: string; layer?: Layer;
  /** The unified type it reads as (application view), when it differs from `type`. */
  unified?: string; unifiedDisplay?: string; lifted?: boolean;
}

export interface ViewerSource {
  graph: WorkspaceGraph;
  header: SnapshotHeader;
  /** claims.ndjson next to the graph, when there is one. */
  claimsFile?: string;
  /** Workspace root for source snippets (defaults to header.root). */
  root?: string;
}

export function brief(n: MaterialNode): NodeBrief {
  const live = n.labels.filter((l) => l.status !== "denied");
  const trusted = live.filter((l) => TRUSTED.has(l.status));
  const layer = trusted.reduce<Layer | undefined>((m, l) => (!m || LAYER_RANK[l.layer] > LAYER_RANK[m] ? l.layer : m), undefined);
  const status = live.reduce((w, l) => ((STATUS_RANK[l.status] ?? 0) > (STATUS_RANK[w] ?? 0) ? l.status : w), "agreed");
  const top = live.filter((l) => l.layer !== "L0.filesystem" || n.kind === "file" || n.kind === "directory" || n.kind === "resource")
    .sort((a, b) => LAYER_RANK[b.layer] - LAYER_RANK[a.layer] || Number(TRUSTED.has(b.status)) - Number(TRUSTED.has(a.status)) || b.confidence - a.confidence)
    .slice(0, 4).map((l) => `${l.term ?? labelDisplay(l.label)}${TRUSTED.has(l.status) ? "" : `?`}`);
  return {
    id: n.id, name: n.name, kind: n.kind, status, top,
    ...(n.qname && n.qname !== n.name ? { qname: n.qname } : {}), ...(n.declKind ? { declKind: n.declKind } : {}), ...(n.module ? { module: n.module } : {}),
    ...(n.file ? { file: n.file } : {}), ...(n.line ? { line: n.line } : {}), ...(layer ? { layer } : {}),
  };
}

export function edgeBrief(e: MaterialEdge): EdgeBrief {
  const layer = layerOfRelationship(e.type);
  const family = familyOf(e.unified ?? e.type);
  return {
    id: e.id, type: e.type, display: relationshipDisplay(e.type), source: e.source, target: e.target, status: e.status, confidence: e.confidence,
    marks: edgeMarks(e), ...(e.basis ? { basis: e.basis } : {}), ...(e.occurs ? { occurs: e.occurs } : {}), ...(e.variant ? { variant: e.variant } : {}),
    ...(family ? { family } : {}), ...(layer ? { layer } : {}),
    ...(e.unified && e.unified !== e.type ? { unified: e.unified, unifiedDisplay: relationshipDisplay(e.unified) } : {}),
    ...(e.attrs?.liftedFrom ? { lifted: true } : {}),
  };
}

const labelOut = (l: NodeLabel) => {
  const c = concept(l.label);
  return { ...l, term: l.term ?? labelDisplay(l.label), dimension: dimensionOf(l.label), graph: GRAPH_OF_LAYER[l.layer], trusted: TRUSTED.has(l.status), ...(c ? { name: c.name, definition: c.definition } : {}) };
};

/** Edge type counts around a node, per direction, trusted and not. */
function edgeCounts(g: WorkspaceGraph, id: string, unified: boolean) {
  const m = new Map<string, { type: string; display: string; dir: "out" | "in"; count: number; untrusted: number; denied: number; layer?: Layer; family?: string }>();
  const add = (e: MaterialEdge, dir: "out" | "in") => {
    const t = unified && e.unified ? e.unified : e.type;
    const k = `${dir}|${t}`;
    let x = m.get(k);
    if (!x) { const layer = layerOfRelationship(t); const family = familyOf(e.unified ?? t); x = { type: t, display: relationshipDisplay(t), dir, count: 0, untrusted: 0, denied: 0, ...(layer ? { layer } : {}), ...(family ? { family } : {}) }; m.set(k, x); }
    if (e.status === "denied") x.denied++;
    else if (TRUSTED.has(e.status)) x.count++;
    else x.untrusted++;
  };
  for (const e of g.outEdges(id)) add(e, "out");
  for (const e of g.inEdges(id)) add(e, "in");
  return [...m.values()].sort((a, b) => (a.dir === b.dir ? 0 : a.dir === "out" ? -1 : 1) || LAYER_RANK[b.layer ?? "L0.filesystem"] - LAYER_RANK[a.layer ?? "L0.filesystem"] || b.count - a.count);
}

export interface ViewerApi {
  overview(p: { view?: ViewName; tests?: boolean }): unknown;
  search(p: { q: string; view?: ViewName; tests?: boolean; kind?: string; limit?: number }): unknown;
  label(p: { label: string; view?: ViewName; tests?: boolean; untrusted?: boolean; limit?: number }): unknown;
  node(p: { id: string; view?: ViewName; tests?: boolean }): unknown;
  edges(p: { id: string; view?: ViewName; tests?: boolean; dir?: "out" | "in" | "both"; types?: string[]; untrusted?: boolean; denied?: boolean; limit?: number }): unknown;
  edge(p: { id: string; view?: ViewName; tests?: boolean }): unknown;
  /** Edges among `ids`; with `focus`, only those touching a focus node. */
  between(p: { ids: string[]; focus?: string[]; view?: ViewName; tests?: boolean; untrusted?: boolean }): unknown;
  path(p: { from: string; to: string; view?: ViewName; tests?: boolean; types?: string[]; undirected?: boolean; untrusted?: boolean }): unknown;
  disputes(p: { view?: ViewName; tests?: boolean; limit?: number }): unknown;
  claims(p: { ids: string[] }): Promise<unknown>;
  source(p: { file: string; line?: number; end?: number }): unknown;
  /** The graph a view reads (cached). */
  graphOf(view?: ViewName, tests?: boolean): WorkspaceGraph;
}

export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }

export function createViewerApi(src: ViewerSource): ViewerApi {
  const base = src.graph;
  const root = src.root ?? src.header.root;
  const views = new Map<string, WorkspaceGraph>();
  const graphOf = (view: ViewName = "full", tests = true): WorkspaceGraph => {
    if (view === "full" && tests) return base;
    if (!VIEW_NAMES.includes(view)) throw new ApiError(400, `view must be one of ${VIEW_NAMES.join(", ")}`);
    const key = `${view}|${tests}`;
    let g = views.get(key);
    if (!g) {
      g = view === "full" ? base.view("source", { tests: false }) : base.view(view, { tests });
      // the full view without tests: every node except tests, every edge between kept nodes
      if (view === "full") { const kept = g; g = new Graph(); for (const n of kept.nodes()) g.addNode(base.node(n.id)!); for (const e of base.edges()) g.addEdge(e); }
      views.set(key, g);
    }
    return g;
  };
  const need = (g: WorkspaceGraph, id: string): MaterialNode => {
    const n = g.node(id) ?? base.node(id);
    if (!n) throw new ApiError(404, `no node ${id}`);
    return n;
  };
  // the full node (every label on every layer), whatever the view
  const full = (id: string) => base.node(id);

  // claims: id → [byte offset, length] in claims.ndjson, indexed once on first use and read on demand
  let claimIndex: Promise<Map<string, [number, number]>> | undefined;
  const loadClaims = () => (claimIndex ??= (async () => {
    const m = new Map<string, [number, number]>();
    if (!src.claimsFile || !existsSync(src.claimsFile)) return m;
    const key = Buffer.from('"id":"');
    let pos = 0; let carry: Buffer = Buffer.alloc(0);
    for await (const chunk of createReadStream(src.claimsFile, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
      const buf: Buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let start = 0, nl: number;
      while ((nl = buf.indexOf(10, start)) >= 0) {
        const i = buf.indexOf(key, start);
        if (i >= 0 && i < nl) { const j = buf.indexOf(34, i + key.length); m.set(buf.toString("utf8", i + key.length, j), [pos + start, nl - start]); }
        start = nl + 1;
      }
      carry = buf.subarray(start);
      pos += start;
    }
    return m;
  })());
  const readClaim = (at: [number, number]): unknown => {
    const fd = openSync(src.claimsFile!, "r");
    try { const b = Buffer.alloc(at[1]); readSync(fd, b, 0, at[1], at[0]); return (JSON.parse(b.toString("utf8")) as { c: unknown }).c; } finally { closeSync(fd); }
  };

  const owners = new Map<string, string>();
  for (const e of base.edges()) if (e.type === "lang.has-member" && TRUSTED.has(e.status)) owners.set(e.target, e.source);

  return {
    graphOf,
    overview({ view = "full", tests = true }) {
      const g = graphOf(view, tests);
      const kinds: Record<string, number> = {};
      const labels = new Map<string, { label: string; term: string; layer: Layer; dimension: string; count: number; untrusted: number }>();
      let disputedLabels = 0;
      for (const n of g.nodes()) {
        kinds[n.kind] = (kinds[n.kind] ?? 0) + 1;
        const ls = view === "full" ? n.labels : n.labels.filter((l) => VIEW_LAYERS[view].includes(l.layer));
        for (const l of ls) {
          if (l.status === "denied") continue;
          let x = labels.get(l.label);
          if (!x) { x = { label: l.label, term: l.term ?? labelDisplay(l.label), layer: l.layer, dimension: dimensionOf(l.label), count: 0, untrusted: 0 }; labels.set(l.label, x); }
          if (TRUSTED.has(l.status)) x.count++; else { x.untrusted++; disputedLabels++; }
        }
      }
      const types = new Map<string, { type: string; display: string; layer?: Layer; family?: string; count: number; untrusted: number; denied: number }>();
      for (const e of g.edges()) {
        const t = e.unified && view === "application" ? e.unified : e.type;
        let x = types.get(t);
        if (!x) { const layer = layerOfRelationship(t); const family = familyOf(t); x = { type: t, display: relationshipDisplay(t), ...(layer ? { layer } : {}), ...(family ? { family } : {}), count: 0, untrusted: 0, denied: 0 }; types.set(t, x); }
        if (e.status === "denied") x.denied++; else if (TRUSTED.has(e.status)) x.count++; else x.untrusted++;
      }
      const screens = g.withLabel("app.screen");
      const roots = ["workspace:.", ...base.ofKind("project").map((n) => n.id), ...base.ofKind("target").map((n) => n.id)].filter((id) => g.node(id)).map((id) => brief(g.node(id)!));
      const h = src.header;
      return {
        header: { workspace: h.workspace, revision: h.revision, root: h.root, createdAt: h.createdAt, platforms: h.platforms, ontologyVersion: h.ontologyVersion, ...(h.ontologyDigest ? { ontologyDigest: h.ontologyDigest } : {}), ...(h.unsupported ? { unsupported: h.unsupported } : {}), kind: h.stats["projectKind"] ?? h.stats["kind"] },
        view, tests, nodes: g.order, edges: g.size, kinds, disputedLabels,
        labels: [...labels.values()].sort((a, b) => LAYER_RANK[b.layer] - LAYER_RANK[a.layer] || b.count - a.count),
        edgeTypes: [...types.values()].sort((a, b) => LAYER_RANK[b.layer ?? "L0.filesystem"] - LAYER_RANK[a.layer ?? "L0.filesystem"] || b.count - a.count),
        screens: screens.items.slice(0, 300).map(brief), untrustedScreens: screens.uncertain.slice(0, 100).map(brief),
        roots,
        dimensions: DIMENSIONS,
        claims: !!src.claimsFile && existsSync(src.claimsFile),
        stats: h.stats,
      };
    },
    search({ q, view = "full", tests = true, kind, limit = 40 }) {
      const g = graphOf(view, tests);
      let text = q.trim();
      let label: string | undefined;
      const m = /^(label|is|kind):(\S+)\s*(.*)$/i.exec(text);
      if (m) { if (m[1]!.toLowerCase() === "kind") kind = m[2]; else label = m[2]; text = m[3]!; }
      const needle = text.toLowerCase();
      const pool = label ? (() => { const r = g.withLabel(label, { includeUntrusted: true }); return r.items; })() : kind ? g.ofKind(kind) : g.nodes();
      if (!needle) return { items: pool.slice(0, limit).map(brief), more: Math.max(0, pool.length - limit), total: pool.length };
      const scored: { n: MaterialNode; s: number }[] = [];
      for (const n of pool) {
        if (kind && n.kind !== kind) continue;
        const name = n.name.toLowerCase(), qn = (n.qname ?? "").toLowerCase(), id = n.id.toLowerCase();
        let s = -1;
        if (name === needle || qn === needle || id === needle) s = 0;
        else if (name.startsWith(needle)) s = 1;
        else if (qn.startsWith(needle)) s = 2;
        else if (name.includes(needle)) s = 3;
        else if (qn.includes(needle) || id.includes(needle)) s = 4;
        else if (n.file?.toLowerCase().includes(needle)) s = 5;
        if (s < 0) continue;
        // types and screens before members, members before externals
        const kr = n.kind === "type" ? 0 : n.kind === "file" || n.kind === "resource" ? 1 : n.kind === "external" ? 3 : 2;
        scored.push({ n, s: s * 10 + kr });
      }
      scored.sort((a, b) => a.s - b.s || a.n.name.length - b.n.name.length || a.n.id.localeCompare(b.n.id));
      return { items: scored.slice(0, limit).map((x) => brief(x.n)), more: Math.max(0, scored.length - limit), total: scored.length };
    },
    label({ label, view = "full", tests = true, untrusted = true, limit = 500 }) {
      const g = graphOf(view, tests);
      const r = g.withLabel(label);
      const c = concept(label);
      return {
        label, term: labelDisplay(label), ...(c ? { name: c.name, definition: c.definition, layer: c.layer } : { layer: layerOfConcept(label) }),
        items: r.items.slice(0, limit).map(brief), more: Math.max(0, r.items.length - limit),
        uncertain: untrusted ? r.uncertain.slice(0, limit).map(brief) : [], total: r.items.length + r.uncertain.length,
      };
    },
    node({ id, view = "full", tests = true }) {
      const g = graphOf(view, tests);
      const n = need(g, id);
      const f = full(n.id) ?? n;
      const owner = owners.get(n.id);
      const fileNode = f.file ? base.node(`file:${f.file}`) : undefined;
      const viewLayers = view === "full" ? undefined : new Set(VIEW_LAYERS[view]);
      return {
        ...brief(f),
        inView: !!g.node(n.id),
        ...(f.endLine ? { endLine: f.endLine } : {}), ...(f.language ? { language: f.language } : {}), ...(f.attrs ? { attrs: f.attrs } : {}),
        labels: f.labels.map(labelOut).map((l) => ({ ...l, inView: !viewLayers || viewLayers.has(l.layer) }))
          .sort((a, b) => LAYER_RANK[b.layer] - LAYER_RANK[a.layer] || (STATUS_RANK[a.status] ?? 0) - (STATUS_RANK[b.status] ?? 0) || a.term.localeCompare(b.term)),
        dimensions: DIMENSIONS.map((d) => ({ id: d.id, name: d.name, deferred: !!d.deferred, ...(d.note ? { note: d.note } : {}) })),
        edgeCounts: g.node(n.id) ? edgeCounts(g, n.id, view === "application") : [],
        ...(owner && base.node(owner) ? { owner: brief(base.node(owner)!) } : {}),
        ...(fileNode && fileNode.id !== n.id ? { fileNode: brief(fileNode) } : {}),
        source: !!(f.file && f.line && sourcePath(root, f.file)),
      };
    },
    edges({ id, view = "full", tests = true, dir = "both", types, untrusted = true, denied = false, limit = 150 }) {
      const g = graphOf(view, tests);
      need(g, id);
      const want = (e: MaterialEdge) => (!types?.length || types.includes(e.type) || relationshipAncestors(e.type).some((t) => types.includes(t)) || (e.unified !== undefined && types.includes(e.unified)))
        && (denied || e.status !== "denied") && (untrusted || TRUSTED.has(e.status) || (denied && e.status === "denied"));
      const all: { e: MaterialEdge; dir: "out" | "in"; other: string }[] = [];
      if (dir !== "in") for (const e of g.outEdges(id)) if (want(e)) all.push({ e, dir: "out", other: e.target });
      if (dir !== "out") for (const e of g.inEdges(id)) if (want(e)) all.push({ e, dir: "in", other: e.source });
      // higher layers first, trusted first, then by name: what a reader wants to see before the hundreds of references
      const rank = (x: (typeof all)[number]) => -LAYER_RANK[layerOfRelationship(x.e.unified ?? x.e.type) ?? "L0.filesystem"] * 10 + (LOW_SIGNAL.has(x.e.type) ? 5 : 0) + (TRUSTED.has(x.e.status) ? 0 : 1);
      all.sort((a, b) => rank(a) - rank(b) || a.e.type.localeCompare(b.e.type) || a.other.localeCompare(b.other));
      const shown = all.slice(0, limit);
      const nodes: Record<string, NodeBrief> = {};
      for (const x of shown) { const o = full(x.other) ?? g.node(x.other); if (o) nodes[o.id] = brief(o); }
      return { id, items: shown.map((x) => ({ dir: x.dir, other: x.other, edge: edgeBrief(x.e) })), nodes, more: all.length - shown.length, total: all.length };
    },
    edge({ id, view = "full", tests = true }) {
      const g = graphOf(view, tests);
      const e = g.edge(id) ?? base.edge(id);
      if (!e) throw new ApiError(404, `no edge ${id}`);
      const r = relationship(e.type);
      const u = e.unified && e.unified !== e.type ? relationship(e.unified) : undefined;
      const s = full(e.source) ?? g.node(e.source), t = full(e.target) ?? g.node(e.target);
      return {
        ...edgeBrief(e), ...(e.from ? { from: e.from } : {}), ...(e.attrs ? { attrs: e.attrs } : {}), evidence: e.evidence ?? [], claims: e.claims ?? [], classifiers: e.classifiers,
        ...(r ? { name: r.name, definition: r.definition, ancestors: relationshipAncestors(e.type).map((a) => ({ id: a, display: relationshipDisplay(a) })), ...(r.onlyWhen ? { onlyWhen: r.onlyWhen } : {}) } : {}),
        ...(u ? { unifiedName: u.name, unifiedDefinition: u.definition } : {}),
        sourceNode: s ? brief(s) : undefined, targetNode: t ? brief(t) : undefined,
      };
    },
    between({ ids, focus, view = "full", tests = true, untrusted = true }) {
      const g = graphOf(view, tests);
      const set = new Set(ids.filter((id) => g.node(id)));
      const items: EdgeBrief[] = [];
      const ok = (e: MaterialEdge) => e.status !== "denied" && (untrusted || TRUSTED.has(e.status));
      if (focus) {
        // only edges touching a focus node: walk the focus nodes' edges, not the whole canvas
        const seen = new Set<string>();
        for (const id of focus) {
          if (!g.node(id)) continue;
          for (const e of [...g.outEdges(id), ...g.inEdges(id)]) if (!seen.has(e.id) && set.has(e.source) && set.has(e.target) && ok(e)) { seen.add(e.id); items.push(edgeBrief(e)); }
        }
        return { items };
      }
      for (const id of set) for (const e of g.outEdges(id)) if (set.has(e.target) && ok(e)) items.push(edgeBrief(e));
      return { items };
    },
    path({ from, to, view = "full", tests = true, types, undirected = false, untrusted = false }) {
      const g = graphOf(view, tests);
      const a = need(g, from).id, b = need(g, to).id;
      const ok = (e: MaterialEdge) => e.status !== "denied" && (untrusted || TRUSTED.has(e.status)) && (!types?.length || types.includes(e.type) || relationshipAncestors(e.type).some((t) => types.includes(t)) || (e.unified !== undefined && types.includes(e.unified)));
      const prev = new Map<string, MaterialEdge>();
      const seen = new Set([a]);
      let frontier = [a];
      for (let d = 0; d < 12 && frontier.length && !seen.has(b); d++) {
        const next: string[] = [];
        for (const id of frontier) {
          for (const e of g.outEdges(id)) if (ok(e) && !seen.has(e.target)) { seen.add(e.target); prev.set(e.target, e); next.push(e.target); }
          if (undirected) for (const e of g.inEdges(id)) if (ok(e) && !seen.has(e.source)) { seen.add(e.source); prev.set(e.source, e); next.push(e.source); }
        }
        frontier = next;
      }
      if (!prev.has(b)) return { found: false, edges: [], nodes: {} };
      const edges: MaterialEdge[] = [];
      for (let cur = b; cur !== a;) { const e = prev.get(cur)!; edges.unshift(e); cur = e.target === cur ? e.source : e.target; }
      const nodes: Record<string, NodeBrief> = {};
      for (const e of edges) for (const id of [e.source, e.target]) nodes[id] = brief(full(id) ?? g.node(id)!);
      return { found: true, edges: edges.map(edgeBrief), nodes };
    },
    disputes({ view = "full", tests = true, limit = 300 }) {
      const g = graphOf(view, tests);
      const labels: { node: NodeBrief; label: string; term: string; status: string; confidence: number; reason?: string }[] = [];
      const dynamic: { node: NodeBrief; attrs?: Record<string, unknown> }[] = [];
      const unresolved: NodeBrief[] = [];
      for (const n of g.nodes()) {
        const f = full(n.id) ?? n;
        for (const l of f.labels) {
          if (l.status === "disputed" || l.status === "conditional" || l.status === "unknown") labels.push({ node: brief(f), label: l.label, term: l.term ?? labelDisplay(l.label), status: l.status, confidence: l.confidence, ...(l.reason ? { reason: l.reason } : {}) });
          if (l.label === "swift.dynamic-reference" && TRUSTED.has(l.status)) dynamic.push({ node: brief(f), ...(l.attrs ? { attrs: l.attrs } : {}) });
          if (l.label === "swift.unresolved" && TRUSTED.has(l.status)) unresolved.push(brief(f));
        }
      }
      const edges = g.edges().filter((e) => e.status === "disputed" || e.status === "conditional" || e.status === "unknown");
      const denied = g.edges().filter((e) => e.status === "denied");
      const named = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, brief(full(id) ?? g.node(id)!)]));
      const shownEdges = edges.slice(0, limit), shownDenied = denied.slice(0, limit);
      return {
        counts: { labels: labels.length, edges: edges.length, denied: denied.length, dynamic: dynamic.length, unresolved: unresolved.length },
        labels: labels.slice(0, limit), edges: shownEdges.map(edgeBrief), denied: shownDenied.map(edgeBrief),
        dynamic: dynamic.slice(0, limit), unresolved: unresolved.slice(0, limit),
        nodes: named([...new Set([...shownEdges, ...shownDenied].flatMap((e) => [e.source, e.target]))]),
        notAnalysed: DIMENSIONS.filter((d) => d.deferred).map((d) => ({ dimension: d.id, note: d.note })),
      };
    },
    async claims({ ids }) {
      const m = await loadClaims();
      return { available: m.size > 0, items: ids.slice(0, 200).map((id) => { const at = m.get(id); return at ? readClaim(at) : { id, missing: true }; }) };
    },
    source({ file, line = 1, end }) {
      if (!base.node(`file:${file}`)) throw new ApiError(404, `${file} is not a file of this graph`);
      const p = sourcePath(root, file);
      if (!p) throw new ApiError(404, `${file} is not readable under ${root}`);
      const text = readFileSync(p, "utf8").split("\n");
      const last = Math.min(text.length, Math.max(end ?? line, line) + 6, line + 120);
      const first = Math.max(1, line - 6);
      return { file, first, focus: line, focusEnd: end ?? line, total: text.length, lines: text.slice(first - 1, last) };
    },
  };
}

/** A workspace file's absolute path, only when it stays inside the root and is a readable file under 4 MB. */
function sourcePath(root: string, file: string): string | undefined {
  if (!root || isAbsolute(file)) return undefined;
  const p = normalize(join(root, file));
  const rel = relative(root, p);
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  try { const s = statSync(p); return s.isFile() && s.size < 4 << 20 ? p : undefined; } catch { return undefined; }
}
