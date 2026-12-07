// A platform pack: everything one platform contributes to a build. The graph model, the claim store, reconciliation,
// the unified layer and the views are shared; a pack brings how to recognise its workspaces, how to read them into
// facts, the classifiers that turn those facts into its own vocabulary (its ontology lives in src/ontology with scope =
// its id), the hooks the shared unification needs, and how to prepare a compiler index.
//
// Packs compose. A workspace can hold several (a React Native app with native iOS and Android code), all adding to one
// node registry and one claim store. A pack can extend another instead of duplicating it (Expo extends React Native):
// it reads its base's facts and adds labels to its base's nodes, and has no extractor of its own.
import type { Classifier, ClassifierContext, OccurrenceLookup } from "../classifiers/contract.js";
import type { NodeRegistry } from "../model/nodes.js";
import type { PlatformOntology } from "../ontology/index.js";
import type { PlatformId, UnificationRule } from "../ontology/types.js";
import type { CalibrationCell } from "../reconcile/calibration.js";
import type { CrossCheck } from "../reconcile/agreement.js";

/**
 * Build options a pack reads, beside the shared ones (BuildOptions). Empty here: each pack adds its own by augmenting
 * this interface from its own module (`declare module "../platform/pack.js" { interface PackOptions { … } }`, see
 * src/ios/pack.ts), so shared code never imports a platform's option types.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface PackOptions {}

export interface PackDetection {
  pack: PlatformId;
  /** Why: the files or settings that identify the platform (Signal.xcworkspace, 1,868 .swift files). */
  evidence: string[];
}

export interface ExtractContext<C> {
  /** The build's node registry: every pack adds to the same graph. */
  nodes: NodeRegistry;
  /** This pack's incremental cache, when the build keeps one. */
  cache?: C;
  log: (m: string) => void;
  /** Build options; a pack reads the ones it knows (iOS: indexStore, useRecordedIndex, exclude). */
  options: Record<string, unknown>;
}

/** What the shared unification asks of a platform for its own rules. */
export interface UnifyHooks<F> {
  /** The extra condition of one of this platform's rules (the `condition` text of the rule, as code). */
  condition?(ctx: ClassifierContext<F>, rule: UnificationRule, node: string): boolean;
  /** Unified reach labels that need this platform's facts (navigation destinations, root views). */
  reach?(ctx: ClassifierContext<F>): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface PlatformPack<F = any, C = any> {
  id: PlatformId;
  name: string;
  /** Packs whose facts this one reads (they are activated with it and run first). */
  extends?: PlatformId[];
  /**
   * The languages its nodes are written in (`GraphNode.language`: swift, objc; kotlin, typescript). A build accepts a
   * node's language only when an active pack declares it. An extension reads its base's nodes and may declare none.
   */
  languages: string[];
  /**
   * Namespaces of its structural vocabulary (declarations, language facts, build wiring: iOS swift, objc), beside the
   * core fs, lang and build. Shared code reads them where structure is treated apart (the review queue skips it).
   */
  structure?: string[];
  /** Files (workspace-relative paths) whose change makes a running server's graph stale; default: any file. */
  watches?: RegExp;
  /**
   * How agents meet this platform's vocabulary: example written labels and the namespaces of its labels (used in the
   * MCP server's tool descriptions), and its labels for things static analysis could not settle (the unknowns tool):
   * `dynamic` a reference resolved by a run-time name, `unresolved` a symbol declared outside the workspace.
   */
  agentVocabulary?: { examples: string[]; namespaces: string[]; dynamic?: string[]; unresolved?: string[] };
  /** Measured accuracy of its own classifiers per fact type (see reconcile/calibration.ts); each cell names one of them. */
  calibration?: CalibrationCell[];
  /** Its heuristic classifiers and the ones that check them (syntax against a compiler index): the build records how
   * often they agree (stats.agreement, reconcile/agreement.ts), the measurement its calibration cells come from. */
  crossChecks?: CrossCheck[];
  /**
   * Its vocabulary, when it is not built into src/ontology (iOS's is): concepts, relationships, unification rules and
   * classifier catalog entries, all of this platform's scope. registerPack adds them to the ontology.
   */
  ontology?: PlatformOntology;
  /** Is this platform present in the workspace? */
  detect(root: string): PackDetection | undefined;
  /** Read the workspace into facts, adding its nodes to the shared registry. An extension omits it. */
  extract?(root: string, ctx: ExtractContext<C>): Promise<F>;
  /** Classifiers over this pack's facts (an extension's run over its base's facts). */
  classifiers: Classifier<F>[];
  /** Control-flow facts for evidence sites in this pack's files. */
  occurrence?(facts: F): OccurrenceLookup;
  /** The completeness conditions its catalog entries name (ClassifierSpec.completeFor): each says whether one evidence
   *  site satisfies it, or undefined when the site is not this pack's to judge. */
  completeness?(facts: F): Record<string, (file: string, line?: number) => boolean | undefined>;
  unify?: UnifyHooks<F>;
  /** Labels and relationships of this platform whose disputes are worth escalating. */
  important?: string[];
  /** A short status for tools (index coverage and the like). */
  status?(facts: F): Record<string, unknown>;
  /** Snapshot statistics (project kind, index, extraction timings). */
  stats?(facts: F): Record<string, unknown>;
  /**
   * Build the compiler index this platform's extractor reads (iOS: xcodebuild with indexing). Runs the project's own
   * build, so only on request. Options are the pack's own (iOS: scheme, workspace, project, configuration ...).
   */
  prepare?(root: string, options: Record<string, unknown>): Promise<PrepareOutcome>;
  /** Incremental cache: a version (bumped when the cached shape changes) and an empty cache. */
  cache?: { version: number; empty(): C };
}

export interface PrepareOutcome { ok: boolean; /** usable facts even when not ok (a partial index) */ partial: boolean; lines: string[]; result: unknown }

/** A pack's classifier, bound to the facts it reads (the store and nodes are shared by all packs). */
export function bindFacts<F>(c: Classifier<F>, facts: F): Classifier<unknown> {
  return { id: c.id, ...(c.after ? { after: c.after } : {}), ...(c.before ? { before: c.before } : {}), run: (ctx) => c.run({ ...(ctx as ClassifierContext<F>), facts }) };
}
