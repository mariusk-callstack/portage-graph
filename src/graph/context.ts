// Context for a coding agent: the neighborhood of a focus node that matters for a task, ranked and cut to a hard
// token budget, rendered as compact Markdown. It lists what is uncertain (disputed labels, inferred `~` and
// conditional `?` relationships) so the agent does not take them on trust, and says how much reachable it left out.
// Tokens are estimated as characters / 4.
import { edgeMarks, labelDisplay, relationshipDisplay } from "../ontology/index.js";
import { TRUSTED } from "../model/claims.js";
import type { MaterialEdge, MaterialNode, NodeLabel, WorkspaceGraph } from "./workspace-graph.js";

export interface ContextOptions {
  /** Token budget (characters / 4), hard: the result never exceeds it. Default 1000. */
  budget?: number;
  /** Relationship types to follow (and their refinements). Default: what a port depends on. */
  follow?: string[];
  /** Hops from the focus. Default 3. */
  hops?: number;
}
export interface Context { markdown: string; tokens: number; shown: number; reachable: number; omitted: number }

/** What a migration of the focus has to bring along: rendering, navigation, calls, state, injection, persistence, events. */
export const MIGRATION_FOLLOW = ["app.renders", "app.navigates-to", "app.presents-dialog", "app.hosts", "app.calls", "app.owns-state", "app.observes-state", "app.injects", "app.provides", "app.persists-to", "app.handles-event", "app.emits", "app.subscribes", "app.registers-route", "app.depends-on"];

const tokens = (s: string) => Math.ceil(s.length / 4);
const where = (n: MaterialNode) => (n.file ? ` · ${n.file}${n.line ? `:${n.line}` : ""}` : "");
const conf = (l: NodeLabel) => (l.confidence < 1 ? ` ${l.confidence.toFixed(2)}` : "");

/** The labels worth reading in a summary: unified roles and domain first, then platform kinds, untrusted flagged. */
function summary(n: MaterialNode, max = 4): string {
  const pick = n.labels.filter((l) => l.status !== "denied" && (l.layer === "L4.application" || l.layer === "L3.architecture" || l.layer === "L2.framework"));
  const rank = (l: NodeLabel) => (l.layer === "L4.application" ? 0 : l.layer === "L3.architecture" ? 2 : 1) + (TRUSTED.has(l.status) ? 0 : 0.5);
  const shown = pick.sort((a, b) => rank(a) - rank(b) || b.confidence - a.confidence).slice(0, max)
    .map((l) => `${l.term ?? labelDisplay(l.label)}${conf(l)}${TRUSTED.has(l.status) ? "" : ` (${l.status})`}`);
  return shown.join(" · ");
}

export function buildContext(full: WorkspaceGraph, traversal: WorkspaceGraph, focusId: string, opts: ContextOptions = {}): Context {
  const budget = opts.budget ?? 1000, hops = opts.hops ?? 3;
  const focus = full.node(focusId) ?? traversal.node(focusId);
  if (!focus) throw new Error(`no node ${focusId}`);
  const reach = traversal.neighbors(focusId, { types: opts.follow ?? MIGRATION_FOLLOW, depth: hops, direction: "out", includeUntrusted: true, limit: 2000 });
  // nearest first, then most certain, trusted before untrusted
  reach.sort((a, b) => a.hop - b.hop || Number(TRUSTED.has(b.edge.status)) - Number(TRUSTED.has(a.edge.status)) || b.edge.confidence - a.edge.confidence || a.node.id.localeCompare(b.node.id));

  const nodeOf = (id: string) => full.node(id) ?? traversal.node(id)!;
  const focusLine = `- **${focus.qname ?? focus.name}** \`${focus.id}\` · ${summary(focus, 6) || focus.kind} · behavior: unknown${where(focus)}`;
  const edgeTerm = (e: MaterialEdge) => `${relationshipDisplay(e.unified ?? e.type)}${edgeMarks(e)}`;
  const line = (x: (typeof reach)[number]) => {
    const n = nodeOf(x.node.id);
    return `- ${n.qname ?? n.name} via ${edgeTerm(x.edge)}${x.hop > 1 ? ` (hop ${x.hop})` : ""} · ${summary(n) || n.kind}${where(n)}`;
  };
  const uncertain = (x: (typeof reach)[number]): string[] => {
    const out: string[] = [];
    const n = nodeOf(x.node.id);
    for (const l of n.labels) if ((l.status === "disputed" || l.status === "conditional") && l.layer !== "L0.filesystem" && l.layer !== "L1.language") out.push(`- ${n.qname ?? n.name}: ${l.term ?? labelDisplay(l.label)} (${l.confidence.toFixed(2)}, ${l.status})`);
    const marks = edgeMarks(x.edge);
    if (!TRUSTED.has(x.edge.status)) out.push(`- ${edgeTerm(x.edge)} to ${n.qname ?? n.name}: ${x.edge.status}`);
    else if (marks) out.push(`- ${edgeTerm(x.edge)} to ${n.qname ?? n.name}: ${marks.includes("~") ? "inferred" : ""}${marks.length > 1 ? ", " : ""}${marks.includes("?") ? "may happen (conditional)" : ""}`);
    return out;
  };
  const focusUncertain = focus.labels.filter((l) => l.status === "disputed" || l.status === "conditional").map((l) => `- ${focus.qname ?? focus.name}: ${l.term ?? labelDisplay(l.label)} (${l.confidence.toFixed(2)}, ${l.status})`);

  const render = (k: number) => {
    const shown = reach.slice(0, k);
    const unc = [...focusUncertain, ...shown.flatMap(uncertain)];
    const omitted = reach.length - k;
    return [
      "## Focus", focusLine,
      ...(shown.length ? ["## Reachable", ...shown.map(line)] : []),
      ...(unc.length ? ["## Uncertain", ...unc] : []),
      ...(omitted ? ["## Not shown", `- ${omitted} more reachable within ${hops} hops (raise the budget or narrow the relationships followed)`] : []),
    ].join("\n");
  };
  // grow while the whole rendering (uncertain section and footer included) stays within the budget
  let k = 0;
  while (k < reach.length && tokens(render(k + 1)) <= budget) k++;
  let md = render(k);
  if (tokens(md) > budget) md = md.slice(0, budget * 4 - 1) + "…"; // the focus alone is over budget
  return { markdown: md, tokens: tokens(md), shown: k, reachable: reach.length, omitted: reach.length - k };
}
