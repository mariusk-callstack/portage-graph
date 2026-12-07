// Gaps found in the 2026-12-04 edge-coherence round (PG-112 …): IceCubes' graph read edge by edge against the
// ontology's endpoints and against what the code does. Each case is taken from IceCubes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";

async function buildFiles(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "pg-edges-"));
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
  try { return await build(root, { out: false, cache: false, useRecordedIndex: false }); } finally { rmSync(root, { recursive: true, force: true }); }
}
const PKG = `// swift-tools-version:5.9
import PackageDescription
let package = Package(name: "Kit", targets: [.target(name: "Kit", path: "Sources/Kit")])
`;
type R = Awaited<ReturnType<typeof buildFiles>>;
const edges = (r: R, type: string, from?: string) => r.graph.edges().filter((e) => e.type === type && e.status !== "denied" && (!from || e.source === from)).map((e) => `${e.source.replace(/^.*\//, "")} -> ${e.target.replace(/^.*\//, "")}`).sort();
const labels = (r: R, id: string) => (r.graph.node(id)?.labels ?? []).filter((l) => l.status !== "denied").map((l) => l.label);

describe("PG-112 tab content reached through a builder call", () => {
  it("IceCubes: `TabView { ForEach(tabs) { tab in Tab(value: tab) { makeTabContent(for: tab) } } }`, the builder calling `tab.makeContentView()`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Tabs.swift": `import SwiftUI
enum AppTab: Hashable, CaseIterable {
  case timeline, explore
  @ViewBuilder
  func makeContentView() -> some View {
    switch self {
    case .timeline:
      TimelineTab()
    case .explore:
      ExploreTab()
    }
  }
}
struct TimelineTab: View { var body: some View { NavigationStack { TimelineView() } } }
struct ExploreTab: View { var body: some View { NavigationStack { ExploreView() } } }
struct TimelineView: View { var body: some View { Text("t") } }
struct ExploreView: View { var body: some View { Text("e") } }
struct ToastView: View { var body: some View { Text("toast") } }
struct AppView: View {
  @State var selected: AppTab = .timeline
  var body: some View { tabBarView }
  @ViewBuilder
  var tabBarView: some View {
    TabView(selection: $selected) {
      ForEach(AppTab.allCases, id: \\.self) { tab in
        Tab(value: tab) {
          makeTabContent(for: tab)
        } label: {
          Text("x")
        }
      }
    }
  }
  @ViewBuilder
  private func makeTabContent(for tab: AppTab) -> some View {
    tab.makeContentView()
      .overlay(alignment: .top) { ToastView() }
  }
}
`,
    });
    // the tabs are the builder's top-level output; the toast in its `.overlay` decorates every tab, it is not one
    expect(edges(r, "ios.swiftui.tab")).toEqual(["AppView -> ExploreTab", "AppView -> TimelineTab"]);
    expect(labels(r, "t:Kit/AppView")).toContain("app.navigator.tabs");
    expect(labels(r, "t:Kit/ToastView")).not.toContain("app.screen");
  }, 300_000);
});

describe("PG-113 a wrapper that puts its callers' content in a stack is the stack navigator", () => {
  it("IceCubes: `NavigationTab { ListsListView() }`, NavigationTab's body `NavigationStack(path:) { content() }`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Tabs.swift": `import SwiftUI
struct NavigationTab<Content: View>: View {
  var content: () -> Content
  init(@ViewBuilder content: @escaping () -> Content) { self.content = content }
  var body: some View { NavigationStack { content() } }
}
struct ListsListView: View { var body: some View { Text("l") } }
struct MetricsView: View { var body: some View { Text("m") } }
enum AppTab {
  case lists, metrics
  @ViewBuilder
  func makeContentView() -> some View {
    switch self {
    case .lists: NavigationTab { ListsListView() }
    case .metrics: NavigationTab { MetricsView() }
    }
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.stack-root")).toEqual(["NavigationTab -> ListsListView", "NavigationTab -> MetricsView"]);
    expect(labels(r, "t:Kit/NavigationTab")).toContain("app.navigator.stack");
    expect(labels(r, "t:Kit/NavigationTab")).not.toContain("app.screen");
    expect(labels(r, "t:Kit/ListsListView")).toContain("app.screen");
  }, 300_000);
});

describe("PG-114 the root of a stack a presented view owns is part of that screen", () => {
  it("IceCubes: `.sheet { StatusRowSelectableTextView() }`, whose body is `NavigationStack { SelectableText() .toolbar { … } }`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
import UIKit
struct SelectableText: UIViewRepresentable {
  func makeUIView(context: Context) -> UITextView { UITextView() }
  func updateUIView(_ v: UITextView, context: Context) {}
}
struct SelectTextView: View {
  var body: some View { NavigationStack { SelectableText().navigationTitle("Select") } }
}
struct ListRoot: View { var body: some View { Text("r") } }
struct HomeTab: View { var body: some View { NavigationStack { ListRoot() } } }
struct RowView: View {
  @State var showText = false
  var body: some View { Text("row").sheet(isPresented: $showText) { SelectTextView() } }
}
`,
    });
    expect(edges(r, "ios.swiftui.stack-root")).toEqual(["HomeTab -> ListRoot"]);
    expect(edges(r, "ios.swiftui.body-child", "t:Kit/SelectTextView")).toEqual(["SelectTextView -> SelectableText"]);
    expect(labels(r, "t:Kit/SelectTextView")).toContain("app.screen");
    expect(labels(r, "t:Kit/SelectableText")).toContain("app.component");
  }, 300_000);
});

describe("PG-115 modifiers, toolbar content and UI builders are UI", () => {
  it("IceCubes: `.modifier(CardBackground())`, `.toolbar { ToolbarTab() }`, `extension View { func withAppRouter() }`, `AppTab.makeContentView()`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/UI.swift": `import SwiftUI
struct CardBackground: ViewModifier { func body(content: Content) -> some View { content.padding() } }
struct ToolbarTab: ToolbarContent {
  var body: some ToolbarContent { ToolbarItem(placement: .topBarLeading) { AvatarView() } }
}
struct AvatarView: View { var body: some View { Text("a") } }
struct DetailView: View { var body: some View { Text("d") } }
struct HomeView: View {
  var body: some View { Text("home").modifier(CardBackground()).toolbar { ToolbarTab() }.withAppRouter() }
}
enum Route: Hashable { case detail }
extension View {
  func withAppRouter() -> some View {
    navigationDestination(for: Route.self) { route in
      switch route {
      case .detail: DetailView()
      }
    }
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.body-child", "t:Kit/HomeView")).toEqual(["HomeView -> CardBackground", "HomeView -> ToolbarTab"]);
    expect(edges(r, "ios.swiftui.body-child", "t:Kit/ToolbarTab")).toEqual(["ToolbarTab -> AvatarView"]);
    expect(labels(r, "t:Kit/ToolbarTab")).toEqual(expect.arrayContaining(["ios.swiftui.toolbar-content", "app.component"]));
    expect(labels(r, "t:Kit/CardBackground")).toContain("app.component");
    const builder = r.graph.nodes().find((n) => n.id.endsWith("View#withAppRouter()"))!;
    expect(labels(r, builder.id)).toContain("app.ui.builder");
    expect(r.graph.edges().some((e) => e.source === builder.id && e.type === "ios.swiftui.navigation-destination" && e.target === "t:Kit/DetailView")).toBe(true);
    // a view's own builder members are its UI, not builders of their own
    expect(labels(r, "p:Kit/HomeView#body")).not.toContain("app.ui.builder");
  }, 300_000);
});

describe("PG-116 going back from a sheet a component presented returns to the screen that component is part of", () => {
  it("IceCubes: AccountDetailView's toolbar menu `CurrentUserMenuItems` presents EditAccountView, which calls `dismiss()`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
struct EditAccountView: View {
  @Environment(\\.dismiss) private var dismiss
  var body: some View { Button("Done") { dismiss() } }
}
struct CurrentUserMenuItems: View {
  @State private var editing = false
  var body: some View { Button("Edit") { editing = true }.sheet(isPresented: $editing) { EditAccountView() } }
}
struct AccountDetailView: View { var body: some View { VStack { Text("me"); CurrentUserMenuItems() } } }
struct ProfileTab: View { var body: some View { NavigationStack { AccountDetailView() } } }
`,
    });
    const back = r.graph.edges().filter((e) => e.type === "ios.swiftui.dismiss" && e.status !== "denied");
    expect(back.map((e) => `${e.source.replace(/^.*\//, "")} -> ${e.target.replace(/^.*\//, "")}`)).toEqual(["EditAccountView -> AccountDetailView"]);
    expect(back[0]!.attrs?.through).toBe("t:Kit/CurrentUserMenuItems");
  }, 300_000);
});

describe("PG-117 an enum whose values pick what a sheet shows is a route", () => {
  it("IceCubes: `.sheet(item: $router.presentedSheet) { destination in switch destination { case .about: AboutView() … } }`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
enum SheetDestination: Identifiable {
  case about, settings
  var id: String { "\\(self)" }
}
@Observable final class RouterPath { var presentedSheet: SheetDestination? }
struct AboutView: View { var body: some View { Text("a") } }
struct SettingsView: View { var body: some View { Text("s") } }
struct HomeView: View {
  @State private var router = RouterPath()
  var body: some View {
    Button("About") { router.presentedSheet = .about }
      .sheet(item: $router.presentedSheet) { destination in
        switch destination {
        case .about: AboutView()
        case .settings: SettingsView()
        }
      }
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.registers-route")).toEqual(["HomeView -> SheetDestination"]);
    expect(labels(r, "t:Kit/SheetDestination")).toContain("app.route");
  }, 300_000);
});

describe("PG-118 an extension's non-UI principal class is an entry, not hosted UI or a service", () => {
  it("IceCubes: NSExtensionPrincipalClass NotificationService (UNNotificationServiceExtension)", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/NotificationService.swift": `import UserNotifications
final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) { contentHandler(request.content) }
  func decrypt() {}
}
`,
    });
    // a package has no Info.plist: the type stands alone; its name alone must not make it a service
    expect(labels(r, "t:Kit/NotificationService")).not.toContain("app.service");
  }, 300_000);
});

describe("PG-119 a view observes an @Observable it holds in a plain stored property", () => {
  it("IceCubes: `struct MediaTabView: View { let fetcher: MediaTabFetcher }`, MediaTabFetcher an @Observable class", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
import Observation
@Observable final class MediaTabFetcher { var items: [String] = []; func load() {} }
final class PlainHelper { func run() {} }
struct MediaTabView: View {
  let fetcher: MediaTabFetcher
  let helper: PlainHelper
  var body: some View { List(fetcher.items, id: \\.self) { Text($0) } }
}
`,
    });
    expect(edges(r, "ios.swiftui.observes-object")).toEqual(["MediaTabView -> MediaTabFetcher"]);
  }, 300_000);
});

describe("PG-120 a preview that builds an in-memory container is not a data layer", () => {
  it("IceCubes: `struct AddTagGroupView_Previews: PreviewProvider { static var previews: some View { … .modelContainer(for: TagGroup.self, inMemory: true) } }`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
import SwiftData
@Model final class TagGroup { var title: String = ""; init() {} }
struct AddTagGroupView: View { var body: some View { Text("t") } }
struct AddTagGroupView_Previews: PreviewProvider {
  static var previews: some View { AddTagGroupView().modelContainer(container()) }
  static func container() -> ModelContainer { try! ModelContainer(for: TagGroup.self) }
}
`,
    });
    expect(labels(r, "t:Kit/AddTagGroupView_Previews")).not.toContain("app.data.source.database");
    expect(labels(r, "t:Kit/AddTagGroupView_Previews")).toContain("app.preview");
  }, 300_000);
});

describe("PG-122 a widget is an extension entry that hosts its view", () => {
  it("IceCubes: `struct AccountWidget: Widget { var body: some WidgetConfiguration { AppIntentConfiguration(…) { entry in AccountWidgetView(entry: entry) } } }`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Widget.swift": `import SwiftUI
import WidgetKit
struct Entry: TimelineEntry { let date: Date }
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: .now) }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry(date: .now)) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) { completion(Timeline(entries: [], policy: .never)) }
}
struct AccountWidgetView: View { let entry: Entry; var body: some View { Text(entry.date, style: .time) } }
struct AccountWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "account", provider: Provider()) { entry in
      AccountWidgetView(entry: entry)
    }
    .configurationDisplayName("Account")
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.scene-root")).toEqual(["AccountWidget -> AccountWidgetView"]);
    expect(labels(r, "t:Kit/AccountWidget")).toContain("app.entry.extension");
    expect(labels(r, "t:Kit/AccountWidgetView")).toEqual(expect.arrayContaining(["app.screen", "app.root-view"]));
  }, 300_000);
});

describe("PG-123 a component in many screens does not hide the screens that present directly", () => {
  it("ACHNBrowserUI: SettingsView is presented by TodayView and by a row shown in seven lists", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
struct SettingsView: View {
  @Environment(\\.dismiss) private var dismiss
  var body: some View { Button("Done") { dismiss() } }
}
struct Row: View {
  @State private var open = false
  var body: some View { Button("s") { open = true }.sheet(isPresented: $open) { SettingsView() } }
}
struct ListA: View { var body: some View { Row() } }
struct ListB: View { var body: some View { Row() } }
struct ListC: View { var body: some View { Row() } }
struct ListD: View { var body: some View { Row() } }
struct ListE: View { var body: some View { Row() } }
struct ListF: View { var body: some View { Row() } }
struct ListG: View { var body: some View { Row() } }
struct TodayView: View {
  @State private var open = false
  var body: some View { Button("s") { open = true }.sheet(isPresented: $open) { SettingsView() } }
}
struct Root: View {
  var body: some View {
    TabView {
      NavigationStack { TodayView() }
      NavigationStack { ListA() }
      NavigationStack { ListB() }
      NavigationStack { ListC() }
      NavigationStack { ListD() }
      NavigationStack { ListE() }
      NavigationStack { ListF() }
      NavigationStack { ListG() }
    }
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.dismiss")).toEqual(["SettingsView -> TodayView"]);
  }, 300_000);
});

describe("PG-124 test code hosting or showing views is not app structure", () => {
  it("Home Assistant: `window.rootViewController = UIHostingController(rootView: AssistView())` in a render test", async () => {
    const r = await buildFiles({
      "Package.swift": `// swift-tools-version:5.9
import PackageDescription
let package = Package(name: "Kit", targets: [.target(name: "Kit", path: "Sources/Kit"), .testTarget(name: "KitTests", dependencies: ["Kit"], path: "Tests/KitTests")])
`,
      "Sources/Kit/Views.swift": `import SwiftUI
import UIKit
public struct AssistView: View { public init() {}; public var body: some View { Text("a") } }
public final class SettingsViewController: UIViewController {}
`,
      "Tests/KitTests/AssistViewTests.swift": `import XCTest
import SwiftUI
import UIKit
@testable import Kit
final class AssistViewTests: XCTestCase {
  func testRenders() {
    let window = UIWindow()
    window.rootViewController = UIHostingController(rootView: AssistView())
    let nav = UINavigationController(rootViewController: SettingsViewController())
    nav.pushViewController(SettingsViewController(), animated: false)
  }
}
`,
    });
    const fromTests = r.graph.edges().filter((e) => e.status !== "denied" && e.source.includes("AssistViewTests") && /^ios\.(uikit|swiftui)\./.test(e.type));
    expect(fromTests.map((e) => e.type)).toEqual([]);
  }, 300_000);
});

describe("PG-125 a container holds its root; a screen wrapping what it presents hosts nothing", () => {
  it("Spend Stack / SwiftHub / Bark: inline and held containers, a root handed in as a parameter", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/VCs.swift": `import UIKit
final class AppNavigationController: UINavigationController {}
final class SnackbarController: UIViewController { init(rootViewController: UIViewController) { super.init(nibName: nil, bundle: nil) }; required init?(coder: NSCoder) { nil } }
final class EditViewController: UIViewController {}
final class ServerListViewController: UIViewController {}
final class ListViewController: UIViewController {
  func edit() { present(UINavigationController(rootViewController: EditViewController()), animated: true) }
  func servers() {
    let c = SnackbarController(rootViewController: AppNavigationController(rootViewController: ServerListViewController()))
    present(c, animated: true)
  }
}
final class Navigator {
  func show(target: UIViewController, sender: UIViewController) {
    let nav = AppNavigationController(rootViewController: target)
    sender.present(nav, animated: true)
  }
}
`,
    });
    expect(edges(r, "ios.uikit.root")).toEqual(["AppNavigationController -> ServerListViewController", "SnackbarController -> ServerListViewController"]);
    expect(edges(r, "ios.uikit.present")).toEqual(["ListViewController -> EditViewController", "ListViewController -> ServerListViewController"]);
  }, 300_000);
});

describe("PG-126 a scene enum's case picks the controller a navigator shows", () => {
  it("SwiftHub: `navigator.show(segue: .userDetails(viewModel: vm), sender: self)` over `get(segue:)`'s `case .userDetails: return UserViewController(…)`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Nav.swift": `import UIKit
final class UserViewController: UIViewController {}
final class RepoViewController: UIViewController {}
final class WebViewController: UIViewController {}
enum Transition { case navigation, modal, detail }
final class Navigator {
  enum Scene { case userDetails(name: String), repo, web }
  func get(segue: Scene) -> UIViewController? {
    switch segue {
    case .userDetails(let name): return UserViewController()
    case .repo: return RepoViewController()
    case .web:
      let vc = WebViewController()
      return vc
    }
  }
  func show(segue: Scene, sender: UIViewController?, transition: Transition = .navigation) {
    guard let target = get(segue: segue) else { return }
    show(target: target, sender: sender, transition: transition)
  }
  private func show(target: UIViewController, sender: UIViewController?, transition: Transition) {
    switch transition {
    case .navigation: sender?.navigationController?.pushViewController(target, animated: true)
    case .modal: sender?.present(target, animated: true)
    case .detail: sender?.showDetailViewController(target, sender: nil)
    }
  }
}
final class EventsViewController: UIViewController {
  let navigator = Navigator()
  func open() { navigator.show(segue: .userDetails(name: "x"), sender: self) }
  func web() { navigator.show(segue: .web, sender: self, transition: .modal) }
}
`,
    });
    expect(edges(r, "ios.uikit.push", "t:Kit/EventsViewController")).toEqual(["EventsViewController -> UserViewController"]);
    expect(edges(r, "ios.uikit.present", "t:Kit/EventsViewController")).toEqual(["EventsViewController -> WebViewController"]);
  }, 300_000);
});

describe("PG-127 storyboard scenes are screens and navigators", () => {
  it("OctoPod / Seafile: segues and relationships between scenes, a scene with no project class", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/VCs.swift": `import UIKit
final class InboxController: UIViewController {}
`,
      "Sources/Kit/Main.storyboard": `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="22155" targetRuntime="iOS.CocoaTouch" initialViewController="nav">
    <scenes>
        <scene sceneID="s1"><objects>
            <navigationController id="nav" sceneMemberID="viewController">
                <connections><segue destination="inbox" kind="relationship" relationship="rootViewController" id="g1"/></connections>
            </navigationController>
        </objects></scene>
        <scene sceneID="s2"><objects>
            <viewController id="inbox" customClass="InboxController" customModule="Kit" sceneMemberID="viewController">
                <connections><segue destination="tip" kind="show" identifier="showTip" id="g2"/></connections>
            </viewController>
        </objects></scene>
        <scene sceneID="s3"><objects>
            <tableViewController id="tip" sceneMemberID="viewController"/>
        </objects></scene>
        <scene sceneID="s4"><objects>
            <viewController id="orphan" sceneMemberID="viewController"/>
        </objects></scene>
    </scenes>
</document>
`,
    });
    const scene = (id: string) => r.graph.nodes().find((n) => n.id.endsWith(`Main.storyboard#${id}`))!.id;
    expect(labels(r, scene("nav"))).toEqual(expect.arrayContaining(["ios.arch.container.navigation-stack", "app.navigator.stack"]));
    expect(labels(r, scene("inbox"))).toEqual(expect.arrayContaining(["ios.arch.screen.storyboard-scene", "app.screen"]));
    expect(labels(r, scene("tip"))).toEqual(expect.arrayContaining(["ios.arch.screen.storyboard-scene", "app.screen"]));
    expect(labels(r, scene("orphan"))).not.toContain("app.screen");
    expect(labels(r, "t:Kit/InboxController")).toContain("app.screen");
  }, 300_000);
});

describe("PG-128 a menu screen pushing one of many controllers it builds reaches each", () => {
  it("compositional-layouts: `let vc: UIViewController?; switch item { case .jokes: vc = JokesViewController() … }` then push(vc)", async () => {
    const names = ["A", "B", "C", "D", "E", "F", "G", "H"].map((x) => `${x}ViewController`);
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Menu.swift": `import UIKit
${names.map((n) => `final class ${n}: UIViewController {}`).join("\n")}
enum Item { ${names.map((_, i) => `case k${i}`).join(", ")} }
final class MenuViewController: UIViewController {
  func open(_ item: Item) {
    let vc: UIViewController?
    switch item {
${names.map((n, i) => `    case .k${i}: vc = ${n}()`).join("\n")}
    }
    guard let viewController = vc else { return }
    navigationController?.pushViewController(viewController, animated: true)
  }
}
`,
    });
    expect(edges(r, "ios.uikit.push")).toEqual(names.map((n) => `MenuViewController -> ${n}`).sort());
  }, 300_000);
});

describe("PG-130 a storyboard control with no outlet is a component", () => {
  it("OctoPod: a bar button item sending addPrinter: to its scene's controller", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/VCs.swift": `import UIKit
final class PrintersViewController: UITableViewController {
  @IBAction func addPrinter(_ sender: Any) {}
}
`,
      "Sources/Kit/Main.storyboard": `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="22155" targetRuntime="iOS.CocoaTouch" initialViewController="list">
    <scenes>
        <scene sceneID="s1"><objects>
            <tableViewController id="list" customClass="PrintersViewController" customModule="Kit" sceneMemberID="viewController">
                <navigationItem key="navigationItem" title="Printers" id="ni1">
                    <barButtonItem key="rightBarButtonItem" systemItem="add" id="add1">
                        <connections><action selector="addPrinter:" destination="list" id="a1"/></connections>
                    </barButtonItem>
                </navigationItem>
            </tableViewController>
        </objects></scene>
    </scenes>
</document>
`,
    });
    const action = r.graph.edges().find((e) => e.type === "ios.ib.action" && e.status !== "denied")!;
    expect(action.target).toBe("f:Kit/PrintersViewController#addPrinter(_:)");
    expect(labels(r, action.source)).toEqual(expect.arrayContaining(["ios.ib.control", "app.component"]));
  }, 300_000);
});

describe("PG-131 a stack no navigator owns: previews and route builders render their content", () => {
  it("ACHNBrowserUI: `Route.makeSheetView()` → `NavigationStack { DodoCodeListView() }`; a preview wrapping its view in a stack", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
struct DodoCodeListView: View { var body: some View { Text("d") } }
struct ChoreListView: View { var body: some View { Text("c") } }
enum Route: Identifiable {
  case dodo
  var id: Int { 0 }
  @ViewBuilder func makeSheetView() -> some View {
    switch self { case .dodo: NavigationStack { DodoCodeListView() } }
  }
}
struct Root: View {
  @State var route: Route?
  var body: some View { Text("r").sheet(item: $route) { $0.makeSheetView() } }
}
struct ChoreListView_Previews: PreviewProvider { static var previews: some View { NavigationStack { ChoreListView() } } }
`,
    });
    expect(edges(r, "ios.swiftui.stack-root")).toEqual([]);
    expect(edges(r, "ios.swiftui.body-child")).toEqual(expect.arrayContaining(["ChoreListView_Previews#previews -> ChoreListView", "Route#makeSheetView() -> DodoCodeListView"]));
    expect(labels(r, "t:Kit/ChoreListView")).not.toContain("app.screen");
  }, 300_000);
});

describe("PG-132 a destination wrapped in a generic content wrapper is the content", () => {
  it("ACHNBrowserUI: `NavigationLink(destination: LazyView(ChoreListView()))`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Views.swift": `import SwiftUI
public struct LazyView<Content: View>: View {
  let build: () -> Content
  public init(_ build: @autoclosure @escaping () -> Content) { self.build = build }
  public var body: Content { build() }
}
struct ChoreListView: View { var body: some View { Text("c") } }
struct TodayChoresSection: View {
  var body: some View { NavigationLink(destination: LazyView(ChoreListView())) { Text("Chores") } }
}
`,
    });
    expect(edges(r, "ios.swiftui.navigation-link")).toEqual(["TodayChoresSection -> ChoreListView"]);
  }, 300_000);
});

describe("PG-133 a view model held as a protocol is its one implementation", () => {
  it("UpcomingMovies: `let viewModel: SignInViewModelProtocol` implemented only by SignInViewModel", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/SignIn.swift": `import UIKit
protocol SignInViewModelProtocol { func signIn() }
final class SignInViewModel: SignInViewModelProtocol { func signIn() {} }
protocol ProfileViewModelProtocol { func load() }
final class ProfileViewModel: ProfileViewModelProtocol { func load() {} }
final class DemoProfileViewModel: ProfileViewModelProtocol { func load() {} }
final class SignInViewController: UIViewController {
  let viewModel: SignInViewModelProtocol
  init(viewModel: SignInViewModelProtocol) { self.viewModel = viewModel; super.init(nibName: nil, bundle: nil) }
  required init?(coder: NSCoder) { nil }
}
final class ProfileViewController: UIViewController {
  let viewModel: ProfileViewModelProtocol
  init(viewModel: ProfileViewModelProtocol) { self.viewModel = viewModel; super.init(nibName: nil, bundle: nil) }
  required init?(coder: NSCoder) { nil }
}
`,
    });
    expect(edges(r, "ios.uikit.holds-view-model")).toEqual(["ProfileViewController -> ProfileViewModelProtocol", "SignInViewController -> SignInViewModel"]);
  }, 300_000);
});

describe("PG-134 non-UI code building a hosting controller to show it does not render the view", () => {
  it("NetNewsWire: `present(UIHostingController(rootView: SettingsView()))` in SceneCoordinator; a screen embedding a hosted part", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Code.swift": `import SwiftUI
import UIKit
struct SettingsView: View { var body: some View { Text("s") } }
struct BadgeView: View { var body: some View { Text("b") } }
final class SceneCoordinator {
  let root = UIViewController()
  func showSettings() { root.present(UIHostingController(rootView: SettingsView()), animated: true) }
}
final class ArticleViewController: UIViewController {
  override func viewDidLoad() {
    let host = UIHostingController(rootView: BadgeView())
    addChild(host)
    view.addSubview(host.view)
  }
}
`,
    });
    expect(edges(r, "ios.swiftui.hosts-root-view")).toEqual(["ArticleViewController -> BadgeView"]);
    expect(edges(r, "ios.uikit.present")).toEqual(["SceneCoordinator -> SettingsView"]);
  }, 300_000);
});

describe("PG-135 a data source object is a UI builder, not a service", () => {
  it("UpcomingMovies: `final class MovieCreditsDataSource: NSObject, UICollectionViewDataSource` dequeuing cells", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/DS.swift": `import UIKit
final class MovieCreditCell: UICollectionViewCell {}
final class CreditsViewModel { func count() -> Int { 0 } }
final class MovieCreditsDataSource: NSObject, UICollectionViewDataSource {
  let viewModel = CreditsViewModel()
  func collectionView(_ c: UICollectionView, numberOfItemsInSection s: Int) -> Int { viewModel.count() }
  func collectionView(_ c: UICollectionView, cellForItemAt i: IndexPath) -> UICollectionViewCell { c.dequeueReusableCell(withReuseIdentifier: "c", for: i) as! MovieCreditCell }
}
protocol CollectionViewDataSourcePrefetching: UICollectionViewDataSource {}
final class MovieCreditsViewController: UIViewController {
  let dataSource = MovieCreditsDataSource()
  let other = CreditsViewModel()
}
`,
    });
    expect(labels(r, "t:Kit/MovieCreditsDataSource")).toContain("app.ui.builder");
    expect(labels(r, "t:Kit/MovieCreditsDataSource")).not.toContain("app.service");
    expect(labels(r, "t:Kit/CollectionViewDataSourcePrefetching")).not.toContain("app.ui.builder");
  }, 300_000);
});
