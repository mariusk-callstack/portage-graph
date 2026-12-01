// Shapes (PG-006): cardinality and endpoint constraints over a built graph, in the spirit of SHACL (W3C 2017) without
// an RDF store. A shape names its focus nodes (by kind and/or label), a relationship path (out of or into the focus
// node, refinements included) and the counts it must have, with a severity: `violation` means the graph says
// something that cannot be true of real code, `warning` that it is unusual and usually means a missed or wrong
// upstream fact, `info` a gap worth knowing. Shapes are checked on every build (header stats) and in tests; the hard
// ones among them (functional, acyclic, disjoint) are also enforced during reconciliation from the relation axioms.
import type { WorkspaceGraph } from "../graph/workspace-graph.js";
import type { ArtifactKind } from "./types.js";
import { axiomsOf, conceptAncestors, RELATIONSHIPS, relationshipAncestors } from "./index.js";

export interface Shape {
  id: string;
  /** Focus nodes: of these kinds, and (when set) carrying this trusted label or a refinement. */
  focus: { kinds?: ArtifactKind[]; label?: string; notLabel?: string };
  /** The relationships followed from the focus node (any of them; a refinement counts as its parent). */
  path: { types: string[]; direction: "out" | "in" };
  minCount?: number;
  maxCount?: number;
  /** Count distinct nodes at the other end (default) or edges. */
  distinct?: boolean;
  severity: "violation" | "warning" | "info";
  message: string;
}

/** Shapes from the relation axioms (functional → at most one target, inverse functional → at most one source), plus hand-written ones. */
export function shapes(): Shape[] {
  const out: Shape[] = [];
  for (const r of RELATIONSHIPS) {
    const ax = axiomsOf(r.id);
    if (r.functional) out.push({ id: `${r.id}:functional`, focus: { kinds: r.source.kinds }, path: { types: [r.id], direction: "out" }, maxCount: 1, severity: "violation", message: `${r.name} is functional: at most one target per source` });
    if (r.inverseFunctional && ax?.inverseFunctional) out.push({ id: `${r.id}:inverse-functional`, focus: { kinds: r.target.kinds }, path: { types: [r.id], direction: "in" }, maxCount: 1, severity: "warning", message: `${r.name} is inverse functional: at most one source per target` });
  }
  out.push(
    { id: "screen:reached", focus: { kinds: ["type"], label: "app.screen" }, path: { types: ["app.navigates-to", "app.hosts"], direction: "in" }, minCount: 1, severity: "info", message: "a screen nothing navigates to or hosts (reached through a wrapper, or a missed edge)" },
    { id: "file:in-directory", focus: { kinds: ["file"] }, path: { types: ["fs.contains"], direction: "in" }, minCount: 1, maxCount: 1, severity: "warning", message: "every file is in exactly one directory" },
    { id: "type:declared", focus: { kinds: ["type"] }, path: { types: ["lang.declares"], direction: "in" }, minCount: 1, severity: "info", message: "a project type no file declares (generated or macro-expanded without a source file)" },
  );
  return out;
}

const TRUSTED = new Set(["agreed", "single", "resolved"]);
const isTrusted = (x: { status: string }) => TRUSTED.has(x.status);

export interface ShapeResult { shape: string; severity: Shape["severity"]; focus: number; violations: number; examples: string[] }

/** Check every shape against the trusted part of a graph. */
export function checkShapes(g: WorkspaceGraph, list: Shape[] = shapes()): ShapeResult[] {
  const nodes = g.nodes().filter((n) => n.kind !== "external");
  const res: ShapeResult[] = [];
  for (const s of list) {
    const focus = nodes.filter((n) => (!s.focus.kinds || s.focus.kinds.includes(n.kind as ArtifactKind)) &&
      (!s.focus.label || n.labels.some((l) => isTrusted(l) && conceptAncestors(l.label).includes(s.focus.label!))) &&
      (!s.focus.notLabel || !n.labels.some((l) => isTrusted(l) && conceptAncestors(l.label).includes(s.focus.notLabel!))));
    if (s.focus.kinds?.includes("type") && s.id === "type:declared") focus.splice(0, focus.length, ...focus.filter((n) => !n.id.startsWith("x:")));
    let violations = 0;
    const examples: string[] = [];
    for (const n of focus) {
      const es = (s.path.direction === "out" ? g.outEdges(n.id) : g.inEdges(n.id)).filter((e) => isTrusted(e) && s.path.types.some((t) => relationshipAncestors(e.type).includes(t)));
      const count = s.distinct === false ? es.length : new Set(es.map((e) => (s.path.direction === "out" ? e.target : e.source))).size;
      if ((s.minCount !== undefined && count < s.minCount) || (s.maxCount !== undefined && count > s.maxCount)) { violations++; if (examples.length < 5) examples.push(n.id); }
    }
    res.push({ shape: s.id, severity: s.severity, focus: focus.length, violations, examples });
  }
  return res;
}
