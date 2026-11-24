import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";

const ROOT = resolve(__dirname, "fixtures/MiniApp");
let r: BuildResult;
const id = (name: string) => `t:MiniApp/${name}`;
const has = (name: string, label: string) => r.store.hasLabel(id(name), label);
const edge = (from: string, type: string, to: string) => r.store.edges(type, { from: id(from), to: id(to) }).length > 0;

describe("end to end on a fixture app (syntax only)", () => {
  beforeAll(async () => { r = await build(ROOT, { out: false }); }, 300_000);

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
    expect(r.store.allFindings().find((f) => f.fact.kind === "label" && f.fact.subject === id("CheckoutController") && f.fact.label === "ios.thirdparty.delegate")?.status).toBe("agreed");
    expect(has("CheckoutController", "ios.framework.delegate")).toBe(false);
    expect(has("ReceiptList", "ios.thirdparty.delegate")).toBe(false);
    expect(has("TelemetrySink", "ios.thirdparty.delegate")).toBe(false);
    expect(has("TelemetrySink", "ios.framework.delegate")).toBe(true); // HomeKit
  });
  it("UIKit navigation: system screens, maker factories, guard-let casts, presenting helpers", () => {
    const ext = (from: string, type: string, to: string) => r.store.edges(type, { from: id(from), to }).length > 0;
    expect(ext("SettingsScreenController", "ios.uikit.present", "x:MessageUI/MFMailComposeViewController")).toBe(true);
    expect(r.store.hasLabel("x:MessageUI/MFMailComposeViewController", "app.screen")).toBe(false); // an SDK screen is not a project screen
    expect(edge("SettingsScreenController", "ios.uikit.present", "ThreadScreenController")).toBe(true);
    expect(edge("SettingsScreenController", "ios.uikit.push", "SearchScreenController")).toBe(true);
    expect(edge("SettingsScreenController", "ios.uikit.present", "AboutScreenController")).toBe(true);
    expect(has("AboutScreenController", "app.screen")).toBe(true);
  });
  it("containment facets and counter-evidence", () => {
    expect(has("SidePanelController", "ios.arch.shown.embedded")).toBe(true);
    expect(has("SidePanelController", "app.screen")).toBe(false);
    expect(has("HelpPageController", "ios.arch.shown.modal")).toBe(true);
    expect(has("HelpPageController", "app.screen")).toBe(true);
  });
  it("value flow: weakly typed locals, makers and shadowed names", () => {
    expect(edge("FlowHomeController", "ios.uikit.present", "FirstFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.present", "SecondFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "MadeFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "OtherFlowController")).toBe(true);
    expect(edge("FlowHomeController", "ios.uikit.push", "CardFlowController")).toBe(false);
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
  it("every finding is declared in the ontology and the graph materialises", () => {
    expect(r.graph.order).toBeGreaterThan(20);
    expect(r.graph.withLabel("app.screen").items.length).toBeGreaterThanOrEqual(6);
  });
});
