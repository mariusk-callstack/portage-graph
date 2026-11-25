// Deltas: what changed between two revisions of a workspace graph. Persistence is an immutable snapshot plus
// transactional deltas: added, updated and removed nodes and edges, with the revisions they connect. Applying a delta
// is idempotent (applying it again changes nothing), and a delta from revision r applies only to revision r.
import type { MaterialEdge, MaterialNode, WorkspaceGraph } from "./workspace-graph.js";

export interface GraphDelta {
  format: "portage-graph-delta/1";
  fromRevision: number;
  toRevision: number;
  nodes: { added: MaterialNode[]; updated: MaterialNode[]; removed: string[] };
  edges: { added: MaterialEdge[]; updated: MaterialEdge[]; removed: string[] };
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** What turns graph `a` (revision `from`) into graph `b` (revision `to`). */
export function diffGraphs(a: WorkspaceGraph, b: WorkspaceGraph, from: number, to: number): GraphDelta {
  const d: GraphDelta = { format: "portage-graph-delta/1", fromRevision: from, toRevision: to, nodes: { added: [], updated: [], removed: [] }, edges: { added: [], updated: [], removed: [] } };
  for (const n of b.nodes()) { const o = a.node(n.id); if (!o) d.nodes.added.push(n); else if (canonical(o) !== canonical(n)) d.nodes.updated.push(n); }
  for (const n of a.nodes()) if (!b.node(n.id)) d.nodes.removed.push(n.id);
  for (const e of b.edges()) { const o = a.edge(e.id); if (!o) d.edges.added.push(e); else if (canonical(o) !== canonical(e)) d.edges.updated.push(e); }
  for (const e of a.edges()) if (!b.edge(e.id)) d.edges.removed.push(e.id);
  for (const list of [d.nodes.added, d.nodes.updated, d.edges.added, d.edges.updated] as { id: string }[][]) list.sort((x, y) => x.id.localeCompare(y.id));
  d.nodes.removed.sort(); d.edges.removed.sort();
  return d;
}

export const isEmptyDelta = (d: GraphDelta) => !d.nodes.added.length && !d.nodes.updated.length && !d.nodes.removed.length && !d.edges.added.length && !d.edges.updated.length && !d.edges.removed.length;

/** Apply in place: removed edges, removed nodes, then nodes, then edges (an edge needs its endpoints). Idempotent. */
export function applyDelta(g: WorkspaceGraph, d: GraphDelta): void {
  for (const id of d.edges.removed) g.dropEdge(id);
  for (const id of d.nodes.removed) g.dropNode(id);
  for (const n of [...d.nodes.added, ...d.nodes.updated]) g.addNode(n);
  for (const e of [...d.edges.added, ...d.edges.updated]) g.addEdge(e);
}

/** One JSON object per line: the delta header, then one line per change. */
export function deltaToNdjson(d: GraphDelta): string {
  const lines = [canonical({ delta: { format: d.format, fromRevision: d.fromRevision, toRevision: d.toRevision, counts: { nodes: { added: d.nodes.added.length, updated: d.nodes.updated.length, removed: d.nodes.removed.length }, edges: { added: d.edges.added.length, updated: d.edges.updated.length, removed: d.edges.removed.length } } } })];
  for (const n of d.nodes.added) lines.push(canonical({ op: "add", n }));
  for (const n of d.nodes.updated) lines.push(canonical({ op: "update", n }));
  for (const id of d.nodes.removed) lines.push(canonical({ op: "remove", node: id }));
  for (const e of d.edges.added) lines.push(canonical({ op: "add", e }));
  for (const e of d.edges.updated) lines.push(canonical({ op: "update", e }));
  for (const id of d.edges.removed) lines.push(canonical({ op: "remove", edge: id }));
  return lines.join("\n") + "\n";
}
