// Path-pattern queries: the recursive questions a single neighborhood does not answer ("which screens reach a database
// within four hops", "which services are used only by test code", "what does every entry point host") as one pattern —
// a start node constraint, then steps that each follow relationship types (with their refinements) a number of hops in
// a direction and end at a node constraint. The answer is every matching (start, end) pair with one shortest witness
// path, over trusted edges unless asked otherwise. It is deliberately small (no joins, no aggregation): enough for the
// closure and seam questions the critique raised, without a query language to learn.
import { TRUSTED } from "../model/claims.js";
import { conceptAncestors, labelId, relationshipDescendants } from "../ontology/index.js";
import type { MaterialEdge, MaterialNode, WorkspaceGraph } from "./workspace-graph.js";

/** A node constraint: all given parts must hold. `label` is an id or written form and matches its descendants. */
export interface NodeMatch { label?: string; kind?: string; name?: string; not?: { label?: string } }
export interface Step { types: string[]; direction?: "out" | "in" | "both"; min?: number; max?: number; to?: NodeMatch }
export interface Pattern { from: NodeMatch; steps: Step[]; includeUntrusted?: boolean }
export interface Match { start: string; end: string; path: { edge: string; type: string; from: string; to: string }[] }
export interface MatchResult { matches: Match[]; starts: number; /** start nodes examined (all that matched `from`, up to the cap) */ examined: number; capped: boolean }

const MAX_STARTS = 5000, MAX_FRONTIER = 20000;

function nodeTest(m: NodeMatch | undefined): (n: MaterialNode) => boolean {
  if (!m) return () => true;
  const lab = m.label !== undefined ? labelId(m.label) : undefined;
  if (m.label !== undefined && !lab) throw new Error(`unknown label ${m.label}`);
  const notLab = m.not?.label !== undefined ? labelId(m.not.label) : undefined;
  if (m.not?.label !== undefined && !notLab) throw new Error(`unknown label ${m.not.label}`);
  const has = (n: MaterialNode, id: string) => n.labels.some((l) => TRUSTED.has(l.status) && conceptAncestors(l.label).includes(id));
  const name = m.name?.toLowerCase();
  return (n) => (!lab || has(n, lab)) && (!notLab || !has(n, notLab)) && (!m.kind || n.kind === m.kind) && (!name || n.name.toLowerCase().includes(name) || (n.qname ?? "").toLowerCase().includes(name));
}

export function matchPattern(g: WorkspaceGraph, p: Pattern): MatchResult {
  if (!p.steps.length) throw new Error("a pattern needs at least one step");
  const isStart = nodeTest(p.from);
  const startNodes = (p.from.label ? g.withLabel(p.from.label).items : p.from.kind ? g.ofKind(p.from.kind) : g.nodes()).filter(isStart);
  const starts = startNodes.slice(0, MAX_STARTS);
  const steps = p.steps.map((s) => {
    const types = new Set(s.types.flatMap((t) => { const d = relationshipDescendants(t); if (!d.length) throw new Error(`unknown relationship ${t}`); return d; }));
    return { types, dir: s.direction ?? "out", min: Math.max(0, s.min ?? 1), max: Math.max(s.min ?? 1, s.max ?? s.min ?? 1), to: nodeTest(s.to) };
  });
  const ok = (e: MaterialEdge, types: Set<string>) => (p.includeUntrusted ? e.status !== "denied" : TRUSTED.has(e.status)) && (types.has(e.type) || (!!e.unified && types.has(e.unified)));
  const out: Match[] = [];
  for (const s of starts) {
    // frontier: node → the path that reached it (shortest first, one per node per step)
    let frontier = new Map<string, Match["path"]>([[s.id, []]]);
    for (const st of steps) {
      const next = new Map<string, Match["path"]>();
      let layer = frontier, seen = new Set(frontier.keys());
      for (let hop = 1; hop <= st.max && layer.size; hop++) {
        const grown = new Map<string, Match["path"]>();
        for (const [id, path] of layer) {
          const edges = [...(st.dir !== "in" ? g.outEdges(id).map((e) => [e, e.target] as const) : []), ...(st.dir !== "out" ? g.inEdges(id).map((e) => [e, e.source] as const) : [])];
          for (const [e, other] of edges) {
            if (!ok(e, st.types) || seen.has(other)) continue;
            seen.add(other);
            grown.set(other, [...path, { edge: e.id, type: e.unified ?? e.type, from: e.source, to: e.target }]);
            if (grown.size + next.size > MAX_FRONTIER) break;
          }
        }
        for (const [id, path] of grown) { const n = g.node(id); if (hop >= st.min && n && st.to(n) && !next.has(id)) next.set(id, path); }
        layer = grown;
      }
      if (st.min === 0) for (const [id, path] of frontier) { const n = g.node(id); if (n && st.to(n) && !next.has(id)) next.set(id, path); }
      frontier = next;
      if (!frontier.size) break;
    }
    for (const [end, path] of frontier) out.push({ start: s.id, end, path });
  }
  out.sort((a, b) => a.start.localeCompare(b.start) || a.path.length - b.path.length || a.end.localeCompare(b.end));
  return { matches: out, starts: startNodes.length, examined: starts.length, capped: startNodes.length > starts.length };
}
