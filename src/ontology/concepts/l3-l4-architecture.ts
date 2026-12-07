// The hierarchy is a DAG, not a tree: a label may have several parents when IS-A holds for each (a screen is a UI
// element and a navigation destination). Roles that can co-occur are never exclusive: a type can be a state holder and
// a service, an entity and its own data source, a screen in one place and an embedded component in another. Only
// alternatives of one kind exclude each other, and the validator requires them to be siblings.
//
// L3: iOS architecture. Platform-specific architectural interpretations, defined only where the iOS construct carries
// semantics worth preserving below the unified label (HOW something is a screen: pushed controller vs SwiftUI
// destination vs hosted view; WHICH kind of view model). Roles whose iOS meaning is the unified meaning (service,
// repository, data model, DI container, test) get a generated L3 twin (`ios.arch.<role>`, see TWINS): iOS classifiers
// emit the twin with iOS evidence and unification projects it one to one. So the unified layer is only ever derived.
//
// L4: unified application semantics. Platform-independent; derived only by unification classifiers (`unify.*`) from
// L2/L3 findings or from graph structure (see `unification.ts`). Every unified label keeps provenance to the platform
// findings it came from.
import type { Concept, Detection, PlatformId } from "../types.js";

type C = Omit<Concept, "layer" | "scope" | "appliesTo"> & Partial<Pick<Concept, "appliesTo">>;
const arch = (c: C): Concept => ({ layer: "L3.architecture", scope: "ios", appliesTo: ["type"], ...c });
const app = (c: C): Concept => ({ layer: "L4.application", scope: "unified", appliesTo: ["type"], ...c });
const S = (how: string, reliability: Detection["reliability"] = "high"): Detection => ({ method: "structure", reliability, how });
const R = (how: string, reliability: Detection["reliability"] = "high"): Detection => ({ method: "rule", reliability, how });
const N = (how: string): Detection => ({ method: "naming", reliability: "low", how });
const D = (how: string): Detection => ({ method: "derived", reliability: "high", how });

export const L3_CONCEPTS: Concept[] = [
  // ---- how an iOS artifact is a screen ------------------------------------------------------------------
  arch({
    id: "ios.arch.screen", name: "iOS screen (any route)",
    definition: "An iOS UI type that the app shows as a whole screen: it is navigated to, presented, set as a root, or reached by a segue. Abstract; one of the children says how.",
    parents: [], detection: [S("one of the child routes holds")], classifiers: ["ios.arch.screens"], examples: [],
  }),
  arch({
    id: "ios.arch.screen.swiftui-destination", name: "SwiftUI destination view",
    definition: "A SwiftUI view constructed as the destination of NavigationLink, the content of .navigationDestination, .sheet, .fullScreenCover or .popover, a NavigationStack / TabView root, or a WindowGroup root.",
    parents: ["ios.arch.screen"], detection: [S("the view is the target of an ios.swiftui navigation / hosting edge")], classifiers: ["ios.arch.screens"],
    examples: ["NavigationLink(destination: CountryDetails(country: c))", ".sheet(item: $route) { ReportView(...) }"],
    notes: "A view inside the destination's body is a component, not a screen. A destination that is only a thin wrapper (its body is one other view) passes the screen to that view, unless that view is a container generic over its View content (it lays out what it is given) or other UI also renders it as a part (a reused component the screen shows).",
  }),
  arch({
    id: "ios.arch.screen.view-controller", name: "Shown view controller",
    definition: "A view controller that is pushed, presented, shown, set as a window / navigation / tab root, the destination of a storyboard segue or the initial scene, or the principal class of a UI extension.",
    parents: ["ios.arch.screen"],
    detection: [S("target of an ios.uikit navigation edge, a hosting/root edge, or a segue"), S("an app view controller not built or embedded by another UI type (fallback, 0.5)", "medium")],
    classifiers: ["ios.arch.screens"], examples: ["navigationController?.pushViewController(ProjectPageViewController.configuredWith(...), animated: true)"],
  }),
  arch({
    id: "ios.arch.screen.storyboard-scene", name: "Storyboard screen scene", appliesTo: ["resource"],
    definition: "A storyboard scene of a content controller (viewController, tableViewController, collectionViewController, hostingController, …) that a segue or relationship reaches, the initial scene, a scene with a storyboard identifier, or one that starts segues: the screen as laid out in the storyboard, whatever its class. Its class, when it has a project one, is a shown view controller too.",
    parents: ["ios.arch.screen"], detection: [S("ios.ib.scene with a content controller element, target of ios.ib.segue / ios.ib.embed, initial, identified or starting segues; not of a container or alert class")], classifiers: ["ios.arch.screens"],
    examples: ["<tableViewController id=\"A9g-sp-S6T\" customClass=\"AddTSDPrinterViewController\"> reached by a show segue"],
  }),
  arch({
    id: "ios.arch.screen.hosted-view", name: "Hosted SwiftUI screen",
    definition: "A SwiftUI view passed as the rootView of a UIHostingController that is shown as a screen.",
    parents: ["ios.arch.screen"], detection: [S("target of ios.swiftui.hosts-root-view from a hosting controller that is itself shown")], classifiers: ["ios.arch.screens"],
    examples: ["present(UIHostingController(rootView: SettingsView()), animated: true)"],
  }),
  arch({
    id: "ios.arch.screen.wrapped-controller", name: "Wrapped controller screen",
    definition: "A view controller returned by a UIViewControllerRepresentable's makeUIViewController, when that representable is itself a screen (or the whole body of one).",
    parents: ["ios.arch.screen"], detection: [S("target of ios.swiftui.wraps-uikit from a representable that is a screen")], classifiers: ["ios.arch.screens"],
    examples: ["struct SafariView: UIViewControllerRepresentable { func makeUIViewController(...) -> SFSafariViewController }"],
  }),
  arch({
    id: "ios.arch.embedded-controller", name: "Embedded child controller",
    definition: "A view controller embedded in another controller's view (addChild, a container's child list) or held in a stored property of another UI type and never navigated to.",
    parents: [], detection: [S("target of ios.uikit.add-child, or held by a UI type and never a navigation target")], classifiers: ["ios.arch.screens"],
    examples: ["addChild(pageViewController); view.addSubview(pageViewController.view)"],
  }),
  arch({
    id: "ios.arch.container.navigation-stack", name: "iOS navigation stack container",
    definition: "A UINavigationController subclass or storyboard navigationController scene, or a SwiftUI view whose body root is NavigationStack / NavigationView and whose root content is another project view. With the root content written inline (`NavigationStack { List { ... } }`) the view is the screen, not a navigator over other screens.",
    appliesTo: ["type", "resource"], parents: [], detection: [R("UINavigationController supertype"), S("body root call is NavigationStack / NavigationView whose first content (not its arguments) constructs a project view")], classifiers: ["ios.arch.containers"], examples: [],
  }),
  arch({
    id: "ios.arch.container.tabs", name: "iOS tab container",
    definition: "A UITabBarController subclass or storyboard tabBarController scene, or a SwiftUI view whose body root is a TabView in the tab style (a paged TabView is a pager), or that hosts two or more tabs.",
    appliesTo: ["type", "resource"], parents: [], detection: [R("UITabBarController supertype"), S("body root call is TabView without .tabViewStyle(.page)"), S("two or more ios.swiftui.tab edges")], classifiers: ["ios.arch.containers"], examples: ["struct AppView: View { var body: some View { TabView { ... } } }"],
  }),
  arch({
    id: "ios.arch.container.split", name: "iOS split container",
    definition: "A UISplitViewController subclass or storyboard splitViewController scene, or a SwiftUI view whose body root is NavigationSplitView.",
    appliesTo: ["type", "resource"], parents: [], detection: [R("UISplitViewController supertype"), S("body root call is NavigationSplitView")], classifiers: ["ios.arch.containers"], examples: [],
  }),
  arch({
    id: "ios.arch.container.pager", name: "iOS pager container",
    definition: "A UIPageViewController subclass or storyboard pageViewController scene (pages are hosted children), or a SwiftUI view whose body root is a TabView with the page style whose pages are project views (inline pages make the view a screen or part that has pages).",
    appliesTo: ["type", "resource"], parents: [], detection: [R("UIPageViewController supertype"), S("body root call is TabView with .tabViewStyle(.page) / PageTabViewStyle() hosting project views")], classifiers: ["ios.arch.containers"], examples: ["TabView { PrintersView(); CamerasView() }.tabViewStyle(.page)"],
  }),

  // ---- state ---------------------------------------------------------------------------------------------
  arch({
    id: "ios.arch.view-model.observable", name: "Observable view model",
    definition: "An ObservableObject or @Observable class that a UI type owns or observes (@StateObject, @State, @ObservedObject, @Bindable, a stored property of a view controller) and that is not shared app-wide.",
    parents: [], detection: [S("target of ios.swiftui.state-object / observed-object / owns-state edges from a UI type")], classifiers: ["ios.arch.state-holders"],
    examples: ["@StateObject private var viewModel = TimelineViewModel()"],
  }),
  arch({
    id: "ios.arch.view-model.reactive", name: "Reactive (inputs/outputs) view model",
    definition: "A non-UI type held by a view controller whose type conforms to a project *ViewModelType / *ViewModelInputs / *ViewModelOutputs protocol (ReactiveSwift / RxSwift MVVM).",
    parents: [], detection: [S("held in a stored property of a UI type"), R("conforms to a project protocol named *ViewModel(Type|Inputs|Outputs)")], classifiers: ["ios.arch.state-holders"],
    examples: ["private let viewModel: ProjectPageViewModelType = ProjectPageViewModel()"],
  }),
  arch({
    id: "ios.arch.environment-state", name: "Environment-shared state",
    definition: "An observable object injected into the SwiftUI environment (.environment(obj) / .environmentObject(obj)) and read by several views: app-wide shared state.",
    parents: [], detection: [S("target of ios.swiftui.provides-environment and of two or more consuming edges")], classifiers: ["ios.arch.state-holders"],
    examples: [".environment(appAccountsManager)"],
  }),
  arch({
    id: "ios.arch.tca.feature", name: "TCA feature reducer",
    definition: "A TCA reducer: state, actions and effects of one feature, driven by a Store.",
    parents: [], detection: [D("from ios.tca.reducer")], classifiers: ["ios.arch.state-holders"], examples: ["@Reducer struct GameFeature"],
  }),

  // ---- navigation logic ------------------------------------------------------------------------------------
  arch({
    id: "ios.arch.coordinator", name: "UIKit coordinator",
    definition: "A non-UI class that decides navigation: it creates view controllers and pushes / presents them, or owns a navigation controller it drives.",
    parents: [], detection: [S("a non-UI type that is the source of ios.uikit push/present edges or owns a UINavigationController"), N("name ends in Coordinator / Router / Flow")],
    classifiers: ["ios.arch.coordinators"], examples: ["final class AppCoordinator { let navigationController: UINavigationController; func start() { ... push ... } }"],
  }),
  arch({
    id: "ios.arch.router", name: "SwiftUI router",
    definition: "An observable object that holds navigation state (a NavigationPath, a [Route] path array or a presented-sheet value) that views bind to.",
    parents: [], detection: [S("observable type with a stored NavigationPath / [T] path where T is a route type, bound by a NavigationStack(path:)")], classifiers: ["ios.arch.coordinators"],
    examples: ["@Observable final class RouterPath { var path: [RouterDestination] = [] }"],
  }),
  arch({
    id: "ios.arch.route", name: "SwiftUI route value",
    definition: "A value type used in .navigationDestination(for: T.self) (or appended to a navigation path) to name a destination, or an enum whose values pick what an item-driven sheet, cover or popover shows.",
    parents: [], detection: [S("the for: type of a navigationDestination"), S("the item type of .sheet / .fullScreenCover / .popover(item:) whose cases build the presented views")], classifiers: ["ios.arch.coordinators"], examples: ["enum RouterDestination: Hashable", "enum SheetDestination: Identifiable"],
  }),

  // ---- persistence -----------------------------------------------------------------------------------------
  arch({
    id: "ios.arch.persistence-stack", name: "Persistence stack owner",
    definition: "The type that creates and owns a Core Data NSPersistentContainer / NSManagedObjectContext stack, a SwiftData ModelContainer, a GRDB DatabaseQueue/Pool or a Realm configuration.",
    parents: [], detection: [S("constructs or stores NSPersistentContainer / ModelContainer / DatabaseQueue / DatabasePool / Realm")], classifiers: ["ios.arch.data"], examples: ["final class PersistenceController { let container: NSPersistentContainer }"],
  }),
];

export const L4_CONCEPTS: Concept[] = [
  // ---- UI ---------------------------------------------------------------------------------------------------
  app({
    id: "app.ui", appliesTo: ["type", "function", "property", "file", "resource"], name: "UI element", definition: "Any artifact that defines user interface. Abstract parent of screen, component, navigator, dialog and UI builder.",
    parents: [], detection: [D("any platform UI construct")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.screen", appliesTo: ["type", "function", "file", "resource"], name: "Screen",
    definition: "A UI unit the user navigates to as a whole: a navigation destination, presented content, a tab or stack root, a scene root, a storyboard scene a segue reaches. Being a view or a view controller is not enough.",
    parents: ["app.ui", "app.navigation-destination"], excludes: ["app.navigator", "app.dialog"],
    detection: [D("from ios.arch.screen.* (any route)")], classifiers: ["unify.labels"],
    examples: ["CountryDetails (pushed by NavigationLink)", "ProjectPageViewController (pushed)"],
    notes: "Screen and component are roles, not kinds: an artifact navigated to as a whole and also composed into another UI artifact's content carries both labels. A consumer that needs one role per artifact takes screen as the primary one.",
  }),
  app({
    id: "app.component", appliesTo: ["type", "function", "file", "resource"], name: "Component",
    definition: "A UI piece composed into another UI artifact's content (a view in a body, a subview, a child controller, a cell). It may also be a screen elsewhere: an artifact can play both roles. A wrapper that shows a screen (a hosting controller, a representable) does not make that screen a component.",
    parents: ["app.ui"], excludes: ["app.navigator", "app.dialog"],
    detection: [D("a platform UI construct (SwiftUI view, UIView, embedded controller, representable) with no screen, navigator or dialog evidence"), D("a screen that another UI type composes into its content (not from previews or tests, and not from a parent that also navigates to or hosts it)"), D("a SwiftUI view modifier, toolbar content type, style or custom layout (outside tests and previews): UI a view applies to or places in its own content")], classifiers: ["unify.labels"],
    examples: ["StatusRowView", "ProjectCardView", "CardBackgroundModifier", "ToolbarTab (ToolbarContent)", "a storyboard bar button item sending addPrinter:"],
  }),
  app({
    id: "app.navigator", appliesTo: ["type", "function", "file", "resource"], name: "Navigator", definition: "A container that hosts screens and manages moving between them (stack, tabs, split, pager). Not itself a screen.",
    parents: ["app.ui"], excludes: ["app.screen", "app.component", "app.dialog"], detection: [D("from ios.arch.container.*")], classifiers: ["unify.labels"], examples: [],
  }),
  app({ id: "app.navigator.stack", appliesTo: ["type", "function", "file", "resource"], name: "Stack navigator", definition: "Push / pop navigation.", parents: ["app.navigator"], detection: [D("from ios.arch.container.navigation-stack")], classifiers: ["unify.labels"], examples: [] }),
  app({ id: "app.navigator.tabs", appliesTo: ["type", "function", "file", "resource"], name: "Tab navigator", definition: "Sibling screens switched by tabs.", parents: ["app.navigator"], detection: [D("from ios.arch.container.tabs")], classifiers: ["unify.labels"], examples: ["AppView (TabView)"] }),
  app({ id: "app.navigator.split", appliesTo: ["type", "function", "file", "resource"], name: "Split navigator", definition: "Master / detail columns.", parents: ["app.navigator"], detection: [D("from ios.arch.container.split")], classifiers: ["unify.labels"], examples: [] }),
  app({ id: "app.navigator.pager", appliesTo: ["type", "function", "file", "resource"], name: "Pager", definition: "Swipeable pages.", parents: ["app.navigator"], detection: [D("from ios.arch.container.pager")], classifiers: ["unify.labels"], examples: [] }),
  app({
    id: "app.dialog", appliesTo: ["type", "function", "file"], name: "Dialog", definition: "A transient window over a screen that is not a screen: an alert, action sheet or confirmation dialog type.",
    parents: ["app.ui"], excludes: ["app.screen", "app.component", "app.navigator"], detection: [D("from ios.uikit.view-controller.alert")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.ui.builder", appliesTo: ["function", "property", "type"], name: "UI builder",
    definition: "A function or computed property outside any UI type that builds UI for whoever uses it: a route or tab enum's view builder (`AppTab.makeContentView()`, `Route.view`), a view-modifier function (`extension View { func withAppRouter() -> some View }`); or a table / collection data source object that builds its view's cells (`final class MovieCreditsDataSource: NSObject, UICollectionViewDataSource`). Not a screen or a component itself: the UI it renders, hosts or navigates to is what its callers get.",
    parents: ["app.ui"], excludes: ["app.screen", "app.component", "app.navigator", "app.dialog"],
    detection: [D("from ios.swiftui.view-builder on a member whose owner is not a UI type (view, view modifier, toolbar content, style, layout, app, scene, controller), outside tests and previews")], classifiers: ["unify.labels"],
    examples: ["AppTab.makeContentView()", "View.withSheetDestinations(sheetDestinations:routerPath:)"],
  }),
  app({
    id: "app.preview", name: "Preview", definition: "Design-time preview code; not part of runtime behaviour. It is UI (it renders the views it previews), but not the app's own.",
    parents: ["app.ui"], appliesTo: ["type", "file"], detection: [D("from ios.swiftui.preview-provider / ios.swiftui.preview")], classifiers: ["unify.labels"], examples: [],
  }),

  // ---- navigation logic -------------------------------------------------------------------------------------
  app({
    id: "app.navigation.coordinator", name: "Navigation coordinator", definition: "A non-UI object that decides navigation: coordinators, routers, flow controllers.",
    parents: [], detection: [D("from ios.arch.coordinator / ios.arch.router")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.route", appliesTo: ["type", "function", "file"], name: "Route", definition: "A value that names a destination (route enum, path value, deep-link target).",
    parents: [], detection: [D("from ios.arch.route")], classifiers: ["unify.labels"], examples: [],
  }),

  // ---- state ------------------------------------------------------------------------------------------------
  app({
    id: "app.state.holder", name: "State holder", definition: "An object that holds UI-relevant state and logic that UI observes.",
    parents: [], detection: [D("from ios.arch.view-model.* / environment-state / tca.feature")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.state.holder.view-model", name: "View model", definition: "A state holder dedicated to one screen or component.",
    parents: ["app.state.holder"], excludes: ["app.state.holder.store"], detection: [D("from ios.arch.view-model.observable / .reactive")], classifiers: ["unify.labels"],
    examples: ["TimelineViewModel"],
  }),
  app({
    id: "app.state.holder.store", name: "Store", definition: "A state holder shared across screens (app-wide or feature-wide state container).",
    parents: ["app.state.holder"], excludes: ["app.state.holder.view-model"], detection: [D("from ios.arch.environment-state")], classifiers: ["unify.labels"],
    examples: ["AppAccountsManager injected at the root"],
  }),

  // ---- logic and data -----------------------------------------------------------------------------------------
  app({
    id: "app.service", name: "Service", definition: "A non-UI object that performs work for others (networking, persistence, business logic). It may also be a state holder: an observable store or a reactive view model that performs work for others plays both roles.",
    parents: [], detection: [S("behaviour: a class/actor with methods that uses two or more project types and is used by others; no UI, state or data-model evidence", "medium"), N("name ends Service / Manager / Client / Provider")],
    classifiers: ["ios.arch.services", "ios.naming.roles"], examples: ["CountriesWebRepository", "StreamWatcher"],
  }),
  app({ id: "app.service.use-case", name: "Use case / interactor", definition: "A service that implements one business operation (Clean Architecture interactor / use case).", parents: ["app.service"], detection: [N("name ends Interactor / UseCase"), S("called by a state holder, calls a repository")], classifiers: ["ios.arch.services", "ios.naming.roles"], examples: ["RealCountriesInteractor"] }),
  app({ id: "app.data.repository", name: "Repository", definition: "A service that wraps one or more data sources behind a domain-facing interface.", parents: ["app.service"], detection: [S("wraps a data source (holds or calls a data.source type)"), N("name ends Repository")], classifiers: ["ios.arch.data", "ios.naming.roles"], examples: ["RealCountriesDBRepository"] }),
  app({ id: "app.data.source", name: "Data source", definition: "A service that talks to a storage or transport directly.", parents: ["app.service"], detection: [S("uses a transport / storage API directly")], classifiers: ["ios.arch.data"], examples: [] }),
  app({ id: "app.data.source.api", name: "API client", definition: "A data source that performs network requests itself (through URLSession, an HTTP or GraphQL client). The endpoint descriptions and request / GraphQL operation values it sends are not API clients (an operation with its payload types is a DTO).", parents: ["app.data.source"], detection: [S("calls URLSession / Alamofire / Apollo / a generated API client directly")], classifiers: ["ios.arch.data"], examples: ["Service (KsApi)"] }),
  app({ id: "app.data.source.database", name: "Database", definition: "A data source over a database (Core Data, SwiftData, GRDB, Realm, SQLite).", parents: ["app.data.source"], detection: [D("from ios.arch.persistence-stack"), S("fetches / saves through a context")], classifiers: ["ios.arch.data", "unify.labels"], examples: [] }),
  app({ id: "app.data.source.key-value", name: "Key-value store", definition: "A data source over UserDefaults, Keychain or iCloud KVS.", parents: ["app.data.source"], detection: [S("wraps UserDefaults / Keychain (SecItem*) / NSUbiquitousKeyValueStore")], classifiers: ["ios.arch.data"], examples: [] }),
  app({ id: "app.data.source.file", name: "File store", definition: "A data source over files (FileManager, Data(contentsOf:), write(to:)).", parents: ["app.data.source"], detection: [S("reads / writes files through FileManager")], classifiers: ["ios.arch.data"], examples: [] }),
  app({
    id: "app.data.model", name: "Data model", definition: "A data shape that crosses a network, storage or feature boundary. UI state and small option enums are not data models.",
    parents: [], detection: [R("Codable / SwiftData / Core Data / GRDB / Realm types used by a service or across modules"), S("value type used by two or more other types across features")],
    classifiers: ["ios.arch.data"], examples: ["struct Country: Codable"],
  }),
  app({ id: "app.data.model.dto", name: "DTO", definition: "A data model that mirrors a transport payload (decoded from / encoded to a network or file format).", parents: ["app.data.model"], detection: [R("Codable and used by an API client or decoded with JSONDecoder")], classifiers: ["ios.arch.data"], examples: [] }),
  app({ id: "app.data.model.entity", name: "Persistent entity", definition: "A data model stored in a database.", parents: ["app.data.model"], detection: [D("from ios.swiftdata.model / ios.coredata.managed-object / ios.grdb.record / ios.realm.object")], classifiers: ["ios.arch.data", "unify.labels"], examples: ["@Model class Draft"] }),
  app({ id: "app.data.model.error", name: "Error model", definition: "A type that represents a failure.", parents: ["app.data.model"], detection: [D("from swift.error")], classifiers: ["ios.arch.data", "unify.labels"], examples: ["enum APIError: Error"] }),
  app({
    id: "app.di.container", name: "Dependency container", definition: "An object whose job is to create and hand out dependencies (DI container, environment/dependencies struct, service locator).",
    parents: [], detection: [S("holds three or more service-typed stored properties and is injected / passed to many types"), N("name ends Container / Dependencies / Environment / Resolver / Assembly")],
    classifiers: ["ios.arch.di", "ios.naming.roles"], examples: ["DIContainer (Countries)"],
  }),
  app({ id: "app.test", name: "Test code", definition: "Code that exists to test the app.", parents: [], appliesTo: ["type", "file", "function"], detection: [D("from ios.xctest.case / ios.swift-testing.suite / fs.test-source")], classifiers: ["ios.arch.tests", "unify.labels"], examples: [] }),
  app({ id: "app.test.mock", name: "Test double", definition: "A mock, stub, fake or spy standing in for a real dependency.", parents: ["app.test"], detection: [S("declared in test code or a mocks folder and conforms to / subclasses a project protocol or class"), N("name starts or ends Mock / Stub / Fake / Spy")], classifiers: ["ios.arch.tests"], examples: ["MockedCountriesWebRepository"] }),

  // ---- reach: how the app gets to an artifact -------------------------------------------------------------------
  app({ id: "app.entry", name: "Entry point", definition: "Where the system starts running app code.", parents: [], appliesTo: ["type", "target"], detection: [D("from entry-point constructs")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.entry.app", name: "App entry", definition: "The process entry (@main App / UIApplicationMain app delegate).", parents: ["app.entry"], detection: [D("from ios.swiftui.app + swift.main-entry, or the @main app delegate")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.lifecycle", name: "Lifecycle delegate", definition: "An app or scene lifecycle delegate.", parents: ["app.entry"], detection: [D("from ios.uikit.app-delegate / ios.uikit.scene-delegate")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.extension", name: "Extension entry", definition: "The principal class or @main type of an app extension (widget bundle, share extension, notification service), or a widget the system instantiates and renders (each Widget of a bundle).", parents: ["app.entry"], detection: [D("from ios.extension.principal / ios.widgetkit.widget-bundle / ios.widgetkit.widget")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.intent", name: "Intent entry", definition: "An App Intent the system can invoke.", parents: ["app.entry"], detection: [D("from ios.appintents.intent")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.root-view", appliesTo: ["type", "function", "file"], name: "Root view", definition: "The first UI a scene shows.", parents: [], detection: [S("target of a scene-root edge")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.navigation-destination", appliesTo: ["type", "function", "file"], name: "Navigation destination", definition: "Something the user can be taken to: every screen (by IS-A), and any other target of a navigation edge.", parents: [], detection: [S("in-degree of app.navigates-to > 0")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.deeplink-handler", name: "Deep-link handler", definition: "Code that receives an opened URL or user activity.", parents: [], appliesTo: ["type", "function"], detection: [S("source of app.handles-deeplink")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.test-only", rigidity: "derived-query", name: "Test-only", definition: "Reachable only from test code.", parents: [], appliesTo: ["type", "file"], detection: [S("all incoming references come from test code")], classifiers: ["unify.reach"], examples: [] }),
  app({
    id: "app.unreachable", rigidity: "derived-query", name: "Unreachable", definition: "Not referenced from any entry point, any other workspace code, or the framework (by supertype or attribute).",
    parents: [], appliesTo: ["type"], detection: [S("no incoming dependency edges and no framework entry evidence", "medium")], classifiers: ["unify.reach"], examples: [],
    notes: "Reflection, selectors, storyboards and string-keyed instantiation can reach code statically invisible; treat as a review hint.",
  }),
];

/** Unified roles whose iOS evidence is the same role: each gets an L3 twin `ios.arch.<role>` and a one-to-one projection. */
export const TWINS = ["app.service", "app.service.use-case", "app.data.repository", "app.data.source", "app.data.source.api", "app.data.source.database", "app.data.source.key-value", "app.data.source.file", "app.data.model", "app.data.model.dto", "app.di.container", "app.test", "app.test.mock", "app.data.model.error", "app.test-only", "app.unreachable"];
/** Twins whose iOS evidence comes from a classifier the unified concept does not list. */
const TWIN_CLASSIFIERS: Record<string, string[]> = { "app.data.model.error": ["ios.arch.errors"], "app.test-only": ["ios.arch.reach"], "app.unreachable": ["ios.arch.reach"] };
/** A platform's L3 twin of a unified role: `<platform>.arch.<role>`. */
export const twinOf = (unified: string, platform: PlatformId = "ios") => `${platform}.arch.${unified.slice(4)}`;
/**
 * Generate a platform's twins of the TWINS roles, each with that platform's classifiers. A new platform calls this
 * with its own classifier ids; the unified concepts are not touched (they are fed by every platform's twins).
 */
export function platformTwins(platform: PlatformId, platformName: string, classifiersOf: (unified: Concept) => string[]): Concept[] {
  return TWINS.map((id) => {
    const u = L4_CONCEPTS.find((c) => c.id === id)!;
    return {
      ...u, id: twinOf(id, platform), layer: "L3.architecture", scope: platform, name: `${u.name} (${platformName} evidence)`,
      parents: u.parents.filter((p) => TWINS.includes(p)).map((p) => twinOf(p, platform)), excludes: undefined, classifiers: classifiersOf(u),
      detection: id === "app.test" ? [S("declared in test code (test target or test folder)")] : id === "app.data.model.error" ? [R("conforms to Error; not UI, not a service, not test code")] : u.detection.filter((d) => d.method !== "derived"),
    };
  });
}
// iOS: the twins carry the evidence classifiers the unified concepts used to list
const IOS_TWIN_CLASSIFIERS = new Map(TWINS.map((id) => { const u = L4_CONCEPTS.find((c) => c.id === id)!; return [id, TWIN_CLASSIFIERS[id] ?? u.classifiers.filter((k) => !k.startsWith("unify."))]; }));
L3_CONCEPTS.push(...platformTwins("ios", "iOS", (u) => IOS_TWIN_CLASSIFIERS.get(u.id)!));
for (const id of TWINS) {
  const u = L4_CONCEPTS.find((c) => c.id === id)!;
  u.classifiers = ["unify.labels", ...u.classifiers.filter((k) => k.startsWith("unify.") && k !== "unify.labels" && !TWIN_CLASSIFIERS[id])];
  u.detection = [D(`from the platform twin (<platform>.arch.${id.slice(4)})`), ...u.detection.filter((d) => d.method === "derived")];
}
for (const c of L4_CONCEPTS) c.classifiers = c.classifiers.filter((k) => k.startsWith("unify."));

/**
 * The unified roles a language model may vote for (classifier model.roles, src/llm/role-votes.ts): a separate
 * correlation group whose cached, unanimous answers fill types the rules left without a role and confirm single-group
 * role findings.
 */
export const MODEL_ROLE_CHOICES = [
  "app.screen", "app.component", "app.navigator", "app.dialog", "app.navigation.coordinator", "app.route",
  "app.state.holder.view-model", "app.state.holder.store", "app.service", "app.service.use-case", "app.data.repository",
  "app.data.source.api", "app.data.source.database", "app.data.source.key-value", "app.data.source.file",
  "app.data.model", "app.data.model.dto", "app.data.model.entity", "app.data.model.error", "app.di.container",
] as const;
for (const id of MODEL_ROLE_CHOICES) {
  const u = L4_CONCEPTS.find((c) => c.id === id)!;
  u.classifiers = [...u.classifiers, "model.roles"];
  u.detection = [...u.detection, { method: "model", reliability: "medium", how: "unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave" }];
}

/** Domain dimension: the business feature an artifact belongs to. The written form of an instance is domain:<name>. */
L4_CONCEPTS.push({
  id: "domain.feature", layer: "L4.application", scope: "unified", dimension: "domain", name: "Domain feature", appliesTo: ["type", "file", "function", "directory", "target", "module"], parents: [],
  definition: "The business domain or feature the artifact belongs to (Profile, Checkout, Onboarding), in attribute `name`. Not derivable from syntax: classified by a language model (an agent, through the MCP tool classify_domain) or an engineer, each classification with its own confidence.",
  detection: [{ method: "model", reliability: "medium", how: "an agent reads the code and names the feature; recorded in .portage/domains.json" }],
  classifiers: ["model.domain"], examples: ["ProfileScreen → domain:Profile (0.7, by llm)"],
});
