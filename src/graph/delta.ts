// Deltas: what changed between two revisions of a workspace graph. Persistence is an immutable snapshot plus
// transactional deltas: added, updated, renamed and removed nodes and edges, with the revisions they connect. Applying
// a delta is idempotent (applying it again changes nothing), and a delta from revision r applies only to revision r.
//
// A node whose readable id changed but whose compiler USR (`usr`, the secondary key) did not is one declaration
// renamed or moved (to another file, type or target): it is `renamed` (from its old id), not removed and added.
import type { MaterialEdge, MaterialNode, WorkspaceGraph } from "./workspace-graph.js";

export interface GraphDelta {
  format: "portage-graph-delta/1";
  fromRevision: number;
  toRevision: number;
  nodes: { added: MaterialNode[]; updated: MaterialNode[]; removed: string[]; /** same USR, new id: `from` is the old id, `n` the node now */ renamed: { from: string; n: MaterialNode }[] };
  edges: { added: MaterialEdge[]; updated: MaterialEdge[]; removed: string[] };
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/**
 * Removed and added nodes that are one declaration: same kind, language and USR, with that USR on exactly one removed
 * and one added node (a module-free USR can repeat across modules; an ambiguous one matches nothing).
 */
export function matchRenames(removed: MaterialNode[], added: MaterialNode[]): { from: string; n: MaterialNode }[] {
  const key = (n: MaterialNode) => (n.usr ? `${n.kind}|${n.language ?? ""}|${n.usr}` : undefined);
  const uniq = (xs: MaterialNode[]) => {
    const m = new Map<string, MaterialNode | null>();
    for (const n of xs) { const k = key(n); if (k) m.set(k, m.has(k) ? null : n); }
    return m;
  };
  const r = uniq(removed), a = uniq(added);
  const out: { from: string; n: MaterialNode }[] = [];
  for (const [k, n] of a) { const o = r.get(k); if (n && o) out.push({ from: o.id, n }); }
  return out.sort((x, y) => x.n.id.localeCompare(y.n.id));
}

/** What turns graph `a` (revision `from`) into graph `b` (revision `to`). */
export function diffGraphs(a: WorkspaceGraph, b: WorkspaceGraph, from: number, to: number): GraphDelta {
  const d: GraphDelta = { format: "portage-graph-delta/1", fromRevision: from, toRevision: to, nodes: { added: [], updated: [], removed: [], renamed: [] }, edges: { added: [], updated: [], removed: [] } };
  const removedNodes: MaterialNode[] = [];
  // nodes compare as written (labels in label order, as the snapshot writes them): a graph built in memory and the same
  // graph read back from its snapshot are equal (comparing raw label order made every node with labels reordered
  // during the build "updated": 3,117 of NetNewsWire's nodes after a one-function edit)
  const asWritten = (n: MaterialNode): MaterialNode => ({ ...n, labels: [...n.labels].sort((x, y) => x.label.localeCompare(y.label)) });
  for (const n0 of b.nodes()) { const n = asWritten(n0), o = a.node(n.id); if (!o) d.nodes.added.push(n); else if (canonical(asWritten(o)) !== canonical(n)) d.nodes.updated.push(n); }
  for (const n of a.nodes()) if (!b.node(n.id)) removedNodes.push(n);
  d.nodes.renamed = matchRenames(removedNodes, d.nodes.added);
  const renamedFrom = new Set(d.nodes.renamed.map((x) => x.from)), renamedTo = new Set(d.nodes.renamed.map((x) => x.n.id));
  d.nodes.added = d.nodes.added.filter((n) => !renamedTo.has(n.id));
  d.nodes.removed = removedNodes.filter((n) => !renamedFrom.has(n.id)).map((n) => n.id);
  for (const e of b.edges()) { const o = a.edge(e.id); if (!o) d.edges.added.push(e); else if (canonical(o) !== canonical(e)) d.edges.updated.push(e); }
  for (const e of a.edges()) if (!b.edge(e.id)) d.edges.removed.push(e.id);
  for (const list of [d.nodes.added, d.nodes.updated, d.edges.added, d.edges.updated] as { id: string }[][]) list.sort((x, y) => x.id.localeCompare(y.id));
  d.nodes.removed.sort(); d.edges.removed.sort();
  return d;
}

export const isEmptyDelta = (d: GraphDelta) => !d.nodes.added.length && !d.nodes.updated.length && !d.nodes.removed.length && !d.nodes.renamed?.length && !d.edges.added.length && !d.edges.updated.length && !d.edges.removed.length;

/** A delta was offered to a graph at another revision than the one it applies to. */
export class RevisionMismatch extends Error {}

/**
 * Apply in place: removed edges, removed nodes, renamed nodes (old id out, new id in), then nodes, then edges (an edge
 * needs its endpoints). Idempotent. With `at` (the graph's revision) the delta must start there (or end there: already
 * applied, nothing to do); anything else throws RevisionMismatch, since a delta from another revision would mix facts of
 * two analyses. Returns the graph's revision afterwards.
 */
export function applyDelta(g: WorkspaceGraph, d: GraphDelta, at?: number): number {
  if (at !== undefined) {
    if (at === d.toRevision && at !== d.fromRevision) return at;
    if (at !== d.fromRevision) throw new RevisionMismatch(`delta ${d.fromRevision} → ${d.toRevision} does not apply to revision ${at}`);
  }
  applyChanges(g, d);
  return d.toRevision;
}

/** Apply several deltas in revision order from revision `at`; a gap or an overlap throws RevisionMismatch before anything changes. */
export function applyDeltas(g: WorkspaceGraph, at: number, ds: GraphDelta[]): number {
  const chain = [...ds].sort((x, y) => x.fromRevision - y.fromRevision).filter((d) => d.toRevision > at);
  let r = at;
  for (const d of chain) { if (d.fromRevision !== r) throw new RevisionMismatch(`no delta from revision ${r} (next starts at ${d.fromRevision})`); r = d.toRevision; }
  for (const d of chain) at = applyDelta(g, d, at);
  return at;
}

/** Read a delta written by deltaToNdjson. */
export function deltaFromNdjson(text: string): GraphDelta {
  const lines = text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Record<string, unknown>);
  const h = lines[0]?.delta as { format: GraphDelta["format"]; fromRevision: number; toRevision: number } | undefined;
  if (!h || h.format !== "portage-graph-delta/1") throw new Error("not a portage-graph delta");
  const d: GraphDelta = { format: h.format, fromRevision: h.fromRevision, toRevision: h.toRevision, nodes: { added: [], updated: [], removed: [], renamed: [] }, edges: { added: [], updated: [], removed: [] } };
  for (const o of lines.slice(1)) {
    if (o.op === "add") { if (o.n) d.nodes.added.push(o.n as MaterialNode); else d.edges.added.push(o.e as MaterialEdge); }
    else if (o.op === "update") { if (o.n) d.nodes.updated.push(o.n as MaterialNode); else d.edges.updated.push(o.e as MaterialEdge); }
    else if (o.op === "rename") d.nodes.renamed.push({ from: o.from as string, n: o.n as MaterialNode });
    else if (o.op === "remove") { if (o.node) d.nodes.removed.push(o.node as string); else d.edges.removed.push(o.edge as string); }
  }
  return d;
}

function applyChanges(g: WorkspaceGraph, d: GraphDelta): void {
  for (const id of d.edges.removed) g.dropEdge(id);
  for (const id of d.nodes.removed) g.dropNode(id);
  for (const { from, n } of d.nodes.renamed ?? []) { g.dropNode(from); g.addNode(n); }
  for (const n of [...d.nodes.added, ...d.nodes.updated]) g.addNode(n);
  for (const e of [...d.edges.added, ...d.edges.updated]) g.addEdge(e);
}

/** One JSON object per line: the delta header, then one line per change. */
export function deltaToNdjson(d: GraphDelta): string {
  const renamed = d.nodes.renamed ?? [];
  const lines = [canonical({ delta: { format: d.format, fromRevision: d.fromRevision, toRevision: d.toRevision, counts: { nodes: { added: d.nodes.added.length, updated: d.nodes.updated.length, removed: d.nodes.removed.length, renamed: renamed.length }, edges: { added: d.edges.added.length, updated: d.edges.updated.length, removed: d.edges.removed.length } } } })];
  for (const n of d.nodes.added) lines.push(canonical({ op: "add", n }));
  for (const n of d.nodes.updated) lines.push(canonical({ op: "update", n }));
  for (const r of renamed) lines.push(canonical({ op: "rename", from: r.from, n: r.n }));
  for (const id of d.nodes.removed) lines.push(canonical({ op: "remove", node: id }));
  for (const e of d.edges.added) lines.push(canonical({ op: "add", e }));
  for (const e of d.edges.updated) lines.push(canonical({ op: "update", e }));
  for (const id of d.edges.removed) lines.push(canonical({ op: "remove", edge: id }));
  return lines.join("\n") + "\n";
}
