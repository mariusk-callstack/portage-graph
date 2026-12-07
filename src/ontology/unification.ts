// Unification: how platform (iOS) findings become unified (L4) findings.
//
// Nodes: a unified label is DERIVED by a unification classifier from trusted platform findings, under a condition.
// The unified claim records derivedFrom (claim ids), the platform concept ids it came from (`sourceSemantics`) and
// the platform; the platform labels stay on the node. Nothing is overwritten, so a wrong mapping can be traced back.
//
// Relationships: a platform relationship type whose semantics entail a unified one is declared as its refinement
// (`parent` in relationships.ts) — no second edge is written; a query for the unified type matches it, and the
// materialised edge carries the normalised attributes below. Relationships with no compatible unified meaning keep
// `noUnifiedEquivalent`. Multi-hop unified edges (navigation through function calls) are derived edges with provenance.
import { TWINS, twinOf } from "./concepts/l3-l4-architecture.js";
import { PLATFORM_IDS, type RelationshipMapping, type UnificationRule } from "./types.js";

export const UNIFICATION_RULES: UnificationRule[] = [
  // ---- screens ----
  { id: "u.screen.swiftui", target: "app.screen", from: ["ios.arch.screen.swiftui-destination"], condition: "the view is not a navigator and is not only a thin wrapper whose screen was passed to its single child", preserved: ["route kind (link, destination, sheet, cover, popover, tab, stack root, scene root)", "the presenting artifact"], ceiling: 0.95 },
  { id: "u.screen.uikit", target: "app.screen", from: ["ios.arch.screen.view-controller"], condition: "the controller is not a container (navigation / tab / split / page) and not an alert", preserved: ["presentation (push, modal, segue, root)", "storyboard scene id"], ceiling: 0.95 },
  { id: "u.screen.storyboard", target: "app.screen", from: ["ios.arch.screen.storyboard-scene"], condition: "always (the scene of a container or alert class is never labelled)", preserved: ["scene element and class", "storyboard identifier"], ceiling: 0.95 },
  { id: "u.screen.hosted", target: "app.screen", from: ["ios.arch.screen.hosted-view"], condition: "the hosting controller is shown", preserved: ["hosting controller", "bridge uikit→swiftui"], ceiling: 0.9 },
  { id: "u.screen.wrapped", target: "app.screen", from: ["ios.arch.screen.wrapped-controller"], condition: "the representable is a screen", preserved: ["representable", "bridge swiftui→uikit"], ceiling: 0.85 },
  // ---- components ----
  {
    id: "u.component", target: "app.component",
    from: ["ios.swiftui.view", "ios.uikit.view", "ios.arch.embedded-controller", "ios.swiftui.representable", "ios.texture.node", "ios.uikit.view-controller"],
    condition: "no navigator or dialog finding on the artifact; a screen only when another UI type composes it into its content (not from previews or tests, and not from a parent that also navigates to or hosts it); a plain view controller only when it is embedded or held by another UI type", preserved: ["toolkit (SwiftUI, UIKit, Texture)", "embedding route"],
    lossy: "the unified label does not say which toolkit; read the L2 label", ceiling: 0.9,
  },
  { id: "u.component.composed", target: "app.component", from: ["ios.swiftui.view-modifier", "ios.swiftui.toolbar-content", "ios.swiftui.style", "ios.swiftui.layout"], condition: "not test or preview code", preserved: ["modifier, toolbar content, style or layout"], lossy: "a modifier wraps the content it is applied to; the unified label does not say so", ceiling: 0.9 },
  { id: "u.component.ib-control", target: "app.component", from: ["ios.ib.control"], condition: "always", preserved: ["element (button, bar button item, …) and title"], lossy: "the control's scene is in the storyboard, not in this label", ceiling: 0.95 },
  { id: "u.ui.builder.data-source", target: "app.ui.builder", from: ["ios.uikit.data-source"], condition: "the type is not UI itself (a controller or view being its own data source is that UI) and not test code", preserved: ["the data source protocol"], ceiling: 0.9 },
  { id: "u.ui.builder", target: "app.ui.builder", from: ["ios.swiftui.view-builder"], condition: "the member's owner is not a UI type (its UI belongs to that type), and it is not test or preview code", preserved: ["@ViewBuilder vs `some View`", "owner (route enum, tab enum, View extension)"], ceiling: 0.9 },
  // ---- navigators ----
  { id: "u.nav.stack", target: "app.navigator.stack", from: ["ios.arch.container.navigation-stack"], condition: "always", preserved: ["UIKit subclass vs SwiftUI NavigationStack body"], ceiling: 0.95 },
  { id: "u.nav.tabs", target: "app.navigator.tabs", from: ["ios.arch.container.tabs"], condition: "always", preserved: ["UIKit subclass vs SwiftUI TabView body"], ceiling: 0.95 },
  { id: "u.nav.split", target: "app.navigator.split", from: ["ios.arch.container.split"], condition: "always", preserved: [], ceiling: 0.95 },
  { id: "u.nav.pager", target: "app.navigator.pager", from: ["ios.arch.container.pager"], condition: "always", preserved: [], ceiling: 0.95 },
  { id: "u.dialog", target: "app.dialog", from: ["ios.uikit.view-controller.alert"], condition: "always", preserved: ["alert vs action sheet style is runtime, not static"], ceiling: 0.95 },
  { id: "u.preview", target: "app.preview", from: ["ios.swiftui.preview-provider", "ios.swiftui.preview"], condition: "always", preserved: [], ceiling: 0.99 },
  // ---- navigation logic ----
  { id: "u.coordinator", target: "app.navigation.coordinator", from: ["ios.arch.coordinator", "ios.arch.router"], condition: "the type is not UI", preserved: ["UIKit coordinator (imperative push/present) vs SwiftUI router (navigation state)"], lossy: "imperative vs state-driven navigation is only in the L3 label", ceiling: 0.9 },
  { id: "u.route", target: "app.route", from: ["ios.arch.route"], condition: "always", preserved: ["the navigationDestination that consumes it"], ceiling: 0.9 },
  // ---- state ----
  { id: "u.vm.observable", target: "app.state.holder.view-model", from: ["ios.arch.view-model.observable"], condition: "owned or observed by one UI type (or a small family of related views)", preserved: ["ObservableObject vs @Observable", "owning wrapper"], ceiling: 0.9 },
  { id: "u.vm.reactive", target: "app.state.holder.view-model", from: ["ios.arch.view-model.reactive"], condition: "always", preserved: ["inputs/outputs protocol"], ceiling: 0.9 },
  { id: "u.store.env", target: "app.state.holder.store", from: ["ios.arch.environment-state"], condition: "not a router (routers unify to coordinator)", preserved: ["environment key / type"], ceiling: 0.85 },
  { id: "u.store.tca", target: "app.state.holder", from: ["ios.arch.tca.feature"], condition: "always", preserved: ["reducer, state, action, effects"], lossy: "a TCA reducer is both per-feature logic and composable state; neither view model nor store alone fits, so it unifies to the parent", ceiling: 0.9 },
  // ---- data ----
  { id: "u.db", target: "app.data.source.database", from: ["ios.arch.persistence-stack"], condition: "always", preserved: ["Core Data / SwiftData / GRDB / Realm"], ceiling: 0.9 },
  { id: "u.entity", target: "app.data.model.entity", from: ["ios.swiftdata.model", "ios.coredata.managed-object", "ios.grdb.record", "ios.realm.object"], condition: "not test code", preserved: ["persistence framework"], ceiling: 0.95 },
    // ---- reach ----
  { id: "u.entry.app", target: "app.entry.app", from: ["ios.swiftui.app", "ios.uikit.app-delegate"], condition: "a SwiftUI App, or an app delegate that is the @main / @UIApplicationMain entry (an extension's @main bundle or a command-line @main is not the app entry)", preserved: ["SwiftUI App vs UIKit app delegate lifecycle"], ceiling: 0.99 },
  { id: "u.entry.lifecycle", target: "app.entry.lifecycle", from: ["ios.uikit.app-delegate", "ios.uikit.scene-delegate"], condition: "not test code", preserved: ["app vs scene"], ceiling: 0.99 },
  { id: "u.entry.extension", target: "app.entry.extension", from: ["ios.extension.principal", "ios.widgetkit.widget-bundle", "ios.widgetkit.widget"], condition: "always", preserved: ["extension point"], ceiling: 0.95 },
  { id: "u.entry.intent", target: "app.entry.intent", from: ["ios.appintents.intent"], condition: "not test code", preserved: [], ceiling: 0.95 },
  { id: "u.test", target: "app.test", from: ["ios.xctest.case", "ios.swift-testing.suite"], condition: "always", preserved: ["XCTest vs Swift Testing"], ceiling: 0.99 },
  // ---- one-to-one: roles whose iOS evidence is the unified role ----
  ...PLATFORM_IDS.flatMap((p) => TWINS.map((t): UnificationRule => ({ id: `u.twin.${p}.${t.slice(4)}`, target: t, from: [twinOf(t, p)], condition: "always", preserved: [`the ${p} evidence on the L3 twin`], ceiling: 1, exact: true }))),
];

/**
 * Attribute normalisation for platform relationships that refine a unified one. The subsumption itself is the
 * `parent` chain in relationships.ts; this table documents compatibility and fills unified attributes.
 */
export const RELATIONSHIP_MAPPINGS: RelationshipMapping[] = [
  { platform: "ios.swiftui.body-child", unified: "app.renders", attrs: { via: "body" }, compatibility: "Exact: the child view is part of the parent's rendered tree (possibly conditionally)." },
  { platform: "ios.uikit.add-subview", unified: "app.renders", attrs: { via: "subview" }, compatibility: "Exact: the subview is part of the parent's view hierarchy." },
  { platform: "ios.uikit.add-child", unified: "app.renders", attrs: { via: "child" }, compatibility: "An embedded child controller's view is shown inside the parent: composition. Containment of lifecycle is lost in the unified view." },
  { platform: "ios.uikit.registers-cell", unified: "app.renders", attrs: { via: "cell" }, compatibility: "Cells are rendered as list items; the number of instances is runtime." },
  { platform: "ios.swiftui.hosts-root-view", unified: "app.renders", attrs: { via: "root-view", bridge: "uikit→swiftui" }, compatibility: "A hosting controller renders its root view; the toolkit bridge is kept as an attribute." },
  { platform: "ios.swiftui.wraps-uikit", unified: "app.renders", attrs: { via: "representable", bridge: "swiftui→uikit" }, compatibility: "A representable renders the UIKit object it returns." },
  { platform: "ios.swiftui.navigation-link", unified: "app.navigates-to", attrs: { presentation: "push" }, compatibility: "Exact: a link pushes its destination." },
  { platform: "ios.swiftui.navigation-destination", unified: "app.navigates-to", attrs: { presentation: "push" }, compatibility: "Destination registered on a stack; the push happens when a matching value is appended. Scoped to the enclosing stack (kept as source)." },
  { platform: "ios.swiftui.route-push", unified: "app.navigates-to", attrs: { presentation: "push" }, compatibility: "Exact: the pushed route value's registered destination is shown." },
  { platform: "ios.swiftui.sheet", unified: "app.navigates-to", attrs: { presentation: "sheet" }, compatibility: "Modal presentation in a new context; a sheet usually starts its own stack." },
  { platform: "ios.swiftui.full-screen-cover", unified: "app.navigates-to", attrs: { presentation: "full-screen" }, compatibility: "Modal presentation covering the screen." },
  { platform: "ios.swiftui.popover", unified: "app.navigates-to", attrs: { presentation: "popover" }, compatibility: "Popover; a sheet on compact width." },
  { platform: "ios.uikit.push", unified: "app.navigates-to", attrs: { presentation: "push" }, compatibility: "Exact." },
  { platform: "ios.uikit.present", unified: "app.navigates-to", attrs: { presentation: "modal" }, compatibility: "Modal presentation. Alerts are excluded (ios.uikit.present-dialog)." },
  { platform: "ios.uikit.show-detail", unified: "app.navigates-to", attrs: { presentation: "detail" }, compatibility: "Split-view detail replacement." },
  { platform: "ios.ib.segue", unified: "app.navigates-to", attrs: { presentation: "segue" }, compatibility: "Declared navigation; the segue kind is kept. Embed and relationship segues are hosting, not navigation." },
  { platform: "ios.uikit.present-dialog", unified: "app.presents-dialog", compatibility: "Alerts are transient windows, not screens." },
  { platform: "ios.swiftui.scene-root", unified: "app.hosts", attrs: { slot: "scene-root" }, compatibility: "A scene shows its root view." },
  { platform: "ios.swiftui.tab", unified: "app.hosts", attrs: { slot: "tab" }, compatibility: "Tabs are siblings hosted by a container, not pushes." },
  { platform: "ios.swiftui.stack-root", unified: "app.hosts", attrs: { slot: "root" }, compatibility: "A stack shows its root." },
  { platform: "ios.uikit.root", unified: "app.hosts", attrs: { slot: "root" }, compatibility: "Root assignment replaces the window / stack content." },
  { platform: "ios.ib.embed", unified: "app.hosts", compatibility: "Embed / relationship segues define containment." },
  { platform: "ios.swiftui.owns-state-object", unified: "app.owns-state", compatibility: "Exact: lifetime tied to the view." },
  { platform: "ios.swiftui.state-observable", unified: "app.owns-state", compatibility: "Exact (iOS 17 Observation)." },
  { platform: "ios.uikit.holds-view-model", unified: "app.owns-state", compatibility: "The controller's stored property holds the object for its lifetime." },
  { platform: "ios.swiftui.observes-object", unified: "app.observes-state", compatibility: "Observed, owned elsewhere." },
  { platform: "ios.tca.store-of", unified: "app.observes-state", compatibility: "The view observes the store's state." },
  { platform: "ios.swiftui.reads-environment-object", unified: "app.injects", compatibility: "Received from the nearest ancestor that provides it: position-dependent." },
  { platform: "ios.swiftui.environment-type", unified: "app.injects", compatibility: "As environment-object, for @Observable types." },
  { platform: "ios.init-injection", unified: "app.injects", compatibility: "Constructor injection." },
  { platform: "ios.tca.dependency", unified: "app.injects", compatibility: "Dependency-key injection." },
  { platform: "ios.swiftui.provides-environment", unified: "app.provides", compatibility: "Provider side of environment injection." },
  { platform: "ios.swiftui.on-open-url", unified: "app.handles-deeplink", compatibility: "In-app URL handling; the OS registration is build.declares-url-scheme." },
  { platform: "ios.uikit.open-url-delegate", unified: "app.handles-deeplink", compatibility: "Delegate-based URL handling." },
];
