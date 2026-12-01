// The ontology's own type system. The ontology is data: every node label (concept) and every relationship type
// the library can emit is declared here, with its layer, scope, hierarchy, valid endpoints, the classifiers that
// can produce it, and how it maps to the unified layer. Code never invents a label: an undeclared id is a bug,
// enforced by `validateOntology()` and by tests over real graphs.

/**
 * Semantic layers, bottom to top. A node carries labels from several layers at once (a SwiftUI view is a Swift
 * struct at L1, a SwiftUI View at L2, a screen at L3/L4). Layers are views over one store, not copies.
 */
export type Layer =
  | "L0.filesystem" // files, folders, resources, build structure (projects, targets, packages, modules)
  | "L1.language" //   language declarations and language-level facts (Swift, Objective-C; later TypeScript, Kotlin)
  | "L2.framework" //  framework constructs (SwiftUI, UIKit, Combine, SwiftData, TCA; later React Native, Compose)
  | "L3.architecture" // a platform's architectural reading of its own evidence (a pushed view controller, an owned view model)
  | "L4.application"; // unified, platform-independent application semantics (screen, navigates-to)

export const LAYERS: readonly Layer[] = ["L0.filesystem", "L1.language", "L2.framework", "L3.architecture", "L4.application"];

/**
 * Platforms with an ontology and an analyzer (a platform pack, src/platform). Only iOS today; adding a platform adds
 * its id here, its concepts and relationships (scope = its id), its unification rules and a pack.
 */
export type PlatformId = "ios";

/**
 * Seven families of relationships: structural (contains, declares, exports, imports), type system (extends,
 * implements, references a type), UI (renders, wraps, binds, handles events), navigation (registers a route,
 * navigates to, presents), behavior (calls, reads, writes, emits, subscribes), architecture (depends on, provides,
 * consumes, persists to), cross-platform (corresponds to, migrated from: `x.*`, asserted between artifacts of different
 * workspaces or platforms; implements a concept: not defined yet).
 */
export type RelationshipFamily = "structural" | "type-system" | "ui" | "navigation" | "behavior" | "architecture" | "cross-platform";
export const RELATIONSHIP_FAMILIES: readonly RelationshipFamily[] = ["structural", "type-system", "ui", "navigation", "behavior", "architecture", "cross-platform"];
export const PLATFORM_IDS: readonly PlatformId[] = ["ios"];
/**
 * Platforms that build on another one's graph instead of duplicating it (Expo extends React Native: its routes are
 * labels on React Native's files and components). An extension's concepts may refine its base's; its pack reuses the
 * base's facts. iOS extends nothing.
 */
export const PLATFORM_EXTENDS: Record<PlatformId, readonly PlatformId[]> = { ios: [] };

/**
 * Where a concept or relationship is defined:
 * - `core`: platform-neutral source vocabulary every platform shares (files, directories, targets, modules, and the
 *   language relationships declares / calls / instantiates / inherits ...), so a TypeScript call and a Swift call are
 *   the same `lang.calls`;
 * - a platform id: meaningful only on that platform (Swift and Objective-C concepts, SwiftUI, UIKit, Xcode targets);
 * - `unified`: platform-independent application semantics, produced only by unification from platform concepts.
 */
export type Scope = "core" | PlatformId | "unified";

/** Structural kinds of graph nodes. A kind is identity-level (what the node *is* as an artifact); labels are interpretation. */
export type ArtifactKind =
  | "workspace" // the analysed root
  | "project" // an .xcodeproj, a Package.swift package, a podspec
  | "target" // an Xcode target or SwiftPM target
  | "module" // a Swift / Clang module (what `import X` names)
  | "directory"
  | "file"
  | "type" // class, struct, enum, protocol, actor, typealias (Swift or Objective-C)
  | "function" // free function, method, initializer
  | "property" // stored or computed variable, enum case is not a property
  | "enum-case"
  | "resource" // an element inside a resource file: storyboard scene, asset, localized table, Core Data entity
  | "external" // a symbol or module outside the workspace (UIKit.UIViewController, Alamofire)
  | "concept"; // a canonical concept node (approach B): only when a concept spans several artifacts

export const ARTIFACT_KINDS: readonly ArtifactKind[] = [
  "workspace", "project", "target", "module", "directory", "file", "type", "function", "property", "enum-case", "resource", "external", "concept",
];

/** How a fact is established. Ordered roughly from most to least reliable for the facts each can see. */
export type Method =
  | "filesystem" // path, extension, folder structure
  | "manifest" // project.pbxproj, Package.swift, Info.plist, entitlements, xcscheme
  | "ib-xml" // storyboard / xib XML
  | "index" // the compiler's index store (type-checked, resolved)
  | "syntax" // swift-syntax AST (exact structure, unresolved names)
  | "text" // a lexical reader (Objective-C headers, no preprocessor)
  | "resolution" // name resolution over the syntax symbol table (no compiler)
  | "rule" // a framework or architecture rule over facts and labels
  | "structure" // graph structure (who navigates to / owns / calls whom)
  | "derived" // a projection of lower-layer findings (unification)
  | "naming" // names and folders: weak priors only
  | "model" // a language model (opt-in, cached; never called by a build)
  | "human"; // an engineer's assertion

/** Qualitative reliability of one detection route, before measurement. Measured precision/recall live in the classifier catalog. */
export type Reliability = "exact" | "high" | "medium" | "low";

/** Emission status, generated from corpus runs — never hand-claimed. */
export type ConceptStatus = "emitted" | "defined" | "proposed";

export interface Detection {
  method: Method;
  reliability: Reliability;
  /** What exactly is checked, in one sentence. */
  how: string;
}

/**
 * Classification dimensions. One artifact is classified in each that applies, every classification with its own
 * confidence and source: the declaration is certain, the role is not, the behaviour may be unknown.
 */
export type Dimension = "physical" | "language" | "framework" | "architectural" | "domain" | "behavioral";

export interface Concept {
  id: string;
  layer: Layer;
  /** Defaults by layer: L0 physical, L1 language, L2 framework, L3 / L4 architectural. */
  dimension?: Dimension;
  scope: Scope;
  /** Short human name. */
  name: string;
  /** What qualifies an artifact for this label. Written to be decidable from evidence, not from names. */
  definition: string;
  /** Which artifact kinds may carry the label. */
  appliesTo: ArtifactKind[];
  /** IS-A parents (multiple inheritance allowed). A label implies all its ancestors. */
  parents: string[];
  /** Labels that cannot hold on the same artifact. Used by reconciliation as a hard constraint. */
  excludes?: string[];
  detection: Detection[];
  /** Classifier ids that can emit it. Must exist in the classifier catalog. */
  classifiers: string[];
  /** Real code shapes (from the research corpus) that carry the label. */
  examples: string[];
  /** Notes on traps, ambiguity, what does NOT qualify. */
  notes?: string;
  /** `proposed` = defined and wanted, but no classifier emits it yet (the gap is visible to consumers). */
  proposed?: boolean;
  /**
   * OntoClean rigidity (Guarino & Welty 2002). `rigid`: holds of an artifact whenever it exists (a Swift class is always
   * a class); `anti-rigid`: a role it plays because of how it is used (a screen); `derived-query`: not a class at all
   * but the answer of a graph query, materialised as a label (unreachable, test-only), so it goes stale when the graph
   * changes and is recomputed on every build. Defaults: L0–L2 rigid, L3–L4 anti-rigid.
   */
  rigidity?: "rigid" | "anti-rigid" | "derived-query";
}

/** One endpoint constraint of a relationship type. */
export interface Endpoint {
  kinds: ArtifactKind[];
  /**
   * Labels the endpoint is expected to carry. A *consistency check*, never a gate: a relationship whose endpoint lacks
   * the label is kept and flagged (it usually means an upstream label is missing). Hard gates on derived labels made
   * reconciliation circular in discovery 3 (6,141 false disputes).
   */
  expectLabels?: string[];
}

export interface RelationshipType {
  id: string;
  layer: Layer;
  scope: Scope;
  name: string;
  definition: string;
  /**
   * The more general relationship this one refines (subsumption: every instance of this type IS an instance of the
   * parent). A query for the parent matches all refinements. Only declared when the semantics are entailed in every
   * case, never because names are similar.
   */
  parent?: string;
  source: Endpoint;
  target: Endpoint;
  /** Attributes instances may carry (e.g. presentation = push | modal; conditional = true). */
  attrs?: Record<string, string>;
  classifiers: string[];
  examples: string[];
  notes?: string;
  /**
   * For platform relationships with no unified ancestor: why not. Keeps "no equivalent" an explicit decision, not an
   * omission.
   */
  noUnifiedEquivalent?: string;
  /**
   * Identity attributes: instances that differ in one of these are distinct edges between the same two nodes (a push
   * and a sheet from A to B). Other attributes and repeated sites are evidence of the one edge. Inherited by refinements.
   */
  identity?: string[];
  /**
   * The relationship happens when code runs (a call, a render, a navigation), as opposed to a structural one
   * (declares, inherits, has-type). Its edges say whether it can occur every time or only may (`occurs`). Inherited.
   */
  runtime?: boolean;
  /**
   * Declarative relationships that only ever MAY happen, and when: a sheet is shown when its binding is set, a link
   * navigates when tapped. The code that declares them runs every time; the relationship does not.
   */
  onlyWhen?: string; // inherited by refinements
  /** The family it belongs to (see RELATIONSHIP_FAMILIES); inherited by refinements when not set. */
  family?: RelationshipFamily;
  proposed?: boolean;
  // Logical characteristics (OWL 2 property axioms; PG-006). Data, read by reconciliation, shapes and the validator.
  /** Relationships that cannot also hold between the same two artifacts (owl:propertyDisjointWith; symmetric). Enforced. */
  disjointWith?: string[];
  /** At most one target per source (owl:FunctionalProperty): a class has one superclass. Enforced among trusted edges. */
  functional?: boolean;
  /** At most one source per target (owl:InverseFunctionalProperty). Checked as a shape (a warning), not enforced. */
  inverseFunctional?: boolean;
  /** No cycle through trusted edges of this type and its refinements. Enforced: a cycle disputes its weakest edge. */
  acyclic?: boolean;
  /** A r B and B r C entail A r C (owl:TransitiveProperty). Used by closure queries; never materialised as edges. */
  transitive?: boolean;
  /** Never from an artifact to itself (owl:IrreflexiveProperty). */
  irreflexive?: boolean;
  /** The inverse reading, as a name (owl:inverseOf a property named `<id>~inverse` in the export): "superclass of". */
  inverse?: string;
}

/**
 * How a unified label is derived from platform labels and relationships. Unification is performed by L4 classifiers
 * that read these rules; the table is also the documentation of the mapping.
 */
export interface UnificationRule {
  id: string;
  /** Unified concept produced. */
  target: string;
  /** Platform concepts (any of) that are evidence for it. */
  from: string[];
  /** Additional conditions that must hold (evaluated by the classifier); in words. */
  condition: string;
  /** Platform semantics that survive only as attributes / provenance on the unified label. */
  preserved: string[];
  /** What the unified label loses, if anything. */
  lossy?: string;
  /** Confidence transform: unified confidence = min(rule ceiling, input finding confidence). */
  ceiling: number;
  /** Only the exact `from` concept counts, not its descendants (one-to-one projections of L3 twins). */
  exact?: boolean;
}

/** How a platform relationship maps to a unified one: subsumption plus attribute normalisation. */
export interface RelationshipMapping {
  platform: string;
  unified: string;
  /** Normalised attributes set on the unified view (e.g. presentation: "push"). */
  attrs?: Record<string, string>;
  /** Why the semantics are compatible (or what differs). */
  compatibility: string;
}
