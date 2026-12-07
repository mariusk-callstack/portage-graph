// L3 architecture classifiers (and the L4 roles iOS emits directly because their meaning is platform-neutral).
// Roles need structural evidence: a screen is navigated to, presented or hosted; a view model is owned or observed by
// UI; a coordinator performs navigation. Names are weak priors in their own correlation group (ios.naming.roles).
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact, Finding } from "../../model/claims.js";
import type { IosFacts } from "../extract.js";
import { layerOfConcept, RELATIONSHIPS } from "../../ontology/index.js";
import { DATA_API } from "../frameworks.js";
import { parseTypeText, type TypeSym } from "../symbols.js";
import { findMember, localBinding } from "./language.js";
import { ev } from "./structure.js";
import { overlayWindow, slotWrappers } from "./ui.js";
import type { SRef } from "../syntax/types.js";

type Ctx = ClassifierContext<IosFacts>;
const obj = (f: Finding) => (f.fact as EdgeFact).object;
const subj = (f: Finding) => (f.fact as EdgeFact).subject;
const typ = (f: Finding) => (f.fact as EdgeFact).type;
const isView = (ctx: Ctx, id: string) => ctx.hasLabel(id, "ios.swiftui.view");
const isVC = (ctx: Ctx, id: string) => ctx.hasLabel(id, "ios.uikit.view-controller");
const isUIView = (ctx: Ctx, id: string) => ctx.hasLabel(id, "ios.uikit.view") || ctx.hasLabel(id, "ios.texture.node");
const isUI = (ctx: Ctx, id: string) => isView(ctx, id) || isVC(ctx, id) || isUIView(ctx, id) || ctx.hasLabel(id, "ios.swiftui.app") || ctx.hasLabel(id, "ios.swiftui.view-modifier");
const isContainerVC = (ctx: Ctx, id: string) => ["navigation", "tab-bar", "split", "page"].some((k) => ctx.hasLabel(id, `ios.uikit.view-controller.${k}`));
const inTests = (ctx: Ctx, t: TypeSym) => ctx.facts.testFiles.has(t.file);
/** Declared in generated code (SwiftGen, protobuf, Apollo, …): its shape is the generator's, not the engineer's design, so it gets no role. */
const generatedCode = (ctx: Ctx, t: TypeSym) => ctx.facts.generatedFiles.has(t.file);
const fromEvidence = (f: Finding, what: string) => ev(undefined, undefined, what, `${subj(f)} → ${obj(f)}`);

/** View controllers that have project subclasses (abstract bases are not screens by themselves). */
function vcBases(ctx: Ctx): Set<string> {
  const out = new Set<string>();
  for (const f of ctx.edges("lang.inherits")) if (ctx.facts.sym.isProjectType(obj(f))) out.add(obj(f));
  return out;
}

const PRESENTING = ["ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.route-push"];
/** Views shown by presentation or navigation (not as tab / scene roots). */
const presented = (ctx: Ctx) => new Set([
  ...PRESENTING.flatMap((t) => ctx.edges(t).map(obj)),
  // a SwiftUI view shown by a presented or pushed hosting controller (`present(UIHostingController(rootView: V()))`)
  ...["ios.uikit.present", "ios.uikit.push"].flatMap((t) => ctx.edges(t).map(obj).filter((id) => isView(ctx, id))),
]);
/** A window root above the normal window level (a toast, HUD or banner window): shown over screens, not a screen. */
const overlayRoot = (f: Finding) => f.fact.kind === "edge" && f.fact.type === "ios.uikit.root" && f.attrs?.slot === "overlay";
/** `host` is a hosting controller subclass whose generic argument (on itself or a project base) is `view`. */
function isHostingSubclassOf(ctx: Ctx, host: string, view: string): boolean {
  const t = ctx.facts.sym.typeById.get(host);
  return !!t && t.inherits.some((s) => {
    const a = parseTypeText(s.text)?.args[0];
    const r = a ? ctx.facts.sym.resolveTypeText(a, s.file, s.decl ?? -1) : undefined;
    return r?.id === view;
  });
}
/** A view generic over its View content (`Wrapper<Content: View>`): it lays out what it is given, the screen is that content. */
const isContentContainer = (t: TypeSym) => /\b\w+\s*:\s*(any\s+|some\s+)?View\b/.test(t.gen ?? "");
/** Other UI (not `except`, previews or tests) renders `child` as a part of its body: a reused component, not a screen. */
function reusedAsPart(ctx: Ctx, child: string, except: string): boolean {
  return ctx.edges("ios.swiftui.body-child", { to: child }).some((f) => {
    const { sym } = ctx.facts;
    const o = sym.memberById.get(subj(f))?.owner ?? subj(f), t = sym.typeById.get(o);
    return o !== except && o !== child && !!t && !inTests(ctx, t) && !ctx.hasLabel(o, "ios.swiftui.preview-provider");
  });
}
/**
 * The direct children of the body's root call in source order, each resolved to a project view or not:
 * `NavigationStack { FeedView() }` hosts FeedView; `NavigationView { List { ... } }` writes its content inline.
 */
/** Content of a call's closure: constructions, and the view's own builders by bare name (not arguments such as
 * `NavigationStack(path: Binding(...))`, nor modifiers, whose qualifier is the expression they modify). */
const isContent = (r: SRef) => !r.arg && (r.k === "construct" || ((r.k === "prop" || r.k === "call") && !r.q && !r.n.startsWith("$")));
function rootChildren(ctx: Ctx, t: TypeSym): (string | undefined)[] {
  const { sym } = ctx.facts;
  const body = t.members.find((m) => m.kind === "var" && m.name === "body" && m.decl.bodyRoot);
  if (!body) return [];
  const refs = (ctx.facts.files.get(body.file)?.refs ?? []).filter((r) => r.d === body.decl.i && r.path?.length === 1 && r.path[0] === body.decl.bodyRoot && isContent(r));
  refs.sort((a, b) => a.l - b.l || a.c - b.c);
  return refs.map((r) => {
    const res = r.k === "construct" ? sym.resolveAt(body.file, r.l, r.c, r.n, r.q, r.d) : undefined;
    // a container generic over its content (`Observing(model) { ... }`) lays out inline content, it is not a root screen
    const t = res && !res.external ? sym.typeById.get(res.id) : undefined;
    return t && isView(ctx, t.id) && !isContentContainer(t) ? t.id : undefined;
  });
}
/** The body's TabView is paged (`.tabViewStyle(.page)` / `PageTabViewStyle()`): swipeable pages, not tabs. */
function pagedBody(ctx: Ctx, t: TypeSym): boolean {
  const body = t.members.find((m) => m.kind === "var" && m.name === "body" && m.decl.bodyRoot);
  const sites = body ? ctx.facts.files.get(body.file)?.sites ?? [] : [];
  return sites.some((s) => s.d === body!.decl.i && s.callee === ".tabViewStyle" && /^(\.page\b|PageTabViewStyle\b)/.test(s.args[0]?.text ?? ""));
}

export const containers: Classifier<IosFacts> = {
  id: "ios.arch.containers",
  after: ["ios.swiftui.composition", "ios.swiftui.navigation", "ios.uikit.navigation", "ios.rule.framework-supertypes", "ios.ib.storyboard"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const shown = presented(ctx);
    // a storyboard scene of a container controller is a navigator, like a subclass of one (PG-127)
    for (const rid of ctx.nodesWithLabel("ios.ib.scene")) {
      const n = ctx.nodes.get(rid);
      const k = SCENE_CONTAINERS[String(n?.attrs?.["ib.element"] ?? "")];
      if (k) ctx.label(rid, k, 0.95, [ev(n?.file, undefined, `<${n?.attrs?.["ib.element"]}> scene`, n?.name)]);
    }
    for (const t of sym.types) {
      if (inTests(ctx, t) || generatedCode(ctx, t)) continue;
      const e = (what: string) => [ev(t.file, t.line, what)];
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.navigation")) ctx.label(t.id, "ios.arch.container.navigation-stack", 0.95, e("UINavigationController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.tab-bar")) ctx.label(t.id, "ios.arch.container.tabs", 0.95, e("UITabBarController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.split")) ctx.label(t.id, "ios.arch.container.split", 0.95, e("UISplitViewController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.page")) ctx.label(t.id, "ios.arch.container.pager", 0.9, e("UIPageViewController subclass"));
      if (!isView(ctx, t.id)) continue;
      // a view that hosts tabs is a tab container wherever its TabView is written (body root or a builder property)
      if (t.bodyRoot !== "TabView" && ctx.edges("ios.swiftui.tab", { from: t.id }).length >= 2) { ctx.label(t.id, "ios.arch.container.tabs", 0.9, e("hosts two or more tabs")); continue; }
      if (!t.bodyRoot) continue;
      // a stack or pager is a navigator when it hosts project views; with its content written inline the view is the
      // screen (or part) that has a stack or pages, not a navigator over other screens
      if (t.bodyRoot === "TabView" && pagedBody(ctx, t)) { if (rootChildren(ctx, t).some(Boolean)) ctx.label(t.id, "ios.arch.container.pager", 0.9, e("body root TabView with the page style hosting project views")); }
      else if (t.bodyRoot === "TabView") ctx.label(t.id, "ios.arch.container.tabs", 0.95, e("body root TabView"));
      else if (t.bodyRoot === "NavigationSplitView") ctx.label(t.id, "ios.arch.container.split", 0.9, e("body root NavigationSplitView"));
      else if ((t.bodyRoot === "NavigationStack" || t.bodyRoot === "NavigationView") && !shown.has(t.id) && rootChildren(ctx, t)[0] && ctx.edges("ios.swiftui.stack-root", { from: t.id }).length) ctx.label(t.id, "ios.arch.container.navigation-stack", 0.85, e(`body root ${t.bodyRoot} whose root is a project view`));
      // a wrapper whose stack's root is the content its callers hand it (`NavigationStack { content() }`), hosting project views (PG-113)
      else if ((t.bodyRoot === "NavigationStack" || t.bodyRoot === "NavigationView") && !shown.has(t.id) && slotWrappers(ctx.facts).get(t.name) === "stack-root" && ctx.edges("ios.swiftui.stack-root", { from: t.id }).length) ctx.label(t.id, "ios.arch.container.navigation-stack", 0.85, e(`body root ${t.bodyRoot} around the content its callers pass, hosting project views`));
    }
  },
};

const SCENE_CONTAINERS: Record<string, string> = { navigationController: "ios.arch.container.navigation-stack", tabBarController: "ios.arch.container.tabs", splitViewController: "ios.arch.container.split", pageViewController: "ios.arch.container.pager" };
/** Scene elements of content controllers: a scene of one is the layout of a whole screen. */
const SCENE_CONTENT = new Set(["viewController", "tableViewController", "collectionViewController", "hostingController", "avPlayerViewController", "glkViewController"]);
const SWIFTUI_NAV = ["ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.route-push"];
const HOSTS_SWIFTUI = ["ios.swiftui.tab", "ios.swiftui.stack-root", "ios.swiftui.scene-root"];
const UIKIT_NAV = ["ios.uikit.push", "ios.uikit.present", "ios.uikit.show-detail", "ios.uikit.root"];

export const screens: Classifier<IosFacts> = {
  id: "ios.arch.screens",
  after: ["ios.swiftui.navigation", "ios.swiftui.composition", "ios.uikit.navigation", "ios.uikit.composition", "ios.ib.storyboard", "ios.manifest.plist", "ios.arch.containers", "ios.arch.flow"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const container = (id: string) => ctx.hasLabel(id, "ios.arch.container.tabs") || ctx.hasLabel(id, "ios.arch.container.split") || ctx.hasLabel(id, "ios.arch.container.navigation-stack") || ctx.hasLabel(id, "ios.arch.container.pager") || isContainerVC(ctx, id);
    const screen = new Map<string, number>();
    const mark = (id: string, label: string, conf: number, evidence: ReturnType<typeof ev>[], from?: Finding) => {
      const t = sym.typeById.get(id);
      if (!t || inTests(ctx, t) || generatedCode(ctx, t) || container(id) || ctx.hasLabel(id, "ios.uikit.view-controller.alert") || ctx.hasLabel(id, "ios.swiftui.preview-provider")) return;
      ctx.label(id, label, conf, evidence, from ? { derivedFrom: [from.key] } : {});
      screen.set(id, Math.max(screen.get(id) ?? 0, conf));
    };
    // 1. SwiftUI destinations and hosted roots. A presented view that owns its NavigationStack is the screen; the
    //    stack's content is part of it (a sheet usually starts its own stack), so that stack-root edge makes no screen.
    const shown = presented(ctx);
    for (const type of [...SWIFTUI_NAV, ...HOSTS_SWIFTUI]) for (const f of ctx.edges(type)) {
      if (!isView(ctx, obj(f))) continue;
      if (type === "ios.swiftui.stack-root" && shown.has(subj(f))) continue;
      // a container generic over its content at the stack's root lays out the stack's inline content: not a screen
      if (type === "ios.swiftui.stack-root" && isContentContainer(sym.typeById.get(obj(f))!)) continue;
      const conf = Math.min(0.95, f.confidence * (type === "ios.swiftui.stack-root" ? 0.95 : 1));
      mark(obj(f), "ios.arch.screen.swiftui-destination", conf, [fromEvidence(f, type)], f);
    }
    // 2. UIKit: shown controllers
    // navigation written in test code (a render test hosting a view in a window) shows nothing to the app's user
    const fromTests = (f: Finding) => { const file = ctx.nodes.get(subj(f))?.file; return !!file && facts.testFiles.has(file); };
    for (const type of UIKIT_NAV) for (const f of ctx.edges(type)) {
      if (overlayRoot(f) || fromTests(f)) continue;
      if (isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.view-controller", Math.min(0.95, f.confidence), [fromEvidence(f, type)], f);
      // the SwiftUI root view of a shown hosting controller (the navigation edge reaches through the host to the view)
      else if (isView(ctx, obj(f))) mark(obj(f), "ios.arch.screen.hosted-view", Math.min(0.9, f.confidence), [fromEvidence(f, `${type} of a hosting controller`)], f);
    }
    // (edges() returns one relationship type exactly, so the through-calls edges are asked for by their own type)
    for (const f of ctx.edges("ios.arch.navigates-via-call")) if (isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.view-controller", Math.min(0.85, f.confidence), [fromEvidence(f, "navigation through calls")], f);
    for (const f of ctx.edges("ios.arch.navigates-via-call")) if (isView(ctx, obj(f))) mark(obj(f), "ios.arch.screen.swiftui-destination", Math.min(0.85, f.confidence), [fromEvidence(f, "navigation through calls")], f);
    // storyboard: segue / embed targets and initial scenes → their classes
    const classOf = (rid: string) => ctx.edges("ios.ib.custom-class", { from: rid }).map(obj).find((x) => sym.isProjectType(x));
    for (const type of ["ios.ib.segue", "ios.ib.embed"]) for (const f of ctx.edges(type)) {
      const c = ctx.nodes.get(obj(f))?.kind === "type" ? obj(f) : classOf(obj(f));
      if (c && isVC(ctx, c)) mark(c, "ios.arch.screen.view-controller", 0.92, [fromEvidence(f, type)], f);
    }
    // the scenes themselves (PG-127): a content controller's scene reached by a segue or relationship, the initial
    // scene, a scene with a storyboard identifier (instantiated from code) or one that starts segues is a screen as
    // laid out in the storyboard, whatever its class (often a plain UIViewController / UITableViewController)
    for (const rid of ctx.nodesWithLabel("ios.ib.scene")) {
      const n = ctx.nodes.get(rid);
      if (!SCENE_CONTENT.has(String(n?.attrs?.["ib.element"] ?? ""))) continue;
      const c = classOf(rid);
      if (c && (isContainerVC(ctx, c) || ctx.hasLabel(c, "ios.uikit.view-controller.alert"))) continue;
      const into = [...ctx.edges("ios.ib.segue", { to: rid }), ...ctx.edges("ios.ib.embed", { to: rid })][0];
      const why = into ? undefined : ctx.hasLabel(rid, "ios.ib.initial-scene") ? "initial storyboard scene" : n?.attrs?.["ib.storyboardIdentifier"] ? "scene with a storyboard identifier" : ctx.edges("ios.ib.segue", { from: rid }).length ? "scene that starts segues" : undefined;
      if (into) ctx.label(rid, "ios.arch.screen.storyboard-scene", 0.92, [fromEvidence(into, typ(into))], { derivedFrom: [into.key] });
      else if (why) ctx.label(rid, "ios.arch.screen.storyboard-scene", 0.85, [ev(n?.file, undefined, why, n?.name)]);
    }
    for (const rid of ctx.nodesWithLabel("ios.ib.initial-scene")) { const c = classOf(rid); if (c && isVC(ctx, c)) mark(c, "ios.arch.screen.view-controller", 0.9, [ev(ctx.nodes.get(rid)?.file, undefined, "initial storyboard scene")]); }
    for (const f of ctx.edges("build.principal-class")) if (isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.view-controller", 0.95, [fromEvidence(f, "extension principal class")], f);
    // 3. hosted SwiftUI roots of shown hosting controllers
    for (const [file, fl] of facts.files) for (const s of fl.sites) {
      if (facts.testFiles.has(file)) continue; // a test hosting a view does not show a screen
      if (![".pushViewController", ".present", ".show", ".showDetailViewController", "=rootViewController", "UINavigationController", ".setViewControllers"].includes(s.callee) && !/^\.(push|present|show)/.test(s.callee)) continue;
      const a = s.args.find((x) => !x.label || x.label === "_" || x.label === "rootViewController") ?? s.args[0];
      if (!a) continue;
      let line: number | undefined;
      if ((a.ctors ?? []).some((c) => /HostingController$/.test(c))) line = s.l;
      else if (a.ident) { const b = localBinding(fl, s.d, a.ident, s.l); if (b?.ctor && /HostingController$/.test(b.ctor)) line = b.l; }
      if (line === undefined) continue;
      if (s.callee === "=rootViewController" && overlayWindow(fl, s)) continue;
      // the root view handed over by name: `UIHostingController(rootView: v)` (or a project hosting subclass) where `v`
      // is a local built just before, possibly modified on the way in (`v.environmentObject(theme)`)
      const host = fl.sites.find((h) => h.d === s.d && h.l === line && /HostingController$/.test(h.callee));
      const rv = host?.args.find((x) => x.label === "rootView");
      const rvName = rv?.ident ?? (rv?.callBase && /^[a-z_]\w*$/.test(rv.callBase) ? rv.callBase : undefined);
      const rb = rvName ? localBinding(fl, s.d, rvName, line) : undefined;
      const rr = rb?.ctor ? sym.resolveTypeText(rb.ctor, file, s.d) : undefined;
      if (rr && !rr.external && isView(ctx, rr.id)) mark(rr.id, "ios.arch.screen.hosted-view", 0.88, [ev(file, rb!.l, `rootView of a hosting controller passed to ${s.callee}`, rb!.ctor)]);
      for (const r of fl.refs) {
        if (r.k !== "construct" || r.d !== s.d || r.l < line || r.l > line + 3) continue;
        const res = sym.resolveAt(file, r.l, r.c, r.n, r.q, r.d);
        if (res && !res.external && isView(ctx, res.id)) mark(res.id, "ios.arch.screen.hosted-view", 0.88, [ev(file, r, `rootView of a hosting controller passed to ${s.callee}`, r.n)]);
      }
    }
    for (const f of ctx.edges("ios.swiftui.hosts-root-view")) {
      const host = subj(f);
      // only when the host is the hosting controller (a subclass generic over the view): a screen that merely builds a
      // UIHostingController may embed it (addChild, a header), and shown ones are found from the show call above
      if (!isHostingSubclassOf(ctx, host, obj(f))) continue;
      if (screen.has(host) || ctx.hasLabel(host, "ios.arch.screen")) mark(obj(f), "ios.arch.screen.hosted-view", Math.min(0.9, f.confidence), [fromEvidence(f, "root view of a shown hosting controller")], f);
    }
    // 4. thin wrappers pass the screen to their single child; representables that are screens pass it to the controller
    for (const [id, conf] of [...screen]) {
      if (!isView(ctx, id)) continue;
      const kids = ctx.edges("ios.swiftui.body-child", { from: id }).filter((f) => !f.attrs?.conditional);
      const t = sym.typeById.get(id)!;
      const child = kids.length === 1 ? sym.typeById.get(obj(kids[0]!)) : undefined;
      if (child && t.members.filter((m) => m.kind === "var" && m.decl.computed && m.name !== "body").length === 0 && t.bodyRoot && child.name === t.bodyRoot && !isContentContainer(child) && !reusedAsPart(ctx, child.id, id)) {
        mark(obj(kids[0]!), "ios.arch.screen.swiftui-destination", Math.min(conf, 0.8), [ev(t.file, t.line, "the screen's body is this single view (thin wrapper)", t.name)], kids[0]);
      }
      for (const f of ctx.edges("ios.swiftui.wraps-uikit", { from: id })) if (isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.wrapped-controller", Math.min(conf, 0.85), [fromEvidence(f, "controller of a screen representable")], f);
    }
    // 5. embedded controllers; fallback screens
    const bases = vcBases(ctx);
    const embedded = new Set<string>();
    for (const f of ctx.edges("ios.uikit.add-child")) embedded.add(obj(f));
    for (const f of ctx.edges("ios.swiftui.wraps-uikit")) if (!screen.has(obj(f)) && isVC(ctx, obj(f))) embedded.add(obj(f));
    for (const t of sym.types) {
      if (!isVC(ctx, t.id) || container(t.id) || inTests(ctx, t) || screen.has(t.id)) continue;
      // held in a stored property of another UI type and never navigated to
      for (const m of sym.members) if (m.kind === "var" && m.owner && m.owner !== t.id && !m.decl.computed && sym.propertyType(m)?.id === t.id && isUI(ctx, m.owner)) { embedded.add(t.id); break; }
    }
    for (const id of embedded) {
      const t = sym.typeById.get(id);
      if (!t || screen.has(id) || inTests(ctx, t) || generatedCode(ctx, t) || container(id)) continue;
      ctx.label(id, "ios.arch.embedded-controller", 0.85, [ev(t.file, t.line, "embedded or held by another UI type, never navigated to")]);
    }
    const builtByUI = new Set<string>();
    for (const f of ctx.edges("lang.instantiates")) { const s = subj(f); const owner = sym.memberById.get(s)?.owner ?? s; if (owner !== obj(f) && isUI(ctx, owner)) builtByUI.add(obj(f)); }
    for (const t of sym.types) {
      if (!isVC(ctx, t.id) || t.declKind === "protocol" || screen.has(t.id) || embedded.has(t.id) || container(t.id) || inTests(ctx, t) || bases.has(t.id) || builtByUI.has(t.id)) continue;
      if (generatedCode(ctx, t) || ctx.hasLabel(t.id, "ios.uikit.view-controller.alert") || ctx.hasLabel(t.id, "ios.swiftui.hosting-controller")) continue;
      ctx.label(t.id, "ios.arch.screen.view-controller", 0.5, [ev(t.file, t.line, "app view controller not built or embedded by another UI type (fallback)")]);
    }
  },
};

export const stateHolders: Classifier<IosFacts> = {
  id: "ios.arch.state-holders",
  after: ["ios.swiftui.state", "ios.uikit.composition", "ios.rule.framework-attributes", "ios.rule.framework-supertypes", "ios.arch.screens", "ios.di.injection"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const observable = (id: string) => ctx.hasLabel(id, "ios.observation.observable") || ctx.hasLabel(id, "ios.combine.observable-object");
    const provided = new Set(ctx.edges("ios.swiftui.provides-environment").map(obj));
    const consumers = new Map<string, Set<string>>();
    for (const t of ["ios.swiftui.environment-type", "ios.swiftui.reads-environment-object"]) for (const f of ctx.edges(t)) (consumers.get(obj(f)) ?? consumers.set(obj(f), new Set()).get(obj(f))!).add(subj(f));
    const owners = new Map<string, Finding[]>();
    for (const t of ["ios.swiftui.owns-state-object", "ios.swiftui.state-observable", "ios.swiftui.observes-object", "ios.uikit.holds-view-model"]) for (const f of ctx.edges(t)) (owners.get(obj(f)) ?? owners.set(obj(f), []).get(obj(f))!).push(f);
    // an @Observable object held as a plain stored property of a view is observed too (Observation needs no wrapper)
    for (const m of sym.members) {
      if (m.kind !== "var" || !m.owner || !isView(ctx, m.owner) || m.decl.computed || (m.decl.attrs ?? []).length) continue;
      const r = sym.propertyType(m);
      if (r && !r.external && ctx.hasLabel(r.id, "ios.observation.observable")) (owners.get(r.id) ?? owners.set(r.id, []).get(r.id)!).push({ key: `held:${m.id}`, fact: { kind: "edge", subject: m.owner, type: "ios.swiftui.observes-object", object: r.id }, status: "single", confidence: 0.85, support: [], against: [], groups: [], reason: "plain stored @Observable property" });
    }
    const vmProtocols = new Set(sym.types.filter((t) => t.declKind === "protocol" && /ViewModel(Type|Inputs|Outputs|Protocol)?$/.test(t.name)).map((t) => t.id));
    const inputsP = new Set(sym.types.filter((t) => t.declKind === "protocol" && /Inputs$/.test(t.name)).map((t) => t.id));
    const outputsP = new Set(sym.types.filter((t) => t.declKind === "protocol" && /Outputs$/.test(t.name)).map((t) => t.id));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id)) continue;
      if (ctx.hasLabel(t.id, "ios.tca.reducer")) { ctx.label(t.id, "ios.arch.tca.feature", 0.95, [ev(t.file, t.line, "TCA reducer")]); continue; }
      const own = owners.get(t.id) ?? [];
      const isRouterLike = /Router(Path)?$|Navigator$|Coordinator$/.test(t.name);
      if (provided.has(t.id) && (consumers.get(t.id)?.size ?? 0) >= 1 && observable(t.id) && !isRouterLike) {
        ctx.label(t.id, "ios.arch.environment-state", 0.85, [ev(t.file, t.line, "provided to the SwiftUI environment and read by views", `${consumers.get(t.id)!.size} consumer(s)`)]);
        continue;
      }
      if (!provided.has(t.id) && (consumers.get(t.id)?.size ?? 0) >= 2 && observable(t.id) && !isRouterLike) {
        ctx.label(t.id, "ios.arch.environment-state", 0.75, [ev(t.file, t.line, "read from the environment by several views")]);
        continue;
      }
      const conf = ctx.edges("lang.conforms", { from: t.id }).map(obj);
      const conformsVM = conf.some((x) => vmProtocols.has(x)) || (conf.some((x) => inputsP.has(x)) && conf.some((x) => outputsP.has(x)));
      if (own.length && observable(t.id) && !isRouterLike) {
        ctx.label(t.id, "ios.arch.view-model.observable", Math.min(0.92, Math.max(...own.map((f) => f.confidence))), [ev(t.file, t.line, "owned or observed by UI", own.map(subj).slice(0, 3).join(", "))], { derivedFrom: own.map((f) => f.key).filter((k) => !k.startsWith("held:")) });
      } else if (conformsVM || (own.some((f) => typ(f) === "ios.uikit.holds-view-model") && (t.declKind === "class" || t.declKind === "actor"))) {
        ctx.label(t.id, "ios.arch.view-model.reactive", conformsVM ? 0.9 : 0.8, [ev(t.file, t.line, conformsVM ? "conforms to project *ViewModel / Inputs + Outputs protocols" : "held as a UIKit view controller's or view's view model")]);
      } else if (observable(t.id) && /ViewModel$|VM$/.test(t.name) && t.declKind === "class") {
        ctx.label(t.id, "ios.arch.view-model.observable", 0.7, [ev(t.file, t.line, "observable class named *ViewModel")]);
      }
    }
  },
};

export const coordinators: Classifier<IosFacts> = {
  id: "ios.arch.coordinators",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "ios.rule.framework-attributes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const navSources = new Map<string, number>();
    for (const t of UIKIT_NAV) for (const f of ctx.edges(t)) navSources.set(subj(f), (navSources.get(subj(f)) ?? 0) + 1);
    const routeTypes = new Set<string>();
    for (const f of ctx.edges("ios.swiftui.navigation-destination")) {
      const ft = f.attrs?.forType;
      if (typeof ft !== "string") continue;
      const src = ctx.nodes.get(subj(f));
      const r = sym.resolveTypeText(ft, src?.file ?? "", -1) ?? sym.resolveName(parseTypeText(ft)?.base ?? ft, undefined, src?.file ?? "", -1);
      if (r && !r.external) { routeTypes.add(r.id); const t = sym.typeById.get(r.id)!; ctx.label(r.id, "ios.arch.route", 0.9, [ev(t.file, t.line, "navigationDestination(for:) type", ft)], { derivedFrom: [f.key] }); }
    }
    // an enum whose values pick what a sheet, cover or popover shows (`.sheet(item: $router.presentedSheet)`) (PG-117)
    for (const f of ctx.edges("ios.swiftui.registers-route")) {
      if (typeof f.attrs?.presentation !== "string" || f.attrs.presentation === "push") continue;
      const t = sym.typeById.get(obj(f));
      if (t && !routeTypes.has(t.id)) { routeTypes.add(t.id); ctx.label(t.id, "ios.arch.route", 0.85, [ev(t.file, t.line, `${f.attrs.presentation} item type whose cases pick the view`, t.name)], { derivedFrom: [f.key] }); }
    }
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id)) continue;
      const named = /(Coordinator|Router|Flow|Navigator|FlowController)$/.test(t.name);
      const n = navSources.get(t.id) ?? 0;
      const ownsNav = t.members.some((m) => m.kind === "var" && /^(UINavigationController|UITabBarController)\??!?$/.test((m.decl.t ?? "").trim()) || (m.kind === "var" && (() => { const r = sym.propertyType(m); return !!r && !r.external && isContainerVC(ctx, r.id); })()));
      if (n >= 1) ctx.label(t.id, "ios.arch.coordinator", named ? 0.92 : 0.8, [ev(t.file, t.line, "non-UI type that pushes / presents view controllers", `${n} navigation edge(s)`)]);
      else if (ownsNav && named) ctx.label(t.id, "ios.arch.coordinator", 0.75, [ev(t.file, t.line, "owns a navigation controller and is named as a coordinator")]);
      const observable = ctx.hasLabel(t.id, "ios.observation.observable") || ctx.hasLabel(t.id, "ios.combine.observable-object");
      if (observable) {
        const pathProp = t.members.find((m) => m.kind === "var" && !m.decl.computed && (/NavigationPath/.test(m.decl.t ?? "") || m.decl.init?.n === "NavigationPath" || (() => { const p = parseTypeText(m.decl.t ?? ""); if (!p) return false; const inner = (m.decl.t ?? "").trim().startsWith("[") ? p.base : undefined; if (!inner) return false; const r = sym.resolveName(inner, p.qualifier, m.file, m.decl.i); return !!r && routeTypes.has(r.id); })()));
        if (pathProp) ctx.label(t.id, "ios.arch.router", 0.9, [ev(pathProp.file, pathProp.decl.l, "observable navigation state", `${pathProp.name}: ${pathProp.decl.t ?? pathProp.decl.init?.n}`)]);
      }
    }
  },
};

export const flow: Classifier<IosFacts> = {
  id: "ios.arch.flow",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "swift.index.references", "swift.syntax.references", "ios.arch.coordinators"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // function → navigation it performs, for functions of non-UI types (coordinators, routers, helpers)
    const performs = new Map<string, Finding[]>();
    // a destination registered for a route type is reached through the code that sets or pushes that case (route-value
    // edges); its registering function is not navigation its callers perform. Cases with no known trigger keep it.
    const routed = new Set<string>();
    for (const t of SWIFTUI_NAV) for (const f of ctx.edges(t)) if (f.attrs?.via === "route value" && typeof f.attrs?.registration === "string") routed.add(`${f.attrs.registration}|${obj(f)}`);
    for (const t of [...UIKIT_NAV, ...SWIFTUI_NAV]) for (const f of ctx.edges(t)) {
      const fn = f.attrs?.fn;
      if (typeof fn !== "string" || !sym.memberById.has(fn)) continue;
      if (routed.has(`${fn}|${obj(f)}`)) continue;
      const owner = sym.memberById.get(fn)!.owner;
      // a container the function builds holds its root (`SplitViewController().viewControllers = [tabs, detail]` in
      // a factory): the container's structure, not navigation the function's callers perform (PG-125)
      if (typ(f) === "ios.uikit.root" && subj(f) !== owner && subj(f) !== fn) continue;
      if (owner && isUI(ctx, owner) && !ctx.hasLabel(owner, "ios.uikit.view-controller") && f.attrs?.presenter !== "parameter") continue;
      (performs.get(fn) ?? performs.set(fn, []).get(fn)!).push(f);
    }
    // callee → its callers, each with the call finding (whose evidence are the call sites)
    const callers = new Map<string, { id: string; call: Finding }[]>();
    for (const f of ctx.edges("lang.calls")) (callers.get(obj(f)) ?? callers.set(obj(f), []).get(obj(f))!).push({ id: subj(f), call: f });
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : undefined);
    // the evidence of a navigation through calls is where the UI code makes the call (so its position, and whether
    // it always runs there, are the call's), not where the calling function is declared
    const sitesOf = (call: Finding, callee: string) => {
      const out = ctx.claimsOf(call.key).filter((c) => call.support.includes(c.id)).flatMap((c) => c.evidence).filter((e) => e.file && e.line);
      const seen = new Set<string>();
      return out.filter((e) => { const k = `${e.file}:${e.line}:${e.col ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .map((e) => ({ file: e.file, line: e.line, ...(e.col ? { col: e.col } : {}), construct: `calls ${ctx.nodes.get(callee)?.name}` }));
    };
    for (const [fn, navs] of performs) {
      const performer = ownerOf(fn);
      // helper behaviour: a non-UI type, or a function presenting on a controller it was handed (a controller that
      // presents itself onto its caller); a screen presenting on its own is the screen's behaviour
      const performerIsHelper = !performer || !isUI(ctx, performer) || navs.some((n) => n.attrs?.presenter === "parameter");
      const frontier: { id: string; hops: number; call: Finding; callee: string }[] = (callers.get(fn) ?? []).map((c) => ({ id: c.id, hops: 1, call: c.call, callee: fn }));
      const seen = new Set<string>([fn]);
      while (frontier.length) {
        const { id, hops, call, callee } = frontier.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const owner = ownerOf(id);
        // navigation logic lives in UI types and in coordinators / routers (a coordinator starting another's flow)
        if (owner && owner !== performer && (isUI(ctx, owner) || ctx.hasLabel(owner, "ios.arch.coordinator") || ctx.hasLabel(owner, "ios.arch.router"))) {
          const sites = sitesOf(call, callee);
          for (const nav of navs) {
            const target = obj(nav);
            if (target === owner) continue;
            const what = `${typ(nav).split(".").pop()}es ${ctx.nodes.get(target)?.name}`;
            const evidence = sites.length ? sites.map((s) => ({ ...s, construct: `${s.construct}, which ${hops === 1 ? "" : "in turn "}${what}`, note: `${hops} hop(s)` })) : [ev(ctx.nodes.get(id)?.file, ctx.nodes.get(id)?.line, `calls ${ctx.nodes.get(callee)?.name}, which ${what}`, `${hops} hop(s)`)];
            ctx.edge(owner, "ios.arch.navigates-via-call", target, hops === 1 ? 0.75 : 0.65, evidence, { derivedFrom: [nav.key], attrs: { via: "flow", presentation: String(nav.attrs?.presentation ?? "push"), hops } });
          }
        } else {
          // a call that stays inside a helper's own type (a public overload calling a private one) is the helper's
          // internals, not another hop; inside a screen it is that screen's own behaviour (a view model asking it to
          // show login later), so it counts
          const next = owner === performer && performerIsHelper ? hops : hops + 1;
          if (next <= 2) for (const c of callers.get(id) ?? []) frontier.push({ id: c.id, hops: next, call: c.call, callee: id });
        }
      }
    }
  },
};

/** Platform role: a trusted framework (L2) or iOS architecture (L3) label. */
const PLATFORM_LAYERS = new Set(["L2.framework", "L3.architecture"]);
const SPECIFIC = ["lang.calls", "lang.instantiates"];
const REFERS = ["lang.references", "lang.reads", "lang.writes"];

export const dependencies: Classifier<IosFacts> = {
  id: "ios.arch.dependencies",
  after: ["ios.arch.flow", "ios.arch.data", "ios.arch.services", "ios.arch.di", "ios.arch.tests", "ios.naming.roles", "ios.di.injection", "ios.tca.rules", "ios.deeplink.rules", "ios.ib.storyboard", "swift.index.references", "swift.syntax.references", "ios.navigation.back", "ios.delegate.wiring", "ios.io.facilities", "ios.ui.events", "ios.notifications", "ios.entitlements.usage"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const ownerOf = (id: string): string | undefined => { const m = sym.memberById.get(id); return m ? (m.owner ? ownerOf(m.owner) ?? m.owner : undefined) : sym.isProjectType(id) ? id : undefined; };
    // what code in a member depends on is its type's dependency, unless another module's extension added the member
    // (using it is still using the type: the target side lifts)
    const sourceOwnerOf = (id: string): string | undefined => { const m = sym.memberById.get(id); return m && sym.isForeignMember(m) ? undefined : ownerOf(id); };
    const roleCache = new Map<string, boolean>();
    const hasRole = (id: string) => roleCache.get(id) ?? roleCache.set(id, ctx.labels(id).some((f) => PLATFORM_LAYERS.has(layerOfConcept((f.fact as { label: string }).label) ?? "L0.filesystem"))).get(id)!;
    // platform edges already linking two types (members rolled up): those say more than a call
    const linked = new Set<string>();
    for (const r of RELATIONSHIPS) if (PLATFORM_LAYERS.has(r.layer) && r.id !== "ios.arch.calls" && r.id !== "ios.arch.uses" && r.id !== "ios.arch.specializes") for (const f of ctx.edges(r.id)) {
      const s = sourceOwnerOf(subj(f)), o = ownerOf(obj(f));
      if (s && o) linked.add(`${s}>${o}`);
    }
    const emit = (types: string[], rel: string, done: Set<string>, ignoreLinked = false) => {
      const best = new Map<string, { s: string; o: string; conf: number; ev: Finding[] }>();
      for (const t of types) for (const f of ctx.edges(t)) {
        const s = sourceOwnerOf(subj(f)), o = ownerOf(obj(f));
        if (!s || !o || s === o) continue;
        const key = `${s}>${o}`;
        if ((!ignoreLinked && linked.has(key)) || done.has(key) || !hasRole(s) || !hasRole(o)) continue;
        const b = best.get(key) ?? best.set(key, { s, o, conf: 0, ev: [] }).get(key)!;
        b.conf = Math.max(b.conf, f.confidence);
        if (b.ev.length < 3) b.ev.push(f);
      }
      for (const [key, b] of best) {
        done.add(key);
        ctx.edge(b.s, rel, b.o, b.conf, b.ev.map((f) => { const n = ctx.nodes.get(subj(f)); return ev(n?.file, n?.line, `${typ(f)} ${ctx.nodes.get(obj(f))?.name ?? ""}`.trim()); }), { derivedFrom: b.ev.map((f) => f.key) });
      }
    };
    const done = new Set<string>();
    emit(SPECIFIC, "ios.arch.calls", done);
    emit(REFERS, "ios.arch.uses", done);
    // inheritance is another dimension than use: a platform edge between the two types does not replace it
    emit(["lang.specializes"], "ios.arch.specializes", new Set(), true);
  },
};

/** Reach: types only test code references, and types nothing references (iOS reading of the source graph). */
export const reach: Classifier<IosFacts> = {
  id: "ios.arch.reach",
  after: ["ios.arch.dependencies", "swift.dynamic-references", "swift.concurrency", "ios.ib.storyboard", "ios.manifest.plist", "ios.rule.framework-supertypes", "ios.rule.framework-attributes", "swift.rule.conformance", "ios.fs.generated", "ios.notifications", "ios.ui.events", "ios.entitlements.usage"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // incoming dependencies per project type (members roll up)
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : id);
    const incoming = new Map<string, Set<string>>();
    for (const f of [...ctx.edges("lang.depends-on"), ...ctx.edges("app.depends-on")]) {
      const fact = f.fact as EdgeFact;
      if (fact.type.startsWith("build.")) continue;
      const o = ownerOf(fact.object), s = ownerOf(fact.subject);
      if (o === s || !sym.isProjectType(o)) continue;
      (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add(s);
    }
    for (const f of ctx.edges("ios.ib.custom-class")) { const o = (f.fact as EdgeFact).object; (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add((f.fact as EdgeFact).subject); }
    for (const f of ctx.edges("build.principal-class")) { const o = (f.fact as EdgeFact).object; (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add((f.fact as EdgeFact).subject); }
    // a computed class name can reach any Objective-C visible class: those are unknown, not unreachable
    const byRuntimeName = ctx.nodesWithLabel("swift.dynamic-reference").some((n) => ctx.labels(n).some((f) => (f.fact as { label: string }).label === "swift.dynamic-reference" && f.attrs?.kind === "class by name"));
    const isTestNode = (id: string) => { const n = ctx.nodes.get(id); return !!n?.file && facts.testFiles.has(n.file); };
    const frameworkEntry = (id: string) => ["swift.main-entry", "ios.swiftui.app", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.extension.principal", "ios.widgetkit.widget-bundle", "ios.widgetkit.widget", "ios.appintents.intent", "ios.appintents.entity", "ios.appintents.shortcuts-provider", "swift.objc-exposed", "ios.swiftui.preview-provider", "ios.xctest.case", "ios.swift-testing.suite", "ios.coredata.managed-object", "ios.swiftui.environment-key", "ios.swiftui.preference-key"].some((l) => ctx.hasLabel(id, l));
    for (const t of sym.types) {
      if (facts.testFiles.has(t.file) || t.declKind === "protocol" || t.declKind === "typealias" || t.parent) continue;
      // a nested type is reached through its enclosing type, also when it is declared in an extension or a function body
      // (no `parent` recorded): its uses inside the outer type often have no edge (local types are not indexed)
      // (precision audit: 5 of 8 new unreachable labels in TCA were nested types used where they are declared)
      if (t.q.includes(".") && !t.generatedBy) continue;
      const inc = [...(incoming.get(t.id) ?? [])];
      if (inc.length && inc.every(isTestNode)) ctx.label(t.id, "ios.arch.test-only", 0.8, [ev(t.file, t.line, "referenced only from test code", `${inc.length} referrer(s)`)]);
      else if (!inc.length && !frameworkEntry(t.id) && !facts.generatedFiles.has(t.file)) {
        // members used by others count (static API, extensions called through the type)
        if (byRuntimeName && ctx.hasLabel(t.id, "swift.objc-exposed")) ctx.label(t.id, "ios.arch.unreachable", 0.5, [ev(t.file, t.line, "no static reference, but the workspace looks classes up by computed names and this one is Objective-C visible")], { polarity: "unknown" });
        else ctx.label(t.id, "ios.arch.unreachable", facts.index && sym.indexedFiles.has(t.file) ? 0.7 : 0.5, [ev(t.file, t.line, "no incoming reference from workspace code, IB or the manifest; no framework entry")]);
      }
    }
  },
};

/** Error models: types conforming to Error that are not UI, not services and not test code. */
export const errors: Classifier<IosFacts> = {
  id: "ios.arch.errors",
  after: ["ios.arch.services", "ios.naming.roles", "ios.rule.framework-supertypes", "swift.rule.conformance"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    for (const id of ctx.nodesWithLabel("swift.error")) {
      const t = sym.typeById.get(id);
      if (!t || inTests(ctx, t) || generatedCode(ctx, t) || ["ios.swiftui.view", "ios.uikit.view-controller", "ios.arch.service"].some((l) => ctx.hasLabel(id, l))) continue;
      const f = ctx.labels(id).find((x) => (x.fact as { label: string }).label === "swift.error")!;
      ctx.label(id, "ios.arch.data.model.error", Math.min(0.9, f.confidence), [ev(t.file, t.line, "conforms to Error")], { derivedFrom: [f.key] });
    }
  },
};

/** Generators of wire formats: their value types are transport data models (protobuf messages, GraphQL operations and fragments). */
const WIRE_GENERATORS = new Set(["swift-protobuf", "protobuf", "grpc", "apollo"]);
const dataKind = (name: string): "api" | "database" | "key-value" | "file" | undefined =>
  DATA_API.api.has(name) ? "api" : DATA_API.database.has(name) ? "database" : DATA_API.keyValue.has(name) ? "key-value" : DATA_API.file.has(name) ? "file" : undefined;

export const dataRoles: Classifier<IosFacts> = {
  id: "ios.arch.data",
  after: ["ios.arch.di", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.screens", "swift.rule.conformance", "swift.index.references", "swift.syntax.references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // outgoing type-level dependencies per project type (members' edges roll up to their owner)
    const uses = new Map<string, Map<string, Finding>>();
    const usedBy = new Map<string, Set<string>>();
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : undefined);
    const sourceOwnerOf = (id: string) => { const m = sym.memberById.get(id); return m && sym.isForeignMember(m) ? undefined : ownerOf(id); };
    for (const type of ["lang.references", "lang.instantiates", "lang.calls", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const s = sourceOwnerOf(subj(f));
      if (!s) continue;
      let o = obj(f);
      o = sym.memberById.get(o)?.owner ?? o;
      if (o === s) continue;
      (uses.get(s) ?? uses.set(s, new Map()).get(s)!).set(o, f);
      if (sym.isProjectType(o)) (usedBy.get(o) ?? usedBy.set(o, new Set()).get(o)!).add(s);
    }
    const sources = new Map<string, string>();
    const hasRole = (id: string) => ["ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.arch.environment-state", "ios.arch.coordinator", "ios.arch.router", "ios.arch.tca.feature", "ios.arch.di.container", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.swiftui.app"].some((l) => ctx.hasLabel(id, l));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id) || hasRole(t.id)) continue;
      // a PreviewProvider that builds an in-memory container for its preview is design-time code, not a data layer (PG-120)
      if (ctx.hasLabel(t.id, "ios.swiftui.preview-provider")) continue;
      const out = uses.get(t.id) ?? new Map();
      const extNames = [...out.keys()].map((id) => ctx.nodes.get(id)).filter((n) => n?.kind === "external").map((n) => n!.name);
      if (extNames.some((n) => DATA_API.stack.has(n))) ctx.label(t.id, "ios.arch.persistence-stack", 0.9, [ev(t.file, t.line, "creates or holds a persistence container", extNames.filter((n) => DATA_API.stack.has(n)).join(", "))]);
      const kinds = new Map<string, string[]>();
      for (const n of extNames) { const k = dataKind(n); if (k) (kinds.get(k) ?? kinds.set(k, []).get(k)!).push(n); }
      const hasMethods = t.members.some((m) => m.kind === "func");
      if (!hasMethods || ["enum"].includes(t.declKind) && !kinds.size) continue;
      const best = [...kinds].sort((a, b) => b[1].length - a[1].length)[0];
      if (best && t.declKind !== "enum") {
        const label = `ios.arch.data.source.${best[0]}`;
        ctx.label(t.id, label, 0.75, [ev(t.file, t.line, `uses ${best[0]} APIs directly`, best[1].join(", "))]);
        sources.set(t.id, label);
      }
    }
    // repositories wrap a data source: they hold one (stored property or initializer injection), directly or through a protocol a data source implements
    const sourceProtocols = new Set<string>();
    for (const src of sources.keys()) for (const f of ctx.edges("lang.conforms", { from: src })) if (sym.isProjectType(obj(f))) sourceProtocols.add(obj(f));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || t.declKind === "enum" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id) || hasRole(t.id) || sources.has(t.id)) continue;
      if (!t.members.some((m) => m.kind === "func") || /(Interactor|UseCase|Handler|ViewModel|Coordinator)$/.test(t.name)) continue;
      if (ctx.hasLabel(t.id, "swift.codable")) continue; // a Codable value is data, not behaviour (as for services)
      const held = t.members.filter((m) => m.kind === "var" && !m.decl.computed).map((m) => sym.propertyType(m)?.id).filter((x): x is string => !!x && (sources.has(x) || sourceProtocols.has(x)));
      const injected = ctx.edges("ios.init-injection", { from: t.id }).map(obj).filter((x) => sources.has(x) || sourceProtocols.has(x));
      const wrapped = [...new Set([...held, ...injected])];
      if (!wrapped.length) continue;
      ctx.label(t.id, "ios.arch.data.repository", /Repository$/.test(t.name) ? 0.85 : 0.65, [ev(t.file, t.line, "holds a data source", wrapped.map((w) => ctx.nodes.get(w)?.name).join(", "))]);
    }
    // data models: transport (DTO), persistence (entity, via unification), errors (via unification), shared value types
    const apiClients = new Set([...sources].filter(([, l]) => l === "ios.arch.data.source.api").map(([id]) => id));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || t.declKind === "typealias" || inTests(ctx, t) || isUI(ctx, t.id) || hasRole(t.id) || sources.has(t.id)) continue;
      if (ctx.hasLabel(t.id, "ios.swiftdata.model") || ctx.hasLabel(t.id, "ios.coredata.managed-object") || ctx.hasLabel(t.id, "swift.error")) continue; // unify.labels
      const codableEarly = ctx.hasLabel(t.id, "swift.codable");
      if (!codableEarly && behaviour(t).length && t.declKind === "class") continue; // behaviour, not data
      const users = usedBy.get(t.id) ?? new Set();
      const codable = ctx.hasLabel(t.id, "swift.codable");
      const simpleEnum = t.declKind === "enum" && t.members.filter((m) => m.kind === "case").every((m) => !m.decl.params?.length);
      const generatedTransport = WIRE_GENERATORS.has(facts.generatedFiles.get(t.file)?.generator ?? "") && t.language === "swift" && t.declKind !== "class";
      if (generatedCode(ctx, t) && !generatedTransport) continue;
      if (generatedTransport) ctx.label(t.id, "ios.arch.data.model.dto", 0.8, [ev(t.file, t.line, "generated transport type (GraphQL / protobuf)")]);
      else if (codable && [...users].some((u) => apiClients.has(u) || apiClients.has(sym.typeById.get(u)?.parent ?? ""))) ctx.label(t.id, "ios.arch.data.model.dto", 0.8, [ev(t.file, t.line, "Codable and used by an API client")]);
      else if (codable && !simpleEnum && t.members.filter((m) => m.kind === "var" && !m.decl.computed).length >= 2) ctx.label(t.id, "ios.arch.data.model", 0.7, [ev(t.file, t.line, "Codable data shape")]);
      else if (!simpleEnum && ["struct", "class"].includes(t.declKind) && !t.parent && !/(Container|Dependencies|Environment)$/.test(t.name) && users.size >= 3 && new Set([...users].filter((u) => !facts.testFiles.has(sym.typeById.get(u)?.file ?? "")).map((u) => sym.typeById.get(u)?.module)).size >= 2 && instanceState(t).length >= 2 && !behaviour(t).length) {
        ctx.label(t.id, "ios.arch.data.model", 0.6, [ev(t.file, t.line, "value type shared across modules", `${users.size} users`)]);
      }
    }
  },
};

/**
 * Instance behaviour a type declares: methods other than static helpers, operators and the value protocols' members
 * (hash, encode, description). A model class with `hash(into:)`, `==` and a static id helper (NetNewsWire's Article)
 * holds data; it does not do work for others.
 */
const VALUE_METHODS = new Set(["init", "encode", "hash", "description", "debugDescription"]);
const isStatic = (m: { decl: { mods?: string[] } }) => (m.decl.mods ?? []).some((x) => x === "static" || x === "class");
/** Instance stored properties: the state an instance holds (static constants are a namespace's, not an instance's). */
const instanceState = (t: { members: { kind: string; decl: { mods?: string[]; computed?: boolean } }[] }) => t.members.filter((m) => m.kind === "var" && !m.decl.computed && !isStatic(m));
function behaviour(t: { members: { kind: string; name: string; decl: { mods?: string[]; computed?: boolean } }[] }) {
  // static methods are a type's behaviour when it holds no instance state (a namespace of functions: FeedFinder)
  const namespace = !instanceState(t).length;
  return t.members.filter((m) => m.kind === "func" && !VALUE_METHODS.has(m.name) && /^[A-Za-z_]/.test(m.name) && (namespace || !isStatic(m)));
}

// Presenter: a VIP / VIPER / MVP presenter turns results into view models for its view, presentation logic, not work
// for others (precision audit: CleanStore's three presenters were labelled services)
const NOT_SERVICE_NAME = /(State|Configuration|Config|Options|Style|Model|Factory|Builder|Constants|Theme|Formatter|Transformer|Error|Event|Key|Keys|Item|Entry|Request|Response|Payload|Params|Parameters|Presenter)$/;
const SDK_BASE_OK = new Set(["NSObject"]);

export const services: Classifier<IosFacts> = {
  id: "ios.arch.services",
  after: ["ios.arch.data", "ios.arch.di", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.screens", "ios.arch.tests"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : undefined);
    const sourceOwnerOf = (id: string) => { const m = sym.memberById.get(id); return m && sym.isForeignMember(m) ? undefined : ownerOf(id); };
    const out = new Map<string, Set<string>>(), inc = new Map<string, Set<string>>();
    for (const type of ["lang.references", "lang.instantiates", "lang.calls", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const s = sourceOwnerOf(subj(f)), o = ownerOf(obj(f));
      if (!s || !o || s === o) continue;
      (out.get(s) ?? out.set(s, new Set()).get(s)!).add(o);
      (inc.get(o) ?? inc.set(o, new Set()).get(o)!).add(s);
    }
    const hasRole = (id: string) => ctx.labels(id).some((f) => { const l = (f.fact as { label: string }).label; return l.startsWith("ios.arch.") || l.startsWith("app."); });
    for (const t of sym.types) {
      if (!(t.declKind === "class" || t.declKind === "actor") || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id) || hasRole(t.id)) continue;
      if (NOT_SERVICE_NAME.test(t.name) || /fastlane/i.test(t.file) || t.name === "Coordinator") continue;
      if (t.parent && isUI(ctx, t.parent)) continue;
      if (ctx.hasLabel(t.id, "ios.uikit.app-delegate") || ctx.hasLabel(t.id, "ios.framework.delegate") && /Delegate$/.test(t.name) || ctx.hasLabel(t.id, "ios.observation.observable") || ctx.hasLabel(t.id, "ios.combine.observable-object")) continue;
      if (ctx.hasLabel(t.id, "swift.codable") || ctx.hasLabel(t.id, "ios.swiftdata.model") || ctx.hasLabel(t.id, "ios.coredata.managed-object")) continue; // data, not behaviour
      // a table / collection data source or a UIKit delegate outside any UI type builds cells or answers its view's
      // questions: UI plumbing, not a service (PG-135)
      if (ctx.hasLabel(t.id, "ios.uikit.data-source") || ctx.edges("lang.conforms", { from: t.id }).some((f) => /^UI\w*Delegate$/.test(ctx.nodes.get(obj(f))?.name ?? "") && ctx.nodes.get(obj(f))?.kind === "external")) continue;
      // archived with NSKeyedArchiver: a value object, as Codable is
      if (ctx.edges("lang.conforms", { from: t.id }).some((f) => /^(NSSecureCoding|NSCoding)$/.test(ctx.nodes.get(obj(f))?.name ?? ""))) continue;
      // subclasses of SDK classes other than NSObject are framework plumbing (value transformers, URL protocols, operations)
      const sdkSuper = ctx.edges("lang.inherits", { from: t.id }).map(obj).find((o) => ctx.nodes.get(o)?.kind === "external" && !SDK_BASE_OK.has(ctx.nodes.get(o)!.name));
      if (sdkSuper) continue;
      // a subclass of a project Objective-C class (a persisted model base such as an interaction) is what its base
      // is: as for SDK bases, usage alone does not make it a service
      const projectSuper = ctx.edges("lang.inherits", { from: t.id }).map(obj).find((o) => sym.typeById.get(o)?.language === "objc" && !SDK_BASE_OK.has(sym.typeById.get(o)!.name) && !ctx.hasLabel(o, "ios.arch.service"));
      if (projectSuper) continue;
      if (!behaviour(t).length) continue;
      const uses = [...(out.get(t.id) ?? [])].filter((x) => sym.isProjectType(x));
      const views = uses.filter((u) => isView(ctx, u) || isVC(ctx, u));
      if (views.length >= 2 || ctx.edges("lang.instantiates", { from: t.id }).some((f) => isView(ctx, obj(f)))) continue;
      const usedBy = [...(inc.get(t.id) ?? [])].filter((x) => x !== t.id);
      if (uses.length >= 2 && usedBy.length >= 1) ctx.label(t.id, "ios.arch.service", 0.6, [ev(t.file, t.line, "behaviour: methods, uses project types and is used by others", `uses ${uses.length}, used by ${usedBy.length}`)]);
    }
  },
};

export const diContainers: Classifier<IosFacts> = {
  id: "ios.arch.di",
  after: ["ios.di.injection", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.screens", "swift.rule.conformance"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const containers = new Set<string>();
    const refCount = new Map<string, number>();
    for (const type of ["lang.references", "lang.has-type", "ios.init-injection"]) for (const f of ctx.edges(type)) refCount.set(obj(f), (refCount.get(obj(f)) ?? 0) + 1);
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id)) continue;
      const stored = t.members.filter((m) => m.kind === "var" && !m.decl.computed && !(m.decl.mods ?? []).includes("static"));
      const deps = stored.map((m) => sym.propertyType(m)).filter((r) => r && !r.external).map((r) => sym.typeById.get(r!.id)!)
        .filter((d) => !isUI(ctx, d.id) && !ctx.hasLabel(d.id, "swift.codable") && (d.declKind === "protocol" || d.declKind === "class" || d.declKind === "actor" || d.declKind === "typealias" || /(Interactors|Repositories|Services|Clients|Dependencies|Container|Handlers)$/.test(d.name)));
      const named = /(Container|Dependencies|DIContainer|Resolver|Assembly|ServiceLocator|AppEnvironment|Environment)$/.test(t.name);
      const used = refCount.get(t.id) ?? 0;
      // an unnamed container only holds: mostly dependencies, hardly any behaviour, and no stronger role
      const behaves = t.members.filter((m) => m.kind === "func").length;
      const otherRole = /(ViewModel|VM|State|Flow|Coordinator|Router|Presenter)$/.test(t.name) || ["ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.arch.coordinator", "ios.arch.router", "ios.arch.environment-state"].some((l) => ctx.hasLabel(t.id, l));
      const holdsOnly = !otherRole && deps.length / stored.length >= 0.6 && behaves <= deps.length / 2;
      if ((deps.length >= 3 && used >= 3 && (named || holdsOnly)) || (named && deps.length >= 2)) { ctx.label(t.id, "ios.arch.di.container", named ? 0.8 : 0.65, [ev(t.file, t.line, "holds dependencies and is handed to others", `${deps.length} dependency properties, referenced ${used}×`)]); containers.add(t.id); }
    }
    // groups of dependencies nested in a container (DIContainer.Interactors, .WebRepositories)
    for (const t of sym.types) {
      if (!t.parent || !containers.has(t.parent) || t.declKind === "protocol" || inTests(ctx, t)) continue;
      const props = t.members.filter((m) => m.kind === "var" && !m.decl.computed && !(m.decl.mods ?? []).includes("static"));
      const deps = props.map((m) => sym.propertyType(m)).filter((r) => r && !r.external).map((r) => sym.typeById.get(r!.id)!).filter((d) => d.declKind === "protocol" || d.declKind === "class" || d.declKind === "actor");
      if (props.length >= 2 && deps.length >= Math.max(2, props.length - 1)) ctx.label(t.id, "ios.arch.di.container", 0.7, [ev(t.file, t.line, "group of dependencies inside a container", `${deps.length} of ${props.length} properties`)]);
    }
  },
};

export const tests: Classifier<IosFacts> = {
  id: "ios.arch.tests",
  after: ["ios.rule.framework-supertypes", "swift.syntax.supertypes", "swift.index.relations", "ios.fs.test-paths", "ios.rule.framework-attributes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // test files: the platform reading of the source graph's test sources
    for (const file of ctx.nodesWithLabel("fs.test-source")) {
      const f = ctx.labels(file).find((x) => (x.fact as { label: string }).label === "fs.test-source")!;
      ctx.label(file, "ios.arch.test", Math.min(0.99, f.confidence), [ev(ctx.nodes.get(file)?.file, undefined, "test source")], { derivedFrom: [f.key] });
    }
    for (const t of sym.types) {
      const inTest = facts.testFiles.has(t.file);
      const mockName = /^(Mock|Stub|Fake|Spy|Mocked)|(Mock|Stub|Fake|Spy|Mocked|Dummy)$/.test(t.name);
      const inMockFolder = /(^|\/)(Mocks?|Fakes?|Stubs?|TestHelpers?|[^/]*TestMocks)\//.test(t.file);
      if (!inTest && !inMockFolder) {
        // a test double shipped in production code (for previews / tests): Mock-prefixed and standing in for a project type
        const conforms = ctx.edges("lang.specializes", { from: t.id }).some((f) => sym.isProjectType(obj(f)));
        if (/^Mock[A-Z]/.test(t.name) && conforms) ctx.label(t.id, "ios.arch.test.mock", 0.8, [ev(t.file, t.line, "Mock-prefixed stand-in for a project type")]);
        continue;
      }
      if (mockName || inMockFolder) ctx.label(t.id, "ios.arch.test.mock", mockName ? 0.9 : 0.75, [ev(t.file, t.line, mockName ? "test double name in test code" : "declared in a mocks folder")]);
      else if (inTest) ctx.label(t.id, "ios.arch.test", 0.95, [ev(t.file, t.line, "declared in test code")]);
    }
  },
};

export const namingRoles: Classifier<IosFacts> = {
  id: "ios.naming.roles",
  after: ["ios.arch.services", "ios.arch.data", "ios.arch.di"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    for (const t of facts.sym.types) {
      if (t.declKind === "protocol" || t.declKind === "typealias" || inTests(ctx, t) || generatedCode(ctx, t) || isUI(ctx, t.id) || ctx.hasLabel(t.id, "ios.arch.test")) continue;
      // an extension's principal class is named for its extension point (`NotificationService`, `ActionRequestHandler`):
      // the name says what the system calls it for, not that it serves other code (PG-118)
      if (ctx.hasLabel(t.id, "ios.extension.principal")) continue;
      const e = (rule: string) => [ev(t.file, t.line, "type name", rule)];
      // a name suggests a role only for a type with behaviour: methods, and not an enumeration of cases
      // (`enum UseCase { case enableBackups … }` is a value; a caseless enum of static functions is a namespace)
      if (!t.members.some((m) => m.kind === "func") || (t.declKind === "enum" && t.members.some((m) => m.kind === "case"))) continue;
      if (/(Interactor|UseCase)$/.test(t.name)) ctx.label(t.id, "ios.arch.service.use-case", 0.55, e("*Interactor / *UseCase"));
      else if (/Repository$/.test(t.name)) ctx.label(t.id, "ios.arch.data.repository", 0.5, e("*Repository"));
      else if (/(DIContainer|Dependencies|Assembly|ServiceLocator)$/.test(t.name)) ctx.label(t.id, "ios.arch.di.container", 0.45, e("*Container / *Dependencies"));
      else if (/(Service|Manager|Client|Provider|Handler|Store|Cache|Tracker|Logger|Monitor)$/.test(t.name) && t.declKind !== "enum" && t.members.some((m) => m.kind === "func")) ctx.label(t.id, "ios.arch.service", 0.45, e("*Service / *Manager / *Client / *Provider"));
    }
    void findMember;
  },
};
