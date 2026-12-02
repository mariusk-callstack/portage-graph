// MCP server (stdio, newline-delimited JSON-RPC 2.0). A long-lived process: the workspace is built once (reusing the
// persisted incremental cache), every query is answered from memory, and a file watcher marks the graph stale so the
// next query first rebuilds incrementally (changed files re-parsed, unchanged index reused). Every answer names the
// revision it was read from and lists what not to trust: disputed / conditional / unknown findings, inferences, and
// explicit unknowns (dynamic references, unresolved symbols). No SDK dependency: the protocol surface used here is small.
import { watch, type FSWatcher } from "node:fs";
import { relative } from "node:path";
import { createInterface } from "node:readline";
import { build, loadCache, loadDomains, saveDomains, type BuildCache, type BuildOptions, type BuildResult } from "../build.js";
import { estimateTokens, fitJson } from "../graph/budget.js";
import { buildContext, type ContextTask } from "../graph/context.js";
import { buildOverview } from "../graph/overview.js";
import { matchPattern, type Pattern } from "../graph/query.js";
import { diffGraphs, type GraphDelta } from "../graph/delta.js";
import type { GraphView, MaterialEdge, MaterialNode, WorkspaceGraph } from "../graph/workspace-graph.js";
import type { PlatformPack } from "../platform/pack.js";
import { detectPlatforms, PACKS, resolvePacks } from "../platform/registry.js";
import { CONCEPTS, DIMENSIONS, dimensionOf, GRAPH_OF_LAYER, labelDisplay, labelId, ONTOLOGY_VERSION, RELATIONSHIPS } from "../ontology/index.js";

export const PROTOCOL_VERSION = "2025-06-18";
const TRUSTED = new Set(["agreed", "single", "resolved"]);

interface Tool {
  name: string; description: string; inputSchema: object; run(args: Record<string, unknown>): Promise<unknown> | unknown;
  /** the answer's lists (keys or dotted paths) that are cut, in step, to keep the answer within its token budget */
  lists?: string[];
}
/** Default token budget of a tool answer (an MCP client may refuse much larger answers: Claude Code's default limit is 25,000). */
export const DEFAULT_BUDGET = 4000;
const budgetProps = {
  budget: { type: "number", description: `Hard token budget for this answer (default ${DEFAULT_BUDGET}). Lists are cut to fit; \`truncated\` says how many items were left out.` },
  offset: { type: "number", description: "Skip this many items of each list: pass `truncated.nextOffset` of the previous answer to get the next part." },
};

/** The graph a server answers from, rebuilt incrementally when the workspace changes. */
export class LiveGraph {
  private result?: BuildResult;
  private cache: BuildCache;
  private building?: Promise<BuildResult>;
  private dirty = new Set<string>();
  /** What the last rebuild changed (added, updated, removed nodes and edges). */
  lastDelta?: GraphDelta;
  private watcher?: FSWatcher;
  revision = 0;
  /** The platform packs this workspace activates (detected at start; all registered packs when none is found). */
  readonly packs: readonly PlatformPack[];
  constructor(readonly root: string, private readonly opts: Omit<BuildOptions, "cache" | "out"> = {}, private readonly log: (m: string) => void = () => {}) {
    this.cache = loadCache(root); // start from what the last CLI build left
    this.packs = workspacePacks(root, opts.platforms);
  }

  /** Watch the workspace: any source / project / resource change marks the graph stale. */
  watch() {
    try {
      this.watcher = watch(this.root, { recursive: true }, (_e, f) => {
        const p = String(f ?? "");
        if (!p || /(^|\/)(\.portage|\.git|DerivedData|build|node_modules)\//.test(p)) return;
        // a file a pack reads (any file when a pack does not say)
        if (this.packs.some((k) => !k.watches || k.watches.test(p)) || !this.packs.length) this.dirty.add(p);
      });
    } catch (e) { this.log(`watch unavailable: ${(e as Error).message}; call build after changes`); }
  }
  close() { this.watcher?.close(); }

  /** The current graph; rebuilds first when the workspace changed (or on the first call). */
  async current(force = false): Promise<BuildResult> {
    if (this.building) return this.building;
    if (this.result && !force && !this.dirty.size) return this.result;
    const changed = [...this.dirty];
    this.dirty.clear();
    this.building = (async () => {
      const t0 = performance.now();
      const r = await build(this.root, { ...this.opts, out: false, cache: this.cache, log: this.log });
      const prev = this.result;
      this.revision++;
      this.lastDelta = prev ? diffGraphs(prev.graph, r.graph, this.revision - 1, this.revision) : undefined;
      this.result = r;
      this.log(`revision ${this.revision}: ${r.graph.order} nodes, ${r.graph.size} edges in ${Math.round(performance.now() - t0)} ms${changed.length ? ` after ${changed.length} change(s)` : ""}`);
      return r;
    })();
    try { return await this.building; } finally { this.building = undefined; }
  }
  /** Something the build reads changed outside the watched sources (a recorded classification): rebuild on next query. */
  invalidate(what: string) { this.dirty.add(what); }
  get stale(): string[] { return [...this.dirty].sort(); }
  /** What the last build reused, per platform pack. */
  get lastReuse() { return Object.fromEntries(Object.entries(this.cache).map(([k, c]) => [k, (c as { last?: unknown }).last])); }
}

/** The packs a workspace activates: detected, or the ones asked for; every registered pack when detection finds none. */
function workspacePacks(root: string, ids?: readonly string[]): readonly PlatformPack[] {
  try {
    const found = ids?.length ? ids : detectPlatforms(root).packs.map((d) => d.pack);
    return found.length ? resolvePacks(found as PlatformPack["id"][]) : PACKS;
  } catch { return PACKS; }
}
/** What the tool descriptions and the unknowns tool say about the active platforms' vocabulary. */
function vocabularyOfPacks(packs: readonly PlatformPack[]) {
  const v = packs.map((p) => p.agentVocabulary).filter((x): x is NonNullable<PlatformPack["agentVocabulary"]> => !!x);
  return {
    names: packs.map((p) => p.name).join(", ") || "software",
    examples: [...v.flatMap((x) => x.examples), "Screen", "ViewModel"].join(", "),
    namespaces: [...v.flatMap((x) => x.namespaces), "fs", "build", "lang", "app"].join(", "),
    dynamic: new Set(v.flatMap((x) => x.dynamic ?? [])),
    unresolved: new Set(v.flatMap((x) => x.unresolved ?? [])),
  };
}

// ------------------------------------------------------------------------------------------------- answers
const brief = (n: MaterialNode, labels = n.labels) => ({ id: n.id, kind: n.kind, name: n.name, ...(n.file ? { file: n.file } : {}), ...(n.line ? { line: n.line } : {}), labels: labels.filter((l) => TRUSTED.has(l.status)).map((l) => l.term ?? l.label) });
const edgeOut = (e: MaterialEdge) => ({ type: e.type, ...(e.unified && e.unified !== e.type ? { unified: e.unified } : {}), source: e.source, target: e.target, ...(e.variant ? { variant: e.variant } : {}), status: e.status, confidence: e.confidence, basis: e.basis, ...(e.occurs ? { occurs: e.occurs } : {}), ...(e.from ? { from: e.from } : {}), ...(e.attrs ? { attrs: e.attrs } : {}), ...(e.evidence?.length ? { evidence: e.evidence.slice(0, 2), ...(e.evidence.length > 2 ? { sites: e.evidence.length } : {}) } : {}) });

/** A node's classifications by dimension: each with its own confidence, basis, status and source (confidence belongs to the classification, not the node). */
export function classifications(n: MaterialNode) {
  const out: Record<string, unknown[]> = {};
  for (const d of DIMENSIONS) out[d.id] = [];
  for (const l of n.labels) (out[dimensionOf(l.label)] ??= []).push({ label: l.term ?? labelDisplay(l.label), id: l.label, graph: GRAPH_OF_LAYER[l.layer], confidence: l.confidence, status: l.status, basis: l.basis, by: l.classifiers, ...(l.from ? { from: l.from } : {}), ...(l.attrs ? { attrs: l.attrs } : {}), ...(l.reason ? { reason: l.reason } : {}) });
  for (const d of DIMENSIONS) if (d.deferred && !out[d.id]!.length) out[d.id] = [{ label: "unknown", confidence: null, status: "not analysed", note: d.note }];
  return out;
}

let VOCAB = vocabularyOfPacks(PACKS);
function uncertainOf(nodes: MaterialNode[], edges: MaterialEdge[]): string[] {
  const u: string[] = [];
  for (const n of nodes) for (const l of n.labels) {
    if (!TRUSTED.has(l.status)) u.push(`${n.id}: ${l.term ?? l.label} is ${l.status}`);
    else if (VOCAB.dynamic.has(l.label)) u.push(`${n.id}: reaches something by a runtime name (${String(l.attrs?.kind ?? "")}${l.attrs?.name ? ` "${String(l.attrs.name)}"` : ""}), target unknown`);
    else if (VOCAB.unresolved.has(l.label)) u.push(`${n.id}: ${String(l.attrs?.reason ?? "unresolved")}`);
  }
  for (const e of edges) if (!TRUSTED.has(e.status)) u.push(`${e.source} -${e.type}-> ${e.target} is ${e.status}`); else if (e.basis === "inference") u.push(`${e.source} -${e.type}-> ${e.target} is inferred`);
  return u;
}

export function createTools(live: LiveGraph): Tool[] {
  return withBudgets(tools(live));
}

/**
 * A Markdown answer (context, overview) delivered as JSON with a few fields beside the Markdown: the whole answer must
 * fit the budget, so the Markdown gets the budget minus what the fields take (measured, then re-checked).
 */
function fitMarkdown<T extends { tokens: number; markdown: string }>(budget: number, make: (markdownBudget: number) => T): T | { markdown: string; tokens: number; note?: string } {
  let b = budget, res = make(b);
  for (let i = 0; i < 4 && estimateTokens(JSON.stringify(res)) > budget && b > 0; i++) {
    b = Math.max(0, b - (estimateTokens(JSON.stringify(res)) - budget) - 8);
    res = make(b);
  }
  if (estimateTokens(JSON.stringify(res)) <= budget) return res;
  // even the fields beside an empty Markdown are over the budget: the Markdown alone, or a note
  const bare = { markdown: res.markdown, tokens: res.tokens };
  if (estimateTokens(JSON.stringify(bare)) <= budget) return bare;
  const note = { markdown: "", tokens: 0, note: "budget too small for this answer" };
  return estimateTokens(JSON.stringify(note)) <= budget ? note : { markdown: "", tokens: 0 };
}

/**
 * Every answer within a hard token budget: a tool's lists are cut in step until its JSON fits (`budget`, default
 * DEFAULT_BUDGET), `offset` pages through them, and `truncated` says what was left out. The context and overview tools
 * keep their own Markdown budgets.
 */
function withBudgets(ts: Tool[]): Tool[] {
  return ts.map((t) => (!t.lists ? t : {
    ...t,
    inputSchema: { ...(t.inputSchema as { properties?: object }), properties: { ...((t.inputSchema as { properties?: object }).properties ?? {}), ...budgetProps } },
    run: async (a: Record<string, unknown>) => {
      const res = (await t.run(a)) as Record<string, unknown>;
      const budget = a.budget === undefined ? DEFAULT_BUDGET : Math.max(50, Number(a.budget));
      return fitJson(res, t.lists!, budget, { offset: Number(a.offset ?? 0) });
    },
  }));
}

function tools(live: LiveGraph): Tool[] {
  VOCAB = vocabularyOfPacks(live.packs ?? PACKS);
  const graphOf = async (args: Record<string, unknown>): Promise<{ r: BuildResult; g: WorkspaceGraph }> => {
    const r = await live.current();
    const view = args.view as GraphView | undefined;
    return { r, g: view ? r.graph.view(view, { tests: args.tests !== false }) : r.graph };
  };
  const resolveNode = (g: WorkspaceGraph, ref: unknown) => {
    const hits = g.resolve(String(ref ?? ""));
    if (!hits.length) throw new Error(`no node matches ${String(ref)} (use find_nodes)`);
    return hits;
  };
  const viewProp = { view: { type: "string", enum: ["source", "platform", "application"], description: `One logical graph: source (files, build, declarations), platform (${VOCAB.names}: framework constructs and their platform reading), application (unified screens, components, services, state, navigation). Default: all.` }, tests: { type: "boolean", description: "With view: false leaves test code out." } };
  return [
    {
      name: "status", description: "Which workspace is loaded, its revision, size, what the last build reused, and files changed since (the next query rebuilds them).",
      inputSchema: { type: "object", properties: {} },
      run: async () => { const r = await live.current(); return { root: live.root, workspace: r.header.workspace, revision: live.revision, builtAt: r.header.createdAt, ontology: ONTOLOGY_VERSION, ontologyDigest: r.header.ontologyDigest, nodes: r.graph.order, edges: r.graph.size, reused: live.lastReuse, staleSince: live.stale, platforms: Object.fromEntries(r.packs.map((p) => [p.id, p.status?.(r.facts.get(p.id)) ?? {}])) }; },
    },
    {
      name: "rebuild", description: "Rebuild now (incremental: changed files re-parsed, an unchanged index reused). Normally not needed: queries rebuild after changes.",
      inputSchema: { type: "object", properties: {} },
      run: async () => { const r = await live.current(true); return { revision: live.revision, nodes: r.graph.order, edges: r.graph.size, reused: live.lastReuse, timings: r.timings }; },
    },
    {
      lists: ["items", "uncertain"],
      name: "find_nodes", description: `Nodes carrying a label (id or written form: ${VOCAB.examples}), optionally filtered by kind and name. Disputed ones are listed separately.`,
      inputSchema: { type: "object", properties: { label: { type: "string" }, kind: { type: "string", description: "type, function, property, file, resource, target, …" }, name: { type: "string", description: "substring of the name, case-insensitive" }, limit: { type: "number" }, ...viewProp } },
      run: async (a) => {
        const { r, g } = await graphOf(a);
        const limit = a.limit === undefined ? Infinity : Number(a.limit);
        let items: MaterialNode[], uncertain: MaterialNode[] = [];
        if (a.label) { if (!labelId(String(a.label))) throw new Error(`unknown label ${String(a.label)} (see the ontology tool)`); ({ items, uncertain } = g.withLabel(String(a.label))); }
        else items = a.kind ? g.ofKind(String(a.kind)) : g.nodes();
        const keep = (n: MaterialNode) => (!a.kind || n.kind === a.kind) && (!a.name || n.name.toLowerCase().includes(String(a.name).toLowerCase()));
        items = items.filter(keep); uncertain = uncertain.filter(keep);
        return { revision: live.revision, builtAt: r.header.createdAt, total: items.length, items: items.slice(0, limit).map((n) => brief(n)), ...(uncertain.length ? { uncertain: uncertain.slice(0, limit).map((n) => n.id) } : {}) };
      },
    },
    {
      lists: ["out", "in", "uncertain", ...DIMENSIONS.map((d) => `classifications.${d.id}`)],
      name: "get_node", description: "One node (id, name or qualified name): its classifications by dimension (physical, language, framework, architectural, domain, behavioral), each with its own confidence, basis (fact / inference / derived), status and source; and its edges.",
      inputSchema: { type: "object", properties: { node: { type: "string" }, edgeLimit: { type: "number" }, ...viewProp }, required: ["node"] },
      run: async (a) => {
        const { r, g } = await graphOf(a);
        const hits = resolveNode(g, a.node);
        const n = hits[0]!;
        const lim = a.edgeLimit === undefined ? Infinity : Number(a.edgeLimit);
        const out = g.outEdges(n.id).filter((e) => e.type !== "lang.has-member"), inn = g.inEdges(n.id);
        return { revision: live.revision, builtAt: r.header.createdAt, node: { id: n.id, kind: n.kind, name: n.name, qname: n.qname, file: n.file, line: n.line, ...(n.attrs ? { attrs: n.attrs } : {}) }, classifications: classifications(n), out: out.slice(0, lim).map(edgeOut), in: inn.slice(0, lim).map(edgeOut), counts: { out: out.length, in: inn.length }, ...(hits.length > 1 ? { alsoMatched: hits.slice(1, 10).map((x) => x.id) } : {}), uncertain: uncertainOf([n], [...out, ...inn]) };
      },
    },
    {
      name: "context", description: "Context for a task on one or more nodes, as compact Markdown within a hard token budget: task migrate (default: what it needs — renders, navigation, calls, state, injection, persistence, events, I/O), impact (what needs it: incoming) or understand (both ways, 2 hops); ranked nearest and most certain first; its static behaviour; uncertain labels, inferred (~) / conditional (?) relationships and syntax-only facts listed; how many reachable nodes were left out and the offset that returns the next part.",
      inputSchema: { type: "object", properties: { node: { description: "id, name or qualified name; or a list of them (a feature: they share the budget)", anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] }, task: { type: "string", enum: ["migrate", "impact", "understand"] }, budget: { type: "number", description: "tokens, default 1000" }, hops: { type: "number" }, direction: { type: "string", enum: ["out", "in", "both"] }, follow: { type: "array", items: { type: "string" } }, offset: { type: "number", description: "nextOffset of the previous part" } }, required: ["node"] },
      run: async (a) => {
        const r = await live.current();
        const ids = (Array.isArray(a.node) ? a.node : [a.node]).map((x) => resolveNode(r.graph, x)[0]!.id);
        const budget = Number(a.budget ?? 1000);
        return fitMarkdown(budget, (mb) => ({ revision: live.revision, focus: ids.length === 1 ? ids[0] : ids, ...buildContext(r.graph, r.graph.view("application", { tests: false }), ids, { budget: mb, ...(a.task ? { task: a.task as ContextTask } : {}), ...(a.hops !== undefined ? { hops: Number(a.hops) } : {}), ...(a.direction ? { direction: a.direction as "out" | "in" | "both" } : {}), ...(a.follow ? { follow: a.follow as string[] } : {}), ...(a.offset !== undefined ? { offset: Number(a.offset) } : {}) }) }));
      },
    },
    {
      name: "overview", description: "Start here: a map of the whole workspace as compact Markdown within a hard token budget — size, index coverage, entry points, screens and where they navigate, navigators, state holders, services and data, most connected first; counts of what did not fit and of what is not settled.",
      inputSchema: { type: "object", properties: { budget: { type: "number", description: "tokens, default 1500" }, tests: { type: "boolean", description: "include test code (default false)" } } },
      run: async (a) => {
        const r = await live.current();
        const app = r.graph.view("application", { tests: !!a.tests });
        return fitMarkdown(Number(a.budget ?? 1500), (mb) => ({ revision: live.revision, ...buildOverview(r.graph, app, { budget: mb, tests: !!a.tests }) }));
      },
    },
    {
      lists: ["delta.nodes.added", "delta.nodes.updated", "delta.nodes.removed", "delta.nodes.renamed", "delta.edges.added", "delta.edges.updated", "delta.edges.removed"],
      name: "changes", description: "What the last rebuild changed: added, updated and removed nodes and edges between two revisions (ids; the full delta with limit).",
      inputSchema: { type: "object", properties: { limit: { type: "number", description: "items per list, default 50" } } },
      run: async (a) => {
        await live.current();
        const d = live.lastDelta;
        if (!d) return { revision: live.revision, delta: null, note: "no rebuild since the first build" };
        const k = a.limit === undefined ? Infinity : Number(a.limit), ids = (xs: { id: string }[]) => xs.slice(0, k).map((x) => x.id);
        return { revision: live.revision, delta: { from: d.fromRevision, to: d.toRevision, nodes: { added: ids(d.nodes.added), updated: ids(d.nodes.updated), removed: d.nodes.removed.slice(0, k), renamed: d.nodes.renamed.slice(0, k).map((x) => ({ from: x.from, to: x.n.id })) }, edges: { added: ids(d.edges.added), updated: ids(d.edges.updated), removed: d.edges.removed.slice(0, k) } } };
      },
    },
    {
      lists: ["items", "uncertain"],
      name: "screens", description: "Every screen of the workspace (unified Screen, trusted). Disputed ones are listed apart; denied ones never.",
      inputSchema: { type: "object", properties: {} },
      run: async () => { const r = await live.current(); const s = r.graph.screens(); return { revision: live.revision, builtAt: r.header.createdAt, items: s.items.map((n) => brief(n)), uncertain: s.uncertain.map((n) => n.id) }; },
    },
    {
      lists: ["items", "uncertain"],
      name: "neighbors", description: "Typed traversal from a node: follow edge types (and their refinements, e.g. app.navigates-to covers push / present / sheet) in a direction up to a depth.",
      inputSchema: { type: "object", properties: { node: { type: "string" }, types: { type: "array", items: { type: "string" } }, direction: { type: "string", enum: ["out", "in", "both"] }, depth: { type: "number" }, limit: { type: "number" }, includeUntrusted: { type: "boolean" }, ...viewProp }, required: ["node"] },
      run: async (a) => {
        const { r, g } = await graphOf(a);
        const n = resolveNode(g, a.node)[0]!;
        const res = g.neighbors(n.id, { ...(a.types ? { types: a.types as string[] } : {}), direction: (a.direction as "out" | "in" | "both") ?? "out", depth: Number(a.depth ?? 1), limit: Number(a.limit ?? 2000), includeUntrusted: !!a.includeUntrusted });
        return { revision: live.revision, builtAt: r.header.createdAt, from: n.id, items: res.map((x) => ({ hop: x.hop, direction: x.direction, edge: edgeOut(x.edge), node: brief(x.node) })), uncertain: uncertainOf([], res.map((x) => x.edge)) };
      },
    },
    {
      lists: ["matches"],
      name: "match", description: "A path-pattern query for multi-hop questions one neighborhood does not answer: nodes matching `from` (label / kind / name, optionally not a label), then steps that each follow relationship types (and their refinements) between min and max hops in a direction to nodes matching `to`. Answers every (start, end) pair with one shortest witness path, over trusted edges. Example: screens that reach a database: {from:{label:'Screen'}, steps:[{types:['app.depends-on','app.renders','app.calls'], max:4, to:{label:'app.data.source.database'}}]}.",
      inputSchema: { type: "object", properties: {
        from: { type: "object", properties: { label: { type: "string" }, kind: { type: "string" }, name: { type: "string" }, not: { type: "object", properties: { label: { type: "string" } } } } },
        steps: { type: "array", items: { type: "object", properties: { types: { type: "array", items: { type: "string" } }, direction: { type: "string", enum: ["out", "in", "both"] }, min: { type: "number" }, max: { type: "number" }, to: { type: "object" } }, required: ["types"] } },
        includeUntrusted: { type: "boolean" }, ...viewProp,
      }, required: ["from", "steps"] },
      run: async (a) => {
        const { g } = await graphOf(a);
        const res = matchPattern(g, { from: a.from as Pattern["from"], steps: a.steps as Pattern["steps"], ...(a.includeUntrusted ? { includeUntrusted: true } : {}) });
        return { revision: live.revision, starts: res.starts, examined: res.examined, ...(res.capped ? { capped: true } : {}), total: res.matches.length, matches: res.matches };
      },
    },
    {
      lists: ["path", "uncertain"],
      name: "path", description: "Shortest trusted path between two nodes, optionally over given edge types.",
      inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, types: { type: "array", items: { type: "string" } }, maxDepth: { type: "number" }, ...viewProp }, required: ["from", "to"] },
      run: async (a) => {
        const { g } = await graphOf(a);
        const p = g.path(resolveNode(g, a.from)[0]!.id, resolveNode(g, a.to)[0]!.id, { ...(a.types ? { types: a.types as string[] } : {}), maxDepth: Number(a.maxDepth ?? 8) });
        return { revision: live.revision, path: p ? p.map(edgeOut) : null, ...(p ? { uncertain: uncertainOf([], p) } : {}) };
      },
    },
    {
      lists: ["disputed", "disputedEdges", "dynamicReferences", "unresolved"],
      name: "unknowns", description: "What the graph could not settle, listed instead of guessed: disputed / conditional / unknown findings, code that reaches things by runtime names, and symbols declared outside the workspace (generated at build time).",
      inputSchema: { type: "object", properties: { limit: { type: "number" }, ...viewProp } },
      run: async (a) => {
        const { g } = await graphOf(a);
        const limit = a.limit === undefined ? Infinity : Number(a.limit);
        const pick = (pred: (l: MaterialNode["labels"][number]) => boolean) => g.nodes().flatMap((n) => n.labels.filter(pred).map((l) => ({ node: n.id, label: l.term ?? l.label, status: l.status, ...(l.attrs ? { attrs: l.attrs } : {}), ...(l.reason ? { reason: l.reason } : {}) })));
        const disputed = pick((l) => !TRUSTED.has(l.status));
        const dynamic = pick((l) => VOCAB.dynamic.has(l.label));
        const unresolved = pick((l) => VOCAB.unresolved.has(l.label));
        const edges = g.edges().filter((e) => !TRUSTED.has(e.status));
        return { revision: live.revision, counts: { disputed: disputed.length, disputedEdges: edges.length, dynamicReferences: dynamic.length, unresolved: unresolved.length }, disputed: disputed.slice(0, limit), disputedEdges: edges.slice(0, limit).map(edgeOut), dynamicReferences: dynamic.slice(0, limit), unresolved: unresolved.slice(0, limit), notAnalysed: DIMENSIONS.filter((d) => d.deferred).map((d) => ({ dimension: d.id, note: d.note })) };
      },
    },
    {
      name: "classify_domain", description: "Record the business domain / feature of a node (domain dimension), as you (a language model) or an engineer judged it, with a confidence. Stored in .portage/domains.json and applied as a model.domain classification from the next revision (written domain:<name>). Read the code first; do not guess from the name alone.",
      inputSchema: { type: "object", properties: { node: { type: "string" }, name: { type: "string", description: "Feature name, PascalCase (Profile, Checkout)" }, confidence: { type: "number", description: "0–1: how sure you are" }, by: { type: "string", description: "who classified (default llm)" }, note: { type: "string", description: "why: the evidence you read" } }, required: ["node", "name", "confidence"] },
      run: async (a) => {
        const r = await live.current();
        const n = resolveNode(r.graph, a.node)[0]!;
        const ds = loadDomains(live.root).filter((d) => d.node !== n.id);
        ds.push({ node: n.id, name: String(a.name), confidence: Number(a.confidence), by: String(a.by ?? "llm"), ...(a.note ? { note: String(a.note) } : {}) });
        saveDomains(live.root, ds);
        live.invalidate(".portage/domains.json");
        return { recorded: { node: n.id, label: `domain:${String(a.name)}`, confidence: Number(a.confidence), by: String(a.by ?? "llm") }, appliesFrom: live.revision + 1, total: ds.length };
      },
    },
    {
      lists: ["labels", "relationships", "dimensions"],
      name: "ontology", description: "The vocabulary: classification dimensions, labels (written form, graph, dimension, definition) and relationship types, filtered by a search term or namespace.",
      inputSchema: { type: "object", properties: { search: { type: "string" }, namespace: { type: "string", description: `${VOCAB.namespaces}, …` }, limit: { type: "number" } } },
      run: (a) => {
        const q = String(a.search ?? "").toLowerCase(), ns = a.namespace ? String(a.namespace) : undefined, limit = a.limit === undefined ? Infinity : Number(a.limit);
        const hit = (s: string) => !q || s.toLowerCase().includes(q);
        const concepts = CONCEPTS.filter((c) => (!ns || labelDisplay(c.id).startsWith(`${ns}:`) || (ns === "app" && !labelDisplay(c.id).includes(":"))) && hit(`${c.id} ${labelDisplay(c.id)} ${c.name} ${c.definition}`));
        const rels = RELATIONSHIPS.filter((r) => (!ns || r.id.startsWith(`${ns}.`) || r.id.startsWith(`ios.${ns}.`)) && hit(`${r.id} ${r.name} ${r.definition}`));
        return { version: ONTOLOGY_VERSION, dimensions: DIMENSIONS, labels: concepts.slice(0, limit).map((c) => ({ label: labelDisplay(c.id), id: c.id, graph: GRAPH_OF_LAYER[c.layer], dimension: dimensionOf(c.id), definition: c.definition, ...(c.parents.length ? { parents: c.parents.map(labelDisplay) } : {}) })), relationships: rels.slice(0, limit).map((r) => ({ id: r.id, graph: GRAPH_OF_LAYER[r.layer], definition: r.definition, ...(r.parent ? { refines: r.parent } : {}) })), totals: { labels: concepts.length, relationships: rels.length } };
      },
    },
  ];
}

// ------------------------------------------------------------------------------------------------- protocol
type Msg = { jsonrpc: "2.0"; id?: number | string | null; method?: string; params?: Record<string, unknown> };

export async function serveStdio(root: string, opts: Omit<BuildOptions, "cache" | "out"> = {}, io: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; log?: (m: string) => void } = {}): Promise<void> {
  const log = io.log ?? ((m: string) => process.stderr.write(`[portage-graph] ${m}\n`));
  const out = io.output ?? process.stdout;
  const live = new LiveGraph(root, opts, log);
  live.watch();
  const tools = createTools(live);
  const send = (m: object) => out.write(`${JSON.stringify(m)}\n`);
  const reply = (id: Msg["id"], result: unknown) => send({ jsonrpc: "2.0", id, result });
  const error = (id: Msg["id"], code: number, message: string) => send({ jsonrpc: "2.0", id, error: { code, message } });
  live.current().catch((e) => log(`initial build failed: ${(e as Error).message}`)); // warm up in the background

  const rl = createInterface({ input: io.input ?? process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let m: Msg;
    try { m = JSON.parse(line) as Msg; } catch { error(null, -32700, "parse error"); continue; }
    const id = m.id;
    const isRequest = id !== undefined && id !== null;
    try {
      switch (m.method) {
        case "initialize":
          reply(id, {
            protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "portage-graph", version: ONTOLOGY_VERSION },
            instructions: `Portage Graph: a knowledge graph of the workspace at ${relative(process.cwd(), root) || "."} (${vocabularyOfPacks(live.packs).names}). One store, three logical graphs (view: source, platform, application). Every artifact has classifications in six dimensions (physical, language, framework, architectural, domain, behavioral); confidence belongs to each classification. Labels are written namespace:Term (${vocabularyOfPacks(live.packs).examples.split(", ").slice(0, 3).join(", ")}) or bare unified terms (Screen, ViewModel). Each answer names its revision and lists what not to trust (uncertain); every answer is within a token budget (\`budget\`; lists cut, \`truncated\` says what was left out, \`offset\` pages). Start with overview; context gives one node's neighborhood for a task. Use the ontology tool for the vocabulary and unknowns for what static analysis could not settle.`,
          });
          break;
        case "ping": reply(id, {}); break;
        case "tools/list": reply(id, { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) }); break;
        case "tools/call": {
          const t = tools.find((x) => x.name === m.params?.name);
          if (!t) { error(id, -32602, `unknown tool ${String(m.params?.name)}`); break; }
          try {
            const result = await t.run((m.params?.arguments ?? {}) as Record<string, unknown>);
            reply(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
          } catch (e) {
            reply(id, { content: [{ type: "text", text: (e as Error).message }], isError: true });
          }
          break;
        }
        default:
          if (isRequest) error(id, -32601, `method not found: ${String(m.method)}`); // notifications (initialized, cancelled) need no answer
      }
    } catch (e) { if (isRequest) error(id, -32603, (e as Error).message); }
  }
  live.close();
}
