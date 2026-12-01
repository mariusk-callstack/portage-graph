// Relationship types. Every edge in the graph has one of these types. Refinements (`parent`) express the same
// relationship at a more specific level: `ios.uikit.push` IS-A `app.navigates-to`. A refinement is declared only when
// the platform relationship entails the unified one in every case; otherwise the platform type stays without a unified
// parent and says why (`noUnifiedEquivalent`). Edges are semantic; the sites that evidence them are claim evidence.
import type { ArtifactKind, Endpoint, RelationshipType } from "./types.js";

const K = (...kinds: ArtifactKind[]): Endpoint => ({ kinds });
const KL = (kinds: ArtifactKind[], ...expectLabels: string[]): Endpoint => ({ kinds, expectLabels });
const DECL: ArtifactKind[] = ["type", "function", "property"];
const CODE: ArtifactKind[] = ["type", "function", "property", "file"];
const UI_SRC: ArtifactKind[] = ["type", "function", "property", "file"]; // a body, a builder func, a #Preview file
/** Any artifact that can have a counterpart elsewhere; `external` is how a node of another workspace appears (xw:). */
const ARTIFACT: ArtifactKind[] = ["project", "target", "module", "directory", "file", "type", "function", "property", "enum-case", "resource", "external"];
type R = Omit<RelationshipType, "layer" | "scope"> & Partial<Pick<RelationshipType, "scope">>;
const l0 = (r: R): RelationshipType => ({ layer: "L0.filesystem", scope: "ios", ...r });
const l1 = (r: R): RelationshipType => ({ layer: "L1.language", scope: "ios", ...r });
const l2 = (r: R): RelationshipType => ({ layer: "L2.framework", scope: "ios", ...r });
const l3 = (r: R): RelationshipType => ({ layer: "L3.architecture", scope: "ios", ...r });
const l4 = (r: R): RelationshipType => ({ layer: "L4.application", scope: "unified", ...r });

export const RELATIONSHIPS: RelationshipType[] = [
  // =========================== L4 unified (roots) ===========================
  l4({
    id: "app.depends-on", transitive: true, family: "architecture", name: "depends on",
    definition: "A needs B to build or run. The most general application-level dependency: every platform and unified dependency refines it, at its own level (target → target, type → type). Core source relationships (lang.*, build.*) do not: they form the source graph's own tree under lang.depends-on, and reach the unified graph only through a platform reading of them (source feeds platform feeds unified). A query for every dependency asks both roots.",
    source: K("target", "module", "file", "type", "function", "property", "resource"), target: K("target", "module", "file", "type", "function", "property", "enum-case", "resource", "external"),
    classifiers: ["unify.relationships"], examples: [],
    notes: "DEPENDS_ON exists at several abstraction levels; the endpoints' kinds say which. Query by parent to get all.",
  }),
  l4({
    id: "app.extends", family: "type-system", name: "specializes",
    definition: "A is a specialization of B: subclassing or protocol conformance. A type-system dependency.",
    parent: "app.depends-on", source: K("type"), target: K("type", "external"), classifiers: ["unify.relationships"], examples: [],
    notes: "Extending a type with a Swift extension is NOT specialization: `swift.extends-type` has no unified parent.",
  }),
  l4({
    id: "app.calls", family: "behavior", runtime: true, name: "calls", definition: "Code in A invokes behaviour defined by B.", parent: "app.depends-on",
    source: K(...CODE), target: K("function", "type", "external"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.renders", family: "ui", runtime: true, name: "renders",
    definition: "A's user interface includes B's user interface (composition, embedding, hosting across UI toolkits).",
    parent: "app.depends-on", source: KL(UI_SRC, "app.ui"), target: KL(["type", "function", "file", "external", "resource"], "app.ui"),
    attrs: { bridge: "uikit→swiftui or swiftui→uikit", via: "body | builder | subview | child | cell | root-view" },
    classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.navigates-to", family: "navigation", runtime: true, identity: ["presentation"], name: "navigates to",
    definition: "Using A can take the user to screen B. The presentation attribute says how (push, modal, sheet, full-screen, popover, segue, replace).",
    parent: "app.depends-on", source: KL(["type", "function", "property", "file", "resource"], "app.ui", "app.navigation.coordinator"), target: KL(["type", "function", "file", "resource", "external"], "app.screen"),
    attrs: { presentation: "push | modal | sheet | full-screen | popover | detail | replace | segue | link", via: "flow (through calls) | parameter of F (a function that shows the controller it is handed) | metatype (a controller class chosen from data) | route value", presenter: "parameter: the code presents on a controller it was handed, on its caller's behalf", recursive: "true: the screen shows a new instance of itself (drill-down)" },
    classifiers: ["unify.relationships"], examples: [],
    notes: "A dialog presented by a screen is not navigation: it is `ios.uikit.present` to a dialog and unifies to app.presents-dialog.",
  }),
  l4({
    id: "app.presents-dialog", family: "navigation", runtime: true, name: "presents dialog", definition: "A shows transient dialog B (alert, confirmation, action sheet) over itself.",
    parent: "app.depends-on", source: K(...UI_SRC), target: KL(["type", "external"], "app.dialog"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.receives-callbacks", family: "behavior", runtime: true, name: "receives callbacks",
    definition: "A is called back by B at run time through a protocol: A was made B's delegate, data source or similar (`b.delegate = a`). Like a subscription, B does not name A concretely.",
    parent: "app.depends-on", source: K("type"), target: K("type", "external"),
    attrs: { property: "the delegate property (delegate, dataSource, …)", setter: "the type whose code wires it, when not A itself" },
    classifiers: ["unify.relationships"], examples: [],
    notes: "A hidden runtime dependency: closures that follow calls miss it because B reaches A through a protocol.",
  }),
  l4({
    id: "app.performs-io", family: "behavior", runtime: true, name: "performs I/O",
    definition: "Code in A uses an I/O facility B: the network, a database, a key-value store, the keychain or the file system.",
    parent: "app.depends-on", source: K("type", "function", "file"), target: K("external", "type"),
    attrs: { facility: "network | database | key-value | keychain | file", access: "read | write | read-write (from the calls made)" },
    classifiers: ["unify.relationships"], examples: [],
    notes: "Marks the I/O boundaries of a closure: a type with this edge talks to the outside world (or to disk) directly.",
  }),
  l4({
    id: "app.navigates-back", family: "navigation", runtime: true, name: "navigates back to",
    definition: "Using A can return the user to screen B: A dismisses or pops itself (B is a screen that shows A) or performs an unwind segue to B.",
    parent: "app.depends-on", source: KL(["type", "function", "property", "file", "resource"], "app.ui"), target: KL(["type", "resource", "external"], "app.screen"),
    attrs: { how: "dismiss | pop | pop-to-root | unwind", via: "presenters: B is known to show A" },
    classifiers: ["unify.relationships"], examples: [],
    notes: "Where A goes back to is decided at run time by who showed it; B lists the screens the graph knows show A (conditional when there are several).",
  }),
  l4({
    id: "app.hosts", family: "navigation", runtime: true, name: "hosts", definition: "Container or scene A holds screen B as a root, tab or column.",
    parent: "app.depends-on", source: KL(["type", "function", "property", "target", "file", "resource"], "app.navigator", "app.entry"), target: KL(["type", "external", "resource"], "app.screen", "app.navigator"),
    attrs: { slot: "root | tab | column | scene-root" }, classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.owns-state", family: "architecture", name: "owns state", definition: "A creates and owns the lifetime of state holder B.",
    parent: "app.depends-on", source: KL(["type", "property"], "app.ui"), target: KL(["type"], "app.state.holder"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.observes-state", family: "architecture", name: "observes state", definition: "A reads state holder B and updates when it changes; B's lifetime is owned elsewhere.",
    parent: "app.depends-on", source: KL(["type", "property"], "app.ui"), target: KL(["type"], "app.state.holder"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.injects", family: "architecture", name: "receives injected", definition: "A receives an instance of B from outside (environment, initializer parameter, DI container) instead of creating it.",
    parent: "app.depends-on", source: K("type", "property"), target: K("type", "external"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.provides", family: "architecture", runtime: true, name: "provides", definition: "A makes an instance of B available to its descendants or dependents (environment provider, DI registration).",
    parent: "app.depends-on", source: K("type", "function", "property", "file"), target: K("type", "external"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.handles-deeplink", family: "navigation", onlyWhen: "when a URL or activity is opened", runtime: true, name: "handles deep link", definition: "A receives an opened URL / user activity and routes it.",
    source: K("type", "function", "property", "file"), target: K("type", "resource", "external", "target"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.handles-event", family: "ui", runtime: true, onlyWhen: "when the user acts on the element", name: "handles event",
    definition: "UI element A (a view, a control held in a property) sends its user events to handler B (a target-action selector, a SwiftUI Button action, a storyboard action).",
    parent: "app.depends-on", source: KL(["type", "property", "function", "file", "resource"], "app.ui"), target: K("function"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.registers-route", family: "navigation", name: "registers route",
    definition: "A declares that it can navigate to values of route B (a navigation destination registered for a route type).",
    parent: "app.depends-on", source: K("type", "function", "property", "file"), target: KL(["type", "external"], "app.route"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.emits", family: "behavior", runtime: true, name: "emits",
    definition: "Code in A publishes event B (a named notification) for whoever listens.",
    parent: "app.depends-on", source: K("type", "function", "property", "file"), target: K("resource", "external"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.subscribes", family: "behavior", runtime: true, name: "subscribes",
    definition: "Code in A listens for event B (a named notification, or changes of a key-value observed property).",
    parent: "app.depends-on", source: K("type", "function", "property", "file"), target: K("resource", "external", "property"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.binds", family: "ui", name: "binds",
    definition: "Code A is bound to UI object B declared elsewhere (an Interface Builder outlet).",
    parent: "app.depends-on", source: K("type"), target: K("type", "external"), classifiers: ["unify.relationships"], examples: [],
  }),
  l4({
    id: "app.persists-to", family: "architecture", runtime: true, name: "persists to", definition: "A reads or writes persistent storage B.", parent: "app.depends-on",
    source: K("type", "function"), target: K("type", "external"), classifiers: ["unify.relationships"], examples: [], proposed: true,
  }),

  // =========================== cross-platform (x.*) ===========================
  // Correspondences between artifacts of different workspaces or platforms (an iOS app and its Android or React Native
  // port). No single workspace's evidence derives them, so they are asserted (human.assert; later a model or a rule
  // classifier, recording `method`). An endpoint in another workspace is the proxy node `xw:<workspace>:<id>`, which
  // stands for that workspace's node `<id>` (global id `<workspace>:<id>`, graph/snapshot.ts).
  l4({
    id: "x.corresponds-to", family: "cross-platform", name: "corresponds to",
    definition: "Artifact A is the counterpart of artifact B in another workspace or on another platform: both play the same part in the app (the same screen, service, model or module), whatever each platform calls it.",
    source: K(...ARTIFACT), target: K(...ARTIFACT),
    attrs: { method: "human | model | rule | name-match: how the correspondence was established", confidence: "the asserter's own confidence that A and B correspond, 0..1 (the edge's confidence is the finding's)" },
    classifiers: ["human.assert"], examples: ["ProfileFragment (android) corresponds to ProfileViewController (ios)", "t:Shop/CartScreen corresponds to xw:shop-ios:t:Shop/CartViewController"],
    notes: "Symmetric in meaning, stored once, from the node of the workspace that asserts it. Not a dependency: neither side needs the other to build or run. B in another workspace is a proxy node (kind external, attrs x.workspace and x.id); merging the two graphs by global id joins the proxy to the real node.",
  }),
  l4({
    id: "x.migrated-from", name: "migrated from", parent: "x.corresponds-to",
    definition: "A was ported from B: B is the original implementation (in another workspace or on another platform) and A its migrated counterpart.",
    source: K(...ARTIFACT), target: K(...ARTIFACT), classifiers: ["human.assert"],
    examples: ["ProfileScreen.tsx (react-native) migrated from ProfileViewController (ios)"],
    notes: "Directed: A is the newer artifact, B the original. Every migration is a correspondence: a query for x.corresponds-to matches it.",
  }),

  // =========================== L0 filesystem / build ===========================
  l0({ id: "fs.contains", acyclic: true, inverseFunctional: true, irreflexive: true, inverse: "contained in", family: "structural", scope: "core", name: "contains", definition: "Directory A directly contains file or directory B.", source: K("directory", "workspace"), target: K("directory", "file"), classifiers: ["ios.fs.files"], examples: [], noUnifiedEquivalent: "physical containment carries no application meaning" }),
  l0({ id: "build.declares-target", family: "structural", scope: "core", name: "declares target", definition: "Project A declares target B.", source: K("project"), target: K("target"), classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [], noUnifiedEquivalent: "build structure" }),
  l0({ id: "build.compiles", family: "structural", scope: "core", name: "compiles", definition: "Target A compiles source file B.", source: K("target"), target: K("file"), classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [], noUnifiedEquivalent: "membership, not dependency (a file does not depend on its target)" }),
  l0({ id: "build.bundles", family: "structural", scope: "core", name: "bundles resource", definition: "Target A copies resource file B into its product.", source: K("target"), target: K("file"), classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [], noUnifiedEquivalent: "membership" }),
  l0({ id: "build.produces", family: "structural", scope: "core", name: "produces module", definition: "Target A produces module B.", source: K("target"), target: K("module"), classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [], noUnifiedEquivalent: "identity of a build product" }),
  l0({ id: "build.depends-on", family: "architecture", scope: "core", name: "target depends on", definition: "Target A depends on target / package product / module B at build time.", source: K("target"), target: K("target", "module", "external"), classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [] }),
  l0({ id: "build.embeds", scope: "core", name: "embeds", definition: "App target A embeds extension / framework / watch target B in its bundle.", parent: "build.depends-on", source: K("target"), target: K("target"), classifiers: ["ios.manifest.xcodeproj"], examples: [] }),
  l0({ id: "build.configured-by", family: "structural", scope: "core", name: "configured by", definition: "Target A is configured by Info.plist / entitlements / xcconfig file B.", source: K("target"), target: K("file"), classifiers: ["ios.manifest.xcodeproj"], examples: [], noUnifiedEquivalent: "configuration binding" }),
  l0({ id: "build.principal-class", family: "structural", name: "principal class", definition: "Extension target A names type B as its NSExtensionPrincipalClass (or main storyboard / scene delegate class in Info.plist).", source: K("target"), target: K("type", "resource"), classifiers: ["ios.manifest.plist"], examples: [] }),
  l0({ id: "build.declares-url-scheme", family: "navigation", name: "declares URL scheme", definition: "Target A's Info.plist registers a URL scheme / associated domain (attribute `scheme`).", source: K("target"), target: K("file"), attrs: { scheme: "the scheme or domain" }, classifiers: ["ios.manifest.plist", "ios.resources.contents"], examples: [], noUnifiedEquivalent: "OS registration; the in-app half is app.handles-deeplink" }),

  l0({ id: "fs.declares-resource", family: "structural", scope: "core", name: "declares resource", definition: "Resource file A declares element B: an asset catalog entry, a localized key (the development language's table), a Core Data entity, an entitlement, an intent definition entry.", source: K("file"), target: K("resource"), classifiers: ["ios.resources.contents"], examples: [] }),
  l0({ id: "build.generates", family: "structural", name: "generates", definition: "Resource A (an intent definition entry) makes Xcode generate declaration B at build time.", source: K("resource"), target: K("type"), classifiers: ["ios.resources.contents"], examples: ["SetBedTemp → SetBedTempIntent"], noUnifiedEquivalent: "build-time code generation" }),
  l0({ id: "fs.represented-by", family: "structural", name: "represented by class", definition: "Core Data entity A names class B as its representedClassName.", source: K("resource"), target: K("type", "external"), classifiers: ["ios.resources.contents"], examples: [] }),

  // =========================== L1 language ===========================
  // Source relationships never refine platform or unified ones: platform classifiers read them and say what they mean.
  l1({ id: "lang.depends-on", transitive: true, family: "architecture", scope: "core", name: "code depends on", definition: "Code in A needs B: it names, calls, constructs, reads, writes, overrides or imports it. The root of source-level dependencies.", source: K("file", "type", "function", "property"), target: K("module", "type", "function", "property", "enum-case", "external", "resource", "file"), classifiers: ["swift.index.references", "swift.syntax.references", "swift.index.relations", "swift.syntax.decls", "objc.text.decls", "swift.syntax.supertypes", "objc.index.references", "objc.text.references"], examples: [] }),
  l1({ id: "lang.loads-resource", family: "behavior", scope: "core", runtime: true, name: "loads resource", definition: "Code in A loads resource B by a literal name: an asset (UIImage(named:), Image(\"…\"), Color(\"…\")), a localized key (NSLocalizedString, String(localized:)), a nib (UINib(nibName:)).", parent: "lang.depends-on", source: K(...CODE), target: K("resource", "file"), classifiers: ["swift.dynamic-references"], examples: [] }),
  l1({ id: "lang.references-by-name", family: "behavior", scope: "core", runtime: true, name: "references by name", definition: "Code in A names project type B in a string that the runtime resolves (NSClassFromString(\"B\")).", parent: "lang.depends-on", source: K(...CODE), target: K("type"), classifiers: ["swift.dynamic-references"], examples: [] }),
  l1({ id: "lang.specializes", transitive: true, irreflexive: true, inverse: "generalizes", family: "type-system", scope: "core", name: "specializes (type system)", definition: "Type A subclasses or conforms to B.", parent: "lang.depends-on", source: K("type"), target: K("type", "external"), classifiers: ["swift.index.relations", "swift.syntax.supertypes", "objc.text.decls", "objc.index.references"], examples: [] }),
  l1({ id: "lang.declares", inverseFunctional: true, inverse: "declared in", family: "structural", scope: "core", name: "declares", definition: "File A contains the declaration of B (a type, top-level function or global).", source: K("file"), target: K(...DECL, "enum-case"), classifiers: ["swift.syntax.decls", "objc.text.decls", "swift.macro.expansion", "swift.index.macros", "objc.index.references"], examples: [], noUnifiedEquivalent: "physical location of a declaration" }),
  l1({ id: "lang.has-member", inverseFunctional: true, irreflexive: true, inverse: "member of", family: "structural", scope: "core", name: "has member", definition: "Type A declares member B (method, property, initializer, nested type, enum case), in its body or an extension.", source: K("type"), target: K("type", "function", "property", "enum-case"), classifiers: ["swift.syntax.decls", "objc.text.decls", "swift.macro.expansion", "swift.index.macros", "objc.index.references"], examples: [], noUnifiedEquivalent: "structural containment" }),
  l1({ id: "swift.extends-type", family: "structural", name: "extends (Swift extension)", definition: "File A contains an `extension B` that adds members or conformances to type B.", source: K("file"), target: K("type", "external"), classifiers: ["swift.syntax.decls"], examples: ["extension AppView: Sendable"], noUnifiedEquivalent: "adding members to a type is not specialization; the conformances it adds are separate lang.conforms edges" }),
  l1({ id: "swift.expands-to", family: "structural", name: "expands to", definition: "The macro on declaration (or file) A generates declaration B at compile time (attribute `macro`).", source: K("type", "property", "function", "file"), target: K("type", "property", "function"), attrs: { macro: "the macro name" }, classifiers: ["swift.macro.expansion", "swift.index.macros"], examples: ["@Entry var isCompact → __Key_isCompact"], noUnifiedEquivalent: "compile-time code generation: the generated code has no application meaning of its own; its conformances and references are ordinary edges" }),
  l1({ id: "lang.inherits", functional: true, acyclic: true, irreflexive: true, disjointWith: ["lang.conforms"], inverse: "superclass of", scope: "core", name: "inherits from", definition: "Class A's superclass is B.", parent: "lang.specializes", source: K("type"), target: K("type", "external"), classifiers: ["swift.index.relations", "swift.syntax.supertypes", "objc.text.decls", "objc.index.references"], examples: ["class AppDelegate: UIResponder"] }),
  l1({ id: "lang.conforms", disjointWith: ["lang.inherits"], inverse: "adopted by", scope: "core", name: "conforms to", definition: "Type A conforms to protocol B (declared on the type or in any extension of it), or protocol A refines protocol B.", parent: "lang.specializes", source: K("type"), target: K("type", "external"), classifiers: ["swift.index.relations", "swift.syntax.supertypes", "objc.text.decls", "swift.macro.expansion", "objc.index.references"], examples: ["struct AppView: View"] }),
  l1({ id: "lang.overrides", acyclic: true, irreflexive: true, inverse: "overridden by", family: "type-system", scope: "core", name: "overrides", definition: "Method A overrides method B.", parent: "lang.depends-on", source: K("function", "property"), target: K("function", "property", "external"), classifiers: ["swift.index.relations"], examples: [] }),
  l1({ id: "lang.references", family: "type-system", scope: "core", name: "references type", definition: "Declaration A names type B (annotation, generic argument, static member access, cast).", parent: "lang.depends-on", source: K(...CODE), target: K("type", "external"), classifiers: ["swift.index.references", "swift.syntax.references", "objc.index.references", "objc.text.references"], examples: [] }),
  l1({ id: "lang.instantiates", family: "behavior", scope: "core", runtime: true, name: "instantiates", definition: "Code in A constructs an instance of B (calls one of its initializers).", parent: "lang.depends-on", source: K(...CODE), target: K("type", "external"), classifiers: ["swift.index.references", "swift.syntax.references", "objc.index.references", "objc.text.references"], examples: ["let vc = ProjectPageViewController()"] }),
  l1({ id: "lang.calls", family: "behavior", scope: "core", runtime: true, name: "calls function", definition: "Code in A calls function or method B.", parent: "lang.depends-on", source: K(...CODE), target: K("function", "external"), attrs: { dispatch: "dynamic: the compiler resolved the call to the declaration the receiver's static type names (an Objective-C message send, an overridable method, a protocol requirement); the implementation that runs may be an override or conformance, so the index claim is an inference | selector: the runtime performs a selector on A's behalf later (perform(_:with:afterDelay:), performSelector:withObject:, performSelectorOnMainThread:, an NSTimer / Timer or NSThread target); B is the method the #selector / @selector literal or literal selector string names on the receiver's declared class (an inference)" }, classifiers: ["swift.index.references", "swift.syntax.references", "objc.index.references", "objc.text.references", "swift.dynamic-references"], examples: ["perform(#selector(flush), with: nil, afterDelay: 0.5) (dispatch=selector)", "[self performSelector:@selector(cleanUp) withObject:nil afterDelay:1.0] (dispatch=selector)"] }),
  l1({ id: "lang.reads", family: "behavior", scope: "core", runtime: true, name: "reads property", definition: "Code in A reads property B.", parent: "lang.depends-on", source: K(...CODE), target: K("property", "enum-case", "external"), classifiers: ["swift.index.references", "objc.index.references"], examples: [] }),
  l1({ id: "lang.writes", family: "behavior", scope: "core", runtime: true, name: "writes property", definition: "Code in A assigns property B.", parent: "lang.depends-on", source: K(...CODE), target: K("property", "external"), classifiers: ["swift.index.references", "objc.index.references"], examples: [] }),
  l1({ id: "lang.has-type", scope: "core", name: "has type", definition: "Property A is declared with (or initialised to) type B.", parent: "lang.references", source: K("property"), target: K("type", "external"), classifiers: ["swift.syntax.references", "swift.index.references", "objc.index.references"], examples: [] }),
  l1({
    id: "lang.exports", scope: "core", family: "structural", name: "exports",
    definition: "Module A makes declaration B part of its interface: other modules can use it. The member-level contract an SDK port goes by: types, methods, initializers, subscripts, properties and enum cases.",
    source: K("module"), target: K("type", "function", "property", "enum-case"),
    attrs: {
      access: "public | open (Swift; Objective-C declarations are public)",
      spi: "the @_spi group name: exported only to clients that import the module with @_spi(Name), so not the public contract",
      objc: "true: usable from Objective-C (an Objective-C declaration; Swift @objc and the attributes that imply it, an @objc extension, an @objcMembers class, an @objc protocol)",
    },
    classifiers: ["swift.syntax.decls", "objc.text.decls", "objc.index.references"],
    examples: ["public final class Client", "open func request(_:) in a public class", "public extension String { func trimmed() }", "case success in a public enum", "@_spi(Internal) public func reset() (spi=Internal)", "- (void)setImageWithURL:(NSURL *)url; in a Public header"],
    notes: "Swift: effective access public or open, with every enclosing type exported. A member without a modifier takes its extension's access (public extension); enum cases and protocol requirements take their type's. Not exported: internal, fileprivate, private, package (visible inside its package only), @usableFromInline internal. Objective-C: declared in a header a framework or library target installs as Public (Xcode header attribute, or under SwiftPM's publicHeadersPath, default include/); declarations only in .m files or in project / private headers are not. Objective-C members are nodes only with an index; without one, only types are listed.",
  }),
  l1({ id: "lang.imports", family: "structural", scope: "core", name: "imports", definition: "File A imports module B.", parent: "lang.depends-on", source: K("file"), target: K("module", "external"), classifiers: ["swift.syntax.decls", "objc.text.decls"], examples: [] }),

  // =========================== L2 framework (iOS) ===========================
  // composition
  l2({ id: "ios.swiftui.body-child", name: "body child", definition: "SwiftUI view or view modifier A constructs view B in its body (or in a @ViewBuilder member it calls).", parent: "app.renders", source: KL(UI_SRC, "ios.swiftui.view", "ios.swiftui.view-modifier"), target: KL(["type"], "ios.swiftui.view"), attrs: { conditional: "true", via: "body | builder" }, classifiers: ["ios.swiftui.composition"], examples: ["var body: some View { VStack { HeaderView() } }"] }),
  l2({ id: "ios.uikit.add-subview", name: "adds subview", definition: "UIKit type A adds an instance of view B to its hierarchy (addSubview, addArrangedSubview, insertSubview) or holds it as a view-typed stored subview.", parent: "app.renders", source: KL(["type"], "ios.uikit.view", "ios.uikit.view-controller"), target: KL(["type"], "ios.uikit.view"), classifiers: ["ios.uikit.composition"], examples: ["view.addSubview(headerView)"] }),
  l2({ id: "ios.uikit.add-child", name: "embeds child controller", definition: "View controller A embeds view controller B (addChild, viewControllers of a container).", parent: "app.renders", source: KL(["type"], "ios.uikit.view-controller"), target: KL(["type"], "ios.uikit.view-controller"), classifiers: ["ios.uikit.composition"], examples: ["addChild(pageVC)"] }),
  l2({ id: "ios.uikit.registers-cell", name: "registers cell", definition: "A registers or dequeues cell / reusable view class B for a table or collection.", parent: "app.renders", source: K("type"), target: KL(["type"], "ios.uikit.view.table-cell", "ios.uikit.view.collection-cell"), classifiers: ["ios.uikit.composition"], examples: ["tableView.register(ProjectCell.self, ...)"] }),
  l2({ id: "ios.swiftui.hosts-root-view", name: "hosts SwiftUI root view", definition: "Code in A creates a UIHostingController (or subclass) whose rootView is SwiftUI view B; or hosting-controller subclass A is generic over B.", parent: "app.renders", source: K(...CODE), target: KL(["type"], "ios.swiftui.view"), attrs: { bridge: "uikit→swiftui" }, classifiers: ["ios.uikit.composition"], examples: ["UIHostingController(rootView: SettingsView())"] }),
  l2({ id: "ios.swiftui.wraps-uikit", name: "wraps UIKit", definition: "Representable A returns UIKit view or controller B from makeUIView / makeUIViewController.", parent: "app.renders", source: KL(["type"], "ios.swiftui.representable"), target: KL(["type", "external"], "ios.uikit.view", "ios.uikit.view-controller"), attrs: { bridge: "swiftui→uikit" }, classifiers: ["ios.uikit.composition"], examples: [] }),
  l2({ id: "ios.ib.custom-class", family: "structural", name: "IB custom class", definition: "Storyboard scene / xib object A is an instance of class B.", source: K("resource"), target: K("type", "external"), classifiers: ["ios.ib.storyboard"], examples: [], noUnifiedEquivalent: "identity binding between a nib object and its class; the class carries the semantics" }),
  l2({ id: "ios.ib.outlet", name: "outlet type", definition: "Type A has an @IBOutlet of type B.", parent: "app.binds", source: K("type"), target: K("type", "external"), classifiers: ["ios.ib.storyboard"], examples: [] }),
  l2({ id: "ios.uikit.target-action", name: "target-action", definition: "Control or recognizer A (a stored property, or the type itself) sends events to handler B through target-action (addTarget(_:action:for:), a target / action initializer, #selector).", parent: "app.handles-event", source: K("type", "property"), target: K("function"), classifiers: ["ios.ui.events"], examples: ["button.addTarget(self, action: #selector(save), for: .touchUpInside)"] }),
  l2({ id: "ios.swiftui.button-action", name: "button action", definition: "SwiftUI view A has a Button whose action is method B.", parent: "app.handles-event", source: K("type", "function", "property"), target: K("function"), classifiers: ["ios.ui.events"], examples: ["Button(\"Save\", action: save)"] }),
  l2({ id: "ios.ib.action", name: "storyboard action", definition: "Control A, wired in a storyboard or xib (the outlet property that holds it, or the control element itself), sends an event to @IBAction method B. When no wiring is found, A is the type that declares the action.", parent: "app.handles-event", source: K("type", "property", "resource"), target: K("function"), classifiers: ["ios.ui.events"], examples: ["@IBAction func save(_ sender: UIButton)"] }),
  l2({ id: "ios.swiftui.registers-route", name: "registers route", definition: "View A registers a navigationDestination for route type B.", parent: "app.registers-route", source: K("type", "function", "property"), target: K("type", "external"), classifiers: ["ios.swiftui.navigation"], examples: [".navigationDestination(for: Route.self) { … }"] }),
  l2({ id: "ios.notification.posts", name: "posts notification", definition: "Code in A posts notification B through NotificationCenter.", parent: "app.emits", source: K("type", "function", "property", "file"), target: K("resource"), classifiers: ["ios.notifications"], examples: ["NotificationCenter.default.post(name: .didLogin, object: nil)", "[[NSNotificationCenter defaultCenter] postNotificationName:kIRCCloudEventNotification object:nil]"] }),
  l2({ id: "ios.notification.observes", name: "observes notification", definition: "Code in A observes notification B (addObserver, publisher(for:), notifications(named:)).", parent: "app.subscribes", source: K("type", "function", "property", "file"), target: K("resource"), classifiers: ["ios.notifications"], examples: ["NotificationCenter.default.addObserver(self, selector: #selector(update), name: .didLogin, object: nil)"] }),
  l2({ id: "ios.kvo.observes", name: "observes key path", definition: "Code in A observes changes of property B by key-value observing (observe(\\.b) / addObserver(_:forKeyPath:) in Swift, addObserver:forKeyPath:options:context: in Objective-C). B is the property the key path's first component names on the observed object's declared class: a project property, or an SDK property (external, `Class.property`). A receiver or key known only at run time is recorded as swift:DynamicReference instead.", parent: "app.subscribes", source: K("type", "function", "property", "file"), target: K("property", "external"), attrs: { keyPath: "the key path as written (a.b.c: B is a)" }, classifiers: ["ios.notifications"], examples: ["monitor.observe(\\.status, options: [.new]) { … }", "[self.player addObserver:self forKeyPath:@\"status\" options:0 context:nil] (B = x:AVFoundation/AVPlayer.status)"], notes: "Who changes B is what writes it (lang.writes) or, for an SDK property, the SDK: the observer and the writers meet at B." }),
  // hosting
  l2({ id: "ios.swiftui.scene-root", name: "scene root", definition: "App or Scene A shows view B as a WindowGroup / Window / DocumentGroup root.", parent: "app.hosts", source: KL(["type"], "ios.swiftui.app", "ios.swiftui.scene"), target: KL(["type"], "ios.swiftui.view"), attrs: { slot: "scene-root" }, classifiers: ["ios.swiftui.composition"], examples: ["WindowGroup { AppView() }"] }),
  l2({ id: "ios.swiftui.tab", name: "tab", definition: "View A's TabView shows view B as a tab.", parent: "app.hosts", source: KL(UI_SRC, "ios.swiftui.view"), target: KL(["type"], "ios.swiftui.view"), attrs: { slot: "tab" }, classifiers: ["ios.swiftui.composition"], examples: ["TabView { TimelineTab().tabItem { ... } }"] }),
  l2({ id: "ios.swiftui.stack-root", name: "navigation stack root", definition: "View A's NavigationStack / NavigationView / NavigationSplitView shows view B as its root or a column.", parent: "app.hosts", source: KL(UI_SRC, "ios.swiftui.view"), target: KL(["type"], "ios.swiftui.view"), attrs: { slot: "root | column" }, classifiers: ["ios.swiftui.composition"], examples: ["NavigationStack { CountriesList() }"] }),
  l2({ id: "ios.uikit.root", name: "UIKit root", definition: "A sets view controller B as a window root, a navigation controller's root (init(rootViewController:), setViewControllers) or a tab bar controller's tab.", parent: "app.hosts", source: K(...CODE), target: KL(["type"], "ios.uikit.view-controller"), attrs: { slot: "root | tab | overlay (the root of a window the same code raises above the normal level: a toast, HUD or banner shown over screens, not a screen)" }, classifiers: ["ios.uikit.navigation"], examples: ["window.rootViewController = RootTabBarViewController()", "self.window.rootViewController = [[MainViewController alloc] init]; (Objective-C)", "toastWindow.rootViewController = host; toastWindow.windowLevel = .alert + 1 (slot overlay)"] }),
  // navigation
  l2({ id: "ios.swiftui.navigation-link", onlyWhen: "when the link is tapped", name: "NavigationLink", definition: "View A has a NavigationLink whose destination constructs view B.", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "push" }, classifiers: ["ios.swiftui.navigation"], examples: ["NavigationLink(destination: CountryDetails(...))"] }),
  l2({ id: "ios.swiftui.navigation-destination", onlyWhen: "when a matching value is pushed", name: "navigationDestination", definition: "View A registers .navigationDestination whose content constructs view B (for a route type, isPresented or item).", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "push", forType: "the route type" }, classifiers: ["ios.swiftui.navigation"], examples: [".navigationDestination(for: RouterDestination.self) { $0.view }"] }),
  l2({ id: "ios.swiftui.route-push", onlyWhen: "when the code runs", name: "pushes route value", definition: "Code in A pushes a route value (`router.navigate(to: .detail(x))`, `path.append(.settings)`) whose case the registered navigationDestination(for:) builds as view B.", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "push", forType: "the route type", case: "the route case", registration: "the function registering the destination" }, classifiers: ["ios.swiftui.navigation"], examples: ["routerPath.navigate(to: .accountDetail(id: id))"] }),
  l2({ id: "ios.swiftui.sheet", onlyWhen: "when its binding is set", name: "sheet", definition: "View A presents view B with .sheet.", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "sheet" }, classifiers: ["ios.swiftui.navigation"], examples: [] }),
  l2({ id: "ios.swiftui.full-screen-cover", onlyWhen: "when its binding is set", name: "fullScreenCover", definition: "View A presents view B with .fullScreenCover.", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "full-screen" }, classifiers: ["ios.swiftui.navigation"], examples: [] }),
  l2({ id: "ios.swiftui.popover", onlyWhen: "when its binding is set", name: "popover", definition: "View A presents view B with .popover (or .inspector).", parent: "app.navigates-to", source: K(...UI_SRC), target: KL(["type"], "ios.swiftui.view"), attrs: { presentation: "popover" }, classifiers: ["ios.swiftui.navigation"], examples: [] }),
  l2({ id: "ios.uikit.push", name: "push", definition: "Code in A pushes view controller B (pushViewController, show(_:sender:)). B may be an Apple system screen (external).", parent: "app.navigates-to", source: K(...CODE), target: KL(["type", "external"], "ios.uikit.view-controller"), attrs: { presentation: "push" }, classifiers: ["ios.uikit.navigation"], examples: [] }),
  l2({ id: "ios.uikit.present", name: "present", definition: "Code in A presents view controller B modally (present(_:animated:)). B may be an Apple system screen (external: mail composer, share sheet, Safari, Apple Pay).", parent: "app.navigates-to", source: K(...CODE), target: KL(["type", "external"], "ios.uikit.view-controller"), attrs: { presentation: "modal" }, classifiers: ["ios.uikit.navigation"], examples: [] }),
  l2({ id: "ios.uikit.show-detail", name: "show detail", definition: "Code in A shows view controller B as split detail (showDetailViewController).", parent: "app.navigates-to", source: K(...CODE), target: KL(["type"], "ios.uikit.view-controller"), attrs: { presentation: "detail" }, classifiers: ["ios.uikit.navigation"], examples: [] }),
  l2({ id: "ios.uikit.present-dialog", name: "present alert", definition: "Code in A presents a UIAlertController (or subclass B).", parent: "app.presents-dialog", source: K(...CODE), target: K("type", "external"), classifiers: ["ios.uikit.navigation"], examples: ["present(UIAlertController(...), animated: true)"] }),
  l2({ id: "ios.ib.segue", onlyWhen: "when the segue is performed", name: "storyboard segue", definition: "Storyboard scene (or its class) A has a segue to scene / class B (kind show, presentation, popover, showDetail, custom, embed excluded).", parent: "app.navigates-to", source: K("resource", "type"), target: K("resource", "type"), attrs: { presentation: "segue", kind: "storyboard segue kind", identifier: "segue identifier", via: "performSegue when started from code" }, classifiers: ["ios.ib.storyboard", "ios.uikit.navigation"], examples: [] }),
  l2({ id: "ios.ib.unwind", onlyWhen: "when the unwind segue is performed", name: "unwind segue", definition: "Controller A performs a storyboard unwind segue (from code with performSegue(withIdentifier:), or from a control in its scene) that returns to controller B, which declares the unwind action.", parent: "app.navigates-back", source: K("type", "function"), target: K("type"), attrs: { how: "unwind", identifier: "segue identifier", action: "unwind action selector" }, classifiers: ["ios.navigation.back"], examples: ["performSegue(withIdentifier: \"backFromPrint\", sender: self)"] }),
  l2({ id: "ios.uikit.dismiss", onlyWhen: "when the code runs", name: "dismiss / pop", definition: "Code in A dismisses or pops a controller C (dismiss(animated:), popViewController, popToRootViewController): A itself, a controller it holds or was handed (`router.source.navigationController?.popViewController(animated:)`), or one it showed (`picker.dismiss(animated:)` in its delegate callback); B is a controller the graph knows shows C, or A itself when A showed C.", parent: "app.navigates-back", source: K(...CODE), target: K("type", "resource"), attrs: { how: "dismiss | pop | pop-to-root", dismissed: "C, when it is not A", via: "presenters: B is known to show C | presented: A showed C and is B" }, classifiers: ["ios.navigation.back"], examples: ["dismiss(animated: true)", "navigationController?.popViewController(animated: true)"] }),
  l2({ id: "ios.swiftui.dismiss", onlyWhen: "when the code runs", name: "dismiss action", definition: "View A calls its dismiss environment action (@Environment(\\.dismiss), presentationMode.wrappedValue.dismiss()); B is a view the graph knows shows A.", parent: "app.navigates-back", source: K(...CODE), target: K("type"), attrs: { how: "dismiss" }, classifiers: ["ios.navigation.back"], examples: ["@Environment(\\.dismiss) var dismiss; dismiss()"] }),
  l2({ id: "ios.uikit.delegate-wired", name: "delegate wired", definition: "A is assigned as the delegate, data source or similar of an object of type B (`tableView.delegate = self`, `[searchBar setDelegate:self]`), so B calls back A. B may be an Apple type (UITableView) or a project type.", parent: "app.receives-callbacks", source: K("type"), target: K("type", "external"), attrs: { property: "delegate | dataSource | …Delegate | …DataSource | searchResultsUpdater", setter: "type whose code wires it, when not A" }, classifiers: ["ios.delegate.wiring"], examples: ["tableView.dataSource = self"] }),
  l2({ id: "ios.uikit.declares-delegate", name: "declares delegate", definition: "Project type A declares a delegate / data source property whose type is protocol B: A calls back whatever implements B.", parent: "app.depends-on", source: K("type"), target: K("type", "external"), attrs: { property: "the property name" }, classifiers: ["ios.delegate.wiring"], examples: ["weak var delegate: ComposerDelegate?"] }),
  l2({ id: "ios.uses-entitlement", family: "behavior", name: "uses entitled identifier", definition: "Code in A names an identifier the app is entitled to (attribute `identifier`): an app group, keychain access group or iCloud container from entitlement B.", parent: "app.depends-on", source: K("type", "function", "property", "file"), target: K("resource"), attrs: { identifier: "the identifier as written" }, classifiers: ["ios.entitlements.usage"], examples: ['UserDefaults(suiteName: "group.net.example")'] }),
  l2({ id: "ios.io.network", name: "network I/O", definition: "Code in A uses a networking API B (URLSession, Alamofire, Apollo, Moya, NWConnection, web sockets).", parent: "app.performs-io", source: K("type", "function", "file"), target: K("external", "type"), attrs: { facility: "network" }, classifiers: ["ios.io.facilities"], examples: ["URLSession.shared.dataTask(with:)"] }),
  l2({ id: "ios.io.database", name: "database I/O", definition: "Code in A uses a database API B (Core Data context / fetch requests, SwiftData ModelContext / @Query, GRDB, Realm, SQLite, FMDB).", parent: "app.performs-io", source: K("type", "function", "file"), target: K("external", "type"), attrs: { facility: "database", access: "read | write | read-write" }, classifiers: ["ios.io.facilities"], examples: ["try context.save()"] }),
  l2({ id: "ios.io.key-value", name: "key-value store I/O", definition: "Code in A reads or writes a key-value store B (UserDefaults, @AppStorage, NSUbiquitousKeyValueStore).", parent: "app.performs-io", source: K("type", "function", "file"), target: K("external", "type"), attrs: { facility: "key-value", access: "read | write | read-write" }, classifiers: ["ios.io.facilities"], examples: ["UserDefaults.standard.set(x, forKey:)"] }),
  l2({ id: "ios.io.keychain", name: "keychain I/O", definition: "Code in A reads or writes the keychain B (SecItem* functions, keychain wrapper libraries).", parent: "app.performs-io", source: K("type", "function", "file"), target: K("external", "type"), attrs: { facility: "keychain", access: "read | write | read-write" }, classifiers: ["ios.io.facilities"], examples: ["SecItemCopyMatching(query, &result)"] }),
  l2({ id: "ios.io.file", name: "file I/O", definition: "Code in A uses the file system through B (FileManager, FileHandle).", parent: "app.performs-io", source: K("type", "function", "file"), target: K("external", "type"), attrs: { facility: "file", access: "read | write | read-write" }, classifiers: ["ios.io.facilities"], examples: ["FileManager.default.createFile(atPath:contents:)"] }),
  l2({ id: "ios.ib.embed", name: "storyboard embed", definition: "Storyboard scene A embeds scene B (embed segue, relationship segue rootViewController / viewControllers).", parent: "app.hosts", source: K("resource", "type"), target: K("resource", "type"), classifiers: ["ios.ib.storyboard"], examples: [] }),
  // state and injection
  l2({ id: "ios.swiftui.owns-state-object", name: "owns @StateObject", definition: "View A owns ObservableObject B through @StateObject.", parent: "app.owns-state", source: KL(["type"], "ios.swiftui.view"), target: KL(["type"], "ios.combine.observable-object"), classifiers: ["ios.swiftui.state"], examples: [] }),
  l2({ id: "ios.swiftui.state-observable", name: "owns @State object", definition: "View A owns @Observable object B through @State.", parent: "app.owns-state", source: KL(["type"], "ios.swiftui.view"), target: KL(["type"], "ios.observation.observable"), classifiers: ["ios.swiftui.state"], examples: ["@State private var viewModel = TimelineViewModel()"] }),
  l2({ id: "ios.swiftui.observes-object", name: "observes @ObservedObject", definition: "View A observes ObservableObject B through @ObservedObject or @Bindable.", parent: "app.observes-state", source: KL(["type"], "ios.swiftui.view"), target: K("type"), classifiers: ["ios.swiftui.state"], examples: [] }),
  l2({ id: "ios.swiftui.reads-environment-object", name: "reads @EnvironmentObject", definition: "View A reads ObservableObject B from the environment.", parent: "app.injects", source: KL(["type"], "ios.swiftui.view"), target: K("type", "external"), classifiers: ["ios.swiftui.state"], examples: [] }),
  l2({ id: "ios.swiftui.environment-type", name: "reads @Environment(T.self)", definition: "View A reads @Observable object B from the environment by type.", parent: "app.injects", source: KL(["type"], "ios.swiftui.view"), target: K("type", "external"), classifiers: ["ios.swiftui.state"], examples: ["@Environment(RouterPath.self) private var routerPath"] }),
  l2({ id: "ios.swiftui.provides-environment", name: "provides environment", definition: "Code in A injects an instance of B into the environment (.environment(obj) / .environmentObject(obj)).", parent: "app.provides", source: K(...CODE), target: K("type", "external"), classifiers: ["ios.swiftui.state"], examples: [".environment(routerPath)"] }),
  l2({ id: "ios.uikit.holds-view-model", name: "holds view model", definition: "View controller or UIView A stores B (a non-UI project type named *ViewModel / *Presenter / *Store, or held as `viewModel`) in a stored property it creates or receives at init.", parent: "app.owns-state", source: KL(["type"], "ios.uikit.view-controller", "ios.uikit.view"), target: K("type"), classifiers: ["ios.uikit.composition"], examples: ["private let viewModel: ProjectPageViewModelType = ProjectPageViewModel()"] }),
  l2({ id: "ios.init-injection", name: "initializer injection", definition: "Type A receives B as an initializer parameter and stores it.", parent: "app.injects", source: K("type"), target: K("type", "external"), classifiers: ["ios.di.injection"], examples: ["init(interactor: CountriesInteractor)"] }),
  l2({ id: "ios.tca.dependency", name: "@Dependency", definition: "Reducer A reads dependency client B through @Dependency.", parent: "app.injects", source: K("type"), target: K("type", "external"), classifiers: ["ios.di.injection"], examples: [] }),
  l2({ id: "ios.tca.scope", name: "TCA scope", definition: "Reducer A composes child reducer B (Scope, ifLet, forEach, .reducer).", parent: "app.depends-on", source: KL(["type"], "ios.tca.reducer"), target: KL(["type"], "ios.tca.reducer"), classifiers: ["ios.tca.rules"], examples: [] }),
  l2({ id: "ios.tca.store-of", name: "TCA store", definition: "View A holds a Store / StoreOf of reducer B.", parent: "app.observes-state", source: KL(["type"], "ios.swiftui.view"), target: KL(["type"], "ios.tca.reducer"), classifiers: ["ios.tca.rules"], examples: ["let store: StoreOf<GameFeature>"] }),
  // deep links
  l2({ id: "ios.swiftui.on-open-url", name: "onOpenURL", definition: "View / scene A handles opened URLs with .onOpenURL (or .onContinueUserActivity).", parent: "app.handles-deeplink", source: K(...UI_SRC), target: K("type", "external", "target"), classifiers: ["ios.deeplink.rules"], examples: [] }),
  l2({ id: "ios.uikit.open-url-delegate", name: "openURL delegate", definition: "App / scene delegate A implements application(_:open:options:) / scene(_:openURLContexts:) / continue userActivity.", parent: "app.handles-deeplink", source: K("type", "function"), target: K("type", "external", "target"), classifiers: ["ios.deeplink.rules"], examples: [] }),

  l2({ id: "ios.manifest.root", name: "Info.plist root", definition: "Target A's Info.plist names type or storyboard scene B as what it starts with: NSExtensionPrincipalClass, the scene delegate class, or the main storyboard's initial scene.", parent: "app.hosts", source: K("target"), target: K("type", "resource"), attrs: { slot: "extension-root | scene-root" }, classifiers: ["ios.manifest.plist"], examples: [] }),

  // =========================== L3 iOS architecture ===========================
  l3({ id: "ios.arch.navigates-via-call", name: "navigates through a call", definition: "UI type or coordinator A calls a function (of a coordinator, router or helper, up to two call hops away; calls inside the helper's own type do not count as hops) that pushes or presents screen B. The evidence is A's call site.", parent: "app.navigates-to", source: KL(["type"], "app.ui", "app.navigation.coordinator"), target: KL(["type", "resource", "external"], "app.screen"), attrs: { via: "flow", hops: "1 | 2" }, classifiers: ["ios.arch.flow"], examples: [] }),
  l3({ id: "ios.arch.calls", name: "role calls role", definition: "Code of project type A (methods, initializers, properties, members rolled up) calls or constructs project type B, and both carry a platform role (a framework construct or an iOS architectural role). The platform reading of source-level calls; only where no more specific platform edge links A to B.", parent: "app.calls", source: K("type"), target: K("type"), classifiers: ["ios.arch.dependencies"], examples: ["a view model calls a repository"] }),
  l3({ id: "ios.arch.uses", name: "role uses role", definition: "Code of project type A references project type B (a property type, an annotation, a read or write) without calling it, and both carry a platform role. Only where no call or more specific platform edge links A to B.", parent: "app.depends-on", source: K("type"), target: K("type"), classifiers: ["ios.arch.dependencies"], examples: ["a screen holds a service"] }),
  l3({ id: "ios.arch.specializes", name: "role specializes role", definition: "Project type A subclasses or conforms to project type B, and both carry a platform role (a screen built on a base screen, a service implementing a service protocol).", parent: "app.extends", source: K("type"), target: K("type"), classifiers: ["ios.arch.dependencies"], examples: ["FeedViewController: BaseListViewController"] }),
  l3({ id: "ios.arch.coordinator-starts", runtime: true, name: "coordinator starts", definition: "Coordinator A creates and starts child coordinator B.", parent: "app.depends-on", source: KL(["type"], "ios.arch.coordinator"), target: KL(["type"], "ios.arch.coordinator"), classifiers: ["ios.arch.coordinators"], examples: [], proposed: true }),
];

/** Relationship types that are only produced by reading other findings (never from a source site directly). */
export const DERIVED_RELATIONSHIPS = new Set(["app.navigates-to"]);
