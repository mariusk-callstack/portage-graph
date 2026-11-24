// L3 architecture classifiers (and the L4 roles iOS emits directly because their meaning is platform-neutral).
// Roles need structural evidence: a screen is navigated to, presented or hosted; a view model is owned or observed by
// UI; a coordinator performs navigation. Names are weak priors in their own correlation group (ios.naming.roles).
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact, Finding } from "../../model/claims.js";
import type { IosFacts } from "../extract.js";
import { DATA_API } from "../frameworks.js";
import { parseTypeText, type TypeSym } from "../symbols.js";
import { findMember } from "./language.js";
import { ev } from "./structure.js";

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
const fromEvidence = (f: Finding, what: string) => ev(undefined, undefined, what, `${subj(f)} → ${obj(f)}`);

/** View controllers that have project subclasses (abstract bases are not screens by themselves). */
function vcBases(ctx: Ctx): Set<string> {
  const out = new Set<string>();
  for (const f of ctx.edges("lang.inherits")) if (ctx.facts.sym.isProjectType(obj(f))) out.add(obj(f));
  return out;
}

const PRESENTING = ["ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.navigation-link", "ios.swiftui.navigation-destination"];
/** Views shown by presentation or navigation (not as tab / scene roots). */
const presented = (ctx: Ctx) => new Set(PRESENTING.flatMap((t) => ctx.edges(t).map(obj)));

export const containers: Classifier<IosFacts> = {
  id: "ios.arch.containers",
  after: ["ios.swiftui.composition", "ios.swiftui.navigation", "ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const shown = presented(ctx);
    for (const t of sym.types) {
      if (inTests(ctx, t)) continue;
      const e = (what: string) => [ev(t.file, t.line, what)];
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.navigation")) ctx.label(t.id, "ios.arch.container.navigation-stack", 0.95, e("UINavigationController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.tab-bar")) ctx.label(t.id, "ios.arch.container.tabs", 0.95, e("UITabBarController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.split")) ctx.label(t.id, "ios.arch.container.split", 0.95, e("UISplitViewController subclass"));
      if (ctx.hasLabel(t.id, "ios.uikit.view-controller.page")) ctx.label(t.id, "ios.arch.container.pager", 0.9, e("UIPageViewController subclass"));
      if (!isView(ctx, t.id)) continue;
      // a view that hosts tabs is a tab container wherever its TabView is written (body root or a builder property)
      if (t.bodyRoot !== "TabView" && ctx.edges("ios.swiftui.tab", { from: t.id }).length >= 2) { ctx.label(t.id, "ios.arch.container.tabs", 0.9, e("hosts two or more tabs")); continue; }
      if (!t.bodyRoot) continue;
      if (t.bodyRoot === "TabView") ctx.label(t.id, "ios.arch.container.tabs", 0.95, e("body root TabView"));
      else if (t.bodyRoot === "NavigationSplitView") ctx.label(t.id, "ios.arch.container.split", 0.9, e("body root NavigationSplitView"));
      else if ((t.bodyRoot === "NavigationStack" || t.bodyRoot === "NavigationView") && !shown.has(t.id) && ctx.edges("ios.swiftui.stack-root", { from: t.id }).length) ctx.label(t.id, "ios.arch.container.navigation-stack", 0.85, e(`body root ${t.bodyRoot} hosting a project view`));
    }
  },
};

const SWIFTUI_NAV = ["ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover"];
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
      if (!t || inTests(ctx, t) || container(id) || ctx.hasLabel(id, "ios.uikit.view-controller.alert") || ctx.hasLabel(id, "ios.swiftui.preview-provider")) return;
      ctx.label(id, label, conf, evidence, from ? { derivedFrom: [from.key] } : {});
      screen.set(id, Math.max(screen.get(id) ?? 0, conf));
    };
    // 1. SwiftUI destinations and hosted roots. A presented view that owns its NavigationStack is the screen; the
    //    stack's content is part of it (a sheet usually starts its own stack), so that stack-root edge makes no screen.
    const shown = presented(ctx);
    for (const type of [...SWIFTUI_NAV, ...HOSTS_SWIFTUI]) for (const f of ctx.edges(type)) {
      if (!isView(ctx, obj(f))) continue;
      if (type === "ios.swiftui.stack-root" && shown.has(subj(f))) continue;
      const conf = Math.min(0.95, f.confidence * (type === "ios.swiftui.stack-root" ? 0.95 : 1));
      mark(obj(f), "ios.arch.screen.swiftui-destination", conf, [fromEvidence(f, type)], f);
    }
    // 2. UIKit: shown controllers
    for (const type of UIKIT_NAV) for (const f of ctx.edges(type)) if (isVC(ctx, obj(f)) && f.attrs?.overlay !== "true" && !facts.testFiles.has(ctx.nodes.get(subj(f))?.file ?? "")) mark(obj(f), "ios.arch.screen.view-controller", Math.min(f.attrs?.slot === "page" ? 0.6 : 0.95, f.confidence), [fromEvidence(f, type)], f);
    for (const f of ctx.edges("app.navigates-to")) if (typ(f) === "app.navigates-to" && isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.view-controller", Math.min(0.85, f.confidence), [fromEvidence(f, "navigation through calls")], f);
    for (const f of ctx.edges("app.navigates-to")) if (typ(f) === "app.navigates-to" && isView(ctx, obj(f))) mark(obj(f), "ios.arch.screen.swiftui-destination", Math.min(0.85, f.confidence), [fromEvidence(f, "navigation through calls")], f);
    // held in a stored property (or an array of them) of another UI type
    const held = new Set<string>();
    for (const m of sym.members) {
      if (m.kind !== "var" || !m.owner || m.decl.computed || !isUI(ctx, m.owner)) continue;
      const el = /^\[\s*([\w.]+)\s*\]\??$/.exec((m.decl.t ?? "").trim())?.[1];
      const r = el ? sym.resolveTypeText(el, m.file, m.decl.i) : sym.propertyType(m);
      if (r && !r.external && r.id !== m.owner && isVC(ctx, r.id)) held.add(r.id);
    }
    // storyboard: segue / embed targets and initial scenes → their classes
    const classOf = (rid: string) => ctx.edges("ios.ib.custom-class", { from: rid }).map(obj).find((x) => sym.isProjectType(x));
    for (const type of ["ios.ib.segue", "ios.ib.embed"]) for (const f of ctx.edges(type)) {
      const c = classOf(obj(f));
      if (c && isVC(ctx, c)) mark(c, "ios.arch.screen.view-controller", 0.92, [fromEvidence(f, type)], f);
    }
    for (const rid of ctx.nodesWithLabel("ios.ib.initial-scene")) { const c = classOf(rid); if (c && isVC(ctx, c) && !held.has(c)) mark(c, "ios.arch.screen.view-controller", 0.9, [ev(ctx.nodes.get(rid)?.file, undefined, "initial storyboard scene")]); }
    for (const f of ctx.edges("build.principal-class")) if (isVC(ctx, obj(f))) mark(obj(f), "ios.arch.screen.view-controller", 0.95, [fromEvidence(f, "extension principal class")], f);
    // 3. hosted SwiftUI roots of shown hosting controllers
    for (const [file, fl] of facts.files) for (const s of fl.sites) {
      if (![".pushViewController", ".present", ".show", ".showDetailViewController", "=rootViewController", "UINavigationController", ".setViewControllers"].includes(s.callee) && !/^\.(push|present|show)/.test(s.callee)) continue;
      const a = s.args.find((x) => !x.label || x.label === "_" || x.label === "rootViewController") ?? s.args[0];
      if (!a) continue;
      let line: number | undefined;
      if ((a.ctors ?? []).some((c) => /HostingController$/.test(c))) line = s.l;
      else if (a.ident) { const b = fl.bindings.filter((x) => x.d === s.d && x.n === a.ident).pop(); if (b?.ctor && /HostingController$/.test(b.ctor)) line = b.l; }
      if (line === undefined) continue;
      for (const r of fl.refs) {
        if (r.k !== "construct" || r.d !== s.d || r.l < line || r.l > line + 3) continue;
        const res = sym.resolveAt(file, r.l, r.c, r.n, r.q, r.d);
        if (res && !res.external && isView(ctx, res.id)) mark(res.id, "ios.arch.screen.hosted-view", 0.88, [ev(file, r.l, `rootView of a hosting controller passed to ${s.callee}`, r.n)]);
      }
    }
    for (const f of ctx.edges("ios.swiftui.hosts-root-view")) {
      const host = subj(f);
      if (screen.has(host) || ctx.hasLabel(host, "ios.arch.screen")) mark(obj(f), "ios.arch.screen.hosted-view", Math.min(0.9, f.confidence), [fromEvidence(f, "root view of a shown hosting controller")], f);
    }
    // 4. thin wrappers pass the screen to their single child; representables that are screens pass it to the controller
    for (const [id, conf] of [...screen]) {
      if (!isView(ctx, id)) continue;
      const kids = ctx.edges("ios.swiftui.body-child", { from: id }).filter((f) => !f.attrs?.conditional);
      const t = sym.typeById.get(id)!;
      if (kids.length === 1 && t.members.filter((m) => m.kind === "var" && m.decl.computed && m.name !== "body").length === 0 && t.bodyRoot && sym.typeById.get(obj(kids[0]!))?.name === t.bodyRoot) {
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
      if (held.has(t.id)) embedded.add(t.id); // and never navigated to
    }
    for (const id of embedded) {
      const t = sym.typeById.get(id);
      if (!t || screen.has(id) || inTests(ctx, t) || container(id)) continue;
      ctx.label(id, "ios.arch.embedded-controller", 0.85, [ev(t.file, t.line, "embedded or held by another UI type, never navigated to")]);
    }
    const overlay = new Set(ctx.edges("ios.uikit.root").filter((f) => f.attrs?.overlay === "true").map(obj));
    const builtByUI = new Set<string>();
    for (const f of ctx.edges("lang.instantiates")) { const s = subj(f); const owner = sym.memberById.get(s)?.owner ?? s; if (owner !== obj(f) && isUI(ctx, owner)) builtByUI.add(obj(f)); }
    for (const t of sym.types) {
      if (!isVC(ctx, t.id) || t.declKind === "protocol" || screen.has(t.id) || embedded.has(t.id) || overlay.has(t.id) || container(t.id) || inTests(ctx, t) || bases.has(t.id)) continue;
      if (facts.generatedFiles.has(t.file) || ctx.hasLabel(t.id, "ios.uikit.view-controller.alert") || ctx.hasLabel(t.id, "ios.swiftui.hosting-controller") && !ctx.edges("ios.swiftui.hosts-root-view", { from: t.id }).length) continue;
      ctx.label(t.id, "ios.arch.screen.view-controller", 0.5, [ev(t.file, t.line, builtByUI.has(t.id) ? "app view controller built by UI code and never embedded (fallback)" : "app view controller not built or embedded by another UI type (fallback)")]);
      for (const f of ctx.edges("ios.swiftui.hosts-root-view", { from: t.id })) mark(obj(f), "ios.arch.screen.hosted-view", 0.6, [fromEvidence(f, "root view of a hosting controller that is never embedded")], f);
    }
  },
};

export const stateHolders: Classifier<IosFacts> = {
  id: "ios.arch.state-holders",
  after: ["ios.swiftui.state", "ios.uikit.composition", "ios.rule.framework-attributes", "ios.rule.framework-supertypes", "ios.arch.screens"],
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
      if (t.declKind === "protocol" || inTests(ctx, t) || isUI(ctx, t.id)) continue;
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
      if (observable(t.id) && !isRouterLike && new Set(own.map((f) => sym.memberById.get(subj(f))?.owner ?? subj(f))).size >= 3 && !/(ViewModel|VM|Model|Presenter)$/.test(t.name)) {
        ctx.label(t.id, "ios.arch.shared-state", 0.8, [ev(t.file, t.line, "owned or observed by three or more UI types", own.map(subj).slice(0, 3).join(", "))]);
      } else if (own.length && observable(t.id) && !isRouterLike) {
        ctx.label(t.id, "ios.arch.view-model.observable", Math.min(0.92, Math.max(...own.map((f) => f.confidence))), [ev(t.file, t.line, "owned or observed by UI", own.map(subj).slice(0, 3).join(", "))], { derivedFrom: own.map((f) => f.key).filter((k) => !k.startsWith("held:")) });
      } else if (conformsVM || (own.some((f) => typ(f) === "ios.uikit.holds-view-model") && t.declKind !== "struct")) {
        ctx.label(t.id, "ios.arch.view-model.reactive", conformsVM ? 0.9 : 0.8, [ev(t.file, t.line, conformsVM ? "conforms to project *ViewModel / Inputs + Outputs protocols" : "held as a view controller's view model")]);
      } else if (observable(t.id) && /ViewModel$|VM$/.test(t.name) && t.declKind === "class") {
        ctx.label(t.id, "ios.arch.view-model.observable", 0.7, [ev(t.file, t.line, "observable class named *ViewModel")]);
      }
    }
  },
};

export const coordinators: Classifier<IosFacts> = {
  id: "ios.arch.coordinators",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "ios.rule.framework-attributes", "ios.arch.state-holders"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const buildsVC = new Set<string>();
    for (const f of ctx.edges("lang.instantiates")) if (isVC(ctx, obj(f))) buildsVC.add(sym.memberById.get(subj(f))?.owner ?? subj(f));
    const isVM = (id: string) => ctx.hasLabel(id, "ios.arch.view-model.observable") || ctx.hasLabel(id, "ios.arch.view-model.reactive");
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
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || isUI(ctx, t.id)) continue;
      const named = /(Coordinator|Router|Flow|Navigator|FlowController)$/.test(t.name);
      const n = navSources.get(t.id) ?? 0;
      const ownsNav = t.members.some((m) => m.kind === "var" && /^(UINavigationController|UITabBarController)\??!?$/.test((m.decl.t ?? "").trim()) || (m.kind === "var" && (() => { const r = sym.propertyType(m); return !!r && !r.external && isContainerVC(ctx, r.id); })()));
      // a screen's view model that also presents something stays a view model
      if (isVM(t.id) && !named) { /* not a coordinator */ }
      else if (n >= 1) ctx.label(t.id, "ios.arch.coordinator", named ? 0.92 : 0.8, [ev(t.file, t.line, "non-UI type that pushes / presents view controllers", `${n} navigation edge(s)`)]);
      else if (ownsNav && named) ctx.label(t.id, "ios.arch.coordinator", 0.75, [ev(t.file, t.line, "owns a navigation controller and is named as a coordinator")]);
      else if (named && buildsVC.has(t.id) && t.declKind !== "enum") ctx.label(t.id, "ios.arch.coordinator", 0.7, [ev(t.file, t.line, "named as a coordinator and builds view controllers")]);
      const observable = ctx.hasLabel(t.id, "ios.observation.observable") || ctx.hasLabel(t.id, "ios.combine.observable-object");
      if (observable) {
        const pathProp = t.members.find((m) => m.kind === "var" && !m.decl.computed && (/NavigationPath/.test(m.decl.t ?? "") || m.decl.init?.n === "NavigationPath" || (() => { const p = parseTypeText(m.decl.t ?? ""); if (!p) return false; const inner = (m.decl.t ?? "").trim().startsWith("[") ? p.base : undefined; if (!inner) return false; const r = sym.resolveName(inner, p.qualifier, m.file, m.decl.i); return !!r && routeTypes.has(r.id) && (/path|route|stack|destination/i.test(m.name) || sym.typeById.get(r.id)?.declKind === "enum"); })())); // `podcasts: [Podcast]` is data, not a path
        if (pathProp) ctx.label(t.id, "ios.arch.router", 0.9, [ev(pathProp.file, pathProp.decl.l, "observable navigation state", `${pathProp.name}: ${pathProp.decl.t ?? pathProp.decl.init?.n}`)]);
      }
    }
  },
};

export const flow: Classifier<IosFacts> = {
  id: "ios.arch.flow",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "swift.index.references", "swift.syntax.references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // function → navigation it performs, for functions of non-UI types (coordinators, routers, helpers)
    const performs = new Map<string, Finding[]>();
    for (const t of [...UIKIT_NAV, ...SWIFTUI_NAV]) for (const f of ctx.edges(t)) {
      const fn = f.attrs?.fn;
      if (typeof fn !== "string" || !sym.memberById.has(fn)) continue;
      const owner = sym.memberById.get(fn)!.owner;
      if (owner && isUI(ctx, owner) && !ctx.hasLabel(owner, "ios.uikit.view-controller")) continue;
      (performs.get(fn) ?? performs.set(fn, []).get(fn)!).push(f);
    }
    const callers = new Map<string, string[]>();
    for (const f of ctx.edges("lang.calls")) (callers.get(obj(f)) ?? callers.set(obj(f), []).get(obj(f))!).push(subj(f));
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : undefined);
    for (const [fn, navs] of performs) {
      const performer = ownerOf(fn);
      const frontier: { id: string; hops: number }[] = (callers.get(fn) ?? []).map((id) => ({ id, hops: 1 }));
      const seen = new Set<string>([fn]);
      while (frontier.length) {
        const { id, hops } = frontier.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const owner = ownerOf(id);
        if (owner && owner !== performer && isUI(ctx, owner)) {
          for (const nav of navs) {
            const target = obj(nav);
            if (target === owner) continue;
            ctx.edge(owner, "app.navigates-to", target, hops === 1 ? 0.75 : 0.65, [ev(ctx.nodes.get(id)?.file, ctx.nodes.get(id)?.line, `calls ${ctx.nodes.get(fn)?.name} which ${typ(nav).split(".").pop()}es`, `${hops} hop(s)`)], { derivedFrom: [nav.key], attrs: { via: "flow", presentation: String(nav.attrs?.presentation ?? "push"), hops } });
          }
        } else if (hops < 2) for (const c of callers.get(id) ?? []) frontier.push({ id: c, hops: hops + 1 });
      }
    }
  },
};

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
    for (const type of ["lang.references", "lang.instantiates", "lang.calls", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const s = ownerOf(subj(f));
      if (!s) continue;
      let o = obj(f);
      o = sym.memberById.get(o)?.owner ?? o;
      if (o === s) continue;
      (uses.get(s) ?? uses.set(s, new Map()).get(s)!).set(o, f);
      if (sym.isProjectType(o)) (usedBy.get(o) ?? usedBy.set(o, new Set()).get(o)!).add(s);
    }
    const sources = new Map<string, string>();
    const hasRole = (id: string) => ["ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.arch.environment-state", "ios.arch.coordinator", "ios.arch.router", "ios.arch.tca.feature", "app.di.container", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.swiftui.app"].some((l) => ctx.hasLabel(id, l));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || isUI(ctx, t.id) || hasRole(t.id)) continue;
      const out = uses.get(t.id) ?? new Map();
      const extNames = [...out.keys()].map((id) => ctx.nodes.get(id)).filter((n) => n?.kind === "external").map((n) => n!.name);
      if (extNames.some((n) => DATA_API.stack.has(n))) ctx.label(t.id, "ios.arch.persistence-stack", 0.9, [ev(t.file, t.line, "creates or holds a persistence container", extNames.filter((n) => DATA_API.stack.has(n)).join(", "))]);
      const kinds = new Map<string, string[]>();
      for (const n of extNames) { const k = dataKind(n); if (k) (kinds.get(k) ?? kinds.set(k, []).get(k)!).push(n); }
      const hasMethods = t.members.some((m) => m.kind === "func");
      if (!hasMethods || ["enum"].includes(t.declKind) && !kinds.size) continue;
      const best = [...kinds].sort((a, b) => b[1].length - a[1].length)[0];
      if (best && t.declKind !== "enum") {
        const label = `app.data.source.${best[0]}`;
        ctx.label(t.id, label, 0.75, [ev(t.file, t.line, `uses ${best[0]} APIs directly`, best[1].join(", "))]);
        sources.set(t.id, label);
      }
    }
    // repositories wrap a data source: they hold one (stored property or initializer injection), directly or through a protocol a data source implements
    const sourceProtocols = new Set<string>();
    for (const src of sources.keys()) for (const f of ctx.edges("lang.conforms", { from: src })) if (sym.isProjectType(obj(f))) sourceProtocols.add(obj(f));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || t.declKind === "enum" || inTests(ctx, t) || isUI(ctx, t.id) || hasRole(t.id) || sources.has(t.id)) continue;
      if (!t.members.some((m) => m.kind === "func") || /(Interactor|UseCase|Handler|ViewModel|Coordinator)$/.test(t.name)) continue;
      const held = t.members.filter((m) => m.kind === "var" && !m.decl.computed).map((m) => sym.propertyType(m)?.id).filter((x): x is string => !!x && (sources.has(x) || sourceProtocols.has(x)));
      const injected = ctx.edges("ios.init-injection", { from: t.id }).map(obj).filter((x) => sources.has(x) || sourceProtocols.has(x));
      const wrapped = [...new Set([...held, ...injected])];
      if (!wrapped.length) continue;
      ctx.label(t.id, "app.data.repository", /Repository$/.test(t.name) ? 0.85 : 0.65, [ev(t.file, t.line, "holds a data source", wrapped.map((w) => ctx.nodes.get(w)?.name).join(", "))]);
    }
    // data models: transport (DTO), persistence (entity, via unification), errors (via unification), shared value types
    const apiClients = new Set([...sources].filter(([, l]) => l === "app.data.source.api").map(([id]) => id));
    for (const t of sym.types) {
      if (t.declKind === "protocol" || t.declKind === "typealias" || inTests(ctx, t) || isUI(ctx, t.id) || hasRole(t.id) || sources.has(t.id)) continue;
      if (ctx.hasLabel(t.id, "ios.swiftdata.model") || ctx.hasLabel(t.id, "ios.coredata.managed-object") || ctx.hasLabel(t.id, "swift.error")) continue; // unify.labels
      const codableEarly = ctx.hasLabel(t.id, "swift.codable");
      if (!codableEarly && t.members.some((m) => m.kind === "func" && !["init", "encode", "hash", "description"].includes(m.name)) && t.declKind === "class") continue; // behaviour, not data
      const users = usedBy.get(t.id) ?? new Set();
      const codable = ctx.hasLabel(t.id, "swift.codable");
      const simpleEnum = t.declKind === "enum" && t.members.filter((m) => m.kind === "case").every((m) => !m.decl.params?.length);
      const generatedTransport = facts.generatedFiles.has(t.file) && /\.graphql\.swift$|\.pb\.swift$|(^|\/)(Protos?|GraphAPI|Generated)\//.test(t.file) && t.declKind !== "class";
      if (generatedTransport) ctx.label(t.id, "app.data.model.dto", 0.8, [ev(t.file, t.line, "generated transport type (GraphQL / protobuf)")]);
      else if (codable && [...users].some((u) => apiClients.has(u) || apiClients.has(sym.typeById.get(u)?.parent ?? ""))) ctx.label(t.id, "app.data.model.dto", 0.8, [ev(t.file, t.line, "Codable and used by an API client")]);
      else if (codable && !simpleEnum && t.members.filter((m) => m.kind === "var" && !m.decl.computed).length >= 2) ctx.label(t.id, "app.data.model", 0.7, [ev(t.file, t.line, "Codable data shape")]);
      else if (!simpleEnum && ["struct", "class"].includes(t.declKind) && !t.parent && !/(Container|Dependencies|Environment)$/.test(t.name) && users.size >= 3 && new Set([...users].filter((u) => !facts.testFiles.has(sym.typeById.get(u)?.file ?? "")).map((u) => sym.typeById.get(u)?.module)).size >= 2 && t.members.filter((m) => m.kind === "var" && !m.decl.computed).length >= 2 && !t.members.some((m) => m.kind === "func")) {
        ctx.label(t.id, "app.data.model", 0.6, [ev(t.file, t.line, "value type shared across modules", `${users.size} users`)]);
      }
    }
  },
};

const NOT_SERVICE_NAME = /(State|Configuration|Config|Options|Style|Model|Factory|Builder|Constants|Theme|Formatter|Transformer|Error|Event|Key|Keys|Item|Entry|Request|Response|Payload|Params|Parameters)$/;
const SDK_BASE_OK = new Set(["NSObject"]);

export const services: Classifier<IosFacts> = {
  id: "ios.arch.services",
  after: ["ios.arch.data", "ios.arch.di", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.screens", "ios.arch.tests"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : undefined);
    const out = new Map<string, Set<string>>(), inc = new Map<string, Set<string>>();
    for (const type of ["lang.references", "lang.instantiates", "lang.calls", "lang.has-type"]) for (const f of ctx.edges(type)) {
      const s = ownerOf(subj(f)), o = ownerOf(obj(f));
      if (!s || !o || s === o) continue;
      (out.get(s) ?? out.set(s, new Set()).get(s)!).add(o);
      (inc.get(o) ?? inc.set(o, new Set()).get(o)!).add(s);
    }
    const hasRole = (id: string) => ctx.labels(id).some((f) => { const l = (f.fact as { label: string }).label; return l.startsWith("ios.arch.") || l.startsWith("app."); });
    for (const t of sym.types) {
      if (!(t.declKind === "class" || t.declKind === "actor") || inTests(ctx, t) || facts.generatedFiles.has(t.file) || isUI(ctx, t.id) || hasRole(t.id)) continue;
      if (NOT_SERVICE_NAME.test(t.name) || /fastlane/i.test(t.file) || t.name === "Coordinator") continue;
      if (t.parent && isUI(ctx, t.parent)) continue;
      if (ctx.hasLabel(t.id, "ios.uikit.app-delegate") || ctx.hasLabel(t.id, "ios.framework.delegate") && /Delegate$/.test(t.name) || ctx.hasLabel(t.id, "ios.observation.observable") || ctx.hasLabel(t.id, "ios.combine.observable-object")) continue;
      if (ctx.hasLabel(t.id, "swift.codable") || ctx.hasLabel(t.id, "ios.swiftdata.model") || ctx.hasLabel(t.id, "ios.coredata.managed-object")) continue; // data, not behaviour
      // subclasses of SDK classes other than NSObject are framework plumbing (value transformers, URL protocols, operations)
      const sdkSuper = ctx.edges("lang.inherits", { from: t.id }).map(obj).find((o) => ctx.nodes.get(o)?.kind === "external" && !SDK_BASE_OK.has(ctx.nodes.get(o)!.name));
      if (sdkSuper) continue;
      if (!t.members.some((m) => m.kind === "func")) continue;
      const uses = [...(out.get(t.id) ?? [])].filter((x) => sym.isProjectType(x));
      const views = uses.filter((u) => isView(ctx, u) || isVC(ctx, u));
      if (views.length >= 2 || ctx.edges("lang.instantiates", { from: t.id }).some((f) => isView(ctx, obj(f)))) continue;
      const usedBy = [...(inc.get(t.id) ?? [])].filter((x) => x !== t.id);
      if (uses.length >= 2 && usedBy.length >= 1) ctx.label(t.id, "app.service", 0.6, [ev(t.file, t.line, "behaviour: methods, uses project types and is used by others", `uses ${uses.length}, used by ${usedBy.length}`)]);
    }
  },
};

export const diContainers: Classifier<IosFacts> = {
  id: "ios.arch.di",
  after: ["ios.di.injection", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.screens"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const containers = new Set<string>();
    const refCount = new Map<string, number>();
    for (const type of ["lang.references", "lang.has-type", "ios.init-injection"]) for (const f of ctx.edges(type)) refCount.set(obj(f), (refCount.get(obj(f)) ?? 0) + 1);
    for (const t of sym.types) {
      if (t.declKind === "protocol" || inTests(ctx, t) || isUI(ctx, t.id)) continue;
      const stored = t.members.filter((m) => m.kind === "var" && !m.decl.computed && !(m.decl.mods ?? []).includes("static"));
      const deps = stored.map((m) => sym.propertyType(m)).filter((r) => r && !r.external).map((r) => sym.typeById.get(r!.id)!)
        .filter((d) => !isUI(ctx, d.id) && !ctx.hasLabel(d.id, "swift.codable") && (d.declKind === "protocol" || d.declKind === "class" || d.declKind === "actor" || d.declKind === "typealias" || /(Interactors|Repositories|Services|Clients|Dependencies|Container|Handlers)$/.test(d.name)));
      const named = /(Container|Dependencies|DIContainer|Resolver|Assembly|ServiceLocator|AppEnvironment|Environment)$/.test(t.name);
      const used = refCount.get(t.id) ?? 0;
      // an unnamed container only holds: mostly dependencies, hardly any behaviour, and no stronger role
      const behaves = t.members.filter((m) => m.kind === "func").length;
      const otherRole = /(ViewModel|VM|State|Flow|Coordinator|Router|Presenter)$/.test(t.name) || ["ios.arch.view-model.observable", "ios.arch.view-model.reactive", "ios.arch.coordinator", "ios.arch.router", "ios.arch.environment-state"].some((l) => ctx.hasLabel(t.id, l));
      const holdsOnly = !otherRole && deps.length / stored.length >= 0.6 && behaves <= deps.length / 2;
      if ((deps.length >= 3 && used >= 3 && (named || holdsOnly)) || (named && deps.length >= 2)) { ctx.label(t.id, "app.di.container", named ? 0.8 : 0.65, [ev(t.file, t.line, "holds dependencies and is handed to others", `${deps.length} dependency properties, referenced ${used}×`)]); containers.add(t.id); }
    }
    // groups of dependencies nested in a container (DIContainer.Interactors, .WebRepositories)
    // (nested in the type or in an extension of it: `extension DIContainer { struct WebRepositories {...} }`)
    const outer = (t: TypeSym) => t.parent ?? (t.q.includes(".") ? sym.types.find((x) => x.module === t.module && x.q === t.q.slice(0, t.q.lastIndexOf(".")))?.id : undefined);
    for (const t of sym.types) {
      const parent = outer(t);
      if (!parent || !containers.has(parent) || t.declKind === "protocol" || inTests(ctx, t) || containers.has(t.id)) continue;
      const props = t.members.filter((m) => m.kind === "var" && !m.decl.computed && !(m.decl.mods ?? []).includes("static"));
      const deps = props.map((m) => sym.propertyType(m)).filter((r) => r && !r.external).map((r) => sym.typeById.get(r!.id)!).filter((d) => d.declKind === "protocol" || d.declKind === "class" || d.declKind === "actor");
      // a one-member group counts when every member is a dependency and the name says it is a group
      const group = /(Repositories|Services|Interactors|UseCases|Clients|Dependencies|Handlers|Managers|Providers)$/.test(t.name);
      if (props.length >= 2 && deps.length >= Math.max(2, props.length - 1) || group && props.length >= 1 && deps.length === props.length) ctx.label(t.id, "app.di.container", 0.7, [ev(t.file, t.line, "group of dependencies inside a container", `${deps.length} of ${props.length} properties`)]);
    }
  },
};

export const tests: Classifier<IosFacts> = {
  id: "ios.arch.tests",
  after: ["ios.rule.framework-supertypes", "swift.syntax.supertypes", "swift.index.relations"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    for (const t of sym.types) {
      const inTest = facts.testFiles.has(t.file);
      const mockName = /^(Mock|Stub|Fake|Spy|Mocked)|(Mock|Stub|Fake|Spy|Mocked|Dummy)$|^[A-Z]{2,}(Mock|Stub|Fake|Spy)[A-Z]/.test(t.name);
      const inMockFolder = /(^|\/)(Mocks?|Fakes?|Stubs?|TestHelpers?|[^/]*TestMocks)\//.test(t.file);
      if (!inTest && !inMockFolder) {
        // a test double shipped in production code (for previews / tests): Mock-prefixed and standing in for a project type
        const conforms = ctx.edges("app.extends", { from: t.id }).some((f) => sym.isProjectType(obj(f)));
        if (/^Mock[A-Z]/.test(t.name) && conforms) ctx.label(t.id, "app.test.mock", 0.8, [ev(t.file, t.line, "Mock-prefixed stand-in for a project type")]);
        continue;
      }
      // a test double by shape: test code standing in for a production protocol, and not itself a test
      const double = inTest && ["class", "struct", "actor"].includes(t.declKind) && !ctx.hasLabel(t.id, "ios.xctest.case") && !ctx.hasLabel(t.id, "ios.swift-testing.suite")
        && ctx.edges("lang.conforms", { from: t.id }).some((f) => { const p = sym.typeById.get(obj(f)); return !!p && !facts.testFiles.has(p.file); });
      if (double && !mockName && !inMockFolder) { ctx.label(t.id, "app.test.mock", 0.75, [ev(t.file, t.line, "test code implementing a production protocol")]); continue; }
      if (mockName || inMockFolder) ctx.label(t.id, "app.test.mock", mockName ? 0.9 : 0.75, [ev(t.file, t.line, mockName ? "test double name in test code" : "declared in a mocks folder")]);
      else if (inTest) ctx.label(t.id, "app.test", 0.95, [ev(t.file, t.line, "declared in test code")]);
    }
  },
};

export const namingRoles: Classifier<IosFacts> = {
  id: "ios.naming.roles",
  after: ["ios.arch.services", "ios.arch.data", "ios.arch.di"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    for (const t of facts.sym.types) {
      if (t.declKind === "protocol" || t.declKind === "typealias" || inTests(ctx, t) || isUI(ctx, t.id) || ctx.hasLabel(t.id, "app.test")) continue;
      const e = (rule: string) => [ev(t.file, t.line, "type name", rule)];
      if (/(Interactor|UseCase)$/.test(t.name) && t.declKind !== "enum") ctx.label(t.id, "app.service.use-case", 0.55, e("*Interactor / *UseCase"));
      else if (/Repository$/.test(t.name)) ctx.label(t.id, "app.data.repository", 0.5, e("*Repository"));
      else if (/(DIContainer|Dependencies|Assembly|ServiceLocator)$/.test(t.name)) ctx.label(t.id, "app.di.container", 0.45, e("*Container / *Dependencies"));
      else if (/(Service|Manager|Client|Provider|Handler|Store|Cache|Tracker|Logger|Monitor)$/.test(t.name) && t.declKind !== "enum" && t.members.some((m) => m.kind === "func")) ctx.label(t.id, "app.service", 0.45, e("*Service / *Manager / *Client / *Provider"));
    }
    void findMember;
  },
};
