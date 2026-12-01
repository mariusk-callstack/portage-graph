// L1: language. Swift and Objective-C declarations and language-level facts. Declaration kinds are exact from the
// parser; conformance-derived labels (Codable, Error) need the supertype closure, which the compiler index gives
// exactly and the syntax resolver approximates.
import type { Concept } from "../types.js";

const decl = (id: string, name: string, kinds: Concept["appliesTo"], definition: string, parents: string[], examples: string[] = [], extra: Partial<Concept> = {}): Concept => ({
  id, layer: "L1.language", scope: "ios", name, definition, appliesTo: kinds, parents,
  detection: [
    { method: "syntax", reliability: "exact", how: "swift-syntax declaration node" },
    { method: "index", reliability: "exact", how: "index symbol kind of the definition occurrence" },
  ],
  classifiers: ["swift.syntax.decls", "swift.index.symbols", "swift.macro.expansion"], examples, ...extra,
});

const conformance = (id: string, name: string, protocols: string, definition: string, parents: string[] = [], examples: string[] = [], extra: Partial<Concept> = {}): Concept => ({
  id, layer: "L1.language", scope: "ios", name, definition, appliesTo: ["type"], parents,
  detection: [
    { method: "index", reliability: "exact", how: `the compiler's baseOf/conformance relations reach ${protocols} (transitively through project types)` },
    { method: "resolution", reliability: "high", how: `the inheritance clauses (type and extensions, any file) reach ${protocols} through resolved project types` },
  ],
  classifiers: ["swift.rule.conformance"], examples, ...extra,
});

export const L1_CONCEPTS: Concept[] = [
  // ---- Swift declarations ------------------------------------------------------------------------------
  decl("swift.type", "Swift type", ["type"], "A nominal type declared in Swift (class, struct, enum, protocol, actor) or a typealias.", []),
  decl("swift.class", "Class", ["type"], "A Swift class.", ["swift.type"], ["final class AppAccountsManager"], { excludes: ["swift.struct", "swift.enum", "swift.protocol", "swift.actor"] }),
  decl("swift.struct", "Struct", ["type"], "A Swift struct.", ["swift.type"], ["struct AppView: View"], { excludes: ["swift.class", "swift.enum", "swift.protocol", "swift.actor"] }),
  decl("swift.enum", "Enum", ["type"], "A Swift enum.", ["swift.type"], ["enum AppTab"], { excludes: ["swift.class", "swift.struct", "swift.protocol", "swift.actor"] }),
  decl("swift.protocol", "Protocol", ["type"], "A Swift protocol.", ["swift.type"], ["protocol CountriesWebRepository"], { excludes: ["swift.class", "swift.struct", "swift.enum", "swift.actor"] }),
  decl("swift.actor", "Actor", ["type"], "A Swift actor (reference type with isolated state).", ["swift.type"], ["actor ImageCache"], { excludes: ["swift.class", "swift.struct", "swift.enum", "swift.protocol"] }),
  decl("swift.typealias", "Type alias", ["type"], "A typealias declaration.", ["swift.type"], ["typealias Store = StoreOf<AppFeature>"]),
  decl("swift.function", "Function", ["function"], "A free (top-level) function.", []),
  decl("swift.method", "Method", ["function"], "A function declared inside a type or extension.", [], ["func loadCountries()"]),
  decl("swift.initializer", "Initializer", ["function"], "An init declared in a type or extension.", ["swift.method"]),
  decl("swift.property", "Property", ["property"], "A variable declared in a type or extension, or a global variable.", []),
  decl("swift.property.stored", "Stored property", ["property"], "A property with storage (no getter-only accessor block).", ["swift.property"], [], { excludes: ["swift.property.computed"] }),
  decl("swift.property.computed", "Computed property", ["property"], "A property computed by a getter.", ["swift.property"], ["var body: some View"], { excludes: ["swift.property.stored"] }),
  decl("swift.property.static", "Static property", ["property"], "A static or class property.", ["swift.property"]),
  decl("swift.enum-case", "Enum case", ["enum-case"], "A case of an enum.", []),
  {
    id: "swift.property.wrapped", layer: "L1.language", scope: "ios", name: "Wrapped property",
    definition: "A property declared with a property-wrapper attribute (@State, @Published, @AppStorage, a project wrapper, ...). The framework meaning of the wrapper is an L2 label.",
    appliesTo: ["property"], parents: ["swift.property"],
    detection: [{ method: "syntax", reliability: "exact", how: "an attribute on the variable declaration whose name resolves to a property wrapper (any attribute that is not a known declaration attribute)" }],
    classifiers: ["swift.syntax.decls"], examples: ["@State private var selectedTab"],
  },

  // ---- Swift attributes and declaration modifiers --------------------------------------------------------
  {
    id: "swift.main-entry", layer: "L1.language", scope: "ios", name: "@main entry type", definition: "A type annotated @main (or @UIApplicationMain / @NSApplicationMain): the program's entry point.",
    appliesTo: ["type"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "attribute main / UIApplicationMain on the type" }],
    classifiers: ["swift.syntax.decls"], examples: ["@main struct IceCubesApp: App"],
  },
  // ---- concurrency: isolation, Sendable, async, tasks (as written; isolation inherited through protocols, superclasses
  // or the build's default actor isolation is not followed) ----
  {
    id: "swift.global-actor", layer: "L1.language", scope: "ios", name: "Global-actor isolated",
    definition: "A declaration isolated to a global actor by an attribute written on it: a type (all its members are isolated), a member, or a member of an extension annotated with the actor. Attribute `actor`: the global actor (a project @globalActor type; MainActor is its own label).",
    appliesTo: ["type", "function", "property"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "a global-actor attribute (@MainActor or a workspace @globalActor type) on the declaration or its extension" }],
    classifiers: ["swift.syntax.decls"], examples: ["@DatabaseActor final class Store", "@DatabaseActor func save()"],
    notes: "Members of an isolated type carry no label of their own: the type's label implies them. Isolation inherited from a protocol, a superclass (UIViewController is @MainActor in the SDK) or from the build's default isolation is not labelled.",
  },
  {
    id: "swift.main-actor", layer: "L1.language", scope: "ios", name: "Main-actor isolated", definition: "A declaration annotated @MainActor: a type (all its members are main-actor isolated), a member, or a member of an @MainActor extension.",
    appliesTo: ["type", "function", "property"], parents: ["swift.global-actor"], detection: [{ method: "syntax", reliability: "exact", how: "attribute MainActor on the declaration, or on the extension that declares the member" }],
    classifiers: ["swift.syntax.decls"], examples: ["@MainActor @Observable final class RouterPath", "@MainActor func reload()"],
  },
  {
    id: "swift.global-actor-type", layer: "L1.language", scope: "ios", name: "Global actor type", definition: "A type annotated @globalActor: it defines a global actor other declarations can be isolated to.",
    appliesTo: ["type"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "attribute globalActor" }],
    classifiers: ["swift.syntax.decls"], examples: ["@globalActor actor DatabaseActor { static let shared = DatabaseActor() }"],
  },
  {
    id: "swift.nonisolated", layer: "L1.language", scope: "ios", name: "Nonisolated member", definition: "A member declared `nonisolated` (or `nonisolated(unsafe)`, attribute unsafe=true): it opts out of its type's actor isolation.",
    appliesTo: ["function", "property"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "the nonisolated declaration modifier" }],
    classifiers: ["swift.syntax.decls"], examples: ["nonisolated func hash(into hasher: inout Hasher)", "nonisolated(unsafe) static var shared"],
  },
  {
    id: "swift.async", layer: "L1.language", scope: "ios", name: "Async function", definition: "A function or initializer declared `async`: calling it is a suspension point (it must be awaited).",
    appliesTo: ["function"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "the async effect specifier of the function signature" }],
    classifiers: ["swift.syntax.decls"], examples: ["func loadTimeline() async throws -> [Status]"],
  },
  {
    id: "swift.creates-task", layer: "L1.language", scope: "ios", name: "Creates a task",
    definition: "Code that starts an unstructured task (`Task { }`, `Task(priority:) { }`): the task's body runs concurrently with the code after it, isolated like the code that creates it.",
    appliesTo: ["type", "function", "property", "file"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "a call of Swift's Task initializer with an operation closure (not a project type named Task)" }],
    classifiers: ["swift.concurrency"], examples: ["Task { await viewModel.refresh() }"],
  },
  {
    id: "swift.creates-detached-task", layer: "L1.language", scope: "ios", name: "Creates a detached task",
    definition: "Code that starts a detached task (`Task.detached { }`): its body runs concurrently and on no actor, whatever the creating code's isolation.",
    appliesTo: ["type", "function", "property", "file"], parents: ["swift.creates-task"], detection: [{ method: "syntax", reliability: "exact", how: "a call of Task.detached with an operation closure" }],
    classifiers: ["swift.concurrency"], examples: ["Task.detached(priority: .background) { try await store.compact() }"],
  },
  {
    id: "swift.objc-exposed", layer: "L1.language", scope: "ios", name: "Objective-C exposed", definition: "A Swift declaration visible to the Objective-C runtime. A class annotated @objc / @objcMembers or inheriting from NSObject; a member annotated @objc (or @IBAction, @IBOutlet, @IBInspectable, @IBSegueAction, @NSManaged, which imply it), declared in an @objc extension, in an @objcMembers class, or a requirement of an @objc protocol.",
    appliesTo: ["type", "function", "property"], parents: [],
    detection: [
      { method: "syntax", reliability: "exact", how: "attribute objc / objcMembers on the type; on a member, @objc or an attribute implying it, an @objc extension, an @objcMembers owner, an @objc protocol (@nonobjc excludes)" },
      { method: "index", reliability: "exact", how: "superclass chain reaches NSObject" },
    ],
    classifiers: ["swift.syntax.decls", "swift.rule.conformance"], examples: ["class AppDelegate: NSObject, UIApplicationDelegate", "@objc func didTap(_ sender: UIButton)", "@IBOutlet weak var titleLabel: UILabel!"],
    notes: "Members of an NSObject subclass are not exposed by inheritance alone (Swift 4 and later): they need @objc or @objcMembers. On an exported member the export edge also carries objc=true.",
  },
  {
    id: "swift.property-wrapper-type", layer: "L1.language", scope: "ios", name: "Property wrapper type", definition: "A type annotated @propertyWrapper (it defines a wrapper).",
    appliesTo: ["type"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "attribute propertyWrapper" }],
    classifiers: ["swift.syntax.decls"], examples: ["@propertyWrapper struct Injected<T>"],
  },
  {
    id: "swift.result-builder", layer: "L1.language", scope: "ios", name: "Result builder type", definition: "A type annotated @resultBuilder.",
    appliesTo: ["type"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "attribute resultBuilder" }],
    classifiers: ["swift.syntax.decls"], examples: [],
  },
  {
    id: "swift.macro-generated", layer: "L1.language", scope: "ios", name: "Macro-generated declaration",
    definition: "A declaration that does not exist in source: the compiler synthesises it when it expands a macro (the hidden EnvironmentKey struct of @Entry, the observation registrar of @Observable, the PreviewRegistry struct of #Preview, ...). It is linked to the declaration that carries the macro by swift.expands-to.",
    appliesTo: ["type", "property", "function"], parents: [],
    detection: [
      { method: "rule", reliability: "high", how: "the macro expansion table (src/ios/macros.ts): what each known macro generates, from the documented / observed expansion" },
      { method: "index", reliability: "exact", how: "an index definition at the macro's position that no source declaration accounts for" },
    ],
    classifiers: ["swift.macro.expansion", "swift.index.macros"], examples: ["__Key_isCompact (from @Entry var isCompact)", "_$observationRegistrar (from @Observable)", "_initialStoredValue_ (from SwiftUI's @State macro)"],
    notes: "Generated declarations never get architectural roles; they exist so compiler facts about them (conformances, references) have a node, and so migration sees what the macro hides.",
  },
  {
    id: "swift.macro-expanded", layer: "L1.language", scope: "ios", name: "Macro-annotated declaration",
    definition: "A declaration with an attached macro whose expansion adds members or conformances not visible in source (@Observable, @Model, @Reducer, @DependencyClient, ...).",
    appliesTo: ["type", "property"], parents: [],
    detection: [{ method: "syntax", reliability: "high", how: "attribute in the known attached-macro table (framework knowledge as data)" }],
    classifiers: ["swift.syntax.decls"], examples: ["@Reducer struct AppFeature"],
    notes: "The index sees macro-synthesised conformances only when the build ran the macro; the syntax pass reads the attribute.",
  },

  // ---- language-level conformances (Swift standard library) ------------------------------------------
  conformance("swift.codable", "Codable", "Codable, Decodable or Encodable", "A type that conforms to Decodable and/or Encodable (directly, through Codable, or through a project protocol that refines them).", [], ["struct Country: Codable"]),
  conformance("swift.codable.decodable", "Decodable", "Decodable", "A Decodable conformer.", ["swift.codable"]),
  conformance("swift.codable.encodable", "Encodable", "Encodable", "An Encodable conformer.", ["swift.codable"]),
  conformance("swift.error", "Error type", "Error / LocalizedError", "A type that conforms to Swift.Error.", [], ["enum APIError: Error"]),
  conformance("swift.identifiable", "Identifiable", "Identifiable", "A type that conforms to Identifiable.", []),
  conformance("swift.sendable", "Sendable", "Sendable", "A type that explicitly conforms to Sendable.", []),
  {
    id: "swift.sendable.unchecked", layer: "L1.language", scope: "ios", name: "Unchecked Sendable", definition: "A type that declares `@unchecked Sendable`: its thread safety is asserted by the author, not checked by the compiler.",
    appliesTo: ["type"], parents: ["swift.sendable"], detection: [{ method: "syntax", reliability: "exact", how: "@unchecked Sendable in the inheritance clause of the type or an extension" }],
    classifiers: ["swift.syntax.decls"], examples: ["final class ImageCache: @unchecked Sendable"],
  },

  // ---- Objective-C ---------------------------------------------------------------------------------------
  {
    id: "objc.type", layer: "L1.language", scope: "ios", name: "Objective-C type", definition: "A type declared in Objective-C.",
    appliesTo: ["type"], parents: [], detection: [{ method: "text", reliability: "high", how: "@interface / @protocol in .h/.m/.mm, read lexically (no preprocessor)" }],
    classifiers: ["objc.text.decls"], examples: [],
  },
  {
    id: "objc.class", layer: "L1.language", scope: "ios", name: "Objective-C class", definition: "An @interface X : Super declaration.",
    appliesTo: ["type"], parents: ["objc.type"], detection: [{ method: "text", reliability: "high", how: "@interface Name : Super" }],
    classifiers: ["objc.text.decls"], examples: ["@interface WMFArticleViewController : UIViewController"],
  },
  {
    id: "objc.category", layer: "L1.language", scope: "ios", name: "Objective-C category", definition: "A category or class extension @interface X (Name) adding members or conformances to X.",
    appliesTo: ["type"], parents: ["objc.type"], detection: [{ method: "text", reliability: "high", how: "@interface Name (Category)" }],
    classifiers: ["objc.text.decls"], examples: [],
    notes: "Conformances declared in a class extension `@interface X ()` belong to X itself and are inherited by its subclasses.",
  },
  {
    id: "objc.protocol", layer: "L1.language", scope: "ios", name: "Objective-C protocol", definition: "An @protocol declaration.",
    appliesTo: ["type"], parents: ["objc.type"], detection: [{ method: "text", reliability: "high", how: "@protocol Name <...>" }],
    classifiers: ["objc.text.decls"], examples: [],
  },
  {
    id: "objc.method", layer: "L1.language", scope: "ios", name: "Objective-C method", definition: "A - or + method a project class, protocol or category declares or implements.",
    appliesTo: ["function"], parents: [], detection: [{ method: "index", reliability: "exact", how: "clang index definition of an instance / class method (c:objc(cs)X(im)sel)" }],
    classifiers: ["objc.index.references"], examples: ["-[SeafAppDelegate enterAccount:]"],
  },
  {
    id: "objc.enum", layer: "L1.language", scope: "ios", name: "Enum", definition: "An NS_ENUM / NS_OPTIONS / C enum declared in project Objective-C or C code.",
    appliesTo: ["type"], parents: ["objc.type"], detection: [{ method: "text", reliability: "high", how: "typedef NS_ENUM(T, Name), typedef enum {…} Name;, enum Name {" }],
    classifiers: ["objc.text.decls"], examples: ["typedef NS_ENUM(NSInteger, SeafTabIndex)"],
  },
  {
    id: "objc.struct", layer: "L1.language", scope: "ios", name: "Struct", definition: "A C struct declared in project Objective-C or C code.",
    appliesTo: ["type"], parents: ["objc.type"], detection: [{ method: "text", reliability: "high", how: "typedef struct {…} Name;, struct Name {" }],
    classifiers: ["objc.text.decls"], examples: [],
  },
  {
    id: "objc.enum-case", layer: "L1.language", scope: "ios", name: "Enum constant", definition: "A constant of a project enum.",
    appliesTo: ["enum-case"], parents: [], detection: [{ method: "index", reliability: "exact", how: "clang index definition of an enum constant (c:@E@Enum@Case)" }],
    classifiers: ["objc.index.references"], examples: [],
  },
  {
    id: "objc.function", layer: "L1.language", scope: "ios", name: "C function", definition: "A C function defined in project Objective-C or C code (including static functions).",
    appliesTo: ["function"], parents: [], detection: [{ method: "index", reliability: "exact", how: "clang index definition of a function (c:@F@name)" }],
    classifiers: ["objc.index.references"], examples: [],
  },
  {
    id: "objc.property", layer: "L1.language", scope: "ios", name: "Objective-C property", definition: "An @property of a project class, protocol or category; its getter and setter are the property.",
    appliesTo: ["property"], parents: [], detection: [{ method: "index", reliability: "exact", how: "clang index declaration of an instance / class property (c:objc(cs)X(py)name)" }],
    classifiers: ["objc.index.references"], examples: ["@property UITabBarController *tabbarController"],
  },
  // ---- what static analysis cannot settle, kept visible ----
  {
    id: "swift.dynamic-reference", layer: "L1.language", scope: "ios", name: "Dynamic reference",
    definition: "Code that reaches a class, selector, key, nib or resource by a name at runtime (NSClassFromString, NSSelectorFromString, perform / responds(to:) without #selector, value(forKey:), Mirror, UINib(nibName:), UIImage(named:), Image(\"…\"), NSLocalizedString). Attributes: `kind`, `name` when it is a literal, `resolved` whether the literal names something in the workspace. An unresolved one is an explicit unknown: the target is not guessed.",
    appliesTo: ["type", "function", "property", "file"], parents: [],
    detection: [{ method: "syntax", reliability: "exact", how: "call sites of runtime-name APIs; literal arguments matched to declarations and resources" }],
    classifiers: ["swift.dynamic-references", "ios.notifications"], examples: ["NSClassFromString(className)", "UIImage(named: \"logo\")", "NotificationCenter.default.post(name: name, object: nil)"],
  },
  {
    id: "swift.unresolved", layer: "L1.language", scope: "ios", name: "Unresolved symbol",
    definition: "A type the compiler resolved to a workspace module that no workspace file declares: code generated at build time outside the root (asset symbols, credentials, protobufs into DerivedSources). Attributes `reason`, `uses`. Needs an index; names inside #if clauses are not counted.",
    appliesTo: ["external"], parents: [],
    detection: [{ method: "index", reliability: "exact", how: "an indexed file names the type and the index has no workspace declaration for it" }],
    classifiers: ["swift.dynamic-references"], examples: ["ApiCredentials (generated into DerivedSources)"],
  },
];
