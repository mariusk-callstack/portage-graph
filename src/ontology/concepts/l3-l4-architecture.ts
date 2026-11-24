// L3: iOS architecture. Platform-specific architectural interpretations, defined only where the iOS construct carries
// semantics worth preserving below the unified label (HOW something is a screen: pushed controller vs SwiftUI
// destination vs hosted view; WHICH kind of view model). Platform-neutral roles whose iOS meaning is identical to the
// unified meaning (service, repository, data model, DI container, test) have no L3 twin: iOS classifiers emit the
// unified label directly, with iOS evidence. Duplicating them per platform would add names, not semantics.
//
// L4: unified application semantics. Platform-independent; derived from L2/L3 findings by unification classifiers
// (see `unification.ts`) or emitted directly from evidence. Every unified label keeps provenance to the platform
// findings it came from.
import type { Concept, Detection } from "../types.js";

type C = Omit<Concept, "layer" | "scope" | "appliesTo"> & Partial<Pick<Concept, "appliesTo">>;
const arch = (c: C): Concept => ({ layer: "L3.architecture", scope: "ios", appliesTo: ["type"], ...c });
const app = (c: C): Concept => ({ layer: "L4.application", scope: "unified", appliesTo: ["type"], ...c });
const S = (how: string, reliability: Detection["reliability"] = "high"): Detection => ({ method: "structure", reliability, how });
const R = (how: string, reliability: Detection["reliability"] = "high"): Detection => ({ method: "rule", reliability, how });
const N = (how: string): Detection => ({ method: "naming", reliability: "low", how });
const D = (how: string): Detection => ({ method: "derived", reliability: "high", how });

export const L3_CONCEPTS: Concept[] = [
  // ---- how a UI type is shown or held (facets; a type may have several) ---------------------------------
  arch({
    id: "ios.arch.shown", name: "How a UI type is shown", parents: [], classifiers: ["ios.arch.containment"], examples: [],
    definition: "The way the app shows or holds a UI type. Facets are facts about use; whether the type is a screen is derived from them.",
    detection: [S("one of the child facets holds")],
  }),
  arch({ id: "ios.arch.shown.pushed", name: "Pushed", parents: ["ios.arch.shown"], definition: "Pushed, shown in a detail column, or reached by a NavigationLink, a navigation destination or a call that navigates.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.modal", name: "Modal", parents: ["ios.arch.shown"], definition: "Presented over another screen: present, sheet, full-screen cover or popover.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.root", name: "Root", parents: ["ios.arch.shown"], definition: "Root of a window, scene or navigation stack.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.tab", name: "Tab", parents: ["ios.arch.shown"], definition: "A tab of a tab container.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.page", name: "Page", parents: ["ios.arch.shown"], definition: "A page of a page view controller. It may be a step of a flow or a part of the pager's screen.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.embedded", name: "Embedded", parents: ["ios.arch.shown"], definition: "Placed inside another controller: addChild, an embed segue, or its view added to another view.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
  arch({ id: "ios.arch.shown.overlay", name: "Overlay", parents: ["ios.arch.shown"], definition: "Root of a window raised above the app's own (a window level is set): pill, toast, inspector.", detection: [S("navigation, hosting and composition edges into the type")], classifiers: ["ios.arch.containment"], examples: [] }),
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
    notes: "A view inside the destination's body is a component, not a screen. A destination that is only a thin wrapper (its body is one other view) passes the screen to that view.",
  }),
  arch({
    id: "ios.arch.screen.view-controller", name: "Shown view controller",
    definition: "A view controller that is pushed, presented, shown, set as a window / navigation / tab root, the destination of a storyboard segue or the initial scene, or the principal class of a UI extension.",
    parents: ["ios.arch.screen"],
    detection: [S("target of an ios.uikit navigation edge, a hosting/root edge, or a segue"), S("an app view controller not built or embedded by another UI type (fallback, 0.5)", "medium")],
    classifiers: ["ios.arch.screens", "ios.arch.counter-evidence"], examples: ["navigationController?.pushViewController(ProjectPageViewController.configuredWith(...), animated: true)"],
  }),
  arch({
    id: "ios.arch.screen.hosted-view", name: "Hosted SwiftUI screen",
    definition: "A SwiftUI view passed as the rootView of a UIHostingController that is shown as a screen.",
    parents: ["ios.arch.screen"], detection: [S("target of ios.swiftui.hosts-root-view from a hosting controller that is itself shown")], classifiers: ["ios.arch.screens", "ios.arch.counter-evidence"],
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
    parents: [], excludes: ["ios.arch.screen"], detection: [S("target of ios.uikit.add-child, or held by a UI type and never a navigation target")], classifiers: ["ios.arch.screens"],
    examples: ["addChild(pageViewController); view.addSubview(pageViewController.view)"],
  }),
  arch({
    id: "ios.arch.container.navigation-stack", name: "iOS navigation stack container",
    definition: "A UINavigationController subclass, or a SwiftUI view whose body root is NavigationStack / NavigationView and that hosts other screens.",
    parents: [], detection: [R("UINavigationController supertype"), S("body root call is NavigationStack / NavigationView")], classifiers: ["ios.arch.containers"], examples: [],
  }),
  arch({
    id: "ios.arch.container.tabs", name: "iOS tab container",
    definition: "A UITabBarController subclass, or a SwiftUI view whose body root is TabView.",
    parents: [], detection: [R("UITabBarController supertype"), S("body root call is TabView")], classifiers: ["ios.arch.containers"], examples: ["struct AppView: View { var body: some View { TabView { ... } } }"],
  }),
  arch({
    id: "ios.arch.container.split", name: "iOS split container",
    definition: "A UISplitViewController subclass, or a SwiftUI view whose body root is NavigationSplitView.",
    parents: [], detection: [R("UISplitViewController supertype"), S("body root call is NavigationSplitView")], classifiers: ["ios.arch.containers"], examples: [],
  }),
  arch({
    id: "ios.arch.container.pager", name: "iOS pager container",
    definition: "A UIPageViewController subclass (pages are hosted children).",
    parents: [], detection: [R("UIPageViewController supertype")], classifiers: ["ios.arch.containers"], examples: [],
  }),

  // ---- state ---------------------------------------------------------------------------------------------
  arch({
    id: "ios.arch.shared-state", name: "Shared observable state", parents: [], classifiers: ["ios.arch.state-holders"], examples: ["final class MotionManager: ObservableObject (observed by several unrelated views)"],
    definition: "An observable object that three or more UI types own or observe and that is not named as a view model: state shared by views, not one screen's view model.",
    detection: [S("three or more distinct UI owners or observers")],
  }),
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
    definition: "A value type used in .navigationDestination(for: T.self) (or appended to a navigation path) to name a destination.",
    parents: [], detection: [S("the for: type of a navigationDestination")], classifiers: ["ios.arch.coordinators"], examples: ["enum RouterDestination: Hashable"],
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
    id: "app.ui", name: "UI element", definition: "Any artifact that defines user interface. Abstract parent of screen, component, navigator, dialog.",
    parents: [], detection: [D("any platform UI construct")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.screen", name: "Screen",
    definition: "A UI unit the user navigates to as a whole: a navigation destination, presented content, a tab or stack root, a scene root. Being a view or a view controller is not enough.",
    parents: ["app.ui"], excludes: ["app.component", "app.navigator", "app.dialog"],
    detection: [D("from ios.arch.screen.* (any route)")], classifiers: ["unify.labels"],
    examples: ["CountryDetails (pushed by NavigationLink)", "ProjectPageViewController (pushed)"],
    notes: "If an artifact is used both as a screen and inside another screen, it is a screen (screen takes precedence over component).",
  }),
  app({
    id: "app.component", name: "Component",
    definition: "A reusable UI piece composed into screens and never itself shown as a screen.",
    parents: ["app.ui"], excludes: ["app.screen", "app.navigator", "app.dialog"],
    detection: [D("a platform UI construct (SwiftUI view, UIView, embedded controller, representable) with no screen, navigator or dialog evidence")], classifiers: ["unify.labels"],
    examples: ["StatusRowView", "ProjectCardView"],
  }),
  app({
    id: "app.navigator", name: "Navigator", definition: "A container that hosts screens and manages moving between them (stack, tabs, split, pager). Not itself a screen.",
    parents: ["app.ui"], excludes: ["app.screen", "app.component", "app.dialog"], detection: [D("from ios.arch.container.*")], classifiers: ["unify.labels"], examples: [],
  }),
  app({ id: "app.navigator.stack", name: "Stack navigator", definition: "Push / pop navigation.", parents: ["app.navigator"], detection: [D("from ios.arch.container.navigation-stack")], classifiers: ["unify.labels"], examples: [] }),
  app({ id: "app.navigator.tabs", name: "Tab navigator", definition: "Sibling screens switched by tabs.", parents: ["app.navigator"], detection: [D("from ios.arch.container.tabs")], classifiers: ["unify.labels"], examples: ["AppView (TabView)"] }),
  app({ id: "app.navigator.split", name: "Split navigator", definition: "Master / detail columns.", parents: ["app.navigator"], detection: [D("from ios.arch.container.split")], classifiers: ["unify.labels"], examples: [] }),
  app({ id: "app.navigator.pager", name: "Pager", definition: "Swipeable pages.", parents: ["app.navigator"], detection: [D("from ios.arch.container.pager")], classifiers: ["unify.labels"], examples: [] }),
  app({
    id: "app.dialog", name: "Dialog", definition: "A transient window over a screen that is not a screen: an alert, action sheet or confirmation dialog type.",
    parents: ["app.ui"], excludes: ["app.screen", "app.component", "app.navigator"], detection: [D("from ios.uikit.view-controller.alert")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.preview", name: "Preview", definition: "Design-time preview code; not part of runtime behaviour.",
    parents: [], appliesTo: ["type", "file"], detection: [D("from ios.swiftui.preview-provider / ios.swiftui.preview")], classifiers: ["unify.labels"], examples: [],
  }),

  // ---- navigation logic -------------------------------------------------------------------------------------
  app({
    id: "app.navigation.coordinator", name: "Navigation coordinator", definition: "A non-UI object that decides navigation: coordinators, routers, flow controllers.",
    parents: [], excludes: ["app.ui", "app.data.model"], detection: [D("from ios.arch.coordinator / ios.arch.router")], classifiers: ["unify.labels"], examples: [],
  }),
  app({
    id: "app.route", name: "Route", definition: "A value that names a destination (route enum, path value, deep-link target).",
    parents: [], detection: [D("from ios.arch.route")], classifiers: ["unify.labels"], examples: [],
  }),

  // ---- state ------------------------------------------------------------------------------------------------
  app({
    id: "app.state.holder", name: "State holder", definition: "An object that holds UI-relevant state and logic that UI observes.",
    parents: [], excludes: ["app.ui", "app.data.model", "app.service"], detection: [D("from ios.arch.view-model.* / environment-state / tca.feature")], classifiers: ["unify.labels"], examples: [],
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
    id: "app.service", name: "Service", definition: "A non-UI object that performs work for others (networking, persistence, business logic) and is not itself state the UI observes.",
    parents: [], excludes: ["app.ui", "app.data.model"],
    detection: [S("behaviour: a class/actor with methods that uses two or more project types and is used by others; no UI, state or data-model evidence", "medium"), N("name ends Service / Manager / Client / Provider")],
    classifiers: ["ios.shape.counter-evidence", "ios.arch.services", "ios.naming.roles"], examples: ["CountriesWebRepository", "StreamWatcher"],
  }),
  app({ id: "app.service.use-case", name: "Use case / interactor", definition: "A service that implements one business operation (Clean Architecture interactor / use case).", parents: ["app.service"], detection: [N("name ends Interactor / UseCase"), S("called by a state holder, calls a repository")], classifiers: ["ios.arch.services", "ios.naming.roles"], examples: ["RealCountriesInteractor"] }),
  app({ id: "app.data.repository", name: "Repository", definition: "A service that wraps one or more data sources behind a domain-facing interface.", parents: ["app.service"], detection: [S("wraps a data source (holds or calls a data.source type)"), N("name ends Repository")], classifiers: ["ios.arch.data", "ios.naming.roles"], examples: ["RealCountriesDBRepository"] }),
  app({ id: "app.data.source", name: "Data source", definition: "A service that talks to a storage or transport directly.", parents: ["app.service"], detection: [S("uses a transport / storage API directly")], classifiers: ["ios.arch.data"], examples: [] }),
  app({ id: "app.data.source.api", name: "API client", definition: "A data source that performs network requests.", parents: ["app.data.source"], detection: [S("calls URLSession / Alamofire / Apollo / a generated API client directly")], classifiers: ["ios.arch.data"], examples: ["Service (KsApi)"] }),
  app({ id: "app.data.source.database", name: "Database", definition: "A data source over a database (Core Data, SwiftData, GRDB, Realm, SQLite).", parents: ["app.data.source"], detection: [D("from ios.arch.persistence-stack"), S("fetches / saves through a context")], classifiers: ["ios.arch.data", "unify.labels"], examples: [] }),
  app({ id: "app.data.source.key-value", name: "Key-value store", definition: "A data source over UserDefaults, Keychain or iCloud KVS.", parents: ["app.data.source"], detection: [S("wraps UserDefaults / Keychain (SecItem*) / NSUbiquitousKeyValueStore")], classifiers: ["ios.arch.data"], examples: [] }),
  app({ id: "app.data.source.file", name: "File store", definition: "A data source over files (FileManager, Data(contentsOf:), write(to:)).", parents: ["app.data.source"], detection: [S("reads / writes files through FileManager")], classifiers: ["ios.arch.data"], examples: [] }),
  app({
    id: "app.data.model", name: "Data model", definition: "A data shape that crosses a network, storage or feature boundary. UI state and small option enums are not data models.",
    parents: [], excludes: ["app.ui", "app.service", "app.state.holder", "app.navigation.coordinator"],
    detection: [R("Codable / SwiftData / Core Data / GRDB / Realm types used by a service or across modules"), S("value type used by two or more other types across features")],
    classifiers: ["ios.shape.counter-evidence", "ios.arch.data"], examples: ["struct Country: Codable"],
  }),
  app({ id: "app.data.model.dto", name: "DTO", definition: "A data model that mirrors a transport payload (decoded from / encoded to a network or file format).", parents: ["app.data.model"], detection: [R("Codable and used by an API client or decoded with JSONDecoder")], classifiers: ["ios.shape.counter-evidence", "ios.arch.data"], examples: [] }),
  app({ id: "app.data.model.entity", name: "Persistent entity", definition: "A data model stored in a database.", parents: ["app.data.model"], detection: [D("from ios.swiftdata.model / ios.coredata.managed-object / ios.grdb.record / ios.realm.object")], classifiers: ["ios.arch.data", "unify.labels"], examples: ["@Model class Draft"] }),
  app({ id: "app.data.model.error", name: "Error model", definition: "A type that represents a failure.", parents: ["app.data.model"], detection: [D("from swift.error")], classifiers: ["ios.arch.data", "unify.labels"], examples: ["enum APIError: Error"] }),
  app({
    id: "app.di.container", name: "Dependency container", definition: "An object whose job is to create and hand out dependencies (DI container, environment/dependencies struct, service locator).",
    parents: [], excludes: ["app.ui", "app.data.model"], detection: [S("holds three or more service-typed stored properties and is injected / passed to many types"), N("name ends Container / Dependencies / Environment / Resolver / Assembly")],
    classifiers: ["ios.arch.di", "ios.naming.roles"], examples: ["DIContainer (Countries)"],
  }),
  app({ id: "app.test", name: "Test code", definition: "Code that exists to test the app.", parents: [], appliesTo: ["type", "file", "function"], detection: [D("from ios.xctest.case / ios.swift-testing.suite / fs.test-source")], classifiers: ["ios.arch.tests", "unify.labels"], examples: [] }),
  app({ id: "app.test.mock", name: "Test double", definition: "A mock, stub, fake or spy standing in for a real dependency.", parents: ["app.test"], detection: [S("declared in test code or a mocks folder and conforms to / subclasses a project protocol or class"), N("name starts or ends Mock / Stub / Fake / Spy")], classifiers: ["ios.arch.tests"], examples: ["MockedCountriesWebRepository"] }),

  // ---- reach: how the app gets to an artifact -------------------------------------------------------------------
  app({ id: "app.entry", name: "Entry point", definition: "Where the system starts running app code.", parents: [], appliesTo: ["type", "target"], detection: [D("from entry-point constructs")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.entry.app", name: "App entry", definition: "The process entry (@main App / UIApplicationMain app delegate).", parents: ["app.entry"], detection: [D("from ios.swiftui.app + swift.main-entry, or the @main app delegate")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.lifecycle", name: "Lifecycle delegate", definition: "An app or scene lifecycle delegate.", parents: ["app.entry"], detection: [D("from ios.uikit.app-delegate / ios.uikit.scene-delegate")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.extension", name: "Extension entry", definition: "The principal class or @main type of an app extension (widget bundle, share extension, notification service).", parents: ["app.entry"], detection: [D("from ios.extension.principal / ios.widgetkit.widget-bundle")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.entry.intent", name: "Intent entry", definition: "An App Intent the system can invoke.", parents: ["app.entry"], detection: [D("from ios.appintents.intent")], classifiers: ["unify.reach", "unify.labels"], examples: [] }),
  app({ id: "app.root-view", name: "Root view", definition: "The first UI a scene shows.", parents: [], detection: [S("target of a scene-root edge")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.navigation-destination", name: "Navigation destination", definition: "The target of at least one navigation edge.", parents: [], detection: [S("in-degree of app.navigates-to > 0")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.deeplink-handler", name: "Deep-link handler", definition: "Code that receives an opened URL or user activity.", parents: [], appliesTo: ["type", "function"], detection: [S("source of app.handles-deeplink")], classifiers: ["unify.reach"], examples: [] }),
  app({ id: "app.test-only", name: "Test-only", definition: "Reachable only from test code.", parents: [], appliesTo: ["type", "file"], detection: [S("all incoming references come from test code")], classifiers: ["unify.reach"], examples: [] }),
  app({
    id: "app.unreachable", name: "Unreachable", definition: "Not referenced from any entry point, any other workspace code, or the framework (by supertype or attribute).",
    parents: [], appliesTo: ["type"], detection: [S("no incoming dependency edges and no framework entry evidence", "medium")], classifiers: ["unify.reach"], examples: [],
    notes: "Reflection, selectors, storyboards and string-keyed instantiation can reach code statically invisible; treat as a review hint.",
  }),
];
