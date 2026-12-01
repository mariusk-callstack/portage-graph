// Context for a coding agent: the neighborhood of one or more focus nodes that matters for a task, ranked and cut to a
// hard token budget, rendered as compact Markdown. It lists what is uncertain (disputed labels, inferred `~` and
// conditional `?` relationships, facts read from syntax only because the compiler index did not cover the file) so the
// agent does not take them on trust, says how much reachable it left out, and how to ask for the next part (`offset`).
// Tokens are counted with the conservative estimate of ./budget.ts (or an exact counter passed in).
import { edgeMarks, isRuntimeRelationship, labelDisplay, relationshipDisplay } from "../ontology/index.js";
import { TRUSTED } from "../model/claims.js";
import { estimateTokens, joinedCost, lineCost, type Tokenizer } from "./budget.js";
import type { MaterialEdge, MaterialNode, NodeLabel, Neighbor, WorkspaceGraph } from "./workspace-graph.js";

/** What the context is for; each task follows its own relationships in its own direction. */
export type ContextTask = "migrate" | "impact" | "understand";
export interface ContextOptions {
  /** Token budget, hard: the result never exceeds it (by the estimate, or by `count` when given). Default 1000. */
  budget?: number;
  /** migrate (default): what the focus needs, outgoing; impact: what needs the focus, incoming; understand: both ways, 2 hops. */
  task?: ContextTask;
  /** Relationship types to follow (and their refinements). Default: the task's. */
  follow?: string[];
  /** Direction to follow. Default: the task's. */
  direction?: "out" | "in" | "both";
  /** Hops from the focus. Default: the task's (3; understand 2). */
  hops?: number;
  /** Skip the first `offset` ranked reachable nodes (the `nextOffset` of an earlier answer): the next part. */
  offset?: number;
  /** An exact token counter; default the conservative estimate. */
  count?: Tokenizer;
}
export interface Context { markdown: string; tokens: number; shown: number; reachable: number; omitted: number; /** pass as `offset` for the next part; absent when nothing more is reachable */ nextOffset?: number }

/** What a migration of the focus has to bring along: rendering, navigation, calls, state, injection, persistence, events, I/O. */
export const MIGRATION_FOLLOW = ["app.renders", "app.navigates-to", "app.presents-dialog", "app.hosts", "app.calls", "app.owns-state", "app.observes-state", "app.injects", "app.provides", "app.persists-to", "app.handles-event", "app.emits", "app.subscribes", "app.registers-route", "app.depends-on", "app.performs-io", "app.receives-callbacks", "app.binds"];
const TASKS: Record<ContextTask, { follow: string[]; direction: "out" | "in" | "both"; hops: number; heading: string }> = {
  migrate: { follow: MIGRATION_FOLLOW, direction: "out", hops: 3, heading: "What it depends on" },
  impact: { follow: [...MIGRATION_FOLLOW, "app.navigates-back"], direction: "in", hops: 3, heading: "What depends on it" },
  understand: { follow: [...MIGRATION_FOLLOW, "app.navigates-back"], direction: "both", hops: 2, heading: "Connected" },
};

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

/**
 * The focus's behaviour as far as static analysis sees it: its run-time relationships (events handled, calls, I/O,
 * emitted and subscribed events, persistence, navigation) by type. These are possible run-time behaviour, not observed.
 */
function behaviour(traversal: WorkspaceGraph, id: string): string {
  const by = new Map<string, number>();
  for (const e of traversal.outEdges(id)) {
    const t = e.unified ?? e.type;
    if (e.status === "denied" || !isRuntimeRelationship(t)) continue;
    by.set(t, (by.get(t) ?? 0) + 1);
  }
  if (!by.size) return "behavior: none found statically (unknown at run time)";
  return `behavior (static; possible at run time): ${[...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, k]) => `${relationshipDisplay(t)} ×${k}`).join(", ")}`;
}

export function buildContext(full: WorkspaceGraph, traversal: WorkspaceGraph, focusIds: string | string[], opts: ContextOptions = {}): Context {
  const task = TASKS[opts.task ?? "migrate"];
  const budget = opts.budget ?? 1000, hops = opts.hops ?? task.hops, direction = opts.direction ?? task.direction, follow = opts.follow ?? task.follow;
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const ids = [...new Set(Array.isArray(focusIds) ? focusIds : [focusIds])];
  const foci = ids.map((id) => full.node(id) ?? traversal.node(id) ?? (() => { throw new Error(`no node ${id}`); })());
  const focusSet = new Set(ids);
  // nearest to any focus first, then most certain, trusted before untrusted
  const best = new Map<string, Neighbor>();
  for (const id of ids) for (const x of traversal.neighbors(id, { types: follow, depth: hops, direction, includeUntrusted: true, limit: 2000 })) {
    if (focusSet.has(x.node.id)) continue;
    const o = best.get(x.node.id);
    if (!o || x.hop < o.hop || (x.hop === o.hop && Number(TRUSTED.has(x.edge.status)) > Number(TRUSTED.has(o.edge.status)))) best.set(x.node.id, x);
  }
  const reach = [...best.values()].sort((a, b) => a.hop - b.hop || Number(TRUSTED.has(b.edge.status)) - Number(TRUSTED.has(a.edge.status)) || b.edge.confidence - a.edge.confidence || a.node.id.localeCompare(b.node.id));

  const nodeOf = (id: string) => full.node(id) ?? traversal.node(id)!;
  const syntaxOnly = (n: MaterialNode) => !!n.file && full.node(`file:${n.file}`)?.attrs?.["fs.indexed"] === false;
  // a continuation part names the focus only: its summary was in the first part
  const focusLines = offset ? [`- ${foci.map((f) => `**${f.qname ?? f.name}** \`${f.id}\``).join(", ")} (continued: reachable nodes ${offset + 1}…)`]
    : foci.flatMap((f) => [`- **${f.qname ?? f.name}** \`${f.id}\` · ${summary(f, 6) || f.kind}${where(f)}`, `  ${behaviour(traversal, f.id)}`]);
  const edgeTerm = (e: MaterialEdge) => `${relationshipDisplay(e.unified ?? e.type)}${edgeMarks(e)}`;
  const arrow = (x: Neighbor) => (x.direction === "in" ? "← " : "");
  const line = (x: Neighbor) => {
    const n = nodeOf(x.node.id);
    return `- ${n.qname ?? n.name} ${arrow(x)}via ${edgeTerm(x.edge)}${x.hop > 1 ? ` (hop ${x.hop})` : ""} · ${summary(n) || n.kind}${where(n)}`;
  };
  const labelDoubt = (n: MaterialNode, all = false) => n.labels.filter((l) => (l.status === "disputed" || l.status === "conditional") && (all || (l.layer !== "L0.filesystem" && l.layer !== "L1.language")))
    .map((l) => `- ${n.qname ?? n.name}: ${l.term ?? labelDisplay(l.label)} (${l.confidence.toFixed(2)}, ${l.status})`);
  const uncertain = (x: Neighbor): string[] => {
    const n = nodeOf(x.node.id);
    const out = labelDoubt(n);
    const marks = edgeMarks(x.edge);
    if (!TRUSTED.has(x.edge.status)) out.push(`- ${edgeTerm(x.edge)} ${x.direction === "in" ? "from" : "to"} ${n.qname ?? n.name}: ${x.edge.status}`);
    else if (marks) out.push(`- ${edgeTerm(x.edge)} ${x.direction === "in" ? "from" : "to"} ${n.qname ?? n.name}: ${[marks.includes("~") ? "inferred" : "", marks.includes("?") ? "may happen (conditional)" : ""].filter(Boolean).join(", ")}`);
    if (syntaxOnly(n)) out.push(`- ${n.qname ?? n.name}: read from syntax only (its file is not in the compiler index)`);
    return out;
  };
  const focusUncertain = foci.flatMap((f) => [...labelDoubt(f, true), ...(syntaxOnly(f) ? [`- ${f.qname ?? f.name}: read from syntax only (its file is not in the compiler index)`] : [])]);
  const page = reach.slice(offset);
  const footer = (k: number) => {
    const left = page.length - k;
    if (left <= 0) return [];
    if (k === 0) return ["## Not shown", `- ${left} more reachable within ${hops} hops; the next one alone does not fit this budget: raise it`];
    return ["## Not shown", `- ${left} more reachable within ${hops} hops: ask again with offset ${offset + k} (or raise the budget, or narrow the relationships followed)`];
  };
  const head = ["## Focus", ...focusLines];

  // the rendering for the first k nodes of this page, as its lines (joined by "\n")
  const lines = (k: number) => {
    const shown = page.slice(0, k);
    const unc = [...(offset ? [] : focusUncertain), ...shown.flatMap(uncertain)];
    return [...head, ...(shown.length ? [`## ${task.heading}`, ...shown.map(line)] : []), ...(unc.length ? ["## Uncertain", ...unc] : []), ...footer(k)];
  };
  // grow while the whole rendering (uncertain section and footer included) stays within the budget. With the estimate,
  // the cost is the sum of line costs (see budget.ts), so each step adds only the new lines' cost.
  let k = 0;
  if (!opts.count) {
    const headCost = head.map(lineCost), focusUncCost = (offset ? [] : focusUncertain).map(lineCost);
    const shownCost: number[] = [], uncCost: number[] = [];
    const cost = (kk: number, nextShown: number[], nextUnc: number[]) => {
      const sh = [...shownCost, ...nextShown], un = [...focusUncCost, ...uncCost, ...nextUnc];
      return joinedCost([...headCost, ...(sh.length ? [lineCost(`## ${task.heading}`), ...sh] : []), ...(un.length ? [lineCost("## Uncertain"), ...un] : []), ...footer(kk).map(lineCost)]);
    };
    while (k < page.length) {
      const x = page[k]!;
      const s = [lineCost(line(x))], u = uncertain(x).map(lineCost);
      if (cost(k + 1, s, u) > budget) break;
      shownCost.push(...s); uncCost.push(...u); k++;
    }
  } else {
    while (k < page.length && opts.count(lines(k + 1).join("\n")) <= budget) k++;
  }
  const count = opts.count ?? estimateTokens;
  let md = lines(k).join("\n");
  if (count(md) > budget) { // the focus alone is over the budget: cut it, keeping whole characters
    let n = Math.max(0, Math.floor(budget * 2.5));
    while (n > 0 && count(md.slice(0, n) + "…") > budget) n = Math.floor(n * 0.9);
    md = n > 0 ? md.slice(0, n) + "…" : "";
  }
  const left = page.length - k;
  // no next part when this one could not show anything: the same request would answer the same
  return { markdown: md, tokens: count(md), shown: k, reachable: reach.length, omitted: reach.length - k, ...(left > 0 && k > 0 ? { nextOffset: offset + k } : {}) };
}
