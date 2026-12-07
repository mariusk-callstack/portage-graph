// The classifier catalog: every classifier the library implements or proposes, as data. What a classifier EMITS is
// not repeated here: it is computed from the ontology (each concept and relationship names its classifiers), so the
// two catalogs cannot drift. `validateOntology()` checks both directions.
import type { Layer, Method, Reliability, Scope } from "../ontology/types.js";

export type Strategy = "manifest" | "filesystem" | "AST" | "index" | "LSP" | "text" | "framework-rules" | "graph-structure" | "heuristic" | "LLM" | "human" | "hybrid";

export interface ClassifierSpec {
  id: string;
  name: string;
  purpose: string;
  layers: Layer[];
  scope: Scope;
  /** Node labels, relationships, or both. */
  target: "node" | "edge" | "both";
  method: Method;
  /**
   * Correlation group: classifiers that read the same evidence (same parse, same model family) share a group, and
   * agreement inside a group counts once. Independent agreement needs two groups.
   */
  group: string;
  /** What it reads. Facts are extractor outputs; labels / relationships are other classifiers' trusted findings. */
  inputs: { facts: string[]; labels: string[]; relationships: string[] };
  /** Implementation strategy used, and the alternatives that could replace it. */
  strategy: Strategy;
  alternatives: { strategy: Strategy; note: string }[];
  reliability: Reliability;
  /** Whether what it emits is a fact (the compiler, the SDK's definitions, the manifest or IB say so), an inference, or
   *  derived (a unified projection). Defaults by method: structure, naming, model and derived are inferences. */
  basis?: Basis;
  /** Completeness: for which questions a silence from this classifier is a "no". */
  complete?: string;
  /**
   * The same, as a checked predicate (critique: classifiers 8). A claim marked `complete` must be about one of these
   * facts (label or relationship ids, refinements included), and every condition its polarity lists must hold at its
   * evidence; the pack implements the conditions (PlatformPack.completeness). A claim outside them loses `complete`
   * (counted in the build header), so a new blind spot is a failing count, not another hand-coded exception.
   */
  completeFor?: { facts: string[]; affirm?: string[]; deny?: string[] };
  limitations: string[];
  status: "implemented" | "proposed";
}

export type Basis = "fact" | "inference" | "derived";
export function basisOf(k: Pick<ClassifierSpec, "id" | "method" | "basis">): Basis {
  if (k.basis) return k.basis;
  if (k.id.startsWith("unify.")) return "derived";
  return ["structure", "naming", "model", "derived"].includes(k.method) ? "inference" : "fact";
}

const NONE = { facts: [], labels: [], relationships: [] };

export const CLASSIFIERS: ClassifierSpec[] = [
  // ======================= L0 =======================
  {
    id: "ios.fs.files", name: "File kinds", purpose: "Label files and folders by kind from their path and extension; record containment.",
    layers: ["L0.filesystem"], scope: "ios", target: "both", method: "filesystem", group: "filesystem", inputs: { ...NONE, facts: ["file list"] },
    strategy: "filesystem", alternatives: [], reliability: "exact", complete: "file kind of every walked file",
    limitations: ["Info.plist files are recognised by name or by INFOPLIST_FILE; other plists are not config."], status: "implemented",
  },
  {
    id: "ios.fs.generated", name: "Generated code", purpose: "Mark generated sources (Swift and the C family) and the types they declare, naming the generator: header signatures, generator build phases, generator file names and folders.",
    layers: ["L0.filesystem"], scope: "ios", target: "node", method: "text", group: "filesystem", inputs: { ...NONE, facts: ["file head (first 2 KB)", "pbxproj shell-script build phases"] },
    strategy: "heuristic", alternatives: [{ strategy: "index", note: "files the build wrote (DerivedSources) are outside the workspace and surface as swift:Unresolved instead" }], reliability: "high",
    limitations: ["Generated files without a marker, a conventional name or a build phase that lists them as outputs are missed.", "Package build-tool plugins (SwiftGenPlugin, SwiftProtobufPlugin) write into the build folder, not the workspace: nothing to mark."], status: "implemented",
  },
  {
    id: "ios.fs.test-paths", name: "Test sources", purpose: "Mark files compiled only into test targets; fall back to test folder / name conventions for unclaimed files.",
    layers: ["L0.filesystem"], scope: "ios", target: "node", method: "manifest", group: "manifest", inputs: { ...NONE, facts: ["target membership", "product types"] },
    strategy: "manifest", alternatives: [{ strategy: "heuristic", note: "folder and file-name conventions only" }], reliability: "high",
    limitations: ["Test helpers compiled into the app target are not test sources."], status: "implemented",
  },
  {
    id: "ios.resources.contents", name: "Resource contents", purpose: "What resource bundles and tables declare: asset catalog entries, localized string keys (one node per table and key), Core Data entities and their classes, entitlement keys, SiriKit intent definitions and the types Xcode generates from them.",
    layers: ["L0.filesystem"], scope: "ios", target: "both", method: "manifest", group: "manifest", inputs: { ...NONE, facts: [".xcassets folders", ".strings / .stringsdict / .xcstrings", ".xcdatamodel contents"] },
    strategy: "manifest", alternatives: [], reliability: "exact", limitations: ["Keys built at runtime and assets loaded from bundles outside catalogs are not declarations here."], status: "implemented",
  },
  {
    id: "ios.entitlements.usage", name: "Entitled identifiers in code", purpose: "Code that writes an app group, keychain access group or iCloud container identifier from the project's entitlements as a string literal.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "text", group: "structure", inputs: { ...NONE, facts: ["entitlements", "Swift and Objective-C sources"] },
    strategy: "text", alternatives: [], reliability: "high", limitations: ["Identifiers assembled at runtime or read from Info.plist are not seen."], status: "implemented",
  },
  {
    id: "ios.sirikit.intents", name: "SiriKit intent handlers", purpose: "Types conforming to a handler protocol Xcode generates from an .intentdefinition.",
    layers: ["L2.framework"], scope: "ios", target: "node", method: "rule", group: "rules", inputs: { ...NONE, relationships: ["lang.conforms"] },
    strategy: "hybrid", alternatives: [], reliability: "high", limitations: [], status: "implemented",
  },
  {
    id: "ios.manifest.xcodeproj", name: "Xcode projects", purpose: "Read project.pbxproj (via plutil): targets, product types, sources, synchronized folders, resources, build settings, dependencies, package products.",
    layers: ["L0.filesystem"], scope: "ios", target: "both", method: "manifest", group: "manifest", inputs: { ...NONE, facts: ["project.pbxproj"] },
    strategy: "manifest", alternatives: [{ strategy: "index", note: "the index store's unit files say which module compiled each file" }], reliability: "exact",
    complete: "target membership of files listed in a project", limitations: ["Bazel / Buck / Tuist-generated trees without a committed project have no targets; files are unclaimed."], status: "implemented",
  },
  {
    id: "ios.manifest.swiftpm", name: "Swift packages", purpose: "Read Package.swift as text (never executed): targets, products, dependencies, paths.",
    layers: ["L0.filesystem"], scope: "ios", target: "both", method: "manifest", group: "manifest", inputs: { ...NONE, facts: ["Package.swift"] },
    strategy: "manifest", alternatives: [{ strategy: "manifest", note: "`swift package dump-package` (exact, but executes project code)" }], reliability: "high",
    limitations: ["Manifests computed by loops or functions are partly unread; reported as issues."], status: "implemented",
  },
  {
    id: "ios.manifest.plist", name: "Info.plist entry points", purpose: "Read Info.plist: extension point and principal class, main storyboard, scene delegate class, URL schemes.",
    layers: ["L0.filesystem", "L2.framework"], scope: "ios", target: "both", method: "manifest", group: "manifest", inputs: { ...NONE, facts: ["Info.plist (plutil)"], labels: ["ios.uikit.view-controller", "ios.swiftui.view"] },
    strategy: "manifest", alternatives: [], reliability: "exact", limitations: ["$(PRODUCT_MODULE_NAME).Class is resolved by stripping the module prefix."], status: "implemented",
  },
  {
    id: "ios.project.kind", name: "Project kind", purpose: "Decide what the workspace ships: app, SDK, both, tooling (shipped vs sample vs internal vs build-mirror deliverables).",
    layers: ["L0.filesystem"], scope: "ios", target: "node", method: "manifest", group: "manifest", inputs: { ...NONE, facts: ["targets", "package products", "podspecs", "XCFramework scripts"] },
    strategy: "manifest", alternatives: [{ strategy: "LLM", note: "README reading for intent (not needed so far)" }], reliability: "high", limitations: ["Monorepos with several shipped apps are 'app'; per-deliverable kinds are in the attributes."], status: "implemented",
  },

  // ======================= L1 =======================
  {
    id: "swift.syntax.decls", name: "Swift declarations", purpose: "Declarations, members, attributes, modifiers, property wrappers, imports, extensions from swift-syntax; the module's public interface (lang.exports of public / open types and members, with @_spi groups and Objective-C visibility).",
    layers: ["L1.language"], scope: "ios", target: "both", method: "syntax", group: "syntax", inputs: { ...NONE, facts: ["swift-syntax tree"] },
    strategy: "AST", alternatives: [{ strategy: "AST", note: "tree-sitter-swift: rejected, failed on up to 18% of modern Swift files (round 1)" }, { strategy: "index", note: "index definitions (kinds only, no attributes)" }],
    reliability: "exact", complete: "declarations in parsed Swift files", limitations: ["#if branches are all read (inactive configurations included).", "Exports follow written modifiers: an open class's overrides of SDK members without a modifier, and @usableFromInline, are not listed; `public` in an app target is listed as written."], completeFor: { facts: ["swift.struct", "swift.class", "swift.enum", "swift.typealias", "swift.protocol", "swift.actor", "swift.property", "swift.method", "swift.initializer", "swift.enum-case", "swift.function"], affirm: ["parsed-file"] }, status: "implemented",
  },
  {
    id: "swift.index.symbols", name: "Index definitions", purpose: "Definition occurrences from the compiler index: USR, kind, module of every declaration, matched to syntax declarations.",
    layers: ["L1.language"], scope: "ios", target: "node", method: "index", group: "compiler", inputs: { ...NONE, facts: ["index store"] },
    strategy: "index", alternatives: [{ strategy: "LSP", note: "SourceKit-LSP: same data, one request per symbol, 19–57 s, nothing cold (round 1)" }], reliability: "exact",
    complete: "declarations in indexed files", limitations: ["Only files the indexed scheme compiled.", "Needs a successful build (prepare) or an existing DerivedData index."], completeFor: { facts: ["swift.struct", "swift.class", "swift.enum", "swift.typealias", "swift.protocol", "swift.actor", "swift.property", "swift.method", "swift.initializer", "swift.enum-case", "swift.function"], affirm: ["indexed-file"] }, status: "implemented",
  },
  {
    id: "swift.index.relations", name: "Index supertypes and overrides", purpose: "Inheritance, conformance and override relations from the compiler index (type-checked, cross-module, macro conformances included when the build ran the macro).",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "index", group: "compiler", inputs: { facts: ["index store"], labels: [], relationships: ["lang.specializes"] },
    strategy: "index", alternatives: [{ strategy: "AST", note: "syntax supertypes + name resolution (swift.syntax.supertypes)" }], reliability: "exact",
    complete: "supertypes of types defined in indexed files", limitations: ["Conformances added by macros are missing if the macro never ran."], completeFor: { facts: ["lang.inherits", "lang.conforms", "lang.overrides", "lang.implements-requirement"], affirm: ["indexed-file"], deny: ["indexed-file", "outside-inactive-if"] }, status: "implemented",
  },
  {
    id: "swift.index.references", name: "Index references", purpose: "Resolved references, calls, constructions, property reads/writes from the compiler index, attributed to the enclosing declaration.",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "index", group: "compiler", inputs: { facts: ["index store"], labels: [], relationships: ["lang.calls", "lang.instantiates", "lang.references"] },
    strategy: "index", alternatives: [{ strategy: "AST", note: "syntax name resolution: F1 0.73–0.89 vs index (round 2), 51–70% recall on large apps (round 3)" }, { strategy: "index", note: "build-free index: swiftc -c batch with stub modules (recall 0.82 vs 0.68 syntax on Wikipedia; proposed here)" }],
    reliability: "exact", complete: "references between indexed files", limitations: ["Dynamic dispatch through protocols resolves to the protocol requirement, not the implementation."], completeFor: { facts: ["lang.references", "lang.calls", "lang.instantiates", "lang.reads", "lang.writes"], affirm: ["indexed-file"], deny: ["indexed-file", "outside-inactive-if"] }, status: "implemented",
  },
  {
    id: "swift.syntax.supertypes", name: "Syntax supertypes", purpose: "Inheritance / conformance from inheritance clauses of types and extensions, resolved by name (scoped: nested, same module, imported modules, framework table).",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "resolution", group: "syntax", inputs: { ...NONE, facts: ["swift-syntax declarations", "module map"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "swift.index.relations (preferred when present)" }], reliability: "high",
    limitations: ["Class vs protocol for an unknown external name is decided by the framework table, else by position (first item of a class clause is the superclass when it is not a known protocol)."], status: "implemented",
  },
  {
    id: "swift.syntax.references", name: "Syntax references", purpose: "Type references, constructions and calls attributed to the enclosing declaration by the parser, resolved by scoped name lookup. Fallback where the index has nothing; precision-first.",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "resolution", group: "syntax", inputs: { ...NONE, facts: ["swift-syntax references", "symbol table"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "swift.index.references (preferred)" }, { strategy: "LSP", note: "rejected: cost" }], reliability: "medium",
    limitations: ["Member calls through properties and inferred types are unresolved (recall).", "Same-named types in different modules need the import set."], status: "implemented",
  },
  {
    id: "swift.dynamic-references", name: "Dynamic references and unresolved names", purpose: "Mark code that reaches things by runtime names, link literal names to the declarations and resources they name (selectors the runtime performs become calls with dispatch=selector, in Swift and Objective-C), record method swizzling (objc.swizzles), and mark type names the index cannot explain as unresolved instead of guessing them.",
    layers: ["L1.language"], scope: "ios", target: "both", method: "syntax", group: "syntax", inputs: { ...NONE, facts: ["call sites of runtime-name APIs", "index occurrences", "resource contents", "Objective-C runtime sites (lexical)"] },
    strategy: "AST", alternatives: [], reliability: "exact", limitations: ["Names assembled from pieces are reported, never resolved.", "Unresolved names need an index (without one every SDK name would look unresolved)."], status: "implemented",
  },
  {
    id: "swift.concurrency", name: "Concurrency", purpose: "Awaited calls that can suspend (an async callee, or a hop into another declared isolation) with both sides' declared isolation, and code that starts unstructured or detached tasks.",
    layers: ["L1.language"], scope: "ios", target: "both", method: "syntax", group: "syntax", inputs: { facts: ["calls inside await (swift-syntax)", "async declarations, isolation attributes and modifiers", "Task call sites"], labels: [], relationships: ["lang.calls"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "the index does not record await or isolation" }], reliability: "high",
    limitations: ["Isolation inherited through protocols or superclasses, and the build's default actor isolation, are not followed: `crosses` is stated only where both sides declare theirs.", "async let and implicitly awaited calls are not recorded."], status: "implemented",
  },
  {
    id: "swift.rule.conformance", name: "Standard-library conformances", purpose: "Codable, Error, Identifiable, Sendable, NSObject exposure from the transitive supertype closure.",
    layers: ["L1.language"], scope: "ios", target: "node", method: "rule", group: "rules", inputs: { ...NONE, labels: [], relationships: ["lang.specializes"] },
    strategy: "framework-rules", alternatives: [], reliability: "high", limitations: ["Synthesised conformances (e.g. enums without associated values are Hashable) are not labels."], status: "implemented",
  },
  {
    id: "swift.macro.expansion", name: "Macro expansion", purpose: "Materialise what known macros generate (hidden key types, registrars, backing storage, preview / test registration types, added conformances) as generated nodes linked to the annotated declaration.",
    layers: ["L1.language"], scope: "ios", target: "both", method: "rule", group: "syntax", inputs: { ...NONE, facts: ["attached / freestanding macros on declarations", "imports"] },
    strategy: "framework-rules", alternatives: [{ strategy: "index", note: "the compiler index records the expansions' definitions and conformances when the build ran the macros: it confirms (agreed) the table's output" }, { strategy: "AST", note: "running the macro plugins (swift-syntax macro expansion): exact, but executes project-provided code" }],
    reliability: "high", limitations: ["Only macros in the table (src/ios/macros.ts); unknown macros are recorded as swift.macro-expanded on their declaration and nothing is generated.", "Generated names are the readable form; the compiler's mangled names (#Preview, @Test) are matched to index definitions by position."], status: "implemented",
  },
  {
    id: "swift.index.macros", name: "Index macro expansions", purpose: "Discover every macro expansion the compiler recorded, for any macro: definitions whose demangled name says which macro expansion produced them, and implicit members reported on a type's macro attribute line. Confirms the table's predictions in indexed files and denies the ones the compiler never produced.",
    layers: ["L1.language"], scope: "ios", target: "both", method: "index", group: "compiler", inputs: { ...NONE, facts: ["index store (implicit definitions)", "demangled names", "declaration attributes and ranges"] },
    strategy: "index", alternatives: [{ strategy: "framework-rules", note: "the macro expansion table (swift.macro.expansion): works without an index, only for macros it knows" }],
    reliability: "exact", complete: "macro expansions in indexed files", limitations: ["Needs an index; files the indexed scheme did not compile are left to the table.", "Readable member names from an unknown member macro are attributed by attribute line; with several unknown macros on one declaration the attribute order is used."], completeFor: { facts: ["swift.macro-generated", "swift.expands-to", "lang.has-member", "lang.declares"], affirm: ["indexed-file"], deny: ["indexed-file"] }, status: "implemented",
  },
  {
    id: "objc.text.decls", name: "Objective-C reader", purpose: "@interface / @protocol / categories with supertypes and protocol lists from .h/.m/.mm, read lexically; types a framework or library target declares in a Public header are exported (lang.exports).",
    layers: ["L1.language"], scope: "ios", target: "both", method: "text", group: "objc-text", inputs: { ...NONE, facts: ["Objective-C sources"] },
    strategy: "text", alternatives: [{ strategy: "index", note: "clang's index over the same index store (proposed: exact, needs a build)" }, { strategy: "AST", note: "libclang (needs header search paths)" }],
    reliability: "high", limitations: ["No preprocessor: macros that declare classes are missed.", "No method bodies: references come from objc.index.references when an index exists.", "Public headers come from Xcode header attributes and SwiftPM publicHeadersPath; a podspec's public_header_files is not read."], status: "implemented",
  },

  {
    id: "objc.text.references", name: "Objective-C lexical references", purpose: "Project and SDK type names each Objective-C method mentions, and [X alloc] / [X new] constructions, read lexically from .m / .mm and attributed to the method (or the class when the index gives no member nodes).",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "text", group: "objc-text", inputs: { ...NONE, facts: ["Objective-C sources", "symbol table"] },
    strategy: "text", alternatives: [{ strategy: "index", note: "objc.index.references (exact; confirms or denies these in indexed files)" }],
    reliability: "medium", limitations: ["No preprocessor: names in inactive #if branches count.", "Types only: messages are not resolved to methods without the index."], status: "implemented",
  },
  {
    id: "objc.index.references", name: "Objective-C index", purpose: "Objective-C members, message sends, class references, constructions ([X alloc] / [X new]), property reads / writes, supertypes, overrides and protocol implementations from clang's index in the same index store, attributed to the containing method; members a Public header of a framework or library target declares are exported (lang.exports).",
    layers: ["L1.language"], scope: "ios", target: "both", method: "index", group: "compiler", inputs: { facts: ["index store (Objective-C files)"], labels: [], relationships: ["lang.instantiates", "lang.references"] },
    strategy: "index", alternatives: [{ strategy: "text", note: "objc.text.decls and the lexical readers (declarations, navigation, delegates) work without a build" }, { strategy: "AST", note: "libclang (needs header search paths)" }],
    reliability: "exact", complete: "references in indexed Objective-C files", limitations: ["Messages to id or through performSelector: are not resolved to a class.", "C functions and enums declared in the project have no nodes yet."], completeFor: { facts: ["lang.specializes", "lang.depends-on", "lang.declares", "lang.has-member", "objc.function", "objc.enum-case", "objc.method", "objc.property"], affirm: ["indexed-file"], deny: ["indexed-file", "outside-inactive-if"] }, status: "implemented",
  },

  // ======================= L2 =======================
  {
    id: "ios.rule.framework-supertypes", name: "Framework supertypes", purpose: "Label types by the framework types they reach in the transitive supertype closure (table in frameworks.ts: SwiftUI, UIKit, Combine, Core Data, WidgetKit, AppIntents, XCTest, Texture, GRDB, Realm, TCA).",
    layers: ["L2.framework"], scope: "ios", target: "node", method: "rule", group: "rules", inputs: { ...NONE, labels: [], relationships: ["lang.specializes"] },
    strategy: "framework-rules", alternatives: [{ strategy: "LLM", note: "not needed: exact given the closure" }], reliability: "exact",
    complete: "framework labels of types whose supertypes are fully resolved", limitations: ["App-private UI frameworks (Telegram ComponentFlow) need a user table entry."], status: "implemented",
  },
  {
    id: "ios.rule.framework-attributes", name: "Framework attributes", purpose: "Labels from attributes and macros: @Observable, @Model, @Reducer, @DependencyClient, @Suite/@Test, #Preview, property wrappers, @IBOutlet/@IBAction, EnvironmentValues entries.",
    layers: ["L2.framework"], scope: "ios", target: "node", method: "syntax", group: "syntax", inputs: { ...NONE, facts: ["attributes", "macros"] },
    strategy: "AST", alternatives: [], reliability: "exact", limitations: ["A project wrapper with the same name as a SwiftUI wrapper is assumed to be SwiftUI's when SwiftUI is imported."], status: "implemented",
  },
  {
    id: "ios.rule.framework-members", name: "Framework members", purpose: "Members whose meaning the SDK defines: SwiftUI body and view builders, UIKit lifecycle overrides, app / scene delegate lifecycle methods.",
    layers: ["L2.framework"], scope: "ios", target: "node", method: "rule", group: "syntax", inputs: { ...NONE, facts: ["member names, modifiers, attributes, types"], labels: ["ios.swiftui.view", "ios.swiftui.app", "ios.swiftui.scene", "ios.swiftui.view-modifier", "ios.uikit.view-controller", "ios.uikit.view", "ios.uikit.app-delegate", "ios.uikit.scene-delegate"] },
    strategy: "AST", alternatives: [], reliability: "exact", limitations: ["Members of extensions on SDK types have no project owner and are not labelled."], status: "implemented",
  },
  {
    id: "ios.ib.storyboard", name: "Interface Builder", purpose: "Storyboard / xib scenes with custom classes, initial scene, segues (show, present, popover, detail, embed, relationship), outlets.",
    layers: ["L2.framework"], scope: "ios", target: "both", method: "ib-xml", group: "ib", inputs: { ...NONE, facts: ["storyboard / xib XML"] },
    strategy: "framework-rules", alternatives: [], reliability: "exact", complete: "segues declared in storyboards", limitations: ["performSegue(withIdentifier:) call sites are not linked to segues yet."], status: "implemented",
  },
  {
    id: "ios.swiftui.composition", name: "SwiftUI composition", purpose: "Body children, view-builder children, tabs, navigation-stack roots, scene roots, from the parser's view-builder sites resolved to view types.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["view-builder sites"], labels: ["ios.swiftui.app", "ios.swiftui.layout", "ios.swiftui.preview", "ios.swiftui.preview-provider", "ios.swiftui.scene", "ios.swiftui.style", "ios.swiftui.toolbar-content", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.uikit.view-controller", "ios.widgetkit.widget"], relationships: ["ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.route-push", "ios.uikit.present", "ios.uikit.push"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "index constructor references give the target type exactly (joined by position)" }], reliability: "high",
    limitations: ["Views passed in as generic content or closures are not followed to their call sites."], status: "implemented",
  },
  {
    id: "ios.swiftui.navigation", name: "SwiftUI navigation", purpose: "NavigationLink, navigationDestination, sheet, fullScreenCover, popover and a NavigationStack's destination closure: the view constructed in the destination part of each call; NavigationLink(value:) paired with the navigationDestination(for:) registered for the value's type; TCA NavigationLink(state:) to the view that runs that feature's store.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["navigation sites"], labels: ["ios.swiftui.app", "ios.swiftui.scene", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.swiftui.toolbar-content", "ios.swiftui.style", "ios.swiftui.layout", "ios.widgetkit.widget", "ios.uikit.view-controller"], relationships: ["ios.tca.store-of"] },
    strategy: "AST", alternatives: [{ strategy: "hybrid", note: "route enums: follow the `view` / `destination` builder of the route type" }], reliability: "high",
    limitations: ["Destinations built by a router function in another type are reached through the route type, not directly.", "Route values set or pushed in code (`router.sheet = .x`, `router.navigate(to: .x)`, `path.append(.x)`) are matched to the `case .x:` branch of the registration for their declared type; values whose type cannot be read (an untyped `NavigationPath`, a value passed through a variable) get no edge."], status: "implemented",
  },
  {
    id: "ios.swiftui.state", name: "SwiftUI state and environment", purpose: "Ownership and observation of state holders through property wrappers; environment provision and consumption.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["wrapped properties", "modifier sites"], labels: ["ios.combine.observable-object", "ios.observation.observable", "ios.swiftui.view"], relationships: [] },
    strategy: "AST", alternatives: [], reliability: "high", limitations: ["@Environment(\\.keyPath) values are not linked to their EnvironmentKey type."], status: "implemented",
  },
  {
    id: "ios.uikit.composition", name: "UIKit composition", purpose: "addSubview / addChild / cell registration / hosting root views / representable wrapping / view-model holding.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["call sites", "stored properties"], labels: ["ios.swiftui.view", "ios.uikit.view", "ios.uikit.view-controller"], relationships: ["lang.conforms"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "constructor references by position" }], reliability: "high", limitations: ["Views created in one function and added in another are linked only through a stored property."], status: "implemented",
  },
  {
    id: "ios.delegate.wiring", name: "Delegate wiring", purpose: "Delegate / data-source assignments (`tableView.delegate = self`, Objective-C `self.x.delegate = self` and `setDelegate:`): the assigned object's type calls back the delegate; delegate properties typed by a protocol.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["assignment sites", "local bindings", "stored properties", "Objective-C delegate assignments", "index occurrences"], labels: ["ios.uikit.view-controller"], relationships: ["lang.inherits"] },
    strategy: "hybrid", alternatives: [], reliability: "high",
    limitations: ["Without index data the receiver's type must be named by a local, parameter, property or a known inherited UIKit property (Objective-C: a property, instance variable or local declaration); the index names it from the property occurrence at the assignment (its receiver, else the class declaring the property). A type made its own delegate is wired to the class declaring the property."], status: "implemented",
  },
  {
    id: "ios.io.facilities", name: "I/O facilities", purpose: "The networking, database, key-value, keychain and file APIs a type references directly (from the index's references to SDK and package types), with read / write from the calls it makes; @AppStorage, @FetchRequest and @Query properties.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "index", group: "compiler", inputs: { facts: ["index references to external types", "call references", "property wrappers"], labels: [], relationships: ["lang.references", "lang.calls", "lang.instantiates", "lang.has-type"] },
    strategy: "index", alternatives: [{ strategy: "AST", note: "names of the API types in the source" }], reliability: "high",
    limitations: ["Objective-C code is not indexed: its I/O is not linked.", "Read / write is from the method names the type calls, not per call site."], status: "implemented",
  },
  {
    id: "ios.model.navigation", name: "Model navigation votes", purpose: "Where a navigation call (push, present, show, sheet, cover, popover, NavigationLink, navigationDestination) the rules left unresolved goes: a language model (Apex, thinking off) reads the enclosing code and picks the target from a closed list of candidate screens the graph offers (screens of the required kind the enclosing type names), 3 blind votes, asked offline by `portage-graph votes --navigation` and cached in .portage/model-nav-votes.json. The build reads only the cache: a unanimous answer on an unchanged excerpt is an edge, nothing else.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "model", group: "llm", inputs: { facts: [".portage/model-nav-votes.json", "source excerpt"], labels: ["ios.swiftui.view", "ios.uikit.view-controller"], relationships: [] },
    strategy: "LLM", alternatives: [{ strategy: "human", note: "an engineer's decision (.portage/decisions.json) records an edge the votes leave open" }], reliability: "medium",
    limitations: ["Only call sites with at least one candidate are asked: a target the enclosing type never names (a parameter, a factory elsewhere) stays unresolved.", "Test, preview and vendored code is not asked.", "Back calls are not asked: the back classifier, which runs after this one, derives them from the forward edges (including these).", "Votes are one correlation group, however many samples.", "Containers (navigation, tab, split, hosting controllers) and the bare UIViewController are never candidates: the screen shown is the root, and when the root is not named the answer is unknown.", "NavigationLink value forms (`value:`, a route value first) are not asked: their closure is the label, the destination is decided by navigationDestination."], status: "implemented",
  },
  {
    id: "ios.navigation.back", name: "Back navigation", purpose: "Where a screen returns the user: storyboard unwind segues to the controller declaring the unwind action; dismiss(animated:) / popViewController / popToRootViewController (Swift and Objective-C) and SwiftUI's dismiss action to the screens the graph knows show the screen.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "rule", group: "rules", inputs: { facts: ["call sites", "storyboard unwind segues", "Objective-C navigation sites", "source text (switch cases)"], labels: ["ios.swiftui.view", "ios.uikit.view-controller", "ios.swiftui.preview-provider", "ios.arch.screen", "ios.arch.container.navigation-stack", "ios.arch.container.tabs", "ios.arch.container.split", "ios.arch.container.pager"], relationships: ["app.navigates-to", "ios.ib.custom-class", "ios.swiftui.body-child", "ios.swiftui.stack-root", "lang.conforms", "ios.uikit.add-subview", "ios.uikit.add-child", "ios.uikit.registers-cell"] },
    strategy: "hybrid", alternatives: [], reliability: "medium",
    limitations: ["The return target of dismiss / pop is whoever showed the screen at run time: only presenters the graph knows are listed, so a screen shown only from an unresolved site gets no edge. A screen dismissing another controller (`picker.dismiss(animated:)`) returns to itself only when the graph knows it showed that controller."], status: "implemented",
  },
  {
    id: "ios.uikit.navigation", name: "UIKit navigation", purpose: "push / present / showDetail / root assignment, with the target resolved from the argument (construction, local variable, factory call, stored property, inline navigation controller root); performSegue(withIdentifier:) resolved through the storyboard segue of the calling class's scene; functions that show a controller they are handed resolved at each caller; controllers built from a metatype chosen from data.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["call sites", "local bindings", "storyboard segues"], labels: ["ios.swiftui.view", "ios.uikit.view-controller"], relationships: ["lang.calls"] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "the index's type of the argument expression is not stored; a constructor occurrence by position is" }], reliability: "high",
    limitations: ["A controller passed through parameters is resolved at the wrapper's callers (three levels); through stored closures it is not."], status: "implemented",
  },
  {
    id: "ios.ui.events", name: "UI event handlers", purpose: "Which method handles a UI element's events: target-action (addTarget / target:action: initializers / #selector), SwiftUI Button(action: method), @IBAction methods.",
    layers: ["L2.framework"], scope: "ios", target: "both", method: "syntax", group: "syntax", inputs: { facts: ["call sites", "declarations"], labels: ["ios.uikit.view-controller", "ios.uikit.view", "ios.swiftui.view"], relationships: [] },
    strategy: "AST", alternatives: [{ strategy: "index", note: "the index records the selector's method reference at the #selector site" }], reliability: "high",
    limitations: ["Closure handlers (UIAction, Button { … }) run code inline: their calls are the behavior, not a handler edge.", "Storyboard / xib actions start at the control that sends them (the outlet property holding it, or the control element); an @IBAction whose wiring is not found is attributed to its owner, and an action sent to the First Responder has no static receiver."], status: "implemented",
  },
  {
    id: "ios.notifications", name: "Notifications and key-value observing", purpose: "Key-value observing of a property by key path (Swift and Objective-C), and NotificationCenter events in Swift and Objective-C: who posts and who observes each notification name (its raw name, through constants, locals and properties; an Objective-C NSString constant means its value in both languages); a name known only at run time is marked as a dynamic reference.",
    layers: ["L1.language", "L2.framework"], scope: "ios", target: "both", method: "syntax", group: "syntax", inputs: { facts: ["call sites", "Objective-C runtime sites (lexical)", "Objective-C NSString constants"], labels: [], relationships: [] },
    strategy: "AST", alternatives: [], reliability: "medium",
    limitations: ["A name computed at run time or passed in as a parameter is unknown and recorded as such (swift:DynamicReference).", "Notifications posted by the system (UIApplication.didBecomeActiveNotification) have no poster in the workspace."], status: "implemented",
  },
  {
    id: "ios.di.injection", name: "Injection", purpose: "Initializer injection of project types; TCA @Dependency.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { ...NONE, facts: ["initializer parameters", "stored properties"] },
    strategy: "AST", alternatives: [], reliability: "high", limitations: ["Third-party DI containers (Swinject, Factory, Resolver) registrations are not read."], status: "implemented",
  },
  {
    id: "ios.tca.rules", name: "TCA composition", purpose: "Reducer composition (Scope / ifLet / forEach) and views holding a Store of a reducer.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["call sites", "stored properties"], labels: ["ios.swiftui.view", "ios.tca.reducer"], relationships: [] },
    strategy: "AST", alternatives: [], reliability: "medium", limitations: ["Child reducers referenced by key path only (Scope(state: \\.child)) are resolved through the state's property type."], status: "implemented",
  },
  {
    id: "ios.deeplink.rules", name: "Deep links", purpose: "onOpenURL / onContinueUserActivity and open-URL delegate methods.",
    layers: ["L2.framework"], scope: "ios", target: "edge", method: "syntax", group: "syntax", inputs: { facts: ["modifier sites", "method names"], labels: ["ios.uikit.app-delegate", "ios.uikit.scene-delegate"], relationships: [] },
    strategy: "AST", alternatives: [], reliability: "high", limitations: ["The URL → screen mapping inside the handler is not followed."], status: "implemented",
  },

  // ======================= L3 =======================
  {
    id: "ios.arch.screens", name: "Screens", purpose: "Which UI types are screens, and by which route; embedded controllers.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure",
    inputs: { ...NONE, labels: ["ios.arch.container.navigation-stack", "ios.arch.container.pager", "ios.arch.container.split", "ios.arch.container.tabs", "ios.arch.screen", "ios.ib.scene", "ios.swiftui.app", "ios.swiftui.preview-provider", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller"], relationships: ["app.hosts", "app.navigates-to", "app.renders", "build.principal-class", "ios.ib.custom-class", "lang.inherits", "lang.instantiates"] },
    strategy: "graph-structure", alternatives: [{ strategy: "LLM", note: "role votes on open cases (Apex, 3 votes, unanimous 0.9) — cached answers as a second correlation group" }, { strategy: "heuristic", note: "names (*Screen, *ViewController): weak prior only" }],
    reliability: "high", limitations: ["Screens reached only through runtime-chosen factories or string-keyed instantiation are missed."], status: "implemented",
  },
  {
    id: "ios.arch.containers", name: "Navigation containers", purpose: "Stack / tab / split / pager containers from supertypes and body roots.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "rule", group: "structure", inputs: { facts: ["body roots"], labels: ["ios.ib.scene", "ios.swiftui.view", "ios.uikit.view-controller.navigation", "ios.uikit.view-controller.page", "ios.uikit.view-controller.split", "ios.uikit.view-controller.tab-bar"], relationships: ["ios.swiftui.full-screen-cover", "ios.swiftui.navigation-destination", "ios.swiftui.navigation-link", "ios.swiftui.popover", "ios.swiftui.route-push", "ios.swiftui.sheet", "ios.swiftui.stack-root", "ios.swiftui.tab", "ios.uikit.present", "ios.uikit.push"] },
    strategy: "framework-rules", alternatives: [], reliability: "high", limitations: [], status: "implemented",
  },
  {
    id: "ios.arch.state-holders", name: "State holders", purpose: "View models (owned or observed by UI), environment-shared stores, TCA features.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure",
    inputs: { ...NONE, labels: ["ios.combine.observable-object", "ios.observation.observable", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.tca.reducer", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller"], relationships: ["app.injects", "app.observes-state", "app.owns-state", "app.provides", "lang.conforms"] },
    strategy: "graph-structure", alternatives: [{ strategy: "heuristic", note: "*ViewModel / *Store names" }], reliability: "high", limitations: ["A view model created by a parent and passed as a plain stored property is seen only through the parent's construction site."], status: "implemented",
  },
  {
    id: "ios.arch.coordinators", name: "Coordinators and routers", purpose: "Non-UI types that perform navigation; route value types; observable routers.",
    layers: ["L3.architecture"], scope: "ios", target: "both", method: "structure", group: "structure", inputs: { facts: ["stored properties"], labels: ["ios.combine.observable-object", "ios.observation.observable", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller"], relationships: ["ios.swiftui.navigation-destination", "ios.swiftui.registers-route", "ios.uikit.present", "ios.uikit.push", "ios.uikit.root", "ios.uikit.show-detail"] },
    strategy: "graph-structure", alternatives: [{ strategy: "heuristic", note: "name *Coordinator / *Router only: precision about 0.5" }], reliability: "medium",
    limitations: ["A coordinator that only delegates to child coordinators, with no push of its own, is seen only by name."], status: "implemented",
  },
  {
    id: "ios.arch.dependencies", name: "Dependencies between roles", purpose: "Read the source graph's calls and references at type level (members roll up to their type) and keep those between two project types that both carry a platform role, as ios.arch.calls / ios.arch.uses, so the unified graph gets them through the platform layer.",
    layers: ["L3.architecture"], scope: "ios", target: "edge", method: "derived", group: "structure", inputs: { ...NONE, labels: [], relationships: ["ios.arch.coordinator-starts", "ios.arch.navigates-via-call", "ios.ib.action", "ios.ib.custom-class", "ios.ib.embed", "ios.ib.outlet", "ios.ib.segue", "ios.ib.unwind", "ios.init-injection", "ios.io.database", "ios.io.file", "ios.io.key-value", "ios.io.keychain", "ios.io.network", "ios.manifest.root", "ios.kvo.observes", "ios.notification.observes", "ios.notification.posts", "ios.swiftui.body-child", "ios.swiftui.button-action", "ios.swiftui.dismiss", "ios.swiftui.environment-type", "ios.swiftui.full-screen-cover", "ios.swiftui.hosts-root-view", "ios.swiftui.navigation-destination", "ios.swiftui.navigation-link", "ios.swiftui.observes-object", "ios.swiftui.on-open-url", "ios.swiftui.owns-state-object", "ios.swiftui.popover", "ios.swiftui.provides-environment", "ios.swiftui.reads-environment-object", "ios.swiftui.registers-route", "ios.swiftui.route-push", "ios.swiftui.scene-root", "ios.swiftui.sheet", "ios.swiftui.stack-root", "ios.swiftui.state-observable", "ios.swiftui.tab", "ios.swiftui.wraps-uikit", "ios.tca.dependency", "ios.tca.scope", "ios.tca.store-of", "ios.uikit.add-child", "ios.uikit.add-subview", "ios.uikit.declares-delegate", "ios.uikit.delegate-wired", "ios.uikit.dismiss", "ios.uikit.holds-view-model", "ios.uikit.open-url-delegate", "ios.uikit.present", "ios.uikit.present-dialog", "ios.uikit.push", "ios.uikit.registers-cell", "ios.uikit.root", "ios.uikit.show-detail", "ios.uikit.target-action", "ios.uses-entitlement", "lang.calls", "lang.instantiates", "lang.reads", "lang.references", "lang.specializes", "lang.writes"] },
    basis: "fact", strategy: "graph-structure", alternatives: [], reliability: "high",
    limitations: ["Only as complete as the source graph's resolved references (index or syntax resolution)."], status: "implemented",
  },
  {
    id: "ios.arch.reach", name: "Reach", purpose: "Types referenced only from test code, and types nothing in the workspace, Interface Builder or the manifest references and no framework entry explains (the iOS reading of source dependencies).",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure", inputs: { ...NONE, labels: ["ios.appintents.entity", "ios.appintents.intent", "ios.appintents.shortcuts-provider", "ios.coredata.managed-object", "ios.extension.principal", "ios.swift-testing.suite", "ios.swiftui.app", "ios.swiftui.environment-key", "ios.swiftui.preference-key", "ios.swiftui.preview-provider", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.widgetkit.widget", "ios.widgetkit.widget-bundle", "ios.xctest.case", "swift.dynamic-reference", "swift.main-entry", "swift.objc-exposed"], relationships: ["app.depends-on", "build.principal-class", "ios.ib.custom-class", "lang.depends-on"] },
    strategy: "graph-structure", alternatives: [], reliability: "medium",
    limitations: ["Reflection, selectors and string-keyed instantiation reach code statically invisible."], status: "implemented",
  },
  {
    id: "ios.arch.errors", name: "Error models", purpose: "Types conforming to Error that are not UI, not services and not test code.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "rule", group: "structure", inputs: { ...NONE, labels: ["swift.error", "ios.arch.service", "ios.swiftui.view", "ios.uikit.view-controller"] },
    strategy: "framework-rules", alternatives: [], reliability: "high", limitations: [], status: "implemented",
  },
  {
    id: "ios.arch.flow", name: "Navigation through calls", purpose: "Derive app.navigates-to from a UI type to the screen that a function it calls pushes / presents (one or two call hops, through coordinators and helpers).",
    layers: ["L3.architecture"], scope: "ios", target: "edge", method: "derived", group: "structure", inputs: { ...NONE, labels: ["ios.arch.coordinator", "ios.arch.router", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller"], relationships: ["ios.swiftui.full-screen-cover", "ios.swiftui.navigation-destination", "ios.swiftui.navigation-link", "ios.swiftui.popover", "ios.swiftui.route-push", "ios.swiftui.sheet", "ios.uikit.present", "ios.uikit.push", "ios.uikit.root", "ios.uikit.show-detail", "lang.calls"] },
    strategy: "graph-structure", alternatives: [], reliability: "medium",
    limitations: ["Needs resolved calls (index); with syntax only, calls are matched by name and argument labels."], status: "implemented",
  },
  {
    id: "ios.arch.data", name: "Data roles", purpose: "API clients, databases, key-value and file stores (by the APIs they call), repositories (wrap a data source), data models (Codable / persistence / error types used across boundaries).",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure",
    inputs: { facts: ["references to Apple / third-party data APIs"], labels: ["ios.arch.coordinator", "ios.arch.di.container", "ios.arch.environment-state", "ios.arch.router", "ios.arch.tca.feature", "ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.coredata.managed-object", "ios.swiftdata.model", "ios.swiftui.app", "ios.swiftui.preview-provider", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.uikit.view", "ios.uikit.view-controller", "swift.codable", "swift.error"], relationships: ["ios.init-injection", "lang.calls", "lang.conforms", "lang.instantiates", "lang.references"] },
    strategy: "graph-structure", alternatives: [{ strategy: "LLM", note: "data-model boundary judgments" }], reliability: "medium", limitations: ["Data-model recall is low against model-made labels (0.33–0.43 in v0.3); definitions differ on UI-state structs."], status: "implemented",
  },
  {
    id: "ios.arch.services", name: "Behaviour services", purpose: "A class or actor with no other role that has methods, uses two or more project types and is used by others.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure", inputs: { ...NONE, labels: ["ios.arch.service", "ios.combine.observable-object", "ios.coredata.managed-object", "ios.framework.delegate", "ios.observation.observable", "ios.swiftdata.model", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.data-source", "ios.uikit.view", "ios.uikit.view-controller", "swift.codable"], relationships: ["lang.calls", "lang.conforms", "lang.inherits", "lang.instantiates", "lang.references"] },
    strategy: "graph-structure", alternatives: [{ strategy: "heuristic", note: "Service/Manager/Client names" }], reliability: "medium",
    limitations: ["Precision ~0.8 on a random sample in v0.3; generated code and value transformers excluded."], status: "implemented",
  },
  {
    id: "ios.arch.di", name: "DI containers", purpose: "Types that hold many service-typed properties and are passed to many others.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "structure", group: "structure", inputs: { ...NONE, labels: ["ios.arch.coordinator", "ios.arch.environment-state", "ios.arch.router", "ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller", "swift.codable"], relationships: ["ios.init-injection", "lang.references"] },
    strategy: "graph-structure", alternatives: [], reliability: "medium", limitations: [], status: "implemented",
  },
  {
    id: "ios.arch.tests", name: "Tests and mocks", purpose: "Test code and test doubles.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "rule", group: "manifest", inputs: { ...NONE, labels: ["fs.test-source", "ios.swift-testing.suite", "ios.xctest.case"], relationships: ["lang.specializes"] },
    strategy: "framework-rules", alternatives: [], reliability: "high", limitations: [], status: "implemented",
  },
  {
    id: "ios.naming.roles", name: "Naming priors", purpose: "Weak role priors from type names (…Service, …Repository, …Interactor, …Container). Never decisive alone against structure.",
    layers: ["L3.architecture"], scope: "ios", target: "node", method: "naming", group: "naming", inputs: { facts: ["type names"], labels: ["ios.arch.test", "ios.extension.principal", "ios.swiftui.app", "ios.swiftui.view", "ios.swiftui.view-modifier", "ios.texture.node", "ios.uikit.view", "ios.uikit.view-controller"], relationships: [] },
    strategy: "heuristic", alternatives: [], reliability: "low", limitations: ["Folder conventions were measured at 0.73 accuracy and lowered overall accuracy (discovery 3); names only fire where no structural rule did."], status: "implemented",
  },

  // ======================= L4 =======================
  {
    id: "unify.labels", name: "Label unification", purpose: "Derive unified node labels from trusted platform findings using the unification rules; keep provenance.",
    layers: ["L4.application"], scope: "unified", target: "node", method: "derived", group: "derived", inputs: { ...NONE, labels: ["ios.arch.screen", "ios.swiftui.preview", "swift.main-entry"], relationships: ["app.hosts", "app.navigates-to", "ios.swiftui.body-child", "ios.uikit.add-child", "ios.uikit.add-subview", "ios.uikit.registers-cell"] }, // plus every unification rule's source labels (declaredReads)
    strategy: "framework-rules", alternatives: [], reliability: "high", limitations: ["Unified confidence never exceeds the platform finding's."], status: "implemented",
  },
  {
    id: "unify.reach", name: "Reach", purpose: "Entry points, root views, navigation destinations, deep-link handlers, test-only and unreachable code.",
    layers: ["L4.application"], scope: "unified", target: "node", method: "structure", group: "derived", inputs: { ...NONE, labels: ["ios.uikit.app-delegate", "ios.uikit.scene-delegate"], relationships: ["app.depends-on", "app.handles-deeplink"] },
    strategy: "graph-structure", alternatives: [], reliability: "high", limitations: ["Reflection, selectors and string keys reach code invisibly: unreachable is a hint."], status: "implemented",
  },
  {
    id: "unify.relationships", name: "Relationship subsumption", purpose: "Unified relationship types are the ancestors of platform types; queries match refinements, and materialised edges carry normalised attributes.",
    layers: ["L4.application"], scope: "unified", target: "edge", method: "derived", group: "derived", inputs: NONE,
    strategy: "framework-rules", alternatives: [], reliability: "exact", limitations: [], status: "implemented",
  },

  {
    id: "model.roles", name: "Model role votes", purpose: "A language model (Apex, thinking off) names the role of project types the rules left without one, and confirms role findings in the review queue: 3 blind votes per type on its source and compiler facts, asked offline by `portage-graph votes` and cached in .portage/model-votes.json. The build reads only the cache: unanimous votes on an unchanged excerpt are emitted, nothing else.",
    layers: ["L4.application"], scope: "unified", target: "node", method: "model", group: "llm", inputs: { facts: [".portage/model-votes.json", "source excerpt"], labels: ["app.screen", "app.component", "app.navigator", "app.dialog", "app.navigation.coordinator", "app.route", "app.state.holder", "app.service", "app.data.model", "app.di.container"], relationships: [] },
    strategy: "LLM", alternatives: [{ strategy: "human", note: "an engineer's decision (.portage/decisions.json) settles a role the votes leave open" }], reliability: "medium",
    limitations: ["Votes are one correlation group, however many samples.", "Only unanimous votes are emitted; a type that already has a role is only confirmed, never given another.", "A changed declaration's votes are stale until `portage-graph votes` asks again.", "Measured on three apps (PG-094): 91% of added roles right (73/80, two judges); research: unanimous right 91–95%, majority 39–51%."], status: "implemented",
  },
  {
    id: "model.domain", name: "Domain classifications", purpose: "Apply domain classifications an agent (a language model) or an engineer recorded in .portage/domains.json: node, feature name, confidence, who.",
    layers: ["L4.application"], scope: "unified", target: "node", method: "model", group: "llm", inputs: { ...NONE, facts: [".portage/domains.json"] },
    strategy: "LLM", alternatives: [{ strategy: "human", note: "an engineer can record the same file" }], reliability: "medium", limitations: ["Only what has been classified; the build never calls a model."], status: "implemented",
  },
  {
    id: "human.assert", name: "Engineer assertions", purpose: "An engineer asserts or denies a label or relationship; settles disputes.",
    layers: ["L0.filesystem", "L1.language", "L2.framework", "L3.architecture", "L4.application"], scope: "unified", target: "both", method: "human", group: "human", inputs: NONE,
    strategy: "human", alternatives: [], reliability: "exact", limitations: ["Goes stale when the code changes; stale assertions are flagged, not applied."], status: "implemented",
  },
  // ======================= proposed =======================
  {
    id: "swift.buildfree.index", name: "Build-free index", purpose: "Compile all app files as one module with swiftc -c (errors tolerated, stub modules for non-SDK imports) to get an index without building the project.",
    layers: ["L1.language"], scope: "ios", target: "edge", method: "index", group: "compiler", inputs: { ...NONE, facts: ["Swift sources", "SDK"] },
    strategy: "index", alternatives: [], reliability: "high", limitations: ["Same-named types in different modules collide.", "Measured in v0.3 to improve edges (recall 0.68 → 0.82) but not roles."], status: "proposed",
  },
  {
    id: "objc.index", name: "Clang index", purpose: "Objective-C declarations and references from the same index store.",
    layers: ["L1.language"], scope: "ios", target: "both", method: "index", group: "compiler", inputs: { ...NONE, facts: ["index store"] }, strategy: "index", alternatives: [], reliability: "exact", limitations: ["Needs a build."], status: "proposed",
  },
  {
    id: "ios.runtime.trace", name: "Runtime traces", purpose: "Observed navigation and calls from UI tests or instrumentation, to confirm or deny static edges.",
    layers: ["L4.application"], scope: "ios", target: "edge", method: "structure", group: "runtime", inputs: NONE, basis: "fact", strategy: "hybrid", alternatives: [], reliability: "high", limitations: ["Coverage only of exercised paths."], status: "proposed",
  },
];
