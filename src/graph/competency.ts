// Competency questions (PG-010, Grüninger & Fox 1995; Noy & McGuinness 2001): the questions Portage asks of a
// workspace graph, written as executable queries. They fix the ontology's scope — a concept or relationship no question
// reads must justify itself another way — and they are its acceptance tests (test/competency.test.ts runs every one on
// the fixture app). Each question names the vocabulary it reads (`uses`), so coverage is computed, not claimed.
import { concept, conceptAncestors, CONCEPTS, RELATIONSHIPS, relationshipAncestors, UNIFICATION_RULES } from "../ontology/index.js";
import type { MaterialEdge, MaterialNode, WorkspaceGraph } from "./workspace-graph.js";

const TRUSTED = new Set(["agreed", "single", "resolved"]);
const ok = (x: { status: string }) => TRUSTED.has(x.status);
const is = (type: string, ...of: string[]) => relationshipAncestors(type).some((t) => of.includes(t));
const has = (n: MaterialNode | undefined, label: string) => !!n?.labels.some((l) => ok(l) && conceptAncestors(l.label).includes(label));

/** A type and its members: code relationships often leave a member (`f:M/T#show()`), and belong to the type. */
export function unitOf(g: WorkspaceGraph, id: string): string[] {
  return [id, ...g.outEdges(id).filter((e) => ok(e) && e.type === "lang.has-member").map((e) => e.target)];
}
/** The owning type of a member node (or the node itself). */
export function ownerOf(g: WorkspaceGraph, id: string): string {
  return g.inEdges(id).find((e) => ok(e) && e.type === "lang.has-member")?.source ?? id;
}
/** Trusted edges of these types (refinements included) leaving a type or one of its members. */
export function outOfUnit(g: WorkspaceGraph, id: string, ...types: string[]): MaterialEdge[] {
  return unitOf(g, id).flatMap((n) => g.outEdges(n)).filter((e) => ok(e) && is(e.type, ...types));
}
/**
 * A dependency the source's own module has: not a supertype another module added to it (`addedIn`, a retroactive
 * conformance in an extension or category elsewhere), which is that module's dependency on the source.
 */
export const ownDependency = (e: MaterialEdge): boolean => e.attrs?.["addedIn"] === undefined;
/**
 * Transitive closure over relationships whose axioms say they compose (`transitive`, PG-006): everything `start`
 * depends on, through its members. Returns the reached nodes and how much of the answer rests on files the compiler
 * index did not cover (read from syntax only), so an answer says how firm it is.
 */
export function closure(g: WorkspaceGraph, start: string, types = RELATIONSHIPS.filter((r) => r.transitive).map((r) => r.id), maxNodes = 5000): { nodes: string[]; syntaxOnlyShare: number } {
  const seen = new Set<string>([start]);
  let frontier = [start];
  while (frontier.length && seen.size < maxNodes) {
    const next: string[] = [];
    for (const id of frontier) for (const e of outOfUnit(g, id, ...types)) {
      if (!ownDependency(e)) continue;
      const t = ownerOf(g, e.target);
      if (!seen.has(t)) { seen.add(t); next.push(t); }
    }
    frontier = next;
  }
  seen.delete(start);
  const nodes = [...seen].sort();
  const withFile = nodes.map((n) => g.node(n)).filter((n): n is MaterialNode => !!n?.file);
  const syntax = withFile.filter((n) => g.node(`file:${n.file}`)?.attrs?.["fs.indexed"] === false).length;
  return { nodes, syntaxOnlyShare: withFile.length ? syntax / withFile.length : 0 };
}

/** Shortest route from an entry point or scene root to `x` over navigation and hosting (through members). */
export function routeFromEntry(g: WorkspaceGraph, x: string): string[] {
  const starts = [...g.withLabel("app.entry").items, ...g.withLabel("app.root-view").items].map((n) => n.id);
  const prev = new Map<string, string>(); const seen = new Set(starts); let frontier = [...starts];
  while (frontier.length && !seen.has(x)) {
    const next: string[] = [];
    for (const id of frontier) for (const e of outOfUnit(g, id, "app.navigates-to", "app.hosts")) { const t = ownerOf(g, e.target); if (!seen.has(t)) { seen.add(t); prev.set(t, id); next.push(t); } }
    frontier = next;
  }
  if (!seen.has(x)) return [];
  const path = [x]; while (prev.has(path[0]!)) path.unshift(prev.get(path[0]!)!);
  return path;
}

export interface CompetencyQuestion {
  id: string;
  question: string;
  /** Labels and relationship types the query reads (refinements included). */
  uses: string[];
  /** Answer for the whole workspace, or for a focus node when the question is about one (`focus` picks a default). */
  answer: (g: WorkspaceGraph, focus?: string) => string[];
  /** The default focus: the first node that satisfies it (questions about "screen X"). */
  focus?: (g: WorkspaceGraph) => string | undefined;
}

const firstScreenWith = (...types: string[]) => (g: WorkspaceGraph) => g.screens().items.find((s) => outOfUnit(g, s.id, ...types).length)?.id;
const labelled = (label: string) => (g: WorkspaceGraph) => g.withLabel(label).items.map((n) => n.id);
const targets = (g: WorkspaceGraph, id: string, ...types: string[]) => [...new Set(outOfUnit(g, id, ...types).map((e) => e.target))].sort();
const moduleOf = (g: WorkspaceGraph, id: string) => g.node(id)?.module ?? /^[a-z]+:([^/]+)\//.exec(id)?.[1];

export const COMPETENCY_QUESTIONS: CompetencyQuestion[] = [
  { id: "CQ01", question: "Which screens does the app have?", uses: ["app.screen"], answer: labelled("app.screen") },
  { id: "CQ02", question: "Where does the app start (process, scene and extension entry points)?", uses: ["app.entry"], answer: labelled("app.entry") },
  { id: "CQ03", question: "Which screen does each scene show first?", uses: ["app.root-view"], answer: labelled("app.root-view") },
  { id: "CQ04", question: "Which screens can screen X navigate to, and how (push, sheet, …)?", uses: ["app.navigates-to"], focus: firstScreenWith("app.navigates-to"),
    answer: (g, x) => outOfUnit(g, x!, "app.navigates-to").map((e) => `${e.target} (${e.attrs?.presentation ?? e.type})`).sort() },
  { id: "CQ05", question: "Which screens lead to screen X?", uses: ["app.navigates-to", "app.navigation-destination"], focus: (g) => g.screens().items.find((s) => g.inEdges(s.id).some((e) => ok(e) && is(e.type, "app.navigates-to")))?.id,
    answer: (g, x) => [...new Set(g.inEdges(x!).filter((e) => ok(e) && is(e.type, "app.navigates-to")).map((e) => ownerOf(g, e.source)))].sort() },
  { id: "CQ06", question: "How does the user get from the entry to screen X?", uses: ["app.entry", "app.root-view", "app.navigates-to", "app.hosts"],
    focus: (g) => g.screens().items.map((s) => s.id).find((id) => routeFromEntry(g, id).length > 2),
    answer: (g, x) => routeFromEntry(g, x!) },
  { id: "CQ07", question: "What does screen X transitively depend on (its closure)?", uses: ["app.depends-on", "lang.depends-on"], focus: firstScreenWith("app.depends-on", "lang.depends-on"),
    answer: (g, x) => closure(g, x!).nodes },
  { id: "CQ08", question: "Which navigators host which screens (tabs, stacks, splits, pagers)?", uses: ["app.navigator", "app.hosts"],
    answer: (g) => g.withLabel("app.navigator").items.flatMap((n) => targets(g, n.id, "app.hosts").map((t) => `${n.id} hosts ${t}`)) },
  { id: "CQ09", question: "Which alerts and dialogs can screen X show?", uses: ["app.presents-dialog", "app.dialog"], focus: firstScreenWith("app.presents-dialog"), answer: (g, x) => targets(g, x!, "app.presents-dialog") },
  { id: "CQ10", question: "Where does screen X go back to (dismiss, pop, unwind)?", uses: ["app.navigates-back"], focus: firstScreenWith("app.navigates-back"), answer: (g, x) => targets(g, x!, "app.navigates-back") },
  { id: "CQ11", question: "Which state holders does screen X own or observe?", uses: ["app.owns-state", "app.observes-state"], focus: firstScreenWith("app.owns-state", "app.observes-state"),
    answer: (g, x) => targets(g, x!, "app.owns-state", "app.observes-state") },
  { id: "CQ12", question: "Which view models and stores exist, and which UI uses each?", uses: ["app.state.holder", "app.owns-state", "app.observes-state"],
    answer: (g) => g.withLabel("app.state.holder").items.map((n) => `${n.id} <- ${[...new Set(g.inEdges(n.id).filter((e) => ok(e) && is(e.type, "app.owns-state", "app.observes-state")).map((e) => ownerOf(g, e.source)))].sort().join(", ")}`) },
  { id: "CQ13", question: "Which types touch the network, a database, key-value storage or files?", uses: ["app.performs-io"],
    answer: (g) => [...new Set(g.edges().filter((e) => ok(e) && is(e.type, "app.performs-io")).map((e) => `${ownerOf(g, e.source)} (${e.type})`))].sort() },
  { id: "CQ14", question: "Which services, repositories and data sources are there?", uses: ["app.service"], answer: labelled("app.service") },
  { id: "CQ15", question: "Which data models cross a network, storage or feature boundary?", uses: ["app.data.model"], answer: labelled("app.data.model") },
  { id: "CQ16", question: "What is injected into what, and who provides it?", uses: ["app.injects", "app.provides"],
    answer: (g) => g.edges().filter((e) => ok(e) && is(e.type, "app.injects", "app.provides")).map((e) => `${ownerOf(g, e.source)} ${is(e.type, "app.provides") ? "provides" : "injects"} ${e.target}`).sort() },
  { id: "CQ17", question: "Which components does screen X compose?", uses: ["app.renders", "app.component", "app.ui"], focus: firstScreenWith("app.renders"),
    answer: (g, x) => targets(g, x!, "app.renders").filter((t) => has(g.node(t), "app.ui")) },
  { id: "CQ18", question: "Which callbacks and delegates does each type receive?", uses: ["app.receives-callbacks"],
    answer: (g) => g.edges().filter((e) => ok(e) && is(e.type, "app.receives-callbacks")).map((e) => `${ownerOf(g, e.source)} <- ${e.target}`).sort() },
  { id: "CQ19", question: "Which URLs and user activities does the app handle, and where?", uses: ["app.deeplink-handler", "app.handles-deeplink"], answer: labelled("app.deeplink-handler") },
  { id: "CQ20", question: "Where are the seams between modules (dependencies that cross a module boundary)?", uses: ["app.depends-on", "lang.depends-on"],
    answer: (g) => [...new Set(g.edges().filter((e) => ok(e) && ownDependency(e) && is(e.type, "app.depends-on", "lang.depends-on") && !e.target.startsWith("x:")).map((e) => [moduleOf(g, ownerOf(g, e.source)), moduleOf(g, e.target)] as const).filter(([a, b]) => a && b && a !== b).map(([a, b]) => `${a} -> ${b}`))].sort() },
  { id: "CQ21", question: "Which test code exists, and which code is reachable only from tests?", uses: ["app.test", "app.test-only"], answer: (g) => [...labelled("app.test")(g), ...labelled("app.test-only")(g).map((x) => `${x} (test-only)`)] },
  { id: "CQ22", question: "Which code is not reachable from any entry point?", uses: ["app.unreachable"], answer: labelled("app.unreachable") },
  { id: "CQ23", question: "Which files and targets make up the module of screen X?", uses: ["lang.declares", "build.compiles"], focus: (g) => g.screens().items[0]?.id,
    answer: (g, x) => { const f = g.node(x!)?.file; return f ? [`file:${f}`, ...g.inEdges(`file:${f}`).filter((e) => ok(e) && e.type === "build.compiles").map((e) => e.source)] : []; } },
  { id: "CQ24", question: "Which external modules does the code import?", uses: ["lang.imports", "build.external-module"], answer: (g) => [...new Set(g.edges().filter((e) => ok(e) && e.type === "lang.imports").map((e) => e.target))].sort() },
  { id: "CQ25", question: "Which types extend framework or project types (a screen's base classes and protocols)?", uses: ["app.extends", "lang.specializes"], focus: (g) => g.screens().items.find((s) => g.node(s.id)?.kind === "type")?.id,
    answer: (g, x) => targets(g, x!, "lang.specializes") },
  { id: "CQ26", question: "What does the graph not know for sure (disputed and conditional findings)?", uses: [],
    answer: (g) => [...g.nodes().flatMap((n) => n.labels.filter((l) => l.status === "disputed" || l.status === "conditional").map((l) => `${n.id} ${l.label} ${l.status}`)),
      ...g.edges().filter((e) => e.status === "disputed" || e.status === "conditional").map((e) => `${e.id} ${e.status}`)].sort() },
  { id: "CQ27", question: "Which coordinators and routers decide navigation, and which route values exist?", uses: ["app.navigation.coordinator", "app.route", "app.registers-route"],
    answer: (g) => [...labelled("app.navigation.coordinator")(g), ...labelled("app.route")(g).map((x) => `${x} (route)`)] },
  { id: "CQ28", question: "Which dependency containers exist, and what does each provide?", uses: ["app.di.container", "app.provides"],
    answer: (g) => g.withLabel("app.di.container").items.map((n) => `${n.id} provides ${targets(g, n.id, "app.provides").join(", ") || "nothing seen"}`) },
  { id: "CQ29", question: "Which code exists only for design-time previews (not ported as runtime behaviour)?", uses: ["app.preview"], answer: labelled("app.preview") },
  // the source and platform graphs: what a port has to account for file by file and construct by construct
  { id: "CQ30", question: "Which targets does the workspace build, of which kind (app, extension, framework, tests), and is it an app or an SDK?", uses: ["build.target", "build.kind.app", "build.kind.sdk", "build.kind.app-and-sdk", "build.kind.tooling", "build.project", "build.module", "build.declares-target", "build.depends-on", "build.embeds", "build.produces", "build.bundles", "build.configured-by"],
    answer: (g) => [...g.ofKind("target").map((t) => `${t.id} (${String(t.attrs?.["build.productType"] ?? "?")})`), ...g.nodes().filter((n) => n.kind === "workspace").flatMap((n) => n.labels.filter((l) => ok(l) && l.label.startsWith("build.kind.")).map((l) => `workspace ${l.label}`))].sort() },
  { id: "CQ31", question: "Which files does the workspace have, by kind (Swift, Objective-C, headers, resources, configuration, manifests), and which are generated, vendored or tests?", uses: ["fs.file", "fs.directory", "fs.contains", "fs.generated", "fs.vendored", "fs.test-source"],
    answer: (g) => { const c = new Map<string, number>(); for (const n of g.ofKind("file")) for (const l of n.labels) if (ok(l)) c.set(l.label, (c.get(l.label) ?? 0) + 1); return [...c].sort().map(([k, v]) => `${k}: ${v}`); } },
  { id: "CQ32", question: "Which declarations does file F contain, as which language constructs?", uses: ["lang.declares", "lang.has-member", "swift.type", "swift.function", "swift.method", "swift.property", "swift.enum-case", "objc.type", "objc.method", "objc.property", "objc.function", "objc.enum-case"],
    // a screen declared in code (a storyboard scene's file is the storyboard, which declares no code)
    focus: (g) => { const f = g.screens().items.filter((s) => g.node(s.id)?.kind === "type").map((s) => s.file).find(Boolean); return f && `file:${f}`; },
    answer: (g, f) => g.outEdges(f!).filter((e) => ok(e) && e.type === "lang.declares").flatMap((e) => (g.node(e.target)?.labels ?? []).filter((l) => ok(l) && /^(swift|objc)\./.test(l.label)).map((l) => `${e.target} ${l.label}`)).sort() },
  { id: "CQ33", question: "Which language-level facts does a port have to preserve (Codable, Sendable, errors, main actor, @objc exposure, property wrappers, result builders, macros)?", uses: ["swift.codable", "swift.sendable", "swift.error", "swift.identifiable", "swift.main-actor", "swift.main-entry", "swift.objc-exposed", "swift.property-wrapper-type", "swift.result-builder", "swift.macro-generated", "swift.macro-expanded", "swift.expands-to", "swift.extends-type", "swift.dynamic-reference", "swift.unresolved"],
    answer: (g) => { const c = new Map<string, number>(); for (const n of g.nodes()) for (const l of n.labels) if (ok(l) && /^swift\./.test(l.label) && !/^swift\.(type|function|method|property|enum-case)/.test(l.label)) c.set(l.label, (c.get(l.label) ?? 0) + 1); return [...c].sort().map(([k, v]) => `${k}: ${v}`); } },
  { id: "CQ34", question: "Which platform frameworks and constructs does the code use (SwiftUI, UIKit, Combine, Observation, persistence, TCA, widgets, intents, tests)?", uses: CONCEPTS.filter((c) => c.layer === "L2.framework" && !c.parents.length).map((c) => c.id).concat(["fs.asset", "fs.string-key", "fs.data-entity", "fs.entitlement", "fs.intent-definition", "fs.declares-resource", "fs.represented-by", "ios.ib.custom-class", "build.principal-class", "build.declares-url-scheme", "build.generates"]),
    answer: (g) => { const c = new Map<string, number>(); for (const n of g.nodes()) for (const l of n.labels) if (ok(l) && /^ios\./.test(l.label) && concept(l.label)?.layer === "L2.framework") c.set(l.label.split(".").slice(0, 2).join("."), (c.get(l.label.split(".").slice(0, 2).join(".")) ?? 0) + 1); return [...c].sort().map(([k, v]) => `${k}: ${v}`); } },
  { id: "CQ35", question: "What is the module's public API (the contract an SDK port must keep)?", uses: ["lang.exports"],
    answer: (g) => g.edges().filter((e) => ok(e) && e.type === "lang.exports").map((e) => e.target).sort() },
  { id: "CQ36", question: "Which platform architecture readings stand behind the unified roles (L3 evidence: containers, view models, coordinators, services)?", uses: CONCEPTS.filter((c) => c.layer === "L3.architecture" && !c.parents.length).map((c) => c.id),
    answer: (g) => { const c = new Map<string, number>(); for (const n of g.nodes()) for (const l of n.labels) if (ok(l) && concept(l.label)?.layer === "L3.architecture") c.set(l.label, (c.get(l.label) ?? 0) + 1); return [...c].sort().map(([k, v]) => `${k}: ${v}`); } },
  { id: "CQ37", question: "Which artifact in another workspace does X correspond to, or was it migrated from?", uses: ["x.corresponds-to", "x.migrated-from"],
    answer: (g) => g.edges().filter((e) => ok(e) && is(e.type, "x.corresponds-to")).map((e) => `${e.source} ${e.type} ${e.target}`).sort() },
  { id: "CQ38", question: "Which business domains or features does each artifact belong to?", uses: ["domain.feature"], answer: labelled("domain.feature") },
  // concurrency: what a port to another threading model has to preserve
  { id: "CQ39", question: "Where is code isolated to an actor, which functions are async, which awaited calls hop between isolation domains, and which code starts tasks?", uses: ["swift.global-actor", "swift.global-actor-type", "swift.nonisolated", "swift.async", "swift.sendable.unchecked", "swift.creates-task", "swift.creates-detached-task", "swift.awaits"],
    answer: (g) => [
      ...["swift.global-actor", "swift.global-actor-type", "swift.nonisolated", "swift.async", "swift.sendable.unchecked", "swift.creates-task"].flatMap((l) => labelled(l)(g).map((x) => `${x} ${l}`)),
      ...g.edges().filter((e) => ok(e) && e.type === "swift.awaits").map((e) => `${e.source} awaits ${e.target}${e.attrs?.crosses === true ? " (hop)" : ""}`),
    ].sort() },
];

/** Concepts and relationship types no competency question reads (directly or as a refinement of what one reads). */
export function unusedVocabulary(): { concepts: string[]; relationships: string[] } {
  const used = new Set(COMPETENCY_QUESTIONS.flatMap((q) => q.uses));
  const reads = (id: string) => conceptAncestors(id).some((a) => used.has(a));
  // a platform concept serves a question when a unification rule projects it (or a refinement) onto a concept one reads
  const feeds = new Set(UNIFICATION_RULES.filter((u) => reads(u.target)).flatMap((u) => u.from));
  return {
    concepts: CONCEPTS.filter((c) => !reads(c.id) && !conceptAncestors(c.id).some((a) => feeds.has(a))).map((c) => c.id),
    relationships: RELATIONSHIPS.filter((r) => !relationshipAncestors(r.id).some((a) => used.has(a))).map((r) => r.id),
  };
}
