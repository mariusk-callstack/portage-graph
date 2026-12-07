// L2: iOS framework constructs. Each label says what a declaration IS to a framework (a SwiftUI View, a UIKit view
// controller, a SwiftData model), never what it does in the app's architecture (that is L3/L4). Supertype-based labels
// are decided by the transitive closure over project types to a framework type named in `frameworks.ts`
// (framework knowledge as data); attribute-based labels by the attribute itself.
import type { Concept, Detection } from "../types.js";

const SUPER = (what: string): Detection[] => [
  { method: "index", reliability: "exact", how: `the compiler's supertype relations reach ${what}, transitively through project base classes and protocols` },
  { method: "resolution", reliability: "high", how: `inheritance clauses of the type and all its extensions reach ${what} through resolved project types` },
];
const ATTR = (what: string): Detection[] => [{ method: "syntax", reliability: "exact", how: what }];

type C = Omit<Concept, "layer" | "scope"> & Partial<Pick<Concept, "layer" | "scope">>;
const fw = (c: C): Concept => ({ layer: "L2.framework", scope: "ios", ...c });
const sup = (id: string, name: string, what: string, definition: string, parents: string[], examples: string[] = [], extra: Partial<Concept> = {}): Concept =>
  fw({ id, name, definition, appliesTo: ["type"], parents, detection: SUPER(what), classifiers: ["ios.rule.framework-supertypes"], examples, ...extra });
const wrapper = (id: string, name: string, attr: string, definition: string, extra: Partial<Concept> = {}): Concept =>
  fw({ id, name, definition, appliesTo: ["property"], parents: ["ios.swiftui.dynamic-property"], detection: ATTR(`property attribute @${attr}`), classifiers: ["ios.rule.framework-attributes"], examples: [], ...extra });

export const L2_CONCEPTS: Concept[] = [
  // ---- SwiftUI ---------------------------------------------------------------------------------------
  sup("ios.swiftui.view", "SwiftUI view", "SwiftUI.View", "A type that conforms to SwiftUI.View. Says nothing about whether it is a screen.", [], ["struct AppView: View", "struct CountryDetails: View"], {
    notes: "A View is a component until navigation, presentation or a scene makes it a screen (L3). Most views are not screens.",
  }),
  fw({
    id: "ios.swiftui.native-view", name: "Native SwiftUI view",
    definition: "A SwiftUI view written in SwiftUI: it conforms to View (directly or through project protocols) and is not a UIKit wrapper (UIViewRepresentable / UIViewControllerRepresentable).",
    appliesTo: ["type"], parents: ["ios.swiftui.view"], excludes: ["ios.swiftui.representable"],
    detection: SUPER("SwiftUI.View, and not UIViewRepresentable / UIViewControllerRepresentable"), classifiers: ["ios.rule.framework-supertypes"],
    examples: ["struct CountryDetails: View"],
    notes: "The narrow reading. ios.swiftui.view is the broad one (every View conformer, UIKit wrappers included); both labels exist so either reading can be queried.",
  }),
  sup("ios.swiftui.view-modifier", "View modifier", "SwiftUI.ViewModifier", "A type that conforms to ViewModifier.", [], ["struct ErrorBannerModifier: ViewModifier"]),
  sup("ios.swiftui.toolbar-content", "Toolbar content", "SwiftUI.ToolbarContent / CustomizableToolbarContent", "A type that conforms to ToolbarContent: toolbar items a view places in its toolbar (`.toolbar { ToolbarItems() }`).", [], ["struct ToolbarItems: ToolbarContent"]),
  sup("ios.swiftui.style", "SwiftUI style", "ButtonStyle, LabelStyle, ToggleStyle, ... (any SwiftUI *Style protocol)", "A type that conforms to a SwiftUI style protocol.", [], ["struct PrimaryButtonStyle: ButtonStyle"]),
  sup("ios.swiftui.shape", "Shape", "SwiftUI.Shape / InsettableShape", "A type that conforms to Shape.", []),
  sup("ios.swiftui.layout", "Custom layout", "SwiftUI.Layout", "A type that conforms to SwiftUI's Layout protocol (a container layout algorithm). Not a style: it places subviews.", [], ["struct FlowLayout: Layout"]),
  sup("ios.swiftui.app", "SwiftUI app", "SwiftUI.App", "The type that conforms to SwiftUI.App (with @main it is the process entry).", [], ["@main struct IceCubesApp: App"]),
  sup("ios.swiftui.scene", "SwiftUI scene", "SwiftUI.Scene", "A custom type that conforms to SwiftUI.Scene.", []),
  sup("ios.swiftui.environment-key", "Environment key", "SwiftUI.EnvironmentKey", "A type that conforms to EnvironmentKey (defines an environment value).", []),
  fw({
    id: "ios.swiftui.environment-entry", name: "Environment value", definition: "A property that declares an environment value: @Entry inside an EnvironmentValues extension, or a computed property of an EnvironmentValues extension.",
    appliesTo: ["property"], parents: [], detection: ATTR("property inside `extension EnvironmentValues` (with @Entry or a get/set pair)"), classifiers: ["ios.rule.framework-attributes"], examples: ["extension EnvironmentValues { @Entry var isCompact = false }"],
  }),
  sup("ios.swiftui.preference-key", "Preference key", "SwiftUI.PreferenceKey", "A type that conforms to PreferenceKey.", []),
  sup("ios.swiftui.representable", "UIKit representable", "UIViewRepresentable / UIViewControllerRepresentable", "A SwiftUI type that wraps a UIKit view or view controller.", ["ios.swiftui.view"], ["struct SafariView: UIViewControllerRepresentable"]),
  sup("ios.swiftui.representable.view", "UIView representable", "UIViewRepresentable", "Wraps a UIView.", ["ios.swiftui.representable"]),
  sup("ios.swiftui.representable.view-controller", "UIViewController representable", "UIViewControllerRepresentable", "Wraps a UIViewController.", ["ios.swiftui.representable"]),
  sup("ios.swiftui.hosting-controller", "Hosting controller", "UIHostingController", "A UIHostingController subclass: a UIKit view controller that hosts SwiftUI.", ["ios.uikit.view-controller"], ["final class SettingsHostingController: UIHostingController<SettingsView>"]),
  sup("ios.swiftui.preview-provider", "Preview provider", "PreviewProvider", "A PreviewProvider (Xcode previews only, never shipped behaviour).", [], ["struct ContentView_Previews: PreviewProvider"]),
  fw({
    id: "ios.swiftui.preview", name: "#Preview", definition: "A #Preview macro block (a preview, not part of the app's runtime).", appliesTo: ["file"], parents: [],
    detection: ATTR("freestanding macro #Preview in the file"), classifiers: ["ios.rule.framework-attributes"], examples: ["#Preview { AppView() }"],
  }),
  fw({
    id: "ios.swiftui.dynamic-property", name: "SwiftUI dynamic property", definition: "A property managed by SwiftUI's dynamic-property machinery: one of the SwiftUI / SwiftData wrappers below.",
    appliesTo: ["property"], parents: [], detection: ATTR("property attribute in the SwiftUI wrapper table"), classifiers: ["ios.rule.framework-attributes"], examples: [],
  }),
  wrapper("ios.swiftui.state", "@State", "State", "View-owned state (value, or an @Observable object since iOS 17)."),
  wrapper("ios.swiftui.state-object", "@StateObject", "StateObject", "View-owned ObservableObject (created once per view identity)."),
  wrapper("ios.swiftui.observed-object", "@ObservedObject", "ObservedObject", "An ObservableObject passed in and observed, not owned."),
  wrapper("ios.swiftui.environment-object", "@EnvironmentObject", "EnvironmentObject", "An ObservableObject read from the environment."),
  wrapper("ios.swiftui.environment", "@Environment", "Environment", "An environment value (key path) or an @Observable object (type) read from the environment."),
  wrapper("ios.swiftui.binding", "@Binding", "Binding", "A two-way reference to state owned elsewhere."),
  wrapper("ios.swiftui.bindable", "@Bindable", "Bindable", "Bindings into an @Observable object."),
  wrapper("ios.swiftui.app-storage", "@AppStorage", "AppStorage", "A UserDefaults-backed value."),
  wrapper("ios.swiftui.scene-storage", "@SceneStorage", "SceneStorage", "Per-scene restored state."),
  wrapper("ios.swiftui.focus-state", "@FocusState", "FocusState", "Keyboard focus state."),
  wrapper("ios.swiftui.namespace", "@Namespace", "Namespace", "A matched-geometry namespace."),
  wrapper("ios.swiftdata.query", "@Query", "Query", "A SwiftData fetch bound to the view.", { parents: ["ios.swiftui.dynamic-property"] }),

  // ---- UIKit -------------------------------------------------------------------------------------------
  sup("ios.uikit.view-controller", "View controller", "UIKit.UIViewController", "A UIViewController subclass. Says nothing about whether it is a screen, a child or a container.", [], ["final class ProjectPageViewController: UIViewController"], {
    notes: "Inheritance is followed through project base classes (Signal OWSViewController, Firefox ThemedTableViewController).",
  }),
  sup("ios.uikit.view-controller.navigation", "Navigation controller", "UINavigationController", "A UINavigationController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.tab-bar", "Tab bar controller", "UITabBarController", "A UITabBarController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.split", "Split view controller", "UISplitViewController", "A UISplitViewController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.page", "Page view controller", "UIPageViewController", "A UIPageViewController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.table", "Table view controller", "UITableViewController", "A UITableViewController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.collection", "Collection view controller", "UICollectionViewController", "A UICollectionViewController subclass.", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view-controller.alert", "Alert controller", "UIAlertController", "A UIAlertController subclass (a dialog, not a screen).", ["ios.uikit.view-controller"]),
  sup("ios.uikit.view", "UIKit view", "UIKit.UIView", "A UIView subclass.", [], ["final class ProjectCardView: UIView"]),
  sup("ios.uikit.view.table-cell", "Table cell", "UITableViewCell", "A UITableViewCell subclass.", ["ios.uikit.view"]),
  sup("ios.uikit.view.collection-cell", "Collection cell", "UICollectionViewCell", "A UICollectionViewCell subclass (supplementary headers / footers are plain views).", ["ios.uikit.view"]),
  sup("ios.uikit.view.control", "Control", "UIControl", "A UIControl subclass (button, switch, slider, custom control).", ["ios.uikit.view"]),
  sup("ios.uikit.view.scroll", "Scroll view", "UIScrollView (incl. UITableView, UICollectionView, UITextView)", "A UIScrollView subclass.", ["ios.uikit.view"]),
  sup("ios.uikit.app-delegate", "App delegate", "UIApplicationDelegate", "The type that conforms to UIApplicationDelegate.", ["ios.uikit.delegate"], ["class AppDelegate: UIResponder, UIApplicationDelegate"]),
  sup("ios.uikit.scene-delegate", "Scene delegate", "UIWindowSceneDelegate / UISceneDelegate", "The type that conforms to UIWindowSceneDelegate.", ["ios.uikit.delegate"]),
  sup("ios.external.delegate", "External delegate", "a *Delegate protocol declared outside the project (any Apple or third-party SDK)",
    "A type that conforms to a delegate protocol from any SDK the project links: Apple's or a third party's. Project-defined delegate protocols are not included.", [], [], {
    notes: "The parent reading: query it to get Apple and third-party delegates together. Classifiers emit the children (ios.framework.delegate, ios.thirdparty.delegate).",
  }),
  fw({
    id: "ios.thirdparty.delegate", name: "Third-party delegate", parents: ["ios.external.delegate"], appliesTo: ["type"],
    definition: "A type that conforms to a *Delegate protocol from a non-Apple SDK (Stripe, Braze, Lottie, ...): declared outside the project's own modules and not an Apple framework type.",
    detection: [
      { method: "index", reliability: "high", how: "the compiler's conformance reaches an external *Delegate protocol whose module (from the USR) is neither a project module nor an Apple SDK, and the type's files import a non-Apple module" },
      { method: "resolution", reliability: "high", how: "the inheritance clause names a *Delegate protocol no project source declares and the framework table does not know as Apple's, and the type's files import a non-Apple module" },
    ],
    classifiers: ["ios.rule.framework-supertypes"], examples: ["extension PostCampaignCheckoutViewController: STPApplePayContextDelegate"],
    notes: "Conformance only: the SDK's own symbols are not read. A delegate protocol vendored as project sources is a project protocol, not this.",
  }),
  sup("ios.framework.delegate", "Apple framework delegate", "an Apple *Delegate protocol from any SDK framework (UIKit, Foundation, UserNotifications, SafariServices, MessageUI, WebKit, SwiftUI DropDelegate, ...)",
    "A type that conforms to a delegate protocol of any Apple SDK framework. Third-party delegates (Stripe, Lottie, ...) are ios.thirdparty.delegate.", ["ios.external.delegate"], ["extension PushNotificationsService: UNUserNotificationCenterDelegate"], {
    notes: "The broad reading. ios.uikit.delegate is the UIKit / Foundation subset; both labels exist so either reading can be queried.",
  }),
  sup("ios.uikit.delegate", "UIKit / Foundation delegate", "a UIKit or Foundation *Delegate protocol (UI*, NS*, URLSession*, XMLParser, FileManager, Stream, Port, NetService)", "A type that conforms to a UIKit or Foundation delegate protocol.", ["ios.framework.delegate"], ["extension ProjectPageViewController: UITableViewDelegate"], {
    notes: "A role in a framework callback protocol, not an architectural role. Many view controllers carry it too.",
  }),
  sup("ios.uikit.data-source", "Framework data source", "an Apple *DataSource protocol (UITableViewDataSource, ...)", "A type that conforms to an Apple framework *DataSource protocol.", []),
  fw({
    id: "ios.uikit.ib-outlet", name: "IBOutlet", definition: "A property annotated @IBOutlet (connected from a storyboard or xib).", appliesTo: ["property"], parents: [],
    detection: ATTR("attribute IBOutlet / IBOutletCollection"), classifiers: ["ios.rule.framework-attributes"], examples: ["@IBOutlet private var titleLabel: UILabel!"],
  }),
  fw({
    id: "ios.uikit.ib-action", name: "IBAction", definition: "A method annotated @IBAction.", appliesTo: ["function"], parents: [],
    detection: ATTR("attribute IBAction / IBSegueAction"), classifiers: ["ios.rule.framework-attributes"], examples: [],
  }),
  // ---- members whose meaning the SDK defines ----
  fw({
    id: "ios.swiftui.view-builder", name: "View builder", definition: "A function or property that produces SwiftUI views or toolbar content: annotated @ViewBuilder / @ToolbarContentBuilder, or returning `some View` / `some ToolbarContent`.", appliesTo: ["function", "property"], parents: [],
    detection: [{ method: "syntax", reliability: "exact", how: "@ViewBuilder / @ToolbarContentBuilder attribute, or declared type / return type `some View` / `some ToolbarContent`" }], classifiers: ["ios.rule.framework-members"], examples: ["var header: some View"],
  }),
  fw({
    id: "ios.swiftui.body", name: "Body", definition: "The `body` requirement of a SwiftUI View, App, Scene (property) or ViewModifier (`body(content:)`): what the framework renders.", appliesTo: ["function", "property"], parents: ["ios.swiftui.view-builder"],
    detection: [{ method: "rule", reliability: "exact", how: "member named body on a type labelled SwiftUI view / app / scene / view modifier" }], classifiers: ["ios.rule.framework-members"], examples: ["FeedView.body"],
  }),
  fw({
    id: "ios.uikit.lifecycle-method", name: "Lifecycle method", definition: "An override of a UIViewController or UIView lifecycle method (viewDidLoad, viewWillAppear, layoutSubviews, prepare(for:sender:), …): code UIKit calls at a defined moment.", appliesTo: ["function"], parents: [],
    detection: [{ method: "rule", reliability: "exact", how: "`override func` with a lifecycle name on a type labelled view controller / UIKit view" }], classifiers: ["ios.rule.framework-members"], examples: ["override func viewDidLoad()"],
  }),
  fw({
    id: "ios.uikit.app-lifecycle-method", name: "App lifecycle method", definition: "A UIApplicationDelegate or UIWindowSceneDelegate method (application(_:didFinishLaunchingWithOptions:), scene(_:willConnectTo:options:), sceneDidBecomeActive, …) implemented by an app or scene delegate.", appliesTo: ["function"], parents: [],
    detection: [{ method: "rule", reliability: "exact", how: "method with a UIApplicationDelegate / UIWindowSceneDelegate name on a type labelled app / scene delegate" }], classifiers: ["ios.rule.framework-members"], examples: ["func sceneDidBecomeActive(_:)"],
  }),
  fw({
    id: "ios.ib.scene", name: "Storyboard scene", definition: "A view controller scene in a storyboard, with its customClass, storyboard identifier and whether it is the initial scene.",
    appliesTo: ["resource"], parents: [], detection: [{ method: "ib-xml", reliability: "exact", how: "<scene><objects><viewController customClass=... storyboardIdentifier=...>" }],
    classifiers: ["ios.ib.storyboard"], examples: [],
  }),
  fw({
    id: "ios.ib.initial-scene", name: "Initial storyboard scene", definition: "The scene named by the storyboard's initialViewController.",
    appliesTo: ["resource"], parents: ["ios.ib.scene"], detection: [{ method: "ib-xml", reliability: "exact", how: "<document initialViewController=id>" }],
    classifiers: ["ios.ib.storyboard"], examples: [],
  }),
  fw({
    id: "ios.ib.control", name: "Storyboard control", definition: "A control in a storyboard or xib scene (button, bar button item, switch, refresh control, gesture recognizer, …) that sends an action and has no outlet property: the element itself stands for it.",
    appliesTo: ["resource"], parents: [], detection: [{ method: "ib-xml", reliability: "exact", how: "<button> / <barButtonItem> / … with an <action> connection and no outlet to it" }],
    classifiers: ["ios.ui.events"], examples: ["<barButtonItem systemItem=\"add\"><connections><action selector=\"addPrinter:\" …/></connections></barButtonItem>"],
  }),
  fw({
    id: "ios.ib.nib-view", name: "XIB root object", definition: "A top-level view or view controller in a xib, with its customClass.",
    appliesTo: ["resource"], parents: [], detection: [{ method: "ib-xml", reliability: "exact", how: "top-level <objects> children of a .xib with customClass" }],
    classifiers: ["ios.ib.storyboard"], examples: [],
  }),

  // ---- Observation, Combine ---------------------------------------------------------------------------
  sup("ios.combine.observable-object", "ObservableObject", "Combine.ObservableObject", "A class that conforms to ObservableObject.", [], ["final class ProfileViewModel: ObservableObject"]),
  fw({
    id: "ios.combine.published", name: "@Published", definition: "A property annotated @Published (emits on change).", appliesTo: ["property"], parents: [],
    detection: ATTR("attribute Published"), classifiers: ["ios.rule.framework-attributes"], examples: [],
  }),
  fw({
    id: "ios.observation.observable", name: "@Observable", definition: "A class annotated @Observable (Observation framework, iOS 17), or a TCA @ObservableState / Perception @Perceptible type.",
    appliesTo: ["type"], parents: [], detection: [...ATTR("attribute Observable (also ObservableState, Perceptible)"), { method: "index", reliability: "exact", how: "the compiler index records the Observation.Observable conformance the macro synthesises" }],
    classifiers: ["ios.rule.framework-attributes", "ios.rule.framework-supertypes"], examples: ["@MainActor @Observable final class RouterPath"],
  }),
  fw({
    id: "ios.observation.tracked", name: "Tracked stored property", definition: "A stored instance var of an @Observable class not marked @ObservationIgnored (reads of it are tracked).",
    appliesTo: ["property"], parents: [], detection: ATTR("stored instance var in an @Observable class, no @ObservationIgnored"), classifiers: ["ios.rule.framework-attributes"], examples: [],
  }),

  // ---- data frameworks ---------------------------------------------------------------------------------
  fw({
    id: "ios.swiftdata.model", name: "SwiftData model", definition: "A class annotated @Model.", appliesTo: ["type"], parents: [],
    detection: ATTR("attribute Model"), classifiers: ["ios.rule.framework-attributes"], examples: ["@Model class Draft"],
  }),
  sup("ios.coredata.managed-object", "Core Data entity class", "NSManagedObject", "An NSManagedObject subclass.", [], ["class CDArticle: NSManagedObject"]),
  sup("ios.grdb.record", "GRDB record", "GRDB FetchableRecord / PersistableRecord / TableRecord / Record", "A GRDB record type.", []),
  sup("ios.realm.object", "Realm object", "RealmSwift.Object / EmbeddedObject", "A Realm object subclass.", []),

  // ---- TCA (third-party, common enough to model) --------------------------------------------------------
  fw({
    id: "ios.tca.reducer", name: "TCA reducer", definition: "A type annotated @Reducer, or conforming to ComposableArchitecture.Reducer / ReducerProtocol.",
    appliesTo: ["type"], parents: [], detection: [...ATTR("attribute Reducer"), ...SUPER("ComposableArchitecture.Reducer")], classifiers: ["ios.rule.framework-attributes", "ios.rule.framework-supertypes"],
    examples: ["@Reducer struct AppFeature"],
  }),
  fw({
    id: "ios.tca.dependency-client", name: "TCA dependency client", definition: "A type annotated @DependencyClient, or registered as a DependencyKey (liveValue).",
    appliesTo: ["type"], parents: [], detection: [...ATTR("attribute DependencyClient"), ...SUPER("Dependencies.DependencyKey / TestDependencyKey")], classifiers: ["ios.rule.framework-attributes", "ios.rule.framework-supertypes"],
    examples: ["@DependencyClient struct ApiClient"],
  }),

  // ---- system extensions and intents --------------------------------------------------------------------
  sup("ios.widgetkit.widget", "Widget", "WidgetKit.Widget", "A type that conforms to Widget.", [], ["struct LatestPostsWidget: Widget"]),
  sup("ios.widgetkit.widget-bundle", "Widget bundle", "WidgetKit.WidgetBundle", "A WidgetBundle (with @main, the extension's entry).", []),
  sup("ios.widgetkit.timeline-provider", "Timeline provider", "TimelineProvider / AppIntentTimelineProvider / IntentTimelineProvider", "A widget timeline provider.", []),
  sup("ios.widgetkit.timeline-entry", "Timeline entry", "WidgetKit.TimelineEntry", "A widget timeline entry.", []),
  sup("ios.activitykit.attributes", "Live Activity attributes", "ActivityKit.ActivityAttributes", "The data model of a Live Activity.", []),
  sup("ios.appintents.intent", "App intent", "AppIntents.AppIntent (and its refinements)", "A type that conforms to AppIntent.", [], ["struct PostIntent: AppIntent"]),
  sup("ios.sirikit.intent", "SiriKit intent", "Intents.INIntent", "A custom SiriKit intent class (generated from an .intentdefinition).", []),
  sup("ios.sirikit.intent-response", "SiriKit intent response", "Intents.INIntentResponse", "The response class of a custom SiriKit intent.", []),
  fw({ id: "ios.sirikit.intent-handler", name: "SiriKit intent handler", definition: "A type that handles a custom SiriKit intent: it conforms to the generated XIntentHandling protocol.", appliesTo: ["type"], parents: [], detection: [{ method: "rule", reliability: "high", how: "lang.conforms to a protocol generated from an .intentdefinition" }], classifiers: ["ios.sirikit.intents"], examples: ["class SetBedTempIntentHandler: NSObject, SetBedTempIntentHandling"] }),
  sup("ios.appintents.entity", "App entity", "AppIntents.AppEntity / AppEnum", "A type exposed to App Intents as an entity or enum.", []),
  sup("ios.appintents.shortcuts-provider", "App shortcuts provider", "AppIntents.AppShortcutsProvider", "Declares App Shortcuts.", []),
  sup("ios.extension.principal", "Extension principal class", "NSExtensionRequestHandling / UNNotificationServiceExtension / NSExtensionPrincipalClass", "The class an app extension's Info.plist names as its principal class, or a known extension base class.", [], ["class ActionRequestHandler: NSObject, NSExtensionRequestHandling"], {
    classifiers: ["ios.rule.framework-supertypes", "ios.manifest.plist"],
  }),

  // ---- tests --------------------------------------------------------------------------------------------
  sup("ios.xctest.case", "XCTest case", "XCTest.XCTestCase", "An XCTestCase subclass.", [], ["final class CountriesInteractorTests: XCTestCase"]),
  fw({
    id: "ios.swift-testing.suite", name: "Swift Testing suite", definition: "A type annotated @Suite, or a type with an @Test method.", appliesTo: ["type"], parents: [],
    detection: ATTR("attribute Suite on the type, or attribute Test on a member function"), classifiers: ["ios.rule.framework-attributes"], examples: ["@Suite struct TimelineTests"],
  }),

  // ---- third-party UI frameworks ------------------------------------------------------------------------
  sup("ios.texture.node", "Texture node", "AsyncDisplayKit.ASDisplayNode", "A Texture (AsyncDisplayKit) node subclass: a UI element outside UIKit's view hierarchy.", [], ["final class ChatMessageNode: ASDisplayNode"]),
];
