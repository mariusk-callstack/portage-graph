// Self-contained HTML export: the same browser app, inlined, with one subgraph and every answer the app can ask for
// inside it precomputed, so the file opens from disk with no server. The subgraph is a breadth-first neighbourhood of a
// start node (both directions, highest-layer relationships first) cut to a node budget, or the whole graph when it
// fits the budget.
import { writeFileSync } from "node:fs";
import { TRUSTED } from "../model/claims.js";
import { WorkspaceGraph, type MaterialEdge } from "../graph/workspace-graph.js";
import { conceptAncestors, layerOfRelationship } from "../ontology/index.js";
import { brief, createViewerApi, type ViewerSource, type ViewName } from "./api.js";
import { resolveStart, shell, webAsset } from "./server.js";

export interface ExportOptions extends ViewerSource {
  /** Node to centre on (id or name). Omitted: the whole graph, when it fits `maxNodes`. */
  start?: string;
  /** Hops around the start (default 2). */
  depth?: number;
  /** Most nodes in the export (default 400). */
  maxNodes?: number;
  view?: ViewName;
  tests?: boolean;
  /** Source snippets for declarations (default true). */
  sources?: boolean;
  out?: string;
}
export interface ExportResult { html: string; bytes: number; nodes: number; edges: number; start?: string; out?: string; truncated: boolean }

const RANK: Record<string, number> = { "L4.application": 0, "L3.architecture": 1, "L2.framework": 2, "L1.language": 3, "L0.filesystem": 4 };

export async function exportHtml(o: ExportOptions): Promise<ExportResult> {
  const view = o.view ?? "full", tests = o.tests ?? true, maxNodes = o.maxNodes ?? 400, depth = Math.max(1, Math.min(6, o.depth ?? 2));
  const api = createViewerApi(o);
  const g = api.graphOf(view, tests);
  let keep: Set<string>;
  let start: string | undefined;
  let truncated = false;
  if (o.start) {
    start = resolveStart(api, o.start);
    if (!g.node(start)) throw new Error(`${start} is not in the ${view} view`);
    keep = new Set([start]);
    let frontier = [start];
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        const around: { e: MaterialEdge; other: string }[] = [...g.outEdges(id).map((e) => ({ e, other: e.target })), ...g.inEdges(id).map((e) => ({ e, other: e.source }))]
          .filter((x) => x.e.status !== "denied" && !keep.has(x.other));
        around.sort((a, b) => (RANK[layerOfRelationship(a.e.unified ?? a.e.type) ?? ""] ?? 5) - (RANK[layerOfRelationship(b.e.unified ?? b.e.type) ?? ""] ?? 5) || Number(TRUSTED.has(b.e.status)) - Number(TRUSTED.has(a.e.status)));
        for (const x of around) {
          if (keep.has(x.other)) continue;
          if (keep.size >= maxNodes) { truncated = true; break; }
          keep.add(x.other); next.push(x.other);
        }
      }
      frontier = next;
    }
  } else {
    if (g.order > maxNodes) throw new Error(`the ${view} view has ${g.order} nodes (budget ${maxNodes}): give --start, or raise --max-nodes`);
    keep = new Set(g.nodes().map((n) => n.id));
  }

  // the subgraph as a graph of its own: full nodes (every label), the view's edges between kept nodes
  const sub = new WorkspaceGraph();
  for (const id of keep) sub.addNode(o.graph.node(id) ?? g.node(id)!);
  for (const id of keep) for (const e of g.outEdges(id)) if (keep.has(e.target)) sub.addEdge(e);
  const sapi = createViewerApi({ ...o, graph: sub });

  const nodes: Record<string, unknown> = {}, edges: Record<string, unknown> = {}, edge: Record<string, unknown> = {}, sources: Record<string, unknown> = {};
  const claimIds = new Set<string>();
  const index: unknown[] = [];
  for (const n of sub.nodes()) {
    nodes[n.id] = sapi.node({ id: n.id });
    edges[n.id] = (sapi.edges({ id: n.id, dir: "both", denied: true, limit: 100_000 }) as { items: unknown[] }).items;
    for (const l of n.labels) for (const c of l.claims ?? []) claimIds.add(c);
    const labels = new Set<string>(), uncertain = new Set<string>();
    for (const l of n.labels) for (const a of conceptAncestors(l.label)) (TRUSTED.has(l.status) ? labels : l.status === "disputed" || l.status === "conditional" ? uncertain : new Set()).add(a);
    index.push({ ...brief(n), labels: [...labels], uncertain: [...uncertain].filter((x) => !labels.has(x)) });
    if (o.sources !== false && n.file && n.line && (n.kind === "type" || n.kind === "function" || n.kind === "property" || n.kind === "enum-case")) {
      try { sources[`${n.file}|${n.line}|${n.endLine ?? n.line}`] = sapi.source({ file: n.file, line: n.line, end: n.endLine ?? n.line }); } catch { /* not readable: the panel says so */ }
    }
  }
  for (const e of sub.edges()) { edge[e.id] = sapi.edge({ id: e.id }); for (const c of e.claims ?? []) claimIds.add(c); }
  const claims = Object.fromEntries(((await sapi.claims({ ids: [...claimIds] }).then((r) => r as { items: { id: string }[] })).items ?? []).map((c) => [c.id, c]));
  // the claims API reads at most 200 per call; read the rest in pages
  const missing = [...claimIds].filter((id) => !claims[id]);
  for (let i = 0; i < missing.length; i += 200) for (const c of ((await sapi.claims({ ids: missing.slice(i, i + 200) })) as { items: { id: string }[] }).items) claims[c.id] = c;

  const payload = {
    workspace: o.header.workspace, revision: o.header.revision, view, start: start ?? "", truncated, depth, maxNodes,
    overview: sapi.overview({}), disputes: sapi.disputes({}), nodes, edges, edge, claims, sources, index,
  };
  const html = shell({
    start: start ?? "", title: `${start ? (o.graph.node(start)?.name ?? start) : o.header.workspace} · Portage Graph`,
    inlineCss: webAsset("app.css"), inlineJs: webAsset("app.js"), payload: JSON.stringify(payload).replace(/</g, "\\u003c"),
  });
  if (o.out) writeFileSync(o.out, html);
  return { html, bytes: Buffer.byteLength(html), nodes: sub.order, edges: sub.size, ...(start ? { start } : {}), ...(o.out ? { out: o.out } : {}), truncated };
}
