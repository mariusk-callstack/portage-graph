// The ontology registry: lookups, ancestor closures, and validation. Validation is run by tests and by every build
// (a build refuses to publish a graph with an undeclared label or relationship type).
import { createHash } from "node:crypto";
import { CLASSIFIERS, type ClassifierSpec } from "../classifiers/catalog.js";
import { L0_CONCEPTS } from "./concepts/l0-filesystem.js";
import { L1_CONCEPTS } from "./concepts/l1-language.js";
import { L2_CONCEPTS } from "./concepts/l2-framework.js";
import { L3_CONCEPTS, L4_CONCEPTS } from "./concepts/l3-l4-architecture.js";
import { RELATIONSHIPS } from "./relationships.js";
import { displayOfConcept, displayOfRelationship, GRAPH_OF_LAYER, namespaceOf, termOfConcept } from "./terms.js";
import { ARTIFACT_KINDS, LAYERS, PLATFORM_EXTENDS, PLATFORM_IDS, type ArtifactKind, type Concept, type Dimension, type Layer, type PlatformId, type RelationshipFamily, type RelationshipMapping, type RelationshipType, type Scope, type UnificationRule } from "./types.js";
import { RELATIONSHIP_MAPPINGS, UNIFICATION_RULES } from "./unification.js";

export * from "./types.js";
export { RELATIONSHIP_MAPPINGS, UNIFICATION_RULES } from "./unification.js";

/**
 * Semantic version of the vocabulary: major when a label or relationship is removed or changes meaning, minor when one
 * is added or widened. test/ontology.test.ts pins it to ontologyDigest(), so the vocabulary cannot change without it.
 * 1.1.0: lang.implements-requirement; enum cases as sources of references, reads and dependencies (PG-088, PG-089).
 * 1.2.0: app.ui.builder and ios.swiftui.toolbar-content; app.preview is a UI element; body-child reaches modifiers,
 *        toolbar content, styles and layouts, from view builders too (PG-115); item-driven presentations register routes
 *        (PG-117); navigates-to from state holders and app entries, navigates-back to navigators, owns / observes state
 *        of observable routers (PG-121); a widget is an extension entry hosting its view (scene-root slot widget, PG-122).
 *        Storyboard scenes are screens and navigators (ios.arch.screen.storyboard-scene, container concepts and the
 *        unified UI labels apply to resources, PG-127).
 *        UIKit navigation may target a hosted SwiftUI view; app.navigates-to may target a navigator (PG-129).
 *        Storyboard controls with no outlet are ios.ib.control, unified to app.component (PG-130).
 *        hosts-root-view is rendering by UI only (PG-134); navigates-via-call sources match app.navigates-to's.
 *        A non-UI data source is a UI builder (app.ui.builder applies to types, PG-135).
 */
export const ONTOLOGY_VERSION = "1.2.0";

export const CONCEPTS: Concept[] = [...L0_CONCEPTS, ...L1_CONCEPTS, ...L2_CONCEPTS, ...L3_CONCEPTS, ...L4_CONCEPTS];

const conceptById = new Map(CONCEPTS.map((c) => [c.id, c]));
const relById = new Map(RELATIONSHIPS.map((r) => [r.id, r]));
const classifierById = new Map(CLASSIFIERS.map((c) => [c.id, c]));

export const concept = (id: string): Concept | undefined => conceptById.get(id);
export const relationship = (id: string): RelationshipType | undefined => relById.get(id);
export const classifierSpec = (id: string): ClassifierSpec | undefined => classifierById.get(id);
export const isConcept = (id: string): boolean => conceptById.has(id);
export const isRelationship = (id: string): boolean => relById.has(id);
export { CLASSIFIERS, RELATIONSHIPS };
export { displayOfConcept, displayOfRelationship, edgeMarks, GRAPH_OF_LAYER, namespaceOf, termOfConcept, type GraphName } from "./terms.js";

const ancestorCache = new Map<string, string[]>();
/** The label and all its IS-A ancestors (multiple inheritance), nearest first. */
export function conceptAncestors(id: string): string[] {
  const hit = ancestorCache.get(id);
  if (hit) return hit;
  const out: string[] = [];
  const queue = [id];
  const seen = new Set<string>();
  while (queue.length) {
    const x = queue.shift()!;
    if (seen.has(x)) continue;
    seen.add(x);
    out.push(x);
    for (const p of conceptById.get(x)?.parents ?? []) queue.push(p);
  }
  ancestorCache.set(id, out);
  return out;
}

/** The relationship type and its refinement ancestors, nearest first: ios.uikit.push → app.navigates-to → app.depends-on. */
export function relationshipAncestors(id: string): string[] {
  const out: string[] = [];
  let cur: string | undefined = id;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = relById.get(cur)?.parent;
  }
  return out;
}

/** The family of a relationship: its own, else its nearest ancestor's. */
export function familyOf(id: string): RelationshipFamily | undefined { for (const r of relationshipAncestors(id)) { const f = relById.get(r)?.family; if (f) return f; } return undefined; }
/** When a declarative relationship may happen (its own `onlyWhen`, else its nearest ancestor's). */
export function onlyWhenOf(id: string): string | undefined { for (const r of relationshipAncestors(id)) { const w = relById.get(r)?.onlyWhen; if (w) return w; } return undefined; }
/** Written form of a relationship type (`NAVIGATES_TO`, `uikit:PUSH`). */
export function relationshipDisplay(id: string): string { const r = relById.get(id); return r ? displayOfRelationship(r) : id; }

/** Does the relationship happen when code runs (it or an ancestor is declared `runtime`)? */
export function isRuntimeRelationship(id: string): boolean { return relationshipAncestors(id).some((r) => relById.get(r)?.runtime); }
/** Identity attributes of a relationship (its own and its ancestors'). */
export function identityOf(id: string): string[] { return [...new Set(relationshipAncestors(id).flatMap((r) => relById.get(r)?.identity ?? []))]; }

/** The nearest unified (L4) ancestor of a relationship type, if any. */
export function unifiedRelationship(id: string): string | undefined {
  return relationshipAncestors(id).find((r) => relById.get(r)?.scope === "unified" && r !== "app.depends-on") ?? (relationshipAncestors(id).includes("app.depends-on") ? "app.depends-on" : undefined);
}

/**
 * Labels that mark test code on any layer: the core test-source label, the unified test label, and every platform
 * label a unification rule projects onto it (iOS: XCTest case, Swift Testing suite, the L3 twin). Shared views read
 * this instead of naming a platform's test frameworks.
 */
export function testLabels(): string[] {
  return [...new Set(["fs.test-source", "app.test", ...UNIFICATION_RULES.filter((u) => u.target === "app.test").flatMap((u) => u.from)])];
}

/** A concept's OntoClean rigidity: as declared, else rigid for L0–L2 kinds and anti-rigid for L3–L4 roles. */
export function rigidityOf(id: string): "rigid" | "anti-rigid" | "derived-query" | undefined {
  const c = conceptById.get(id);
  if (!c) return undefined;
  return c.rigidity ?? (c.layer === "L3.architecture" || c.layer === "L4.application" ? "anti-rigid" : "rigid");
}

/** A relationship's logical characteristics, inherited from the refined relationship where the refinement is silent
 *  (a refinement of a functional or acyclic relationship is functional / acyclic; disjointness and inverse are its own). */
export function axiomsOf(id: string): { disjointWith?: string[]; functional?: boolean; inverseFunctional?: boolean; acyclic?: boolean; transitive?: boolean; irreflexive?: boolean; inverse?: string } | undefined {
  const r = relById.get(id);
  if (!r) return undefined;
  const chain = relationshipAncestors(id).map((x) => relById.get(x)!).filter(Boolean);
  const any = (k: "functional" | "inverseFunctional" | "acyclic" | "irreflexive") => chain.some((x) => x[k]) || undefined;
  const out = { ...(r.disjointWith?.length ? { disjointWith: r.disjointWith } : {}), ...(any("functional") ? { functional: true } : {}), ...(any("inverseFunctional") ? { inverseFunctional: true } : {}),
    ...(any("acyclic") ? { acyclic: true } : {}), ...(r.transitive ? { transitive: true } : {}), ...(any("irreflexive") ? { irreflexive: true } : {}), ...(r.inverse ? { inverse: r.inverse } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** All concepts that are `id` or below it. */
export function conceptDescendants(id: string): string[] {
  return CONCEPTS.filter((c) => conceptAncestors(c.id).includes(id)).map((c) => c.id);
}
export function relationshipDescendants(id: string): string[] {
  return RELATIONSHIPS.filter((r) => relationshipAncestors(r.id).includes(id)).map((r) => r.id);
}

/** True when two labels cannot both hold on one artifact (declared on either side, inherited through ancestors). */
export function excludes(a: string, b: string): boolean {
  const A = conceptAncestors(a), B = conceptAncestors(b);
  if (A.includes(b) || B.includes(a)) return false;
  for (const x of A) for (const e of conceptById.get(x)?.excludes ?? []) if (B.includes(e)) return true;
  for (const x of B) for (const e of conceptById.get(x)?.excludes ?? []) if (A.includes(e)) return true;
  return false;
}

/** Labels / relationships each classifier can emit, computed from the ontology. */
export function emissionsOf(classifierId: string): { labels: string[]; relationships: string[] } {
  return {
    labels: CONCEPTS.filter((c) => c.classifiers.includes(classifierId)).map((c) => c.id),
    relationships: RELATIONSHIPS.filter((r) => r.classifiers.includes(classifierId)).map((r) => r.id),
  };
}

const conceptByDisplay = new Map(CONCEPTS.map((c) => [displayOfConcept(c), c.id]));

/**
 * The vocabulary of a platform whose ontology is not built into src/ontology: a pack registered at run time (a plugin,
 * the test stub) brings it in `PlatformPack.ontology`. Everything it declares has the platform's scope, builds on core
 * vocabulary (and its bases'), and unifies onto the existing unified concepts; it never adds core or unified vocabulary.
 */
export interface PlatformOntology {
  platform: PlatformId;
  /** Platforms it builds on (PLATFORM_EXTENDS). */
  extends?: PlatformId[];
  concepts?: Concept[];
  relationships?: RelationshipType[];
  unification?: UnificationRule[];
  mappings?: RelationshipMapping[];
  /** Catalog entries of its classifiers (scope = the platform). */
  classifiers?: ClassifierSpec[];
}

/**
 * Add a platform's vocabulary to the ontology (registerPack does this for a pack that brings one). All or nothing: when
 * the extended ontology does not validate, or the extension reaches outside its own scope, nothing is added and the
 * issues are thrown. Returns how to take it out again (a caller whose own checks fail afterwards).
 */
export function extendOntology(o: PlatformOntology): () => void {
  const p = o.platform, issues: string[] = [];
  if ((PLATFORM_IDS as readonly string[]).includes(p)) issues.push(`platform ${p} already has an ontology`);
  for (const x of [...(o.concepts ?? []), ...(o.relationships ?? []), ...(o.classifiers ?? [])]) if (x.scope !== p) issues.push(`${x.id}: scope ${x.scope}, not ${p}: a platform adds only its own vocabulary`);
  for (const c of o.concepts ?? []) if (conceptById.has(c.id) || relById.has(c.id)) issues.push(`${c.id}: already declared`);
  for (const r of o.relationships ?? []) if (relById.has(r.id) || conceptById.has(r.id)) issues.push(`${r.id}: already declared`);
  for (const k of o.classifiers ?? []) if (classifierById.has(k.id)) issues.push(`${k.id}: classifier already in the catalog`);
  for (const u of o.unification ?? []) if (UNIFICATION_RULES.some((x) => x.id === u.id)) issues.push(`${u.id}: unification rule already declared`);
  if (issues.length) throw new Error(`ontology of ${p} rejected: ${issues.join("; ")}`);
  const added = { concepts: o.concepts ?? [], relationships: o.relationships ?? [], unification: o.unification ?? [], mappings: o.mappings ?? [], classifiers: o.classifiers ?? [] };
  const ext = PLATFORM_EXTENDS as Record<string, readonly PlatformId[]>;
  const apply = (on: boolean) => {
    const edit = <T>(xs: T[], ys: T[]) => { if (on) xs.push(...ys); else for (const y of ys) xs.splice(xs.indexOf(y), 1); };
    // the platform id is known while its written forms are computed (namespaceOf reads PLATFORM_IDS)
    if (on) { edit(PLATFORM_IDS as PlatformId[], [p]); ext[p] = o.extends ?? []; }
    edit(CONCEPTS, added.concepts); edit(RELATIONSHIPS, added.relationships); edit(UNIFICATION_RULES, added.unification); edit(RELATIONSHIP_MAPPINGS, added.mappings); edit(CLASSIFIERS, added.classifiers);
    for (const c of added.concepts) if (on) { conceptById.set(c.id, c); conceptByDisplay.set(displayOfConcept(c), c.id); } else { conceptById.delete(c.id); conceptByDisplay.delete(displayOfConcept(c)); }
    for (const r of added.relationships) if (on) relById.set(r.id, r); else relById.delete(r.id);
    for (const k of added.classifiers) if (on) classifierById.set(k.id, k); else classifierById.delete(k.id);
    ancestorCache.clear();
    if (!on) { edit(PLATFORM_IDS as PlatformId[], [p]); delete ext[p]; }
  };
  apply(true);
  const errors = validateOntology().filter((i) => i.severity === "error");
  if (errors.length) { apply(false); throw new Error(`ontology of ${p} rejected: ${errors.map((i) => `${i.where}: ${i.message}`).join("; ")}`); }
  return () => apply(false);
}
/**
 * A digest of the vocabulary's machine-readable structure (ids, layers, scopes, hierarchy, exclusions, kinds, endpoints,
 * axioms, identity, unification rules): what a reader's reasoning depends on, not the wording of definitions. Written
 * in every snapshot header, so a graph built with another vocabulary is recognisable even when the version was not
 * bumped, and a registered platform's vocabulary changes it.
 */
export function ontologyDigest(): string {
  const sorted = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
  const body = JSON.stringify({
    c: sorted(CONCEPTS).map((c) => [c.id, c.layer, c.scope, c.dimension ?? "", [...c.parents].sort(), [...(c.excludes ?? [])].sort(), [...c.appliesTo].sort(), rigidityOf(c.id), !!c.proposed]),
    r: sorted(RELATIONSHIPS).map((r) => [r.id, r.layer, r.scope, r.parent ?? "", [...r.source.kinds].sort(), [...r.target.kinds].sort(), familyOf(r.id) ?? "", axiomsOf(r.id) ?? {}, [...(r.identity ?? [])].sort(), !!r.runtime, r.onlyWhen ? 1 : 0, !!r.proposed]),
    u: sorted(UNIFICATION_RULES).map((u) => [u.id, u.target, [...u.from].sort(), u.ceiling, !!u.exact]),
  });
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}
/** A label as written: `swiftui:View`, `StateHolder`. */
export function labelDisplay(id: string): string { const c = conceptById.get(id); return c ? displayOfConcept(c) : id; }
/** A label id from its id or its written form (`swift:Method`, `ViewModel`); undefined when unknown. */
export function labelId(idOrDisplay: string): string | undefined { return conceptById.has(idOrDisplay) ? idOrDisplay : conceptByDisplay.get(idOrDisplay); }

/** The six classification dimensions; `deferred` ones have no analyzer yet and read as unknown. */
export const DIMENSIONS: readonly { id: Dimension; name: string; description: string; deferred?: boolean; note?: string }[] = [
  { id: "physical", name: "Physical", description: "Files, folders, build structure, resource elements (fs, build): what exists where." },
  { id: "language", name: "Language", description: "Declarations and language facts (swift, objc): what the code declares." },
  { id: "framework", name: "Framework", description: "SDK and framework constructs (swiftui, uikit, combine, …): what the SDK says it is." },
  { id: "architectural", name: "Architectural", description: "Roles in the app's architecture: the iOS reading (ios) and its unified projection (Screen, Service, ViewModel)." },
  { id: "domain", name: "Domain", description: "The business domain or feature an artifact belongs to (domain:Profile). Classified by a model or an engineer, recorded with its confidence." },
  { id: "behavioral", name: "Behavioral", description: "What the artifact does at runtime: side effects, I/O, threading, lifecycle.", deferred: true, note: "No behavioral analyzer yet: behaviour is unknown, not assumed." },
];
const DIM_OF_LAYER: Record<Layer, Dimension> = { "L0.filesystem": "physical", "L1.language": "language", "L2.framework": "framework", "L3.architecture": "architectural", "L4.application": "architectural" };
/** The dimension a label classifies in. */
export function dimensionOf(id: string): Dimension { const c = conceptById.get(id); return c ? c.dimension ?? DIM_OF_LAYER[c.layer] : "architectural"; }

/** The layer a relationship type is declared on. */
export function layerOfRelationship(id: string): Layer | undefined { return relById.get(id)?.layer; }

export function layerOfConcept(id: string): Layer | undefined {
  return conceptById.get(id)?.layer;
}

/** Roles that are about how a UI construct is used, never what it is (see the unification check). */
const USAGE_ROLES = ["app.navigation-destination", "app.navigator", "app.route"];

/**
 * Which vocabulary a scope may build on. Core builds on core; a platform on core, itself and the platforms it extends
 * (transitively); unified on unified. Relationships of a platform may also refine unified ones (`toUnified`).
 */
export function sees(from: Scope, to: Scope, toUnified = false): boolean {
  if (from === "unified" || from === "core") return to === from;
  if (to === "core" || to === from) return true;
  if (to === "unified") return toUnified;
  const ext = new Set<PlatformId>(), stack = [...PLATFORM_EXTENDS[from]];
  while (stack.length) { const p = stack.pop()!; if (!ext.has(p)) { ext.add(p); stack.push(...PLATFORM_EXTENDS[p]); } }
  return ext.has(to as PlatformId);
}

/** The platform whose evidence a unification rule reads. */
export function platformOfRule(u: UnificationRule): PlatformId { return conceptById.get(u.from[0]!)!.scope as PlatformId; }

/** Platform-independence checks on one unification rule (exported so the checks themselves can be tested). */
export function checkUnificationRule(u: UnificationRule): string[] {
  const out: string[] = [];
  const err = (_: string, m: string) => out.push(m);
  const scopes = new Set(u.from.map((f) => conceptById.get(f)?.scope));
  if (scopes.size !== 1 || [...scopes].some((x) => x === "core" || x === "unified")) err(u.id, `reads concepts of ${[...scopes].join(", ")}: a rule unifies the evidence of exactly one platform`);
  // a UI construct (a SwiftUI View, a Compose @Composable) is not by itself a screen, navigator or route: those come
  // only from a platform's architectural reading of how the construct is used (navigated to, presented, hosting)
  if (USAGE_ROLES.some((r) => conceptAncestors(u.target).includes(r))) for (const f of u.from) if (conceptById.get(f) && conceptById.get(f)!.layer !== "L3.architecture") err(u.id, `${u.target} from ${f} (${conceptById.get(f)!.layer}): screens, navigators and routes need usage evidence (an L3 concept), never a framework kind alone`);
  return out;
}

export interface OntologyIssue { severity: "error" | "warning"; where: string; message: string }

/** Structural validation of the whole ontology + classifier catalog. Errors make a build refuse to publish. */
export function validateOntology(): OntologyIssue[] {
  const issues: OntologyIssue[] = [];
  const err = (where: string, message: string) => issues.push({ severity: "error", where, message });
  const warn = (where: string, message: string) => issues.push({ severity: "warning", where, message });
  const kinds = new Set<ArtifactKind>(ARTIFACT_KINDS);
  const seen = new Set<string>();
  for (const c of CONCEPTS) {
    if (seen.has(c.id)) err(c.id, "duplicate concept id");
    seen.add(c.id);
    if (relById.has(c.id)) err(c.id, "id used for both a concept and a relationship");
    if (!LAYERS.includes(c.layer)) err(c.id, `unknown layer ${c.layer}`);
    if (c.scope === "unified" && !c.id.startsWith("app.") && !c.id.startsWith("domain.")) err(c.id, "unified concepts live in the app.* (or domain.*) namespace");
    if (c.dimension && DIMENSIONS.find((d) => d.id === c.dimension)?.deferred) err(c.id, `dimension ${c.dimension} is deferred: no concepts until it has an analyzer`);
    if (c.scope !== "unified" && c.id.startsWith("app.")) err(c.id, "app.* is reserved for unified concepts");
    for (const p of c.parents) { const ps = conceptById.get(p)?.scope; if (ps && !sees(c.scope, ps)) err(c.id, `parent ${p} is ${ps} vocabulary, which ${c.scope} concepts cannot refine`); }
    if (c.scope === "unified" && c.layer !== "L4.application") err(c.id, "unified concepts are L4");
    // a model or an engineer judges a role directly (no platform evidence to unify): those are the only other sources
    if (c.layer === "L4.application" && dimensionOf(c.id) === "architectural" && c.classifiers.some((k) => !k.startsWith("unify.") && !["human", "model"].includes(classifierById.get(k)?.method ?? ""))) err(c.id, "unified architectural concepts are only derived (unify.* classifiers) or judged (model, human classifiers)");
    if (!c.definition || c.definition.length < 10) err(c.id, "missing definition");
    if (!c.appliesTo.length) err(c.id, "appliesTo is empty");
    for (const k of c.appliesTo) if (!kinds.has(k)) err(c.id, `unknown artifact kind ${k}`);
    for (const p of c.parents) if (!conceptById.has(p)) err(c.id, `unknown parent ${p}`);
    for (const e of c.excludes ?? []) if (!conceptById.has(e)) err(c.id, `unknown excluded concept ${e}`);
    // exclusive labels are alternatives of one kind (siblings under a shared parent); unrelated roles may co-occur
    for (const e of c.excludes ?? []) { const o = conceptById.get(e); if (o && !c.parents.some((p) => o.parents.includes(p)) && !(c.parents.length === 0 && o.parents.length === 0 && c.layer === o.layer && namespaceOf(c.id) === namespaceOf(o.id))) err(c.id, `excludes ${e}, which is not an alternative of the same kind (no shared parent): roles that can co-occur must not exclude each other`); }
    if (!c.detection.length) err(c.id, "no detection route");
    if (!c.classifiers.length) err(c.id, "no classifier");
    for (const k of c.classifiers) if (!classifierById.has(k)) err(c.id, `unknown classifier ${k}`);
    for (const p of c.parents) if (conceptById.has(p) && GRAPH_OF_LAYER[conceptById.get(p)!.layer] !== GRAPH_OF_LAYER[c.layer]) err(c.id, `parent ${p} is in another graph: labels of one graph never imply labels of another`);
    for (const p of c.parents) {
      const pl = conceptById.get(p)?.layer;
      if (pl && LAYERS.indexOf(pl) > LAYERS.indexOf(c.layer)) err(c.id, `parent ${p} is on a higher layer (${pl})`);
    }
  }
  // per-layer vocabularies: every namespace lives in one logical graph, and every written label is unique
  const nsGraph = new Map<string, string>(), shown = new Map<string, string>();
  for (const c of CONCEPTS) {
    const ns = namespaceOf(c.id), g = GRAPH_OF_LAYER[c.layer], d = displayOfConcept(c);
    if (nsGraph.has(ns) && nsGraph.get(ns) !== g) err(c.id, `namespace ${ns} is used in the ${nsGraph.get(ns)} and the ${g} graph`);
    nsGraph.set(ns, g);
    if (!termOfConcept(c)) err(c.id, "empty term");
    if (shown.has(d)) err(c.id, `written form ${d} also names ${shown.get(d)}`);
    shown.set(d, c.id);
  }
  // acyclic concept hierarchy
  const visiting = new Set<string>(), done = new Set<string>();
  const dfs = (id: string, path: string[]) => {
    if (done.has(id)) return;
    if (visiting.has(id)) { err(id, `cycle in IS-A: ${[...path, id].join(" → ")}`); return; }
    visiting.add(id);
    for (const p of conceptById.get(id)?.parents ?? []) dfs(p, [...path, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const c of CONCEPTS) dfs(c.id, []);

  const rseen = new Set<string>();
  for (const r of RELATIONSHIPS) {
    if (rseen.has(r.id)) err(r.id, "duplicate relationship id");
    rseen.add(r.id);
    // cross-platform correspondences (x.*) are unified vocabulary that no unification derives: no one workspace's evidence
    // shows that two artifacts correspond, so they are asserted (an engineer, later a model), never derived or guessed
    const cross = familyOf(r.id) === "cross-platform";
    const asserts = (k: string) => ["human", "model"].includes(classifierById.get(k)?.method ?? "");
    if (r.layer === "L4.application" && r.classifiers.some((k) => !k.startsWith("unify.") && !(cross && asserts(k)))) err(r.id, cross ? "cross-platform relationships are only asserted (human or model classifiers)" : "unified relationships are only derived (unify.* classifiers)");
    if (cross && r.classifiers.some((k) => !asserts(k))) err(r.id, "cross-platform relationships are only asserted (human or model classifiers)");
    if (r.scope === "unified" && !r.id.startsWith("app.") && !(cross && r.id.startsWith("x."))) err(r.id, "unified relationships live in the app.* namespace (cross-platform ones in x.*)");
    if (cross !== r.id.startsWith("x.") || (cross && (r.scope !== "unified" || r.layer !== "L4.application"))) err(r.id, "x.* is the namespace of cross-platform relationships, which are unified (L4)");
    if (r.parent && !relById.has(r.parent)) err(r.id, `unknown parent ${r.parent}`);
    if (r.parent) {
      const pl = relById.get(r.parent)?.layer;
      if (pl && r.scope === "unified" && relById.get(r.parent)?.scope !== "unified") err(r.id, "a unified relationship cannot refine a platform one");
    }
    if (r.parent && relById.has(r.parent) && !sees(r.scope, relById.get(r.parent)!.scope, true)) err(r.id, `parent ${r.parent} is ${relById.get(r.parent)!.scope} vocabulary, which ${r.scope} relationships cannot refine`);
    for (const end of [r.source, r.target]) {
      for (const l of end.expectLabels ?? []) { const ls = conceptById.get(l)?.scope; if (ls && !sees(r.scope, ls, true)) err(r.id, `endpoint expects ${l}, ${ls} vocabulary`); }
      if (!end.kinds.length) err(r.id, "endpoint with no kinds");
      for (const k of end.kinds) if (!kinds.has(k)) err(r.id, `unknown artifact kind ${k}`);
      for (const l of end.expectLabels ?? []) if (!conceptById.has(l)) err(r.id, `endpoint expects unknown label ${l}`);
    }
    if (!r.classifiers.length) err(r.id, "no classifier");
    for (const k of r.classifiers) if (!classifierById.has(k)) err(r.id, `unknown classifier ${k}`);
    const rg = GRAPH_OF_LAYER[r.layer];
    if (rg === "source" && unifiedRelationship(r.id)) err(r.id, "a source relationship may not refine a unified one: a platform classifier reads it instead");
    if (r.parent && relById.get(r.parent) && GRAPH_OF_LAYER[relById.get(r.parent)!.layer] === "source" && rg !== "source") err(r.id, `refines source relationship ${r.parent}`);
    if (rg === "platform" && !unifiedRelationship(r.id) && !r.noUnifiedEquivalent) err(r.id, "platform relationship with no unified ancestor must say why (noUnifiedEquivalent)");
    if (r.parent && r.noUnifiedEquivalent && unifiedRelationship(r.id)) err(r.id, "has a unified ancestor and also claims no unified equivalent");
    // a refinement must not widen the parent's endpoints
    if (r.parent) {
      const p = relById.get(r.parent);
      if (p) for (const [a, b, side] of [[r.source, p.source, "source"], [r.target, p.target, "target"]] as const) {
        for (const k of a.kinds) if (!b.kinds.includes(k)) warn(r.id, `${side} kind ${k} is not allowed by parent ${p.id}`);
      }
    }
  }
  // OntoClean: a role cannot be the IS-A parent of a kind (an anti-rigid parent would make the rigid child anti-rigid);
  // a derived query answer is not a class, so nothing refines it
  for (const c of CONCEPTS) for (const p of c.parents) {
    const rc = rigidityOf(c.id), rp = rigidityOf(p);
    if (rc === "rigid" && rp === "anti-rigid") err(c.id, `rigid concept refines anti-rigid ${p} (a kind cannot be a subclass of a role)`);
    if (rp === "derived-query") err(c.id, `refines ${p}, a derived graph-query label (not a class)`);
  }
  // relation axioms (PG-006)
  for (const r of RELATIONSHIPS) {
    for (const d of r.disjointWith ?? []) {
      const o = relById.get(d);
      if (!o) { err(r.id, `disjointWith unknown relationship ${d}`); continue; }
      if (relationshipAncestors(r.id).includes(d) || relationshipAncestors(d).includes(r.id)) err(r.id, `disjointWith ${d}, which it refines or is refined by`);
      if (!(o.disjointWith ?? []).includes(r.id)) err(r.id, `disjointWith ${d}, but ${d} does not declare it back (disjointness is symmetric)`);
    }
    if (r.transitive && !r.source.kinds.some((k) => r.target.kinds.includes(k))) err(r.id, "transitive, but no endpoint kind is both a source and a target");
    if (r.acyclic && !r.source.kinds.some((k) => r.target.kinds.includes(k))) warn(r.id, "acyclic, but its endpoints never chain");
    if (r.inverse && relById.has(r.inverse)) err(r.id, `inverse names ${r.inverse}, a relationship id: inverse is the inverse reading's name`);
  }
  for (const r of RELATIONSHIPS) {
    const chain = relationshipAncestors(r.id);
    if (new Set(chain).size !== chain.length) err(r.id, "cycle in refinements");
    if (!familyOf(r.id)) err(r.id, "no relationship family (structural, type system, UI, navigation, behavior, architecture, cross-platform)");
    for (const a of r.identity ?? []) if (!chain.some((x) => relById.get(x)?.attrs?.[a] !== undefined)) err(r.id, `identity attribute ${a} is not a declared attribute`);
  }

  for (const u of UNIFICATION_RULES) for (const f of u.from) if (conceptById.has(f) && GRAPH_OF_LAYER[conceptById.get(f)!.layer] !== "platform") err(u.id, `reads ${f} from the ${GRAPH_OF_LAYER[conceptById.get(f)!.layer]} graph: the unified graph is fed by the platform graph only`);
  for (const u of UNIFICATION_RULES) {
    for (const m of checkUnificationRule(u)) err(u.id, m);
    if (!conceptById.has(u.target)) err(u.id, `unknown target ${u.target}`);
    else if (conceptById.get(u.target)!.scope !== "unified") err(u.id, `target ${u.target} is not unified`);
    for (const f of u.from) if (!conceptById.has(f)) err(u.id, `unknown source concept ${f}`);
    if (!(u.ceiling > 0 && u.ceiling <= 1)) err(u.id, "ceiling must be in (0, 1]");
    if (conceptById.has(u.target) && !conceptById.get(u.target)!.classifiers.includes("unify.labels")) err(u.id, `target ${u.target} must list unify.labels as a classifier`);
  }
  for (const m of RELATIONSHIP_MAPPINGS) {
    if (!relById.has(m.platform)) err(`mapping ${m.platform}`, "unknown platform relationship");
    if (!relById.has(m.unified)) err(`mapping ${m.platform}`, `unknown unified relationship ${m.unified}`);
    else if (!relationshipAncestors(m.platform).includes(m.unified)) err(`mapping ${m.platform}`, `${m.unified} is not an ancestor of ${m.platform}: declare the refinement in relationships.ts`);
  }

  for (const k of CLASSIFIERS) {
    const em = emissionsOf(k.id);
    if (k.scope !== "unified") for (const id of [...em.labels, ...em.relationships]) { const sc = conceptById.get(id)?.scope ?? relById.get(id)?.scope; if (sc && !sees(k.scope, sc)) err(k.id, `a ${k.scope} classifier emits ${id} (${sc} vocabulary)`); }
    if (k.status === "implemented" && !em.labels.length && !em.relationships.length && !["human.assert"].includes(k.id)) warn(k.id, "implemented classifier emits nothing in the ontology");
    if (k.target === "node" && em.relationships.length) warn(k.id, "declared node-only but emits relationships");
    if (k.target === "edge" && em.labels.length) warn(k.id, "declared edge-only but emits labels");
  }
  return issues;
}
