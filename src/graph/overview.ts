// A map of the whole workspace for an agent, within a hard token budget (in the spirit of a repository map): what the
// app is made of in application terms — entry points, screens and where they lead, navigators, state, services, data,
// targets — most connected first, with counts of what did not fit and of what the graph could not settle. It is where
// an agent starts before asking for one node's context.
import { TRUSTED } from "../model/claims.js";
import { relationshipDescendants } from "../ontology/index.js";
import { estimateTokens, joinedCost, lineCost, type Tokenizer } from "./budget.js";
import type { MaterialNode, WorkspaceGraph } from "./workspace-graph.js";

export interface OverviewOptions { budget?: number; count?: Tokenizer; /** include test code (default false) */ tests?: boolean }
export interface Overview { markdown: string; tokens: number; sections: Record<string, { shown: number; total: number }> }

interface Section { id: string; title: string; label: string; follow?: string[]; dir?: "out" | "in" }
const SECTIONS: Section[] = [
  { id: "entry", title: "Entry points", label: "app.entry", follow: ["app.hosts", "app.navigates-to", "app.renders"], dir: "out" },
  { id: "screens", title: "Screens (most connected first; → where they navigate)", label: "app.screen", follow: ["app.navigates-to"], dir: "out" },
  { id: "navigators", title: "Navigators", label: "app.navigator", follow: ["app.hosts"], dir: "out" },
  { id: "state", title: "State holders (← who uses them)", label: "app.state.holder", follow: ["app.owns-state", "app.observes-state", "app.injects"], dir: "in" },
  { id: "services", title: "Services (← who uses them)", label: "app.service", follow: ["app.depends-on"], dir: "in" },
  { id: "data", title: "Data (repositories, sources, models)", label: "app.data.repository", follow: ["app.depends-on"], dir: "in" },
  { id: "sources", title: "Data sources", label: "app.data.source", follow: ["app.depends-on"], dir: "in" },
];

export function buildOverview(full: WorkspaceGraph, app: WorkspaceGraph, opts: OverviewOptions = {}): Overview {
  const budget = opts.budget ?? 1500;
  const isTest = (n: MaterialNode) => n.labels.some((l) => (l.label === "app.test" || l.label === "app.test-only") && TRUSTED.has(l.status));
  const trusted = (label: string) => app.withLabel(label).items.filter((n) => opts.tests || !isTest(n));
  const name = (n: MaterialNode) => n.qname ?? n.name;
  const types = (follow: string[]) => new Set(follow.flatMap(relationshipDescendants));

  // per section: its nodes ranked by degree over the section's relationships, each with its one-line rendering
  const built = SECTIONS.map((s) => {
    const fol = types(s.follow ?? []);
    const nodes = trusted(s.label).map((n) => {
      const edges = (s.dir === "in" ? app.inEdges(n.id) : app.outEdges(n.id)).filter((e) => TRUSTED.has(e.status) && fol.has(e.unified ?? e.type));
      const other = [...new Set(edges.map((e) => (s.dir === "in" ? e.source : e.target)))].map((id) => full.node(id) ?? app.node(id)).filter((x): x is MaterialNode => !!x && x.id !== n.id);
      const deg = other.length + (s.dir === "out" ? app.inEdges(n.id).filter((e) => TRUSTED.has(e.status) && fol.has(e.unified ?? e.type)).length : 0);
      return { n, other, deg };
    }).sort((a, b) => b.deg - a.deg || name(a.n).localeCompare(name(b.n)));
    const lineOf = (x: (typeof nodes)[number]) => {
      const rel = x.other.slice(0, 5).map(name).join(", ") + (x.other.length > 5 ? ` (+${x.other.length - 5})` : "");
      return `- ${name(x.n)}${x.n.file ? ` · ${x.n.file}` : ""}${rel ? ` ${s.dir === "in" ? "←" : "→"} ${rel}` : ""}`;
    };
    return { s, lines: nodes.map(lineOf) };
  }).filter((b) => b.lines.length);

  const nodes = full.nodes();
  const targets = full.ofKind("target");
  const files = full.ofKind("file").filter((f) => f.attrs?.["fs.indexed"] !== undefined);
  const syntax = files.filter((f) => f.attrs?.["fs.indexed"] === false).length;
  const disputed = nodes.reduce((k, n) => k + n.labels.filter((l) => !TRUSTED.has(l.status) && l.status !== "denied").length, 0);
  const head = [
    "## Workspace",
    `- ${nodes.length} nodes, ${full.size} edges; ${targets.length} targets; ${built.map((b) => `${b.lines.length} ${b.s.id}`).join(", ")}`,
    ...(files.length ? [`- compiler index covers ${files.length - syntax} of ${files.length} source files${syntax ? ` (${syntax} read from syntax only: less certain)` : ""}`] : []),
    `- ${disputed} classifications not settled (disputed / conditional): see the unknowns tool`,
  ];
  const unparsed = full.ofKind("file").filter((f) => f.attrs?.["fs.parse-errors"] === true);
  if (unparsed.length) head.push(`- ${unparsed.length} source file(s) with syntax errors, their declarations may be incomplete: ${unparsed.slice(0, 3).map((f) => f.file).join(", ")}${unparsed.length > 3 ? ", …" : ""}`);
  if (targets.length) head.push(`- targets: ${targets.slice(0, 12).map((t) => t.name).join(", ")}${targets.length > 12 ? ` (+${targets.length - 12})` : ""}`);

  // fill round-robin across sections (a few lines of every section before more of any), within the budget
  const shown = built.map(() => 0);
  const render = () => {
    const out = [...head];
    built.forEach((b, i) => { if (shown[i]) out.push(`## ${b.s.title}`, ...b.lines.slice(0, shown[i])); });
    const left = built.map((b, i) => [b.s.id, b.lines.length - shown[i]!] as const).filter(([, k]) => k > 0);
    if (left.length) out.push("## Not shown", `- ${left.map(([id, k]) => `${k} more ${id}`).join(", ")}: raise the budget, or ask for one node's context`);
    return out;
  };
  const count = opts.count;
  const cost = (ls: string[]) => (count ? count(ls.join("\n")) : joinedCost(ls.map(lineCost)));
  let grew = true;
  for (let round = 0; grew; round++) {
    grew = false;
    for (let i = 0; i < built.length; i++) {
      const take = round === 0 ? 3 : 2;
      for (let j = 0; j < take && shown[i]! < built[i]!.lines.length; j++) {
        shown[i]!++;
        if (cost(render()) > budget) { shown[i]!--; break; }
        grew = true;
      }
    }
  }
  let md = render().join("\n");
  const c = count ?? estimateTokens;
  if (c(md) > budget) { let n = Math.floor(budget * 2.5); while (n > 0 && c(md.slice(0, n) + "…") > budget) n = Math.floor(n * 0.9); md = n > 0 ? md.slice(0, n) + "…" : ""; }
  return { markdown: md, tokens: c(md), sections: Object.fromEntries(built.map((b, i) => [b.s.id, { shown: shown[i]!, total: b.lines.length }])) };
}
