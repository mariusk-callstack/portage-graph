import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildCache, type BuildResult } from "../src/build.js";
import type { ExtractCache } from "../src/ios/extract.js";
import { familyOf, RELATIONSHIPS, relationshipDisplay } from "../src/ontology/index.js";
import { globalId } from "../src/graph/snapshot.js";
import { buildContext } from "../src/graph/context.js";
import { checkShapes } from "../src/ontology/shapes.js";

const ROOT = resolve(__dirname, "fixtures/MiniApp");
let r: BuildResult;
const id = (name: string) => `t:MiniApp/${name}`;
const has = (name: string, label: string) => r.store.hasLabel(id(name), label);
const edge = (from: string, type: string, to: string) => r.store.edges(type, { from: id(from), to: id(to) }).length > 0;

describe("end to end on a fixture app (syntax only)", () => {
  beforeAll(async () => { r = await build(ROOT, { out: false }); }, 300_000);

  it("PG-002 every classifier read only what its catalog inputs declare", () => {
    expect(r.undeclaredReads).toEqual({});
  });

  it("the workspace's platform is detected and recorded", () => {
    expect(r.header.platforms).toEqual(["ios"]);
    expect(r.packs.map((p) => p.id)).toEqual(["ios"]);
  });
  it("project kind and structure", () => {
    // a SwiftPM executable package is tooling by its manifest (iOS apps ship from an app target / .iOSApplication product)
    expect(r.store.hasLabel("workspace:.", "build.kind.tooling")).toBe(true);
    expect(r.store.hasLabel("file:Package.swift", "fs.manifest.package-swift")).toBe(true);
    expect(r.store.hasLabel("file:Sources/MiniApp/Feed.swift", "fs.source.swift")).toBe(true);
  });
  it("framework labels from the supertype closure and attributes", () => {
    expect(has("FeedView", "ios.swiftui.view")).toBe(true);
    expect(has("FeedView", "ios.swiftui.native-view")).toBe(true);
    expect(has("MiniApp", "ios.swiftui.app")).toBe(true);
    expect(has("FeedViewModel", "ios.observation.observable")).toBe(true);
    expect(has("LegacyListViewController", "ios.uikit.view-controller")).toBe(true);
    expect(has("Item", "swift.codable")).toBe(true);
  });
  it("third-party delegates: external protocol plus a non-Apple import; project and Apple protocols excluded", () => {
    expect(has("CheckoutController", "ios.thirdparty.delegate")).toBe(true);
    expect(has("CheckoutController", "ios.framework.delegate")).toBe(false);
    expect(has("ReceiptList", "ios.thirdparty.delegate")).toBe(false);
    expect(has("TelemetrySink", "ios.thirdparty.delegate")).toBe(false);
  });
  it("UIKit navigation: system screens, maker factories, guard-let casts, presenting helpers", () => {
    const ext = (from: string, type: string, to: string) => r.store.edges(type, { from: id(from), to }).length > 0;
    expect(ext("SettingsScreenController", "ios.uikit.present", "x:MessageUI/MFMailComposeViewController")).toBe(true);
    expect(r.store.hasLabel("x:MessageUI/MFMailComposeViewController", "app.screen")).toBe(false); // an SDK screen is not a project screen
    expect(edge("SettingsScreenController", "ios.uikit.push", "SearchScreenController")).toBe(true);
  });
  it("a local name means the binding in scope at its use", () => {
    const shows = (type: string) => ["ShadowAlphaController", "ShadowBetaController", "ShadowGammaController"].filter((n) => edge("ShadowHostController", type, n));
    expect(shows("ios.uikit.push")).toEqual(["ShadowAlphaController"]);
    expect(shows("ios.uikit.present")).toEqual(["ShadowBetaController"]);
    expect(shows("ios.uikit.add-child")).toEqual(["ShadowGammaController"]);
  });
  it("three logical graphs over one store: source feeds platform feeds unified", () => {
    const layerOf = (t: string) => RELATIONSHIPS.find((x) => x.id === t)!.layer;
    for (const n of r.graph.nodes()) for (const l of n.labels) if (l.layer === "L4.application") expect(l.classifiers.every((k) => k.startsWith("unify."))).toBe(true);
    const app = r.graph.view("application"), plat = r.graph.view("platform"), src = r.graph.view("source");
    expect(src.order).toBe(r.graph.order);
    expect(app.nodes().every((n) => n.labels.length && n.labels.every((l) => l.layer === "L4.application"))).toBe(true);
    expect(app.edges().every((e) => layerOf(e.type) !== "L0.filesystem" && layerOf(e.type) !== "L1.language")).toBe(true);
    expect(src.edges().every((e) => layerOf(e.type) === "L0.filesystem" || layerOf(e.type) === "L1.language")).toBe(true);
    expect(plat.edges().every((e) => layerOf(e.type) === "L2.framework" || layerOf(e.type) === "L3.architecture")).toBe(true);
    expect(app.node(id("SettingsScreenController"))?.labels.map((l) => l.label)).toContain("app.screen");
    expect(app.edges().some((e) => e.source === id("SettingsScreenController") && (e.unified ?? e.type) === "app.navigates-to")).toBe(true);
    expect(app.edges().filter((e) => e.type === "ios.arch.calls" || e.type === "ios.arch.uses").every((e) => r.graph.node(e.source)!.kind === "type" && r.graph.node(e.target)!.kind === "type")).toBe(true);
    expect(app.edges().every((e) => app.node(e.source) && app.node(e.target))).toBe(true);
    const member = (owner: string, name: string) => r.graph.nodes().find((n) => (n.kind === "property" || n.kind === "function") && n.qname === `${owner}.${name}`);
    expect(member("FeedView", "body")!.labels.map((l) => l.term)).toEqual(expect.arrayContaining(["swift:ComputedProperty", "swiftui:Body"]));
    expect(member("ShadowHostController", "viewDidLoad")!.labels.map((l) => l.term)).toEqual(expect.arrayContaining(["uikit:LifecycleMethod"]));
    const lab = (n: string, l: string) => r.graph.node(id(n))!.labels.find((x) => x.label === l)!;
    expect(lab("FeedView", "ios.swiftui.view").basis).toBe("fact");
    expect(lab("SettingsScreenController", "app.screen").basis).toBe("derived");
    expect(lab("SettingsScreenController", "app.screen").from?.[0]).toMatch(/^ios:/); // a unified label names the platform label it came from
    expect(r.graph.nodes().flatMap((n) => n.labels).filter((l) => l.layer === "L4.application").every((l) => l.basis === "derived")).toBe(true);
    const noTests = r.graph.view("application", { tests: false });
    expect(noTests.nodes().some((n) => n.labels.some((l) => l.label === "app.test"))).toBe(false);
    expect(noTests.node(id("SettingsScreenController"))).toBeDefined();
    expect(r.graph.withLabel("uikit:ViewController").items.map((n) => n.id)).toEqual(r.graph.withLabel("ios.uikit.view-controller").items.map((n) => n.id));
    expect(r.graph.node(id("FeedView"))!.labels.find((l) => l.label === "ios.swiftui.view")?.term).toBe("swiftui:View");
    expect(r.graph.node(id("SettingsScreenController"))!.labels.length).toBeGreaterThan(app.node(id("SettingsScreenController"))!.labels.length); // one store: the view filters, it does not copy
  });
  it("resources inside resource files are nodes: assets, localized keys, Core Data entities", () => {
    const res = (file: string, name: string) => r.graph.node(`r:Sources/MiniApp/${file}#${name}`);
    expect(res("Assets.xcassets", "Brand/Logo")!.labels.map((l) => l.term)).toContain("fs:ImageSet"); // namespaced folder
    expect(res("Assets.xcassets", "Accent")!.labels.map((l) => l.term)).toContain("fs:ColorSet");
    expect(res("Assets.xcassets", "AppIcon")!.labels.map((l) => l.term)).toContain("fs:AppIconSet");
    const key = res("Localizable", "feed.title")!;
    expect(key.labels.map((l) => l.term)).toContain("fs:LocalizedStringKey");
    expect(key.attrs?.["fs.languages"]).toBe(2);
    expect(key.file).toBe("Sources/MiniApp/en.lproj/Localizable.strings");
    expect(res("Localizable", 'feed.empty')).toBeDefined();
    expect(r.graph.edges().some((e) => e.type === "fs.represented-by" && e.source === "r:Sources/MiniApp/Model.xcdatamodeld#Draft" && e.target === id("DraftRecord"))).toBe(true);
    expect(res("Model.xcdatamodeld", "Tag")!.labels.map((l) => l.term)).toContain("fs:DataModelEntity");
  });
  it("runtime names: literal ones become edges, the rest stay visible as unknown", () => {
    const load = r.graph.nodes().find((n) => n.qname === "Loader.load")!;
    const out = r.graph.outEdges(load.id).map((e) => `${e.type} ${e.target}`);
    expect(out).toContain("lang.loads-resource r:Sources/MiniApp/Assets.xcassets#Brand/Logo");
    expect(out).toContain("lang.loads-resource r:Sources/MiniApp/Localizable#feed.title");
    expect(out).toContain(`lang.references-by-name ${id("DraftRecord")}`);
    const dyn = load.labels.find((l) => l.label === "swift.dynamic-reference")!;
    expect(dyn.term).toBe("swift:DynamicReference");
    expect(dyn.attrs?.kind).toBeDefined(); // the computed class name and the missing asset are unknowns
  });
  it("value flow: weakly typed locals, makers and shadowed names", () => {
    expect(edge("FlowHomeController", "ios.uikit.present", "FirstFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.present", "SecondFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "MadeFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "OtherFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "CardFlowController")).toBe(false);
  });
  it("PG-035 an array of tab roots is read element by element, as before the array became a chain of alternatives", () => {
    expect(edge("DefUseTabsController", "ios.uikit.root", "DefUseNavController")).toBe(true); // a project container on its own line
    expect(edge("DefUseTabsController", "ios.uikit.root", "DefUseFeedController")).toBe(true);
    expect(edge("DefUseTabsController", "ios.uikit.root", "DefUseInboxController")).toBe(true);
  });
  it("PG-032 an alert shown as a detail is a dialog", () => {
    expect(r.store.edges("ios.uikit.present-dialog", { from: id("DetailAlertController") }).length).toBe(1);
    expect(r.store.edges("ios.uikit.show-detail", { from: id("DetailAlertController") }).length).toBe(0);
  });
  it("PG-030 def-use: closure parameters of signal observers, protocol outputs, element operators, initializer factories", () => {
    // `outputs.showScreen.sink { vc in push(vc) }`: showScreen = tapped.compactMap(factory), factory = screen(for:)
    expect(edge("DefUseListController", "ios.uikit.push", "DefUseDetailController")).toBe(true);
    expect(edge("DefUseListController", "ios.uikit.push", "DefUseAboutView")).toBe(true); // through UIHostingController(rootView:)
    // `.map { _ in makeDefUseAlert() }`, a file-private function returning an alert
    expect(r.store.edges("ios.uikit.present-dialog", { from: id("DefUseListController") }).length).toBe(1);
    // `.map { $0.map(UINavigationController.init(rootViewController:)) }`: the wrapper shows its input
    expect(edge("DefUseListController", "ios.uikit.root", "DefUseFeedController")).toBe(true);
    expect(edge("DefUseListController", "ios.uikit.root", "DefUseInboxController")).toBe(true);
    // a ternary inside the navigation controller's root
    expect(edge("DefUseOtherController", "ios.uikit.present", "DefUseDetailController")).toBe(true);
    expect(edge("DefUseOtherController", "ios.uikit.present", "DefUseWideController")).toBe(true);
    // a tuple element and a closure handed to a project helper name no controller
    expect(r.store.edges("ios.uikit.push", { from: id("DefUseOtherController") }).length).toBe(0);
    expect(r.store.edges("ios.uikit.present", { from: id("DefUseOtherController") }).length).toBe(2);
  });
  it("SwiftUI relationships", () => {
    expect(edge("MiniApp", "ios.swiftui.scene-root", "RootView")).toBe(true);
    expect(edge("RootView", "ios.swiftui.tab", "FeedView")).toBe(true);
    expect(edge("FeedView", "ios.swiftui.navigation-link", "DetailView")).toBe(true);
    expect(edge("FeedView", "ios.swiftui.sheet", "ComposeView")).toBe(true);
    expect(edge("FeedView", "ios.swiftui.body-child", "RowView")).toBe(true);
    expect(edge("FeedView", "ios.swiftui.body-child", "ComposeView")).toBe(false); // presented, not rendered
    expect(edge("FeedView", "ios.swiftui.state-observable", "FeedViewModel")).toBe(true);
    expect(edge("DetailView", "ios.swiftui.environment-type", "SessionStore")).toBe(true);
    expect(edge("MiniApp", "ios.swiftui.provides-environment", "SessionStore")).toBe(true);
  });
  it("render and presentation gaps: view modifiers, modified hosted roots, content inside a stack wrapper", () => {
    expect(edge("BannerModifier", "ios.swiftui.body-child", "BannerHost")).toBe(true);
    expect(edge("ShareHostController", "ios.swiftui.hosts-root-view", "ShareRootView")).toBe(true);
    expect(edge("SheetLauncherView", "ios.swiftui.sheet", "StackSheet")).toBe(true);
    expect(edge("SheetLauncherView", "ios.swiftui.sheet", "WrappedAboutView")).toBe(true);
    expect(edge("SheetLauncherView", "ios.swiftui.body-child", "WrappedAboutView")).toBe(false); // presented, not rendered
  });
  it("body roots: stack tabs, paged tab views, thin wrappers; hosted roots are screens only when shown", () => {
    expect(has("InboxStackTab", "app.navigator.stack")).toBe(true);
    expect(has("TipsPager", "app.navigator.pager")).toBe(true);
    expect(has("TipsPager", "app.navigator.tabs")).toBe(false);
    expect(has("InlinePager", "app.navigator.pager")).toBe(false); // inline pages: a part with pages
    expect(has("InlinePager", "app.component")).toBe(true);
    expect(has("OutboxInlineTab", "app.navigator.stack")).toBe(false); // the stack's root is written inline
    expect(has("OutboxInlineTab", "app.screen")).toBe(true);
    expect(has("ReceiptContent", "app.screen")).toBe(true); // the single child of a presented thin wrapper
    expect(has("CardWrapper", "app.screen")).toBe(true);
    expect(has("CardFrame", "app.screen")).toBe(false); // generic over its content
    expect(has("AvatarImage", "app.screen")).toBe(false); // reused as a part by ProfileHeader
    expect(has("FilterHeaderView", "app.screen")).toBe(false); // embedded with addChild
    expect(has("FilterHeaderView", "app.component")).toBe(true);
    expect(has("FilterSheetView", "app.screen")).toBe(true); // presented through a local name
  });
  it("presentations through hosting subclasses, modifier chains, static factories, properties, T.init; overlay windows", () => {
    // a presented view with its own NavigationView is the screen, not a navigator over its content
    expect(edge("EditLauncherViewController", "ios.uikit.present", "EditListView")).toBe(true);
    expect(has("EditListView", "app.screen")).toBe(true);
    expect(has("EditListView", "app.navigator")).toBe(false);
    expect(has("EditPickerView", "app.screen")).toBe(false);
    expect(has("AssistPanelView", "app.screen")).toBe(true);
    expect(has("DiscoverPanelView", "app.screen")).toBe(true);
    expect(edge("IdentityHostView", "ios.swiftui.sheet", "IdentitySheet")).toBe(true);
    expect(has("IdentitySheet", "app.screen")).toBe(true);
    expect(has("IdentitySheet", "app.navigator")).toBe(false);
    // a toast window's root is shown over screens: neither it nor what it wraps is a screen
    expect(r.store.edges("ios.uikit.root", { from: id("ToastOverlay") }).every((f) => f.attrs?.slot === "overlay")).toBe(true);
    expect(has("ToastWindowRoot", "app.screen")).toBe(false);
    expect(has("ToastBanner", "app.screen")).toBe(false);
    // a part in a sheet's inline content (a toolbar button) is not what the sheet presents
    expect(r.store.edges("ios.swiftui.sheet", { from: id("InlineSheetHost"), to: id("CloseChip") })).toEqual([]);
    expect(has("CloseChip", "app.screen")).toBe(false);
    // a private type is visible only in its own file: each host presents its own file's DetailPane
    expect(r.store.edges("ios.swiftui.sheet", { from: id("PrivateHostA") }).map((f) => (f.fact as { object: string }).object)).toEqual([id("DetailPane@Sources/MiniApp/PrivateA.swift")]);
    expect(r.store.edges("ios.swiftui.sheet", { from: id("PrivateHostB") }).map((f) => (f.fact as { object: string }).object)).toEqual([id("DetailPane@Sources/MiniApp/PrivateB.swift")]);
    // a project type's own `show` is read from its body, not taken for UIKit's show(_:sender:)
    expect(r.store.edges("ios.uikit.push", { from: id("HarnessUserViewController") })).toEqual([]);
  });

  it("supertype-closure labels require the supertype edges every path needs; a denied one makes them conditional", () => {
    const c = r.store.claimsFor(r.store.finding({ kind: "label", subject: id("LegacyListViewController"), label: "ios.uikit.view-controller" })!.key).find((x) => x.classifier === "ios.rule.framework-supertypes")!;
    expect(c.requires?.some((q) => q.startsWith(`E|lang.specializes|${id("LegacyListViewController")}|`))).toBe(true);
  });

  it("PG-006 shapes: no violation-severity shape fails on the fixture; counts are in the header", () => {
    const results = checkShapes(r.graph);
    expect(results.filter((x) => x.severity === "violation" && x.violations)).toEqual([]);
    expect(results.some((x) => x.shape === "lang.inherits:functional" && x.focus > 0)).toBe(true);
    expect(r.header.stats.shapes).toBeDefined();
  });

  it("claims record the label conditions they were made under (truth maintenance in- and out-lists)", () => {
    const [child] = r.store.edges("ios.swiftui.body-child", { from: id("FeedView"), to: id("RowView") });
    const claims = r.store.claimsFor(child!.key);
    expect(claims.some((c) => c.requires?.includes(`L|${id("FeedView")}|ios.swiftui.view`))).toBe(true);
    // the unified screen rule's guards on this node, not the component rule's
    const screen = r.store.claimsFor(`L|${id("DetailView")}|app.screen`).find((c) => c.classifier === "unify.labels")!;
    expect(screen.unless).toContain(`L|${id("DetailView")}|ios.uikit.view-controller.alert`);
    expect(screen.unless ?? []).not.toContain(`L|${id("DetailView")}|ios.swiftui.app`);
  });
  it("route values set or pushed in code reach the view registered for their case", () => {
    expect(edge("RouteMenuView", "ios.swiftui.route-push", "RouteProfileView")).toBe(true); // navigate(to: .profile)
    expect(edge("RouteMenuView", "ios.swiftui.route-push", "RouteHistoryView")).toBe(false); // other case
    expect(edge("RouteHistoryLinkView", "ios.swiftui.route-push", "RouteHistoryView")).toBe(true); // path.append(.history)
    expect(edge("RouteMenuView", "ios.swiftui.sheet", "RouteComposeView")).toBe(true); // modal = .compose
    expect(edge("RouteMenuView", "ios.swiftui.sheet", "RouteEditProfileView")).toBe(false);
    // the host attaching the registrations is not what opens each screen
    expect(edge("RouteHostView", "ios.arch.navigates-via-call", "RouteComposeView")).toBe(false);
    expect(edge("RouteHostView", "ios.arch.navigates-via-call", "RouteProfileView")).toBe(false);
  });
  it("UIKit relationships", () => {
    expect(edge("LegacyListViewController", "ios.uikit.push", "LegacyDetailViewController")).toBe(true);
    expect(r.store.edges("ios.uikit.present-dialog", { from: id("LegacyListViewController") }).length).toBe(1);
    expect(edge("AppCoordinator", "ios.uikit.root", "LegacyListViewController")).toBe(true);
  });
  it("unified roles", () => {
    for (const s of ["FeedView", "DetailView", "ComposeView", "SettingsView", "LegacyDetailViewController", "LegacyListViewController"]) expect(has(s, "app.screen"), s).toBe(true);
    expect(has("RowView", "app.component")).toBe(true);
    expect(has("RowView", "app.screen")).toBe(false);
    expect(has("RootView", "app.navigator.tabs")).toBe(true);
    expect(has("FeedViewModel", "app.state.holder.view-model")).toBe(true);
    expect(has("SessionStore", "app.state.holder.store")).toBe(true);
    expect(has("AppCoordinator", "app.navigation.coordinator")).toBe(true);
    expect(has("APIClient", "app.data.source.api")).toBe(true);
    expect(has("APIError", "app.data.model.error")).toBe(true);
    expect(has("MiniApp", "app.entry.app")).toBe(true);
  });
  it("unified edges are found through refinements, with provenance on derived labels", () => {
    expect(r.store.edges("app.navigates-to", { from: id("FeedView") }).length).toBeGreaterThanOrEqual(2);
    const screen = r.store.labelFindings(id("DetailView")).find((f) => (f.fact as { label: string }).label === "app.screen")!;
    const claim = r.store.claimsFor(screen.key)[0]!;
    expect(claim.derivedFrom?.length).toBeGreaterThan(0);
    expect(claim.attrs?.sourceSemantics).toBe("ios.arch.screen.swiftui-destination");
  });
  it("known macros resolve to the declarations the compiler generates", () => {
    const key = "t:MiniApp/EnvironmentValues.__Key_isCompactFeed";
    expect(r.nodes.has(key)).toBe(true);
    expect(r.store.hasLabel(key, "swift.macro-generated")).toBe(true);
    expect(r.store.hasLabel(key, "ios.swiftui.environment-key")).toBe(true); // through its generated EnvironmentKey conformance
    expect(r.store.edges("swift.expands-to", { from: "p:MiniApp/EnvironmentValues#isCompactFeed", to: key }).length).toBe(1);
    expect(r.store.edges("swift.expands-to", { from: id("FeedViewModel"), to: "p:MiniApp/FeedViewModel#_$observationRegistrar" }).length).toBe(1);
    expect(r.store.edges("swift.expands-to", { from: id("FeedViewModel"), to: "p:MiniApp/FeedViewModel#_items" }).length).toBe(1);
    expect(r.store.edges("lang.conforms", { from: id("SessionStore"), to: "x:Observation/Observable" }).length).toBe(1);
    // SwiftUI's @State is a macro in the current SDK: one peer per property
    expect(r.store.edges("swift.expands-to", { from: "p:MiniApp/FeedView#composing", to: "p:MiniApp/FeedView#$State._initialStoredValue_(composing)" }).length).toBe(1);
    const preview = r.nodes.all().find((n) => n.name.startsWith("$Preview(Feed.swift"));
    expect(preview && r.store.hasLabel(preview.id, "swift.macro-generated")).toBe(true);
    // generated declarations never get roles
    expect(r.store.labelFindings(key).some((f) => (f.fact as { label: string }).label.startsWith("app."))).toBe(false);
  });
  it("an edge per distinct relationship, a record per site; runtime edges say whether they always or only may occur", () => {
    const g = r.graph;
    const e = (type: string, from: string, to: string) => g.edges().filter((x) => x.type === type && x.source === id(from) && x.target === id(to));
    // rendered unconditionally vs inside an if (on its own line and on a shared line, placed by column)
    expect(e("ios.swiftui.body-child", "OccursView", "AlwaysChild")[0]?.occurs).toBe("always");
    expect(e("ios.swiftui.body-child", "OccursView", "MaybeChild")[0]?.occurs).toBe("may");
    expect(e("ios.swiftui.body-child", "OccursView", "MaybeChildTwo")[0]?.evidence?.[0]).toMatchObject({ cond: true, under: "if", classifier: "ios.swiftui.composition", basis: "fact" });
    // a push and a modal presentation of the same screen through the same helper are two edges, not one
    const via = e("ios.arch.navigates-via-call", "OccursHostViewController", "OccursTargetViewController");
    expect(via.map((x) => x.variant).sort()).toEqual(["presentation=modal", "presentation=push"]);
    // derived: the call always happens, the push it reaches only when the optional chain is not nil → may
    expect(via.every((x) => x.occurs === "may" && x.basis === "inference")).toBe(true);
    // structural relationships carry records but no occurrence
    const conf = g.edges().find((x) => x.type === "lang.conforms" && x.source === id("OccursView"));
    expect(conf?.occurs).toBeUndefined();
    expect(conf?.evidence?.[0]).toMatchObject({ classifier: "swift.syntax.supertypes", basis: "fact", confidence: 0.95 });
  });
  it("navigation through code: helpers presenting for their caller, closure results, stored closures, bindings", () => {
    const g = r.graph;
    const to = (from: string, target: string, type?: string) => g.edges().filter((e) => (type ? e.type === type : true) && e.source.startsWith(id(from)) && e.target === id(target));
    // a helper that presents itself on the caller's behalf: the caller navigates to it, evidenced at the call
    const viaHelper = to("HelperHostViewController", "HelperTargetViewController", "ios.arch.navigates-via-call")[0];
    expect(viaHelper?.evidence?.[0]).toMatchObject({ file: "Sources/MiniApp/NavHelpers.swift", line: 24 });
    // a public helper calling private ones of its own type is still one hop
    expect(to("HelperHostViewController", "ActivityModal", "ios.arch.navigates-via-call").length).toBe(1);
    expect(to("HelperHostViewController", "LoadedViewController", "ios.uikit.push")[0]?.evidence?.[0]?.construct).toMatch(/returned by a closure/);
    expect(to("HelperHostViewController", "HelperDetailViewController", "ios.uikit.push")[0]?.evidence?.[0]?.construct).toMatch(/stored closure/);
    expect(to("HelperHostViewController", "CachedViewController", "ios.uikit.present").length).toBe(1);
    expect(to("HelperHostViewController", "NestedViewController", "ios.uikit.push").length).toBe(1);
    // the presenter passed as `from:` is never taken for what is shown
    expect(g.edges().filter((e) => e.source.startsWith(id("HelperHostViewController")) && e.target === id("HelperHostViewController") && /push|present/.test(e.type))).toEqual([]);
  });
  it("identity: overloads are separate members; labels and edges point at their claims; ids are workspace-local", () => {
    const g = r.graph;
    expect(g.node("f:MiniApp/ValueFormatter#format(_:)[Int]")).toBeDefined();
    expect(g.node("f:MiniApp/ValueFormatter#format(_:)[String]")).toBeDefined();
    const view = g.node(id("FeedView"))!.labels.find((l) => l.label === "ios.swiftui.view")!;
    expect(view.claims?.length).toBeGreaterThan(0);
    const claimIds = new Set(r.store.allClaims().map((c) => c.id));
    expect(view.claims!.every((c) => claimIds.has(c))).toBe(true);
    expect(g.edges().find((e) => e.type === "ios.swiftui.body-child")?.claims?.every((c) => claimIds.has(c))).toBe(true);
    expect(r.header.workspace).toBe("MiniApp");
    expect(globalId(r.header, id("FeedView"))).toBe("MiniApp:t:MiniApp/FeedView");
  });
  it("segues from code, value links and stack destination closures", () => {
    expect(edge("InboxListController", "ios.ib.segue", "MessageController")).toBe(true);
    expect(edge("InboxListController", "ios.ib.segue", "ComposeController")).toBe(true); // through the navigation controller scene
    expect(r.store.edges("ios.ib.segue", { from: id("InboxListController") }).filter((f) => (f.fact as { object: string }).object.startsWith("t:")).length).toBe(2); // unwind and unknown ids give nothing
    // a segue to a plain scene (no custom class: a popover tip) reaches the scene node
    expect(r.store.edges("ios.ib.segue", { from: id("InboxListController"), to: "r:Sources/MiniApp/Inbox.storyboard#tip" }).length).toBe(1);
    // performSegue(withIdentifier: param): the literal the helper's caller passes names the segue
    const viaParam = r.store.edges("ios.ib.segue", { from: id("InboxListController"), to: id("ComposeController") }).flatMap((f) => r.store.claimsFor(f.key)).flatMap((c) => c.evidence);
    expect(viaParam.some((e) => e.line === 12)).toBe(true);
    expect(has("MessageController", "ios.arch.screen")).toBe(true);
    expect(edge("AlbumList", "ios.swiftui.navigation-link", "AlbumDetail")).toBe(true);
    expect(edge("ShopHome", "ios.swiftui.navigation-link", "CartScreen")).toBe(true);
    expect(edge("ShopHome", "ios.swiftui.navigation-link", "ProductScreen")).toBe(true);
    expect(edge("ShopHome", "ios.swiftui.navigation-link", "HelpScreen")).toBe(false); // no link uses .help
    expect(edge("FlowRoot", "ios.swiftui.navigation-destination", "FlowStep")).toBe(true);
    expect(edge("FlowRoot", "ios.swiftui.stack-root", "FlowStep")).toBe(false);
    expect(edge("FlowRoot", "ios.swiftui.stack-root", "FlowStart")).toBe(true);
  });
  it("back navigation, navigation wrappers, metatype pools and recursive drill-downs", () => {
    expect(edge("ReaderController", "ios.uikit.dismiss", "LibraryController")).toBe(true); // returns to whoever presented it
    expect(edge("LibraryController", "ios.uikit.present", "HelpController")).toBe(true); // through presentInNav(_:)
    expect(edge("DemoListController", "ios.uikit.push", "ChartAController") && edge("DemoListController", "ios.uikit.push", "ChartBController")).toBe(true);
    expect(edge("FolderController", "ios.uikit.push", "FolderController")).toBe(true);
    expect(edge("EditorSheet", "ios.swiftui.dismiss", "EditorHost")).toBe(true);
    // PG-022: dismissing a controller the screen presented returns to the screen; a router popping the controller it
    // holds returns to the screens that show that controller (Swift and Objective-C)
    const back = (from: string, to: string) => r.graph.edges().some((e) => e.type === "ios.uikit.dismiss" && e.source === from && e.target === id(to));
    expect(back("f:MiniApp/PhotoController#imagePickerControllerDidCancel(_:)", "PhotoController")).toBe(true);
    expect(back(id("PaymentRouter"), "CartController") || back("f:MiniApp/PaymentRouter#finish()", "CartController")).toBe(true);
    expect(back(id("LegacyCheckoutRouter"), "LegacyCartController")).toBe(true);
    // PG-023: shown by a handler on a controller it holds, a screen returns to that controller (Swift and Objective-C)
    expect(edge("ScannerSheet", "ios.swiftui.dismiss", "OverlayHostController")).toBe(true);
    expect(edge("LegacyAboutController", "ios.uikit.dismiss", "LegacyHomeController")).toBe(true);
    // PG-021: under a dispatcher sheet's enum case, a view returns to the presenters choosing that case
    expect(edge("AboutPanel", "ios.swiftui.dismiss", "PanelHostA")).toBe(true);
    expect(edge("AboutPanel", "ios.swiftui.dismiss", "PanelHostB")).toBe(false);
    expect(edge("ComposePanel", "ios.swiftui.dismiss", "PanelHostB")).toBe(true); // at a navigation stack's root
    expect(edge("ComposePanel", "ios.swiftui.dismiss", "PanelHostA")).toBe(false);
  });
  it("delegate wiring, I/O facilities, evidence check and review queue", () => {
    expect(edge("FormController", "ios.uikit.delegate-wired", "PickerController")).toBe(true);
    expect(r.graph.edges().some((e) => e.type === "ios.uikit.delegate-wired" && e.source === id("FormController") && e.target.endsWith("/UITableView"))).toBe(true);
    expect(edge("PickerController", "ios.uikit.declares-delegate", "PickerDelegate")).toBe(true);
    // PG-020: made its own delegate (Swift and Objective-C) the class declaring the property calls it back; an
    // Objective-C instance variable declared in the header names its class
    const wired = (from: string, to: string) => r.graph.edges().some((e) => e.type === "ios.uikit.delegate-wired" && e.source === id(from) && e.target.endsWith(`/${to}`));
    expect(wired("SearchField", "UITextField")).toBe(true);
    expect(wired("LegacySplitController", "UISplitViewController")).toBe(true);
    expect(wired("LegacyFormController", "UITextField")).toBe(true);
    const io = (type: string, ext: string) => r.graph.edges().find((e) => e.type === type && e.source === id("SettingsStore") && e.target.endsWith(`/${ext}`));
    expect(io("ios.io.key-value", "UserDefaults")?.attrs?.access).toBe("read-write");
    expect(io("ios.io.network", "URLSession")).toBeDefined();
    expect(r.header.stats.evidenceRejected).toBeUndefined(); // every cited file and line exists
    expect(Array.isArray(r.review)).toBe(true);
  });
  it("relationship families: UI events, notifications, routes, exports", () => {
    const g = r.graph;
    const has = (type: string, from: string, to: string) => g.edges().some((e) => e.type === type && e.source === from && e.target === to);
    expect(has("ios.uikit.target-action", "p:MiniApp/EventsViewController#saveButton", "f:MiniApp/EventsViewController#save()")).toBe(true);
    expect(has("ios.uikit.target-action", id("EventsViewController"), "f:MiniApp/EventsViewController#done()")).toBe(true);
    // storyboard / xib actions start at the control: the outlet property that holds it, else the control element
    expect(has("ios.ib.action", "p:MiniApp/EventsViewController#saveButton", "f:MiniApp/EventsViewController#cancel(_:)")).toBe(true);
    expect(has("ios.ib.action", "r:Sources/MiniApp/Events.xib#btn-share", "f:MiniApp/EventsViewController#share(_:)")).toBe(true);
    expect(g.node("r:Sources/MiniApp/Events.xib#btn-share")?.attrs?.["ib.title"]).toBe("Share");
    expect(has("ios.ib.action", id("EventsViewController"), "f:MiniApp/EventsViewController#archive(_:)")).toBe(true); // wiring not found
    expect(has("ios.ib.action", id("EventsViewController"), "f:MiniApp/EventsViewController#cancel(_:)")).toBe(false); // wired: no type-level fallback
    // notification names through a local, a constant, a member with another raw name; a parameter is an explicit unknown
    const post = (to: string) => has("ios.notification.posts", "f:MiniApp/EventsViewController#announce()", `r:NotificationCenter#${to}`);
    expect(post("events.local") && post("events.refreshed") && post("profile.reset")).toBe(true);
    expect(has("ios.notification.observes", "f:MiniApp/EventsViewController#announce()", "r:NotificationCenter#profile.reset")).toBe(true);
    expect(has("ios.notification.posts", "f:MiniApp/ExpiryWatcher#emit()", "r:NotificationCenter#SJPlaybackProg")).toBe(true); // nested constant
    expect(has("ios.notification.posts", "f:MiniApp/ExpiryWatcher#emit()", "r:NotificationCenter#AppExpiryDidChange")).toBe(true); // Self.x
    expect(has("ios.notification.posts", "f:MiniApp/ExpiryWatcher#replay()", "r:NotificationCenter#replay")).toBe(true); // implicit String raw value, multi-line
    expect(g.node("f:MiniApp/EventsViewController#forward(_:)")?.labels.find((l) => l.label === "swift.dynamic-reference")?.attrs).toMatchObject({ kind: "notification posted", resolved: false });
    expect(has("ios.swiftui.button-action", id("EventsView"), "f:MiniApp/EventsView#save()")).toBe(true);
    expect(has("ios.notification.posts", "f:MiniApp/EventsViewController#save()", "r:NotificationCenter#didSaveProfile")).toBe(true);
    expect(has("ios.notification.observes", "f:MiniApp/EventsViewController#viewDidLoad()", "r:NotificationCenter#didSaveProfile")).toBe(true);
    expect(has("lang.exports", "module:MiniApp", id("EventsView"))).toBe(true);
    // handling an event only ever may happen; families and written forms are on every relationship
    expect(g.edges().find((e) => e.type === "ios.uikit.target-action")?.occurs).toBe("may");
    for (const rel of RELATIONSHIPS) expect(familyOf(rel.id)).toBeDefined();
    expect(relationshipDisplay("app.navigates-to")).toBe("NAVIGATES_TO");
  });
  it("agent context: a ranked neighborhood within a hard token budget, uncertainty listed", () => {
    const g = r.graph;
    const focus = id("OccursHostViewController");
    const c = buildContext(g, g.view("application"), focus, { budget: 400 });
    expect(c.tokens).toBeLessThanOrEqual(400);
    expect(c.markdown).toMatch(/## Focus/);
    expect(c.markdown).toMatch(/NAVIGATES_TO~/); // navigation through a call is inferred
    expect(c.markdown).toMatch(/behavior (\(static; possible at run time\)|: none found statically)/);
    for (const budget of [60, 120, 400, 2000]) expect(buildContext(g, g.view("application"), focus, { budget }).tokens).toBeLessThanOrEqual(budget);
    expect(g.screens().items.length).toBeGreaterThan(0);
  });
  it("deltas: what changed between revisions; applying one is idempotent", async () => {
    const { diffGraphs, applyDelta, isEmptyDelta } = await import("../src/graph/delta.js");
    const a = r.graph.view("source"), b = r.graph.view("source");
    const victim = b.nodes().find((n) => n.kind === "type")!;
    b.dropNode(victim.id);
    b.addNode({ id: "t:MiniApp/Added", kind: "type", name: "Added", labels: [] });
    const d = diffGraphs(a, b, 1, 2);
    expect(d.nodes.removed).toContain(victim.id);
    expect(d.nodes.added.map((n) => n.id)).toEqual(["t:MiniApp/Added"]);
    applyDelta(a, d);
    expect(isEmptyDelta(diffGraphs(a, b, 2, 2))).toBe(true);
    applyDelta(a, d); // again: no change
    expect(isEmptyDelta(diffGraphs(a, b, 2, 2))).toBe(true);
    expect(a.withLabel("swift.struct").items.some((n) => n.id === victim.id)).toBe(false); // indexes follow mutations
  });
  it("the snapshot satisfies its schema; denied findings are kept and flagged, never returned", async () => {
    const { SnapshotLineSchema } = await import("../src/graph/schema.js");
    const { readFileSync } = await import("node:fs");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(`${tmpdir()}/pg-snap-`);
    const { writeSnapshot } = await import("../src/graph/snapshot.js");
    const f = writeSnapshot(dir, r.header, r.graph, r.store.allClaims());
    for (const line of readFileSync(f.graphFile, "utf8").split("\n").filter(Boolean)) expect(SnapshotLineSchema.safeParse(JSON.parse(line)).success).toBe(true);
    const denied = r.graph.edges().filter((e) => e.status === "denied");
    for (const e of denied.slice(0, 5)) expect(r.graph.neighbors(e.source, { includeUntrusted: true }).some((x) => x.edge.id === e.id)).toBe(false);
  });
  it("every label and relationship type in the snapshot has a vocabulary entry with its definition", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { writeSnapshot, readSnapshot } = await import("../src/graph/snapshot.js");
    const f = writeSnapshot(mkdtempSync(`${tmpdir()}/pg-vocab-`), r.header, r.graph, r.store.allClaims());
    const { vocabulary, graph } = await readSnapshot(f.graphFile);
    const byId = new Map(vocabulary.map((v) => [`${v.kind}|${v.id}`, v]));
    const used = [...new Set(graph.nodes().flatMap((n) => n.labels.map((l) => `label|${l.label}`)).concat(graph.edges().map((e) => `relationship|${e.type}`)))];
    expect(used.length).toBeGreaterThan(20);
    for (const k of used) { expect(byId.has(k), k).toBe(true); expect(byId.get(k)!.definition.length).toBeGreaterThan(10); }
    // ancestors are described too: a reader can follow any label up to its roots
    for (const v of vocabulary) for (const p of v.parents) expect(byId.has(`${v.kind}|${p}`), `${v.id} -> ${p}`).toBe(true);
  });
  it("PG-060 generated code names its generator, and its types get no architectural role", () => {
    const file = "file:Sources/MiniApp/Generated/TokenStoreService.generated.swift";
    const gen = (n: string) => r.store.labelFindings(n).find((f) => (f.fact as { label: string }).label === "fs.generated");
    expect(gen(file)?.attrs).toEqual({ generator: "sourcery", how: "header" });
    expect(gen(id("TokenStoreService"))?.attrs?.generator).toBe("sourcery");
    expect(has("TokenStoreService", "ios.arch.service")).toBe(false); // a *Service name with methods would be a service if hand-written
    expect(has("TokenStoreService", "app.service")).toBe(false);
  });
  it("PG-061 Objective-C posts and observes notifications; a constant joins Swift and Objective-C on its value", () => {
    const n = (name: string) => `r:NotificationCenter#${name}`;
    const e = (from: string, type: string, name: string) => r.store.edges(type, { from, to: n(name) }).length > 0;
    expect(e(id("LegacySync"), "ios.notification.posts", "legacy.sync.finished")).toBe(true); // NSString *const … = @"legacy.sync.finished"
    expect(e("f:MiniApp/LegacySyncListener#start()", "ios.notification.observes", "legacy.sync.finished")).toBe(true); // Notification.Name(LegacySyncDidFinishNotification)
    expect(e(id("LegacySync"), "ios.notification.observes", "didSaveProfile")).toBe(true); // and Swift posts it
    expect(e("f:MiniApp/EventsViewController#save()", "ios.notification.posts", "didSaveProfile")).toBe(true);
    expect(e(id("LegacySync"), "ios.notification.observes", "UIApplicationDidBecomeActiveNotification")).toBe(true);
    // a name passed in is an explicit unknown
    expect(r.store.labelFindings(id("LegacySync")).some((f) => (f.fact as { label: string }).label === "swift.dynamic-reference" && f.attrs?.kind === "notification posted")).toBe(true);
  });
  it("PG-062 a selector the runtime performs is a call (dispatch=selector, an inference)", () => {
    const calls = (to: string) => r.store.edges("lang.calls", { from: "f:MiniApp/LegacySyncListener#start()", to: `f:MiniApp/LegacySyncListener#${to}` });
    for (const m of ["flush()", "poll(_:)", "reloadAll()"]) {
      const c = calls(m);
      expect(c.length, m).toBe(1);
      expect(c[0]!.attrs?.dispatch).toBe("selector");
    }
    // a selector string that resolved is no longer an unknown
    expect(r.store.labelFindings("f:MiniApp/LegacySyncListener#start()").some((f) => (f.fact as { label: string }).label === "swift.dynamic-reference" && f.attrs?.name === "reloadAll")).toBe(false);
  });
  it("PG-063 key-value observing: the observed property, Swift and Objective-C", () => {
    const kvo = (from: string, to: string) => r.store.edges("ios.kvo.observes", { from, to }).length > 0;
    expect(kvo("f:MiniApp/LegacySyncListener#start()", "p:MiniApp/SyncMonitor#status")).toBe(true); // monitor.observe(\.status)
    expect(kvo("f:MiniApp/LegacySyncListener#start()", "p:MiniApp/LegacySyncListener#lastSync")).toBe(true); // #keyPath(lastSync)
    expect(r.store.edges("app.subscribes", { from: "f:MiniApp/LegacySyncListener#start()", to: "p:MiniApp/SyncMonitor#status" }).length).toBe(1); // a refinement of subscribes
    // Objective-C without an index has no property nodes: an explicit unknown, never NSObject's property
    expect(r.store.edges("ios.kvo.observes", { from: id("LegacySync") }).length).toBe(0);
  });
  it("PG-064 swizzling: the method whose implementation is replaced, from Objective-C and Swift", () => {
    const sw = r.store.edges("objc.swizzles");
    const to = (t: string) => sw.filter((f) => (f.fact as { object: string }).object === t);
    expect(to("x:UIKit/UIViewController.viewWillAppear:").map((f) => [(f.fact as { subject: string }).subject, f.attrs?.how, f.attrs?.with])).toEqual([["file:Sources/MiniApp/Legacy/LegacySync.m", "exchange", "legacy_viewWillAppear:"]]);
    expect(to("x:UIKit/UIViewController.viewDidAppear:").map((f) => [f.attrs?.how, f.attrs?.with])).toEqual([["exchange", "tracked_viewDidAppear:"]]);
  });
  it("PG-065 isolation, Sendable and async as written", () => {
    const lab = (n: string, l: string) => r.store.labelFindings(n).find((f) => (f.fact as { label: string }).label === l);
    expect(has("GalleryModel", "swift.main-actor")).toBe(true);
    expect(has("GalleryModel", "swift.global-actor")).toBe(true); // main-actor refines global-actor
    expect(lab("f:MiniApp/AuditLog#persist(_:)", "swift.global-actor")?.attrs?.actor).toBe("StorageActor");
    expect(r.store.hasLabel("f:MiniApp/AuditLog#show()", "swift.main-actor")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/GalleryModel#load(_:)", "swift.main-actor")).toBe(false); // implied by its type, not repeated
    expect(has("StorageActor", "swift.global-actor-type")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/ThumbnailCache#key(for:)", "swift.nonisolated")).toBe(true);
    expect(has("AuditLog", "swift.sendable.unchecked")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/ThumbnailCache#image(for:)", "swift.async")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/ThumbnailCache#store(_:for:)", "swift.async")).toBe(false);
  });
  it("PG-066 awaited calls that can suspend, with both sides' declared isolation", () => {
    const aw = (from: string, to: string) => r.store.edges("swift.awaits", { from: `f:MiniApp/${from}`, to: `f:MiniApp/${to}` }).map((f) => f.attrs);
    expect(aw("GalleryModel#load(_:)", "ThumbnailCache#image(for:)")).toEqual([{ async: true, isolation: "actor ThumbnailCache", from: "MainActor", crosses: true }]);
    expect(aw("GalleryModel#load(_:)", "ThumbnailCache#store(_:for:)")).toEqual([{ isolation: "actor ThumbnailCache", from: "MainActor", crosses: true }]); // a synchronous hop
    expect(aw("GalleryModel#load(_:)", "AuditLog#persist(_:)")).toEqual([{ isolation: "StorageActor", from: "MainActor", crosses: true }]);
    expect(aw("GalleryModel#load(_:)", "ThumbnailCache#key(for:)")).toEqual([]); // nonisolated and not awaited
    // inside a task closure the caller's isolation is not the declaration's: not stated
    expect(aw("GalleryModel#refresh(_:)", "GalleryModel#load(_:)")).toEqual([{ async: true, isolation: "MainActor" }]);
  });
  it("PG-067 code that starts tasks", () => {
    expect(r.store.hasLabel("f:MiniApp/GalleryModel#refresh(_:)", "swift.creates-task")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/GalleryModel#refresh(_:)", "swift.creates-detached-task")).toBe(true);
    expect(r.store.hasLabel("f:MiniApp/GalleryModel#load(_:)", "swift.creates-task")).toBe(false);
  });
  it("PG-076 Swift language labels stay on Swift declarations: no Objective-C class is swift:ObjcExposed", () => {
    const objc = r.graph.nodes().filter((n) => n.kind === "type" && n.language === "objc");
    expect(objc.length).toBeGreaterThan(0);
    for (const n of objc) expect(n.labels.some((l) => l.label === "swift.objc-exposed" && l.status !== "denied"), n.id).toBe(false);
  });
  it("PG-082 a presenter is not a service; PG-083 a type nested through an extension is not unreachable", () => {
    expect(has("InvoicePresenter", "ios.arch.service")).toBe(false);
    expect(has("SocketHub.Closed", "ios.arch.unreachable")).toBe(false);
  });
  it("no classifier failed on the fixture (a failure is skipped in a build, so it must not pass silently here)", () => {
    expect(r.header.stats.classifiersFailed).toBeUndefined();
  });
  it("every finding is declared in the ontology and the graph materialises", () => {
    expect(r.graph.order).toBeGreaterThan(20);
    expect(r.graph.withLabel("app.screen").items.length).toBeGreaterThanOrEqual(6);
  });
});

describe("incremental builds", () => {
  it("an edited file gives the graph a fresh build gives; unchanged files are reused", async () => {
    const { cpSync, mkdtempSync, appendFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(`${tmpdir()}/pg-inc-`);
    cpSync(ROOT, dir, { recursive: true });
    const cache: BuildCache = {};
    const lines = (g: BuildResult["graph"]) => [...g.nodes().map((n) => JSON.stringify(n)), ...g.edges().map((e) => JSON.stringify(e))].sort();
    try {
      await build(dir, { out: false, cache });
      appendFileSync(`${dir}/Sources/MiniApp/Feed.swift`, "\nstruct AddedLaterView: View { var body: some View { RowView(item: Item(id: 1, title: \"x\")) } }\n");
      const inc = await build(dir, { out: false, cache });
      const ios = cache.ios as ExtractCache;
      expect(ios.last).toMatchObject({ parsed: 1, index: "none" });
      expect(ios.last!.reusedSyntax).toBeGreaterThan(5);
      const fresh = await build(dir, { out: false });
      expect(lines(inc.graph)).toEqual(lines(fresh.graph));
      expect(inc.graph.node("t:MiniApp/AddedLaterView")).toBeDefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 300_000);
});

describe("engineer decisions (PG-091)", () => {
  it("a mistyped decision is skipped and logged, the others apply; contradicting decisions leave the fact disputed", async () => {
    const logs: string[] = [];
    const scr = "t:MiniApp/AboutScreenController";
    const res = await build(ROOT, {
      out: false, log: (m) => logs.push(m),
      decisions: [
        { subject: scr, label: "app.screeen" },
        { subject: scr, type: "app.no-such", object: scr },
        { subject: scr, label: "app.screen", polarity: "deny", note: "a sheet" },
        { subject: scr, label: "app.screen", polarity: "affirm", note: "a screen" },
      ],
    });
    expect(logs.filter((m) => /decision skipped/.test(m))).toHaveLength(2);
    const f = res.store.finding({ kind: "label", subject: scr, label: "app.screen" })!;
    expect([f.status, f.reason]).toEqual(["disputed", "engineers disagree: deny (a sheet) vs affirm (a screen)"]);
    expect(res.escalations.some((e) => e.key === f.key)).toBe(true);
  }, 300_000);
});
