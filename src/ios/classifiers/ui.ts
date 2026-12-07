// L2 relationship classifiers for UI: SwiftUI composition, navigation and state; UIKit composition and navigation;
// injection; TCA; deep links. Targets are resolved from the parser's structured call sites: a construction in the
// argument, a local binding, a parameter, a stored property, a static factory, a builder function, or a cast.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import { ensureExternal, type IosFacts } from "../extract.js";
import { externalType } from "../frameworks.js";
import { parseTypeText, type MemberSym, type TypeSym } from "../symbols.js";
import type { SArg, SDecl, SFile, SRef, SSite, SStep } from "../syntax/types.js";
import { attrNames, findMember, localBinding, ownerTypeOf, resolveCall, sourceOf, typeOfIdent, wrappersOf } from "./language.js";
import { ev } from "./structure.js";
import { flowTargets } from "./valueflow.js";

/** A registered or dequeued cell renders only when its table or collection has rows for it. */
const CELL_ROWS = "cells render only for data rows";

type Ctx = ClassifierContext<IosFacts>;

const isView = (ctx: Ctx, id: string | undefined) => !!id && ctx.hasLabel(id, "ios.swiftui.view");
const isVC = (ctx: Ctx, id: string | undefined) => !!id && ctx.hasLabel(id, "ios.uikit.view-controller");
const isUIView = (ctx: Ctx, id: string | undefined) => !!id && ctx.hasLabel(id, "ios.uikit.view");
/** UI a view composes besides views: a view modifier it applies (`.modifier(X())`), toolbar content it places, a style
 *  (`.buttonStyle(X())`) or a custom layout (`FlowLayout { … }`) it uses (PG-115). */
const COMPOSED_UI = ["ios.swiftui.view-modifier", "ios.swiftui.toolbar-content", "ios.swiftui.style", "ios.swiftui.layout"];
const isComposedUI = (ctx: Ctx, id: string | undefined) => !!id && COMPOSED_UI.some((l) => ctx.hasLabel(id, l));

/** Where a site's relationships start: the owning project type, else the function / property, else the file. */
export function siteSource(facts: IosFacts, file: string, d: number): string {
  const owner = ownerTypeOf(facts, file, d);
  return owner?.id ?? sourceOf(facts, file, d);
}

/** Is this declaration a view-builder context (its constructions are rendered UI)? */
export function isBuilderDecl(ctx: Ctx, file: string, d: SDecl | undefined): boolean {
  if (!d) return false;
  const a = attrNames(d);
  if (a.has("ViewBuilder") || a.has("SceneBuilder") || a.has("ToolbarContentBuilder") || a.has("CommandsBuilder")) return true;
  const ret = d.ret ?? d.t ?? "";
  if (/\b(some|any)\s+(View|Scene)\b|^AnyView$|^some\s+ToolbarContent$/.test(ret)) return true;
  if (d.k === "var" && d.n === "body" && d.computed) return true;
  if (d.k === "func" && /^make(Body|Content)$/.test(d.n)) return true;
  void ctx; void file;
  return false;
}

const TRANSPARENT = new Set(["Group", "ForEach", "Tab", "TabSection", "AnyView"]);
const SCENE_CONTAINERS = new Set(["WindowGroup", "Window", "DocumentGroup", "Settings", "MenuBarExtra",
  // a widget's configuration: its content closure is the view the system shows for each timeline entry (PG-122)
  "StaticConfiguration", "AppIntentConfiguration", "IntentConfiguration", "ActivityConfiguration"]);

/** The nearest meaningful container of a construction (path innermost-last), skipping transparent wrappers. */
function container(path: string[] | undefined): string | undefined {
  for (let i = (path?.length ?? 0) - 1; i >= 0; i--) {
    const p = path![i]!;
    if (TRANSPARENT.has(p) || p.startsWith(".")) continue;
    return p;
  }
  return undefined;
}

/** Resolve a construction ref to a project type (index position first). */
function resolveConstruct(facts: IosFacts, file: string, r: SRef): TypeSym | undefined {
  const res = facts.sym.resolveAt(file, r.l, r.c, r.n, r.q, r.d);
  return res && !res.external ? facts.sym.typeById.get(res.id) : undefined;
}

/** A property used as UI content (`content`, `self.header`, `appDelegate.rootView`) → the builder member it names. */
export function resolveProp(facts: IosFacts, file: string, r: SRef): MemberSym | undefined {
  let owner: TypeSym | undefined;
  if (!r.q || r.q === "self") owner = ownerTypeOf(facts, file, r.d);
  else owner = typeOfIdent(facts, file, r.d, r.q, r.l);
  if (!owner) return undefined;
  const m = findMember(facts, owner, r.n, undefined, ["var", "func"]);
  if (m && m.kind === "var" && !m.decl.computed && !m.decl.t?.includes("View")) return undefined;
  return m;
}

/** Project view types constructed (rendered) inside a builder function / property, minimal depth only. */
/** Where a builder builds a view: the construction's line, or the line of the nested builder call (a route enum's
 *  `case .settings(let page): page.view()`), in the builder's file, for matching route cases (PG-109). */
export interface BuiltAt { file: string; line: number }
function builderOutputs(ctx: Ctx, m: MemberSym, depth = 0, topOnly = false): { type: TypeSym; conf: number; at: BuiltAt[] }[] {
  if (depth > 2) return [];
  const facts = ctx.facts;
  const f = facts.files.get(m.file)!;
  const out: { type: TypeSym; conf: number; depth: number; at: BuiltAt[] }[] = [];
  // topOnly: only what the builder returns as a whole, behind transparent wrappers (Group, ForEach, a switch); not a
  // view inside a layout container or a modifier's closure (`.overlay { Toast() }`), which is part of that output
  const top = (r: SRef) => !topOnly || (r.path ?? []).every((x) => TRANSPARENT.has(x));
  for (const r of f.refs) {
    if (r.d !== m.decl.i || r.k !== "construct" || (r.r && r.r !== "render") || !top(r)) continue;
    const t = resolveConstruct(facts, m.file, r);
    if (t && isView(ctx, t.id)) out.push({ type: t, conf: 0.85, depth: r.path?.length ?? 0, at: [{ file: m.file, line: r.l }] });
  }
  if (!out.length) {
    for (const r of f.refs) {
      if (r.d !== m.decl.i || (r.r && r.r !== "render") || !top(r)) continue;
      const callee = r.k === "prop" ? resolveProp(facts, m.file, r) : r.k === "call" || r.k === "mcall" || r.k === "static" ? resolveCall(facts, m.file, r) : undefined;
      if (callee && callee.id !== m.id) for (const o of builderOutputs(ctx, callee, depth + 1, topOnly)) out.push({ ...o, conf: o.conf * 0.95, depth: r.path?.length ?? 0, at: [{ file: m.file, line: r.l }] });
    }
  }
  const min = Math.min(...out.map((o) => o.depth));
  const kept = out.filter((o) => o.depth === min);
  return dedupe(kept).map(({ type, conf }) => ({ type, conf, at: kept.filter((o) => o.type.id === type.id).flatMap((o) => o.at) }));
}
function dedupe<T extends { type: TypeSym }>(xs: T[]): T[] { const seen = new Set<string>(); return xs.filter((x) => (seen.has(x.type.id) ? false : (seen.add(x.type.id), true))); }

/**
 * Slot wrappers: project views / modifiers that take UI content as a closure (or generic Content) property and place it
 * in a navigation container or a presentation: `NavigationTab { X() }` → NavigationStack { content() };
 * `.modifier(InspectableSheet(popupBuilder: { X() }))` → `.sheet(content: popupBuilder)`. Learned from their bodies, so
 * a construction inside such a wrapper is hosted / presented, not rendered inline. Map: type name → slot kind.
 */
const slotCache = new WeakMap<IosFacts, Map<string, string>>();
export function slotWrappers(facts: IosFacts): Map<string, string> {
  const hit = slotCache.get(facts);
  if (hit) return hit;
  const out = new Map<string, string>();
  for (const t of facts.sym.types) {
    if (t.declKind === "protocol" || t.language !== "swift") continue;
    const generics = new Set((t.gen ?? "").replace(/[<>]/g, "").split(",").map((x) => x.split(":")[0]!.trim()).filter(Boolean));
    const slots = new Set(t.members.filter((m) => m.kind === "var" && !m.decl.computed && (/->/.test(m.decl.t ?? "") || generics.has((m.decl.t ?? "").trim()) || (m.decl.attrs ?? []).some((a) => a.n === "ViewBuilder"))).map((m) => m.name));
    if (!slots.size) continue;
    const decls = new Set(t.members.map((m) => `${m.file}#${m.decl.i}`));
    for (const m of t.members) {
      const f = facts.files.get(m.file);
      if (!f) continue;
      for (const r of f.refs) {
        if (!decls.has(`${m.file}#${r.d}`) || (r.k !== "prop" && r.k !== "call") || !slots.has(r.n) || (r.q && r.q !== "self")) continue;
        const kind = slotKind(r);
        if (kind) { out.set(t.name, kind); break; }
      }
      if (out.has(t.name)) break;
    }
  }
  // functions that take view content as a closure parameter and present / host it, directly or through a slot
  // wrapper type: `func sheet2(content: @escaping () -> Sheet) { modifier(InspectableSheet(popupBuilder: content)) }`
  for (let pass = 0; pass < 2; pass++) for (const m of facts.sym.members) {
    if (m.kind !== "func" || out.has(`.${m.name}`)) continue;
    const params = new Set((m.decl.params ?? []).filter((p) => /->/.test(p.t ?? "")).map((p) => p.n));
    if (!params.size) continue;
    const f = facts.files.get(m.file);
    if (!f) continue;
    for (const r of f.refs) {
      if (r.d !== m.decl.i) continue;
      let kind: string | undefined;
      if ((r.k === "prop" || r.k === "call") && params.has(r.n) && !r.q) kind = slotKind(r);
      else if (r.k === "construct") kind = out.get(r.n);
      if (kind) { out.set(`.${m.name}`, kind); break; }
    }
  }
  slotCache.set(facts, out);
  return out;
}

function slotKind(r: SRef): string | undefined {
  const cont = container(r.path);
  return r.r?.startsWith("nav:") ? r.r.slice(4).replace(/@.*$/, "") : cont === "NavigationStack" || cont === "NavigationView" || cont === "NavigationSplitView" ? "stack-root" : cont === "TabView" ? "tab" : undefined;
}

/** Edge source for UI relationships: the owning view / app / scene, else the builder member itself (an enum's makeView()). */
function uiSource(ctx: Ctx, file: string, d: number): string {
  const facts = ctx.facts;
  const owner = ownerTypeOf(facts, file, d);
  if (owner && (isView(ctx, owner.id) || ctx.hasLabel(owner.id, "ios.swiftui.app") || ctx.hasLabel(owner.id, "ios.swiftui.scene") || isComposedUI(ctx, owner.id) || ctx.hasLabel(owner.id, "ios.widgetkit.widget") || isVC(ctx, owner.id))) return owner.id;
  return sourceOf(facts, file, d);
}

/** The innermost slot wrapper on a construction's path, with its kind. */
function slotOf(facts: IosFacts, path: string[] | undefined): string | undefined {
  const w = slotWrappers(facts);
  for (let i = (path?.length ?? 0) - 1; i >= 0; i--) { const k = w.get(path![i]!); if (k) return k; if (!TRANSPARENT.has(path![i]!) && !w.has(path![i]!)) { /* keep looking outward only through plain layout */ } }
  return undefined;
}

/** The innermost project slot wrapper on a construction's path, by name, with its kind (`NavigationTab` → stack-root). */
function slotWrapperOf(facts: IosFacts, path: string[] | undefined): { name: string; kind: string } | undefined {
  const w = slotWrappers(facts);
  for (let i = (path?.length ?? 0) - 1; i >= 0; i--) { const k = w.get(path![i]!); if (k) return { name: path![i]!, kind: k }; }
  return undefined;
}

/** Builder members used only as presentation content (`.sheet2 { modalDetailsView() }`): their output is presented, not rendered. */
function presentedOnlyBuilders(facts: IosFacts): Set<string> {
  const rendered = new Set<string>(), presented = new Set<string>();
  for (const [file, f] of facts.files) for (const r of f.refs) {
    if (r.k !== "call" && r.k !== "prop" && r.k !== "mcall") continue;
    const m = r.k === "prop" ? resolveProp(facts, file, r) : resolveCall(facts, file, r);
    if (!m) continue;
    const inNav = !!r.r?.startsWith("nav:") || !!slotOf(facts, r.path);
    (inNav ? presented : rendered).add(m.id);
  }
  return new Set([...presented].filter((x) => !rendered.has(x)));
}

export const swiftuiComposition: Classifier<IosFacts> = {
  id: "ios.swiftui.composition",
  after: ["ios.rule.framework-supertypes", "swift.index.references", "ios.swiftui.navigation", "ios.uikit.navigation"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const presentedOnly = presentedOnlyBuilders(facts);
    // views shown by presentation or navigation: a stack such a view owns is its own chrome (a sheet starting its own
    // stack for a toolbar), so the stack's root is part of that screen, rendered, not a screen it hosts (PG-114)
    const shown = new Set([
      ...["ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.route-push"].flatMap((t) => ctx.edges(t).map((f) => (f.fact as { object: string }).object)),
      ...["ios.uikit.present", "ios.uikit.push"].flatMap((t) => ctx.edges(t).map((f) => (f.fact as { object: string }).object).filter((id) => isView(ctx, id))),
    ]);
    // a view, a ViewModifier (`body(content:)` adds `.background { X() }` to the view it modifies) or a non-type
    // builder (an enum's makeView()) renders what it constructs; any other type does not
    const rendersFrom = (src: string) => isView(ctx, src) || isComposedUI(ctx, src) || ctx.nodes.get(src)?.kind !== "type";
    for (const [file, f] of facts.files) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      for (const r of f.refs) {
        if ((r.r && r.r !== "render" && r.r !== "label")) continue;
        const decl = r.d >= 0 ? f.decls[r.d] : undefined;
        if (!isBuilderDecl(ctx, file, decl)) continue;
        if (presentedOnly.has(sourceOf(facts, file, r.d))) continue;
        let targets: { t: TypeSym; conf: number }[] = [];
        if (r.k === "construct") { const t = resolveConstruct(facts, file, r); if (t && (isView(ctx, t.id) || isComposedUI(ctx, t.id))) targets = [{ t, conf: 1 }]; }
        else if (r.k === "prop" && container(r.path)) {
          // content reached through a builder property inside a container: WindowGroup { appDelegate.rootView }
          const m = resolveProp(facts, file, r);
          if (m && m.id !== sourceOf(facts, file, r.d)) targets = builderOutputs(ctx, m).map((o) => ({ t: o.type, conf: 0.9 }));
        } else if ((r.k === "call" || r.k === "mcall") && container(r.path)) {
          // or through a builder call: TabView { Tab(value: t) { makeTabContent(for: t) } }, whose top-level output is
          // the tab's root (PG-112). Only the container edges below use it: what the builder builds is its own composition
          const m = resolveCall(facts, file, r);
          if (m && m.id !== sourceOf(facts, file, r.d)) targets = builderOutputs(ctx, m, 0, true).map((o) => ({ t: o.type, conf: 0.9 }));
        }
        for (const { t: target, conf: k } of targets) {
        let src = uiSource(ctx, file, r.d);
        // a stack no navigator owns (PG-131): one a preview wraps its view in (design time), or one a non-view builder
        // returns (`Route.makeSheetView()` → `NavigationStack { DodoCodeListView() }`), whose output is hosted or presented
        // by whoever uses it; the content is the builder's rendering, as a presented view's own stack root is (PG-114)
        const anonymousStack = (id: string) => {
          const m = facts.sym.memberById.get(id);
          const owner = m?.owner ?? id;
          if (ctx.hasLabel(owner, "ios.swiftui.preview-provider") || ctx.hasLabel(id, "ios.swiftui.preview")) return true;
          return !!m && !isView(ctx, owner) && !isComposedUI(ctx, owner) && !ctx.hasLabel(owner, "ios.swiftui.app") && !ctx.hasLabel(owner, "ios.swiftui.scene");
        };
        if (src === target.id) continue;
        const slot = slotOf(facts, r.path);
        // content handed to a project wrapper that places it in a stack or tab (`NavigationTab { X() }`, whose body is
        // `NavigationStack { content() }`): the wrapper hosts it, as the navigator; the caller composes the wrapper (PG-113)
        if (slot === "stack-root" || slot === "tab") {
          const w = slotWrapperOf(facts, r.path);
          const wr = w ? facts.sym.resolveName(w.name, undefined, file, r.d) : undefined;
          if (wr && !wr.external && isView(ctx, wr.id) && wr.id !== target.id) src = wr.id;
        }
        if (slot?.startsWith(".") || slot === "NavigationLink") continue; // presented through a wrapper: the navigation classifier owns it
        const cont = slot === "stack-root" ? "NavigationStack" : slot === "tab" ? "TabView" : container(r.path);
        const e = [ev(file, r, cont ? `${cont} content${slot ? " (through a slot wrapper)" : ""}` : "view builder construction", target.name)];
        const attrs: Record<string, string | boolean> = { via: decl?.n === "body" ? "body" : "builder" };
        if (!isView(ctx, target.id)) { if (r.k === "construct" && rendersFrom(src)) ctx.edge(src, "ios.swiftui.body-child", target.id, (r.cond ? 0.85 : 0.9) * k, e, { attrs }); }
        else if (cont === "TabView" && rendersFrom(src)) ctx.edge(src, "ios.swiftui.tab", target.id, 0.95 * k, e, { attrs: { slot: "tab" } });
        else if ((cont === "NavigationStack" || cont === "NavigationView") && !slot && (shown.has(src) || anonymousStack(src)) && r.k === "construct" && rendersFrom(src)) ctx.edge(src, "ios.swiftui.body-child", target.id, (r.cond ? 0.85 : 0.9) * k, e, { attrs: { ...attrs, within: cont } });
        else if ((cont === "NavigationStack" || cont === "NavigationView" || cont === "NavigationSplitView") && rendersFrom(src)) ctx.edge(src, "ios.swiftui.stack-root", target.id, 0.9 * k, e, { attrs: { slot: cont === "NavigationSplitView" ? "column" : "root" } });
        else if (cont && SCENE_CONTAINERS.has(cont) && (ctx.hasLabel(src, "ios.swiftui.app") || ctx.hasLabel(src, "ios.swiftui.scene") || ctx.hasLabel(src, "ios.widgetkit.widget"))) ctx.edge(src, "ios.swiftui.scene-root", target.id, 0.97 * k, e, { attrs: { slot: ctx.hasLabel(src, "ios.widgetkit.widget") ? "widget" : "scene-root" } });
        else if (r.k === "construct" && rendersFrom(src)) ctx.edge(src, "ios.swiftui.body-child", target.id, (r.cond ? 0.85 : 0.9) * k, e, { attrs });
        }
      }
    }
  },
};

const NAV_TYPE: Record<string, string> = {
  NavigationLink: "ios.swiftui.navigation-link", ".navigationDestination": "ios.swiftui.navigation-destination", ".sheet": "ios.swiftui.sheet",
  NavigationStack: "ios.swiftui.navigation-destination", // only its `destination:` closure (TCA stacks); the root is composition
  ".fullScreenCover": "ios.swiftui.full-screen-cover", ".popover": "ios.swiftui.popover", ".inspector": "ios.swiftui.popover",
};

/** The type an argument value has, when the parser or a local binding names it (`Route.detail(x)`, `x` bound by `let x: Route`). */
function argValueType(facts: IosFacts, file: string, s: SSite, a: SArg): TypeSym | undefined {
  const text = a.callBase && a.callBase !== "." && /^[A-Z][\w.]*$/.test(a.callBase) ? a.callBase : a.ctors?.[0];
  if (text) { const r = facts.sym.resolveTypeText(text, file, s.d); if (r && !r.external) return facts.sym.typeById.get(r.id); }
  // `Route.ProfileByKey(pubkey: k)`: a case of the enum Route, written like a construction (PG-109)
  const qc = /^([A-Z][\w.]*)\.([A-Za-z_]\w*)\s*(\(|$)/.exec(a.text.trim());
  if (qc) {
    const r = facts.sym.resolveTypeText(qc[1]!, file, s.d);
    const t = r && !r.external ? facts.sym.typeById.get(r.id) : undefined;
    if (t?.declKind === "enum" && t.members.some((m) => m.kind === "case" && m.name === qc[2])) return t;
  }
  if (a.ident && a.ident !== "self") return typeOfIdent(facts, file, s.d, a.ident, s.l);
  return undefined;
}

/** The type of a presentation closure's parameter: the `for:` route type, or the value type of the `item:` binding. */
function closureParamType(facts: IosFacts, file: string, s: SSite): TypeSym | undefined {
  const forT = s.args.find((a) => a.label === "for")?.typeSelf;
  if (forT) { const r = facts.sym.resolveTypeText(forT, file, s.d); return r && !r.external ? facts.sym.typeById.get(r.id) : undefined; }
  const item = s.args.find((a) => a.label === "item")?.text.trim();
  if (!item || !/^\$?[\w.]+$/.test(item)) return undefined;
  const parts = item.replace(/^\$/, "").split(".").filter((x) => x !== "self");
  let t: TypeSym | undefined;
  if (parts.length === 1) {
    const o = ownerTypeOf(facts, file, s.d); const m = o ? findMember(facts, o, parts[0]!, undefined, ["var"]) : undefined; t = m ? propType(facts, m) : undefined;
    // the binding is a parameter of the enclosing function: `func withSheetDestinations(sheetDestinations: Binding<Route?>)`
    if (!t) { const p = facts.files.get(file)?.decls[s.d]?.params?.find((x) => x.n === parts[0]); t = p?.t ? routeTypeOf(facts, file, s.d, p.t) : undefined; }
  }
  else {
    t = typeOfIdent(facts, file, s.d, parts[0]!, s.l);
    for (const p of parts.slice(1)) { const m = t ? findMember(facts, t, p, undefined, ["var"]) : undefined; t = m ? propType(facts, m) : undefined; }
  }
  return t;
}

/** The value type a navigation-state declaration holds: `Binding<Route?>`, `Route?`, `[Route]`, `Route` → Route. */
function routeTypeOf(facts: IosFacts, file: string, d: number, text: string): TypeSym | undefined {
  let x = text.trim();
  for (let i = 0; i < 4; i++) {
    const m = /^(?:SwiftUI\.)?(?:Binding|Published|Optional|Array)<(.*)>$/.exec(x) ?? /^\[(.*)\]$/.exec(x);
    x = (m ? m[1]! : x).trim().replace(/[?!]$/, "");
    if (!m) break;
  }
  const r = facts.sym.resolveTypeText(x, file, d);
  return r && !r.external ? facts.sym.typeById.get(r.id) : undefined;
}

/** For views constructed inside a `switch`, the enum case each one is built under: the nearest `case .name` line above it. */
const sourceLines = new WeakMap<IosFacts, Map<string, string[]>>();
export function caseBranches(facts: IosFacts, file: string, targets: { t: TypeSym; line?: number; file?: string }[]): Map<string, TypeSym[]> {
  const cache = sourceLines.get(facts) ?? sourceLines.set(facts, new Map()).get(facts)!;
  const read = (f: string) => { let ls = cache.get(f); if (!ls) { try { ls = readFileSync(join(facts.root, f), "utf8").split("\n"); } catch { ls = []; } cache.set(f, ls); } return ls; };
  const out = new Map<string, TypeSym[]>();
  for (const { t, line, file: at } of targets) {
    if (!line) continue;
    const lines = read(at ?? file);
    for (let i = line - 1; i >= 0 && i >= line - 40; i--) {
      const m = /^\s*case\s+(.*):/.exec(lines[i] ?? "");
      if (!m) continue;
      // `case .a, .b(let x):` — every case named on the line
      // (Swift case names may start in upper case: Damus' `case .ProfileByKey(let pubkey):`)
      for (const c of m[1]!.matchAll(/(?:^|,)\s*(?:let\s+)?\.([A-Za-z_]\w*)/g)) (out.get(c[1]!) ?? out.set(c[1]!, []).get(c[1]!)!).push(t);
      break;
    }
  }
  return out;
}

/**
 * The views a value of a route enum that builds its own views shows (`NavigationPage.view()` switching over `self`):
 * the constructions under the value's case in the builder, or, for a case carrying another such route
 * (`case let .settings(page): page.view()`), that route's views for the inner value (`.settings(.document(.eula))`).
 * An unreadable value, or a case that builds nothing readable, shows none (PG-110).
 */
export function routeCaseViews(ctx: Ctx, r: TypeSym, text: string, depth = 0): TypeSym[] {
  const facts = ctx.facts;
  if (depth > 3 || r.declKind !== "enum") return [];
  const m = /^(?:[A-Z][\w.]*)?\.([A-Za-z_]\w*)\s*(?:\((.*)\))?\s*$/s.exec(text.trim());
  if (!m) return [];
  const [, kase, inner] = m;
  const builders = r.members.filter((x) => (x.kind === "func" || x.kind === "var") && /\bView\b/.test(x.decl.ret ?? x.decl.t ?? ""));
  const read = (file: string) => { const cache = sourceLines.get(facts) ?? sourceLines.set(facts, new Map()).get(facts)!; let ls = cache.get(file); if (!ls) { try { ls = readFileSync(join(facts.root, file), "utf8").split("\n"); } catch { ls = []; } cache.set(file, ls); } return ls; };
  const out: TypeSym[] = [];
  for (const b of builders) {
    const lines = read(b.file);
    const from = b.decl.l, to = b.decl.el ?? b.decl.l;
    // the case's branch: from its `case` line to the next `case` / `default`
    let start = -1, end = to;
    for (let l = from; l <= to; l++) {
      const cm = /^\s*case\s+(.*):/.exec(lines[l - 1] ?? "");
      const isDefault = /^\s*default\s*:/.test(lines[l - 1] ?? "");
      if (start < 0 && cm && [...cm[1]!.matchAll(/(?:^|,)\s*(?:let\s+)?\.([A-Za-z_]\w*)/g)].some((c) => c[1] === kase)) { start = l; continue; }
      if (start >= 0 && (cm || isDefault)) { end = l - 1; break; }
    }
    if (start < 0) continue;
    const refs = facts.files.get(b.file)!.refs.filter((x) => x.d === b.decl.i && x.l >= start && x.l <= end && (!x.r || x.r === "render"));
    const built = refs.filter((x) => x.k === "construct").map((x) => resolveConstruct(facts, b.file, x)).filter((t): t is TypeSym => !!t && isView(ctx, t.id));
    if (built.length) { out.push(...built); continue; }
    // a nested route: the case's associated value is itself a route building its views
    const cdecl = r.members.find((x) => x.kind === "case" && x.name === kase)?.decl;
    const at = cdecl?.params?.length === 1 ? cdecl.params[0]!.t : undefined;
    const rt = at ? facts.sym.resolveTypeText(at, r.file, cdecl!.i) : undefined;
    const nt = rt && !rt.external ? facts.sym.typeById.get(rt.id) : undefined;
    if (nt && inner && refs.some((x) => x.k === "mcall" || x.k === "prop")) out.push(...routeCaseViews(ctx, nt, inner, depth + 1));
  }
  return dedupe(out.map((t) => ({ type: t }))).map((x) => x.type);
}

const linkInitCache = new WeakMap<IosFacts, MemberSym[]>();
/** The project's own NavigationLink initializers (`extension NavigationLink where Destination == Never { init(...) }`). */
function linkInits(facts: IosFacts): MemberSym[] {
  let xs = linkInitCache.get(facts);
  if (!xs) { xs = facts.sym.members.filter((m) => m.kind === "init" && !m.owner && (m.ownerQ === "NavigationLink" || m.ownerQ === "SwiftUI.NavigationLink")); linkInitCache.set(facts, xs); }
  return xs;
}

/** `X.State` (TCA feature state) → the reducer type X. */
function tcaFeatureOf(facts: IosFacts, file: string, s: SSite, a: SArg): TypeSym[] {
  const out: TypeSym[] = [];
  for (const c of a.ctors ?? []) {
    const m = /^(?:.*\.)?([A-Z]\w*)\.State$/.exec(c);
    if (!m) continue;
    const r = facts.sym.resolveTypeText(c.replace(/\.State$/, ""), file, s.d);
    const t = r && !r.external ? facts.sym.typeById.get(r.id) : undefined;
    if (t) out.push(t);
  }
  return out;
}

/** The type of a dotted receiver (`router`, `self.router`, `router.path`) at a site. */
function receiverType(facts: IosFacts, file: string, s: SSite, text: string | undefined): { t?: TypeSym; decl?: string } {
  const parts = (text ?? "self").split(".").filter((x) => x && x !== "self");
  let t: TypeSym | undefined = ownerTypeOf(facts, file, s.d), decl: string | undefined;
  for (const [i, p] of parts.entries()) {
    if (i === 0) { const m = t ? findMember(facts, t, p, undefined, ["var"]) : undefined; if (m) { decl = m.decl.t; t = propType(facts, m) ?? (m.decl.t ? routeTypeOf(facts, m.file, m.decl.i, m.decl.t) : undefined); } else { t = typeOfIdent(facts, file, s.d, p, s.l); decl = undefined; } }
    else { const m = t ? findMember(facts, t, p, undefined, ["var"]) : undefined; decl = m?.decl.t; t = m ? (propType(facts, m) ?? (m.decl.t ? routeTypeOf(facts, m.file, m.decl.i, m.decl.t) : undefined)) : undefined; }
    if (!t) return {};
  }
  return { t, decl };
}

/** The declared type of a route value written as `.case`: the assigned property's, the parameter's, or a path's element. */
function routeValueType(facts: IosFacts, file: string, s: SSite, a: SArg): TypeSym | undefined {
  if (s.callee.startsWith("=")) {
    const { t: owner } = receiverType(facts, file, s, s.base);
    const m = owner ? findMember(facts, owner, s.callee.slice(1), undefined, ["var"]) : undefined;
    return m?.decl.t ? routeTypeOf(facts, m.file, m.decl.i, m.decl.t) : undefined;
  }
  if (!s.callee.startsWith(".")) return undefined;
  const name = s.callee.slice(1);
  const { t: recv, decl } = receiverType(facts, file, s, s.base);
  // `path.append(.x)` on `var path: [Route]` (or `NavigationPath`, which has no element type)
  if ((name === "append" || name === "insert") && decl) return /^\s*\[/.test(decl) ? routeTypeOf(facts, file, s.d, decl) : undefined;
  const m = recv ? findMember(facts, recv, name, undefined, ["func"]) : undefined;
  const label = a.label ?? "_";
  const p = m?.decl.params?.find((x) => (x.l ?? "_") === label) ?? (m?.decl.params?.length === 1 ? m.decl.params[0] : undefined);
  return p?.t ? routeTypeOf(facts, m!.file, m!.decl.i, p.t) : undefined;
}

export const swiftuiNavigation: Classifier<IosFacts> = {
  id: "ios.swiftui.navigation",
  after: ["ios.rule.framework-supertypes", "swift.index.references", "ios.tca.rules"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    // TCA: the views that run a reducer's store (`@Bindable var store: StoreOf<X>`), for links that push `X.State`
    const viewsOfReducer = new Map<string, string[]>();
    for (const f of ctx.edges("ios.tca.store-of")) {
      const { subject, object } = f.fact as { subject: string; object: string };
      if (isView(ctx, subject)) (viewsOfReducer.get(object) ?? viewsOfReducer.set(object, []).get(object)!).push(subject);
    }
    // value links wait until every navigationDestination(for:) registration is known
    const registered = new Map<string, { src: string; file: string; targets: { t: TypeSym; line?: number; file?: string }[] }[]>();
    const valueLinks: { file: string; s: SSite; src: string; t: TypeSym }[] = [];
    // presentations driven by a route value, by route type: `.sheet(item: $router.sheet) { switch $0 { case .a: A() } }`,
    // `.navigationDestination(for: Route.self)`; matched below with the code that sets or pushes a value of that type
    const routeRegs = new Map<string, { type: string; fn: string; file: string; targets: { t: TypeSym; line?: number; file?: string }[] }[]>();
    // views shown inside a presenting slot wrapper (`.sheet2 { modalDetailsView() }`, `.modifier(InspectableSheet(popupBuilder: { X() }))`)
    for (const [file, f] of facts.files) for (const r of f.refs) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      if (r.k !== "construct" && r.k !== "call" && r.k !== "prop") continue;
      const slot = slotOf(facts, r.path);
      if (!slot || !NAV_TYPE[slot]) continue;
      let targets: TypeSym[] = [];
      if (r.k === "construct") { const t = resolveConstruct(facts, file, r); if (t && isView(ctx, t.id)) targets = [t]; }
      else { const m = r.k === "prop" ? resolveProp(facts, file, r) : resolveCall(facts, file, r); if (m) targets = builderOutputs(ctx, m).map((o) => o.type); }
      const src = uiSource(ctx, file, r.d);
      const presentation = slot === "NavigationLink" || slot === ".navigationDestination" ? "push" : slot === ".sheet" ? "sheet" : slot === ".fullScreenCover" ? "full-screen" : "popover";
      for (const t of targets) if (t.id !== src) ctx.edge(src, NAV_TYPE[slot]!, t.id, 0.8, [ev(file, r, `${slot} through a presenting wrapper`, t.name)], { attrs: { presentation, via: "slot wrapper", fn: sourceOf(facts, file, r.d) } });
    }
    for (const [file, f] of facts.files) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      const byRegion = new Map<string, SRef[]>();
      for (const r of f.refs) if (r.r?.startsWith("nav:")) (byRegion.get(r.r) ?? byRegion.set(r.r, []).get(r.r)!).push(r);
      for (const s of f.sites) {
        const type = NAV_TYPE[s.callee];
        if (!type) continue;
        const key = `nav:${s.callee}@${s.l}:${s.c}`;
        const refs = byRegion.get(key) ?? [];
        if (s.callee === "NavigationStack" && !refs.length && !s.args.some((a) => a.label === "destination" && a.ident)) continue;
        const src = uiSource(ctx, file, s.d);
        const forType = s.args.find((a) => a.label === "for")?.typeSelf;
        const attrs: Record<string, string> = { presentation: s.callee === "NavigationLink" || s.callee === ".navigationDestination" ? "push" : s.callee === ".sheet" ? "sheet" : s.callee === ".fullScreenCover" ? "full-screen" : "popover" };
        if (forType) {
          attrs.forType = forType;
          // the destination is registered for a route type: the view can navigate to values of it
          if (s.callee === ".navigationDestination") {
            const rt = facts.sym.resolveTypeText(forType, file, s.d);
            if (rt) ctx.edge(src, "ios.swiftui.registers-route", rt.external ? ensureExternal(ctx.nodes, facts.sym, rt.id) : rt.id, 0.95 * rt.confidence, [ev(file, s, ".navigationDestination(for:)", forType)]);
          }
        }
        // 1. views constructed in the destination, minimal depth. For a presentation (sheet, cover, popover), only views
        //    reached through transparent wrappers (a navigation container, Group, a ZStack layering a background, a project slot wrapper, ordinary
        //    modifiers): one inside inline layout or a part-hosting modifier (`NavigationView { List { … }.toolbar {
        //    CloseButton() } }`) is a part of content written in place, not the presented screen
        const presenting = s.callee === ".sheet" || s.callee === ".fullScreenCover" || s.callee === ".popover";
        const wrappersForPath = presenting ? slotWrappers(facts) : undefined;
        const throughTransparent = (r: SRef) => {
          const path = r.path ?? [];
          const after = path.slice(path.lastIndexOf(s.callee) + 1);
          return after.every((x) => /^(NavigationView|NavigationStack|Group|ZStack)$/.test(x) || wrappersForPath!.has(x) || (x.startsWith(".") && !PART_HOSTING.has(x)));
        };
        const cands: { t: TypeSym; depth: number; line: number; r: SRef }[] = [];
        for (const r of refs) {
          if (r.k !== "construct") continue;
          if (presenting && !throughTransparent(r)) continue;
          const t = resolveConstruct(facts, file, r);
          if (t && isView(ctx, t.id)) cands.push({ t, depth: r.path?.length ?? 0, line: r.l, r });
        }
        let targets: { t: TypeSym; conf: number; how: string; line?: number; at?: BuiltAt[] }[] = [];
        // every construction line of a target (one view built under several `case`s), for matching route values to cases
        const lined: { t: TypeSym; line: number }[] = [];
        if (cands.length) {
          const min = Math.min(...cands.map((c) => c.depth));
          const top = dedupe(cands.filter((c) => c.depth === min).map((c) => ({ type: c.t, line: c.line }))).map((x) => x.type);
          // several sibling views at the top of one destination is an inline screen built from components: weak
          // unless the destination switches over a route (each case constructs one screen)
          const switching = top.length > 1 && cands.filter((c) => c.depth === min).every((c) => refs.find((r) => r.l === c.line && r.k === "construct")?.cond);
          targets = top.map((t) => ({ t, conf: top.length === 1 ? 0.92 : switching ? 0.85 : 0.5, how: "destination construction", line: cands.find((c) => c.t.id === t.id && c.depth === min)?.line }));
          for (const c of cands) if (c.depth === min) lined.push({ t: c.t, line: c.line });
          // a project wrapper that places its content in a stack or tab (`.sheet { NavigationSheet { AboutView() } }`,
          // NavigationSheet's body is `NavigationStack { content() }`): the screen presented is the content as well
          const wrappers = slotWrappers(facts);
          for (const w of [...targets]) {
            const kind = wrappers.get(w.t.name);
            if (!kind || kind.startsWith(".") || kind === "NavigationLink") continue;
            const inner = cands.filter((c) => c.depth > min && container(c.r.path) === w.t.name && c.t.id !== w.t.id);
            const imin = Math.min(...inner.map((c) => c.depth));
            for (const c of inner) if (c.depth === imin) {
              lined.push({ t: c.t, line: c.line });
              if (!targets.some((x) => x.t.id === c.t.id)) targets.push({ t: c.t, conf: w.conf, how: `destination construction inside ${w.t.name}`, line: c.line });
            }
          }
          // a generic wrapper whose body is the content it was handed (`LazyView(ChoreListView())`, body `build()`): the
          // destination is that content, not the wrapper (PG-131)
          for (const w of [...targets]) {
            if (!showsItsContent(w.t)) continue;
            const inner = cands.filter((c) => c.depth > min && container(c.r.path) === w.t.name && c.t.id !== w.t.id);
            if (!inner.length) continue;
            const imin = Math.min(...inner.map((c) => c.depth));
            targets = targets.filter((x) => x !== w);
            for (const c of inner) if (c.depth === imin && !targets.some((x) => x.t.id === c.t.id)) { lined.push({ t: c.t, line: c.line }); targets.push({ t: c.t, conf: w.conf, how: `destination construction inside ${w.t.name}`, line: c.line }); }
          }
        } else {
          // 2. destination built by a function / builder member it calls, or passed as a function reference
          for (const r of refs) {
            const callee = r.k === "prop" ? resolveProp(facts, file, r) : r.k === "call" || r.k === "mcall" || r.k === "static" ? resolveCall(facts, file, r) : undefined;
            if (callee) for (const o of builderOutputs(ctx, callee)) targets.push({ t: o.type, conf: Math.min(0.85, o.conf), how: `builder ${callee.name}`, at: o.at });
          }
          // the closure's parameter is the item / route value (`.sheet(item: $state.route) { $0.makeSheet() }`,
          // `.navigationDestination(for: Route.self) { route in route.view }`): its builder member builds the destination
          const pt = closureParamType(facts, file, s);
          if (pt && !targets.length) {
            const pname = /^\{\s*\(?\s*(\w+)\s*\)?\s+in\b/.exec(s.args.find((a) => a.closure)?.text ?? "")?.[1];
            for (const r of refs) {
              if ((r.k !== "mcall" && r.k !== "prop") || (r.q !== "$0" && r.q !== pname)) continue;
              const m = findMember(facts, pt, r.n, undefined, ["func", "var"]);
              if (m) for (const o of builderOutputs(ctx, m)) targets.push({ t: o.type, conf: Math.min(0.8, o.conf), how: `builder ${pt.name}.${m.name}`, at: o.at });
            }
          }
          for (const a of s.args) {
            // an initializer reference names the view (`.sheet(item: $request, content: IdentitySheet.init)`)
            const initRef = /^([A-Z][\w.]*)\.init$/.exec(a.text.trim())?.[1];
            if (initRef && !a.closure && ["content", "destination"].includes(a.label ?? "")) {
              const p = parseTypeText(initRef);
              const r = p ? facts.sym.resolveName(p.base, p.qualifier, file, s.d) : undefined;
              const t = r && !r.external ? facts.sym.typeById.get(r.id) : undefined;
              if (t && isView(ctx, t.id)) targets.push({ t, conf: 0.92, how: `construction by ${initRef}.init` });
              continue;
            }
            if (!a.ident || a.closure) continue;
            if (!(s.callee === "NavigationStack" ? ["destination"] : ["content", "destination"]).includes(a.label ?? "")) continue;
            const owner = ownerTypeOf(facts, file, s.d);
            const m = owner ? findMember(facts, owner, a.ident, undefined, ["func", "var"]) : undefined;
            if (m) for (const o of builderOutputs(ctx, m)) targets.push({ t: o.type, conf: 0.8, how: `builder ${m.name}`, at: o.at });
          }
        }
        if (s.callee === "NavigationStack") attrs.via = "stack destination";
        if (!targets.length && s.callee === "NavigationLink") {
          // 3. TCA stack links push feature state (`NavigationLink(state: Path.State.detail(Detail.State()))`): the
          // destination is the view that runs that feature's store
          const st = s.args.find((a) => a.label === "state");
          if (st) for (const red of tcaFeatureOf(facts, file, s, st)) {
            // file-private features repeat names across files (`private struct Child`): prefer the view in the link's file
            const all = viewsOfReducer.get(red.id) ?? [];
            const local = all.filter((v) => facts.sym.typeById.get(v)?.file === file);
            const vs = local.length ? local : all;
            for (const v of vs) { const t = facts.sym.typeById.get(v); if (t) targets.push({ t, conf: vs.length === 1 ? 0.85 : 0.6, how: `pushes ${red.name}.State` }); }
          }
          // 4. value links (`NavigationLink(value: Route.detail(x))`): paired with a navigationDestination(for:) registration below
          const va = s.args.find((a) => a.label === "value");
          if (va) { const vt = argValueType(facts, file, s, va); if (vt) valueLinks.push({ file, s, src, t: vt }); }
          // 5. a project initializer taking a route that builds its own views (`extension NavigationLink { init(_ t:
          // String, destination: NavigationPage) }`, Mlem): the views of the value's case (PG-110)
          else for (const a of s.args) {
            if (a.closure || !/^(?:[A-Z][\w.]*)?\.[A-Za-z_]/.test(a.text.trim())) continue;
            const label = a.label ?? "_";
            for (const init of linkInits(facts)) {
              // (an unlabelled parameter, `_ value: Page`, records no label)
              const p = init.decl.params?.find((x) => (x.l ?? "_") === label);
              const rt = p?.t ? facts.sym.resolveTypeText(p.t, init.file, init.decl.i) : undefined;
              const r = rt && !rt.external ? facts.sym.typeById.get(rt.id) : undefined;
              if (!r) continue;
              const vs = routeCaseViews(ctx, r, a.text);
              for (const t of vs) targets.push({ t, conf: vs.length === 1 ? 0.8 : 0.6, how: `route value ${r.name}, built by ${r.name}'s view builder` });
              if (vs.length) break;
            }
          }
        }
        const kept = dedupe(targets.map((x) => ({ ...x, type: x.t })));
        const strong = new Set(kept.filter((x) => x.conf >= 0.6).map((x) => x.t.id));
        // (a builder's views carry where the builder builds them, in its own file)
        const caseLines: { t: TypeSym; line?: number; file?: string }[] = lined.length ? lined.filter((x) => strong.has(x.t.id))
          : kept.filter((x) => x.conf >= 0.6).flatMap((x) => x.at?.length ? x.at.map((a) => ({ t: x.t, line: a.line, file: a.file })) : [{ t: x.t, line: x.line }]);
        if (s.callee === ".navigationDestination" && forType) {
          const rt = facts.sym.resolveTypeText(forType, file, s.d);
          if (rt && !rt.external) (registered.get(rt.id) ?? registered.set(rt.id, []).get(rt.id)!).push({ src, file, targets: caseLines });
        }
        {
          const rt = s.callee === ".navigationDestination" ? (forType ? routeTypeOf(facts, file, s.d, forType) : undefined)
            : s.callee === ".sheet" || s.callee === ".fullScreenCover" || s.callee === ".popover" ? (s.args.some((a) => a.label === "item") ? closureParamType(facts, file, s) : undefined) : undefined;
          const ts = caseLines.filter((x) => x.line);
          if (rt && rt.declKind === "enum" && ts.length) {
            (routeRegs.get(rt.id) ?? routeRegs.set(rt.id, []).get(rt.id)!).push({ type: s.callee === ".navigationDestination" ? "ios.swiftui.route-push" : type, fn: sourceOf(facts, file, s.d), file, targets: ts });
            // a presentation driven by an item of an enum whose cases pick the view (`.sheet(item: $router.sheet) { switch $0
            // { case .about: AboutView() … } }`) registers that enum as a route, as navigationDestination(for:) does (PG-117)
            if (s.callee !== ".navigationDestination") ctx.edge(src, "ios.swiftui.registers-route", rt.id, 0.9, [ev(file, s, `${s.callee}(item:) over the cases of`, rt.name)], { attrs: { presentation: attrs.presentation! } });
          }
        }
        // a route builder switching over its cases (`SettingsItem.destinationView`) shows one of its views per value
        const routed = kept.filter((x) => x.how.startsWith("builder ")).length > 1;
        for (const { t, conf, how } of kept) {
          // a destination constructing the view itself is a recursive drill-down (a folder pushing a subfolder)
          if (t.id === src && how !== "destination construction") continue;
          ctx.edge(src, type, t.id, conf, [ev(file, s, `${s.callee} ${how}`, t.name)], { basis: howBasis(how), attrs: { ...attrs, fn: sourceOf(facts, file, s.d), ...(conf < 0.6 ? { inline: "true" } : {}), ...(t.id === src ? { recursive: "true" } : {}) }, ...(routed && how.startsWith("builder ") ? { conditional: "one of several possible targets" } : {}) });
        }
      }
    }
    // value links: the destinations registered for the value's type; one registering view only, so a type used by two
    // unrelated stacks does not cross-link them
    for (const { file, s, src, t } of valueLinks) {
      // (two stacks registering the type through one builder, `route.view(...)`, register the same destinations: one)
      const sig = (r: { targets: { t: TypeSym; line?: number; file?: string }[] }) => r.targets.map((x) => `${x.t.id}@${x.file ?? ""}:${x.line ?? ""}`).sort().join("|");
      const regs = (registered.get(t.id) ?? []).filter((r) => r.targets.length).filter((r, i, all) => all.findIndex((x) => sig(x) === sig(r)) === i);
      if (regs.length !== 1) continue;
      const reg = regs[0]!;
      let ds = dedupe(reg.targets.map((x) => ({ type: x.t }))).map((x) => x.type);
      if (ds.length > 1) {
        // a route enum switched over in the destination: keep the views built under the link's case (`case .detail:`);
        // a link whose case cannot be read, or matches no branch, gets no edge rather than every destination
        const va = s.args.find((a) => a.label === "value")!;
        const kase = /^(?:[A-Z][\w.]*)?\.([A-Za-z_]\w*)/.exec(va.text.trim())?.[1];
        const byCase = kase ? caseBranches(facts, reg.file, reg.targets) : undefined;
        ds = dedupe(((kase && byCase?.get(kase)) || []).map((t) => ({ type: t }))).map((x) => x.type);
      }
      ds = ds.filter((d) => d.id !== src);
      for (const d of ds) ctx.edge(src, "ios.swiftui.navigation-link", d.id, ds.length === 1 ? 0.85 : 0.6, [ev(file, s, `NavigationLink(value:) ${t.name}, destination registered by navigationDestination(for:)`, d.name)],
        { basis: "inference", attrs: { presentation: "push", via: "route value", forType: t.name, fn: sourceOf(facts, file, s.d) }, ...(ds.length > 1 ? { conditional: "one of several possible targets" } : {}) });
    }
    // route values set or pushed in code: `router.presentedSheet = .addAccount`, `router.navigate(to: .detail(id))`,
    // `path.append(.settings)`. The value's type is the assigned property's or the parameter's; the case picks the view
    // the registration builds under `case .name:`. A case that matches no branch gets no edge.
    if (routeRegs.size) for (const [file, f] of facts.files) for (const s of f.sites) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      for (const a of s.args) {
        // `.detail(x)`, or qualified by the route type: `Route.Thread(thread: t)` (PG-109)
        const cm = /^(?:([A-Z][\w.]*))?\.([A-Za-z_]\w*)/.exec(a.text.trim());
        const kase = cm?.[2];
        if (!kase || (!cm![1] && !/^[a-z_]/.test(kase))) continue;
        const rt = routeValueType(facts, file, s, a);
        const regs = rt ? routeRegs.get(rt.id) : undefined;
        if (!rt || !regs) continue;
        if (cm![1] && cm![1].split(".").pop() !== rt.name) continue;
        const src = uiSource(ctx, file, s.d);
        for (const reg of regs) {
          const ds = (caseBranches(facts, reg.file, reg.targets).get(kase) ?? []).filter((d) => d.id !== src);
          const what = s.callee.startsWith("=") ? `${s.base ? `${s.base}.` : ""}${s.callee.slice(1)} = .${kase}` : `${s.base ? `${s.base}` : ""}${s.callee}(.${kase})`;
          const presentation = reg.type === "ios.swiftui.route-push" ? "push" : reg.type === "ios.swiftui.sheet" ? "sheet" : reg.type === "ios.swiftui.full-screen-cover" ? "full-screen" : "popover";
          for (const d of dedupe(ds.map((t) => ({ type: t }))).map((x) => x.type)) ctx.edge(src, reg.type, d.id, ds.length === 1 ? 0.85 : 0.7, [ev(file, s, `${what}: ${rt.name}.${kase}, built by the destination registered in ${ctx.nodes.get(reg.fn)?.name ?? reg.fn}`, d.name)],
            { basis: "inference", attrs: { presentation, via: "route value", forType: rt.name, case: kase, registration: reg.fn, fn: sourceOf(facts, file, s.d) }, ...(ds.length > 1 ? { conditional: "one of several possible targets" } : {}) });
        }
      }
    }
  },
};

/** Type named by a property's declared type, wrapper argument (`@Environment(X.self)`) or construction. */
function propType(facts: IosFacts, m: MemberSym): TypeSym | undefined {
  const r = facts.sym.propertyType(m);
  return r && !r.external ? facts.sym.typeById.get(r.id) : undefined;
}

export const swiftuiState: Classifier<IosFacts> = {
  id: "ios.swiftui.state",
  after: ["ios.rule.framework-supertypes", "ios.rule.framework-attributes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    for (const m of sym.members) {
      if (m.decl.k !== "var" || !m.owner || !isView(ctx, m.owner)) continue;
      if (facts.testFiles.has(m.file)) continue; // PG-124
      const ws = wrappersOf(m.decl);
      if (!ws.length) {
        // a stored @Observable instance (`let fetcher: MediaTabFetcher`): Observation tracks what the body reads from it, so
        // the view updates when it changes, without a wrapper; it was handed in or made elsewhere (PG-119)
        if (m.decl.computed || (m.decl.mods ?? []).includes("static")) continue;
        const t = propType(facts, m);
        if (t && ctx.hasLabel(t.id, "ios.observation.observable") && !ctx.hasLabel(t.id, "ios.swiftui.view")) ctx.edge(m.owner, "ios.swiftui.observes-object", t.id, 0.85, [ev(m.file, m.decl.l, "stored @Observable instance (Observation tracks its reads)", m.name)], { attrs: { via: "observation" } });
        continue;
      }
      const e = (w: string) => [ev(m.file, m.decl.l, `@${w}`, m.name)];
      for (const w of ws) {
        if (w === "Environment") {
          const a = m.decl.attrs?.find((x) => x.n === "Environment" || x.n === "SwiftUI.Environment")?.a ?? "";
          const typeName = /^\(?\s*([A-Z][\w.]*)\.self\s*\)?$/.exec(a)?.[1];
          if (!typeName) continue;
          const r = sym.resolveName(parseTypeText(typeName)!.base, parseTypeText(typeName)!.qualifier, m.file, m.decl.i);
          if (r) ctx.edge(m.owner, "ios.swiftui.environment-type", r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id, 0.95, e(w));
          continue;
        }
        const t = propType(facts, m);
        if (!t) continue;
        if (w === "StateObject") ctx.edge(m.owner, "ios.swiftui.owns-state-object", t.id, 0.95, e(w));
        else if (w === "State" && (ctx.hasLabel(t.id, "ios.observation.observable") || ctx.hasLabel(t.id, "ios.combine.observable-object"))) {
          // `@State var x = X.shared`: a singleton held in @State is observed, not owned
          if (m.decl.init?.k === "static") ctx.edge(m.owner, "ios.swiftui.observes-object", t.id, 0.9, e(`${w} (shared instance)`));
          else ctx.edge(m.owner, "ios.swiftui.state-observable", t.id, 0.95, e(w));
        }
        else if (w === "ObservedObject" || w === "Bindable") ctx.edge(m.owner, "ios.swiftui.observes-object", t.id, 0.95, e(w));
        else if (w === "EnvironmentObject") ctx.edge(m.owner, "ios.swiftui.reads-environment-object", t.id, 0.95, e(w));
      }
    }
    // providers: .environment(obj) / .environmentObject(obj)
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if ((s.callee !== ".environment" && s.callee !== ".environmentObject") || s.args.length !== 1 || s.args[0]!.label) continue;
      const a = s.args[0]!;
      let t: TypeSym | undefined;
      if (a.ctors?.length) { const r = sym.resolveName(a.ctors[0]!, undefined, file, s.d); if (r && !r.external) t = sym.typeById.get(r.id); }
      else if (a.ident) t = typeOfIdent(facts, file, s.d, a.ident, s.l);
      if (!t) continue;
      ctx.edge(siteSource(facts, file, s.d), "ios.swiftui.provides-environment", t.id, 0.9, [ev(file, s, s.callee, a.text)]);
    }
  },
};

/** A target named at the site (constructed, cast, `X.self`, hosted) is a fact; one reached through a variable, a
 *  factory, a maker, a builder, a parameter or value flow is an inference. */
/** Argument labels that name the presenting controller, not the presented one. */
const PRESENTER_LABEL = /^(from|fromViewController|fromVC|presenter|presentingViewController|on|in|over|sourceViewController)$/;
const DIRECT = /^(construction|cast|self$|[A-Z]\w*\.self|hosted )/;
export const howBasis = (how: string): "fact" | "inference" => (DIRECT.test(how.replace(/^.*\bwrapping /, "").replace(/^\(|\)$/g, "").replace(/^\w+: /, "").trim()) ? "fact" : "inference");

/** A generic view whose body is only the content it was handed: `struct LazyView<Content: View> { let build: () -> Content; var body: Content { build() } }`. */
function showsItsContent(t: TypeSym): boolean {
  if (!/\b\w+\s*:\s*(any\s+|some\s+)?View\b/.test(t.gen ?? "")) return false;
  const root = t.members.find((m) => m.kind === "var" && m.name === "body")?.decl.bodyRoot?.replace(/\(.*$/, "");
  return !!root && t.members.some((m) => m.kind === "var" && m.name === root);
}

/** Resolve the controller / view an argument denotes. */
export function argTarget(ctx: Ctx, file: string, s: SSite, a: SArg, accept: (id: string) => boolean): { t: TypeSym; conf: number; how: string } | undefined {
  const facts = ctx.facts;
  const { sym } = facts;
  const ok = (id: string | undefined) => (id && accept(id) ? sym.typeById.get(id) : undefined);
  const byName = (name: string) => { const p = parseTypeText(name); if (!p) return undefined; const r = sym.resolveName(p.base, p.qualifier, file, s.d); return r && !r.external ? r.id : undefined; };
  for (const c of a.ctors ?? []) {
    // `present(UINavigationController(rootViewController: X()))`: the screen is the root it wraps
    const ia = navRootArg(ctx, file, s, c);
    if (ia) { const t = argTarget(ctx, file, ia.site, ia.arg, accept); if (t) return { ...t, how: `${c} wrapping ${t.how}` }; }
    const t = ok(byName(c)); if (t) return { t, conf: 0.92, how: "construction" };
  }
  if (a.cast) { const t = ok(byName(a.cast)); if (t) return { t, conf: 0.9, how: "cast" }; }
  // `Storyboard.X.instantiate(VC.self)`, `instantiateViewController(...) as! VC`: the type is named in the expression
  for (const m of a.text.matchAll(/([A-Z]\w*)\.self\b/g)) { const t = ok(byName(m[1]!)); if (t) return { t, conf: 0.88, how: `${m[1]}.self` }; }
  // `presenter.present(self, …)`: the enclosing type presents itself
  if ((!a.label || a.label === "_") && (a.ident === "self" || a.text.trim() === "self")) { const o = ownerTypeOf(facts, file, s.d); const t = o ? ok(o.id) : undefined; if (t) return { t, conf: 0.95, how: "self" }; }
  const root = /rootView(?:Controller)?:\s*([a-z_]\w*)/.exec(a.text)?.[1];
  const ident = a.ident ?? root;
  if (ident) {
    const f = facts.files.get(file)!;
    const b = localBinding(f, s.d, ident, s.l);
    // a navigation / hosting controller built from another controller or view: the screen is what it wraps
    const wrapperId = b?.ctor ? byName(b.ctor) : undefined;
    const isNavWrapper = !!wrapperId && (ctx.hasLabel(wrapperId, "ios.uikit.view-controller.navigation") || ctx.hasLabel(wrapperId, "ios.swiftui.hosting-controller"));
    const innerSite = b?.ctor ? f.sites.find((x) => x.d === s.d && x.callee === b.ctor && x.l >= b.l && x.l <= b.l + 3) : undefined;
    // a project container handed its root in the binding (`let c = BarkSnackbarController(rootViewController: …)`) (PG-125)
    const rootHolder = !!wrapperId && ctx.hasLabel(wrapperId, "ios.uikit.view-controller") && !!innerSite?.args.some((x) => x.label === "rootViewController");
    if (b?.ctor && (/^(UINavigationController|UIHostingController)$|HostingController$|NavigationController$/.test(b.ctor) && !ok(wrapperId) || isNavWrapper || rootHolder)) {
      const inner = innerSite;
      const ia = inner?.args.find((x) => x.label === "rootViewController" || x.label === "rootView") ?? inner?.args[0];
      if (inner && ia) { const t = argTarget(ctx, file, inner, ia, accept); if (t) return { ...t, how: `${b.ctor} wrapping ${t.how}` }; }
      if (/Hosting/.test(b.ctor)) for (const r of f.refs) {
        if (r.k !== "construct" || r.d !== s.d || r.l < b.l || r.l > b.l + 3) continue;
        const res = sym.resolveAt(file, r.l, r.c, r.n, r.q, r.d);
        if (res && !res.external && accept(res.id)) return { t: sym.typeById.get(res.id)!, conf: 0.85, how: `hosted ${r.n}` };
      }
    }
    if (b?.callBase && b.call && /^[A-Z]/.test(b.callBase)) {
      // `let v = Feature.MainView(mode: x).environment(a).tint(c)`: the parser keeps the whole receiver chain as the
      // base; a SwiftUI modifier wraps its receiver, so the view on screen is the leading construction
      const lead = /^([A-Z][\w.]*)\s*\(/.exec(b.callBase)?.[1];
      const leadId = lead ? byName(lead) : undefined;
      if (lead && leadId && isView(ctx, leadId)) { const t = ok(leadId); if (t) return { t, conf: 0.88, how: `${ident}: ${lead} with modifiers` }; }
      const base = byName(b.callBase);
      const t = ok(staticOwnType(facts, base, b.call)) ?? ok(factoryReturn(facts, base, b.call, file, s.d));
      if (t) return { t, conf: 0.88, how: `factory ${b.callBase}.${b.call}` };
    }
    if (b?.call && (!b.callBase || b.callBase === "self")) {
      const owner = ownerTypeOf(facts, file, s.d);
      let m = owner ? findMember(facts, owner, b.call, undefined, ["func"]) : undefined;
      if (!m && !b.callBase) { const ctxv = sym.ctx(file, s.d); const fs = [...ctxv.visible].flatMap((mod) => sym.topLevelFunc(mod, b.call!)); if (fs.length === 1) m = fs[0]; }
      const t = m ? ok(memberReturn(ctx, m, accept)) : undefined;
      if (t) return { t, conf: 0.8, how: `maker ${b.call}` };
      // a stored closure called like a function (`let makeController: () -> X`, then `makeController()`)
      const v = !m && owner ? findMember(facts, owner, b.call, undefined, ["var"]) : undefined;
      const ret = v?.decl.t ? closureReturn(v.decl.t) : undefined;
      const tv = ret ? ok(byName(ret)) : undefined;
      if (tv) return { t: tv, conf: 0.8, how: `stored closure ${b.call}` };
    }
    // the value a trailing closure returns (`store.read { tx in X.load(tx) }`), when the call itself is generic
    for (const ib of b?.inner ?? []) {
      const text = ib.cast ?? ib.t ?? (ib.ctor ? (ib.ctorQ ? `${ib.ctorQ}.${ib.ctor}` : ib.ctor) : undefined);
      const tt = text ? ok(byName(text)) : undefined;
      if (tt) return { t: tt, conf: 0.85, how: `returned by a closure (${text})` };
      if (ib.callBase && ib.call && /^[A-Z]/.test(ib.callBase)) {
        const base = byName(ib.callBase);
        const tf = ok(base) ?? ok(factoryReturn(facts, base, ib.call, file, s.d));
        if (tf) return { t: tf, conf: 0.8, how: `factory ${ib.callBase}.${ib.call} returned by a closure` };
      }
    }
    const t = typeOfIdent(facts, file, s.d, ident, s.l);
    if (t && accept(t.id)) return { t, conf: 0.88, how: `identifier ${ident}` };
  }
  if (a.call && a.callBase && /^[A-Z]/.test(a.callBase)) {
    const base = byName(a.callBase);
    const t = ok(staticOwnType(facts, base, a.call)) ?? ok(factoryReturn(facts, base, a.call, file, s.d));
    if (t) return { t, conf: 0.88, how: `factory ${a.callBase}.${a.call}` };
  }
  if (a.call && (!a.callBase || a.callBase === "self" || a.callBase === ".")) {
    const owner = ownerTypeOf(facts, file, s.d);
    const m = owner ? findMember(facts, owner, a.call, undefined, ["func", "var"]) : undefined;
    const t = m ? ok(memberReturn(ctx, m, accept)) : undefined;
    if (t) return { t, conf: 0.8, how: `maker ${a.call}` };
  }
  // a SwiftUI modifier chain on a local view (`rootView: v.environmentObject(theme)`): a modifier wraps its receiver,
  // so the view shown is the local's
  if (a.call && a.callBase && /^[a-z_]\w*$/.test(a.callBase) && a.callBase !== "self" && !a.ident) {
    const t = argTarget(ctx, file, s, { label: a.label, text: a.callBase, ident: a.callBase }, accept);
    if (t && isView(ctx, t.t.id)) return { ...t, how: `${t.how} with modifiers` };
  }
  return undefined;
}

/**
 * Controllers built from a metatype held in data: the shown value is `<recv>.init()`, where the receiver is a member
 * (`item.controllerClass`) or a local cast from one (`let c = def.class as! UIViewController.Type`). The candidates are
 * the `X.self` values passed for that member's label in the same target (`DemoItem(name:, controllerClass: X.self)`).
 */
function metatypePool(ctx: Ctx, file: string, s: SSite, a: SArg, accept: (id: string) => boolean): TypeSym[] {
  const facts = ctx.facts;
  const f = facts.files.get(file)!;
  let recv: string | undefined;
  if (a.ident) { const b = localBinding(f, s.d, a.ident, s.l); if (b?.call === "init" && b.callBase) recv = b.callBase; }
  else recv = /^([\w?!.]+)\.init\(\)$/.exec(a.text.trim())?.[1];
  if (!recv) return [];
  let member: string | undefined;
  const rb = /^[a-z_]\w*$/.test(recv) ? localBinding(f, s.d, recv, s.l) : undefined;
  if (rb) {
    if (!/\.Type$/.test(rb.cast ?? rb.t ?? "")) return [];
    member = /=\s*[\w?!.]*\.(\w+)\s*(?:as[!?]?\s|$)/.exec(sourceLine(facts, file, rb.l))?.[1];
  } else if (recv.includes(".")) member = recv.replace(/[?!]/g, "").split(".").pop();
  if (!member) return [];
  const targets = new Set(facts.project.fileTargets.get(file) ?? []);
  const out = new Map<string, TypeSym>();
  for (const [g, gf] of facts.files) {
    if (targets.size && !(facts.project.fileTargets.get(g) ?? []).some((x) => targets.has(x))) continue;
    for (const x of gf.sites) for (const y of x.args) {
      if (y.label !== member || !y.typeSelf) continue;
      const r = facts.sym.resolveTypeText(y.typeSelf, g, x.d);
      if (r && !r.external && accept(r.id)) out.set(r.id, facts.sym.typeById.get(r.id)!);
    }
  }
  return out.size <= 40 ? [...out.values()] : [];
}

function sourceLine(facts: IosFacts, file: string, line: number): string {
  const cache = sourceLines.get(facts) ?? sourceLines.set(facts, new Map()).get(facts)!;
  let lines = cache.get(file);
  if (!lines) { try { lines = readFileSync(join(facts.root, file), "utf8").split("\n"); } catch { lines = []; } cache.set(file, lines); }
  return lines[line - 1] ?? "";
}

/** The `rootViewController:` argument of a navigation controller constructed inline on the site's line. */
function navRootArg(ctx: Ctx, file: string, s: SSite, ctor: string): { site: SSite; arg: SArg } | undefined {
  const facts = ctx.facts;
  const site = facts.files.get(file)!.sites.find((x) => x !== s && x.d === s.d && x.callee === ctor && x.l === s.l);
  const arg = site?.args.find((x) => x.label === "rootViewController");
  if (!site || !arg) return undefined;
  // a navigation controller, or any project container handed its root (`BarkSnackbarController(rootViewController:
  // BarkNavigationController(rootViewController: X()))`): the screen is the root it holds (PG-125)
  let nav = /^UINavigationController$|NavigationController$/.test(ctor);
  if (!nav) { const p = parseTypeText(ctor); const r = p ? facts.sym.resolveName(p.base, p.qualifier, file, s.d) : undefined; nav = !!r && !r.external && (ctx.hasLabel(r.id, "ios.uikit.view-controller.navigation") || ctx.hasLabel(r.id, "ios.uikit.view-controller")); }
  return nav ? { site, arg } : undefined;
}

/** The result type of a closure type: `() -> X`, `@escaping (A) -> X?` → `X`. */
function closureReturn(text: string): string | undefined {
  const i = text.lastIndexOf("->");
  if (i < 0) return undefined;
  const r = text.slice(i + 2).trim().replace(/^\(|\)$/g, "").replace(/[?!]$/, "").trim();
  return /^[A-Z][\w.]*(<.*>)?$/.test(r) ? r : undefined;
}

/**
 * `Base.member(…)` read as building a `Base` (`Storyboard.Main.instantiate()`, `DetailView.make()`): only when no
 * declared member of Base says otherwise. A member declared to return or hold another type (`Element.largeCircleHeight`
 * is a CGFloat, `ShareView.image(…)` a UIImage, `X.clearQueueAlert(…)` an alert) does not build the base; one returning a
 * navigation or hosting container still shows the base it wraps.
 */
function staticOwnType(facts: IosFacts, typeId: string | undefined, call: string): string | undefined {
  const t = typeId ? facts.sym.typeById.get(typeId) : undefined;
  if (!t) return typeId;
  const ms = t.members.filter((m) => m.name === call && (m.kind === "func" || m.kind === "var"));
  if (!ms.length) return typeId;
  return ms.some((m) => {
    const text = (m.kind === "func" ? m.decl.ret : m.decl.t)?.trim();
    if (!text) return m.kind === "func" && m.decl.k === "init";
    if (/^Self\b/.test(text)) return true;
    // a container built around the base by its own factory (`X.navigationController(…) -> UINavigationController`)
    if (/(NavigationController|HostingController)[?!]?$/.test(text)) return true;
    const r = facts.sym.resolveTypeText(text, m.file, m.decl.i);
    if (r && !r.external && /(NavigationController|HostingController)$/.test(facts.sym.typeById.get(r.id)?.inherits.map((x) => x.text).join(" ") ?? "")) return true;
    return r?.id === t.id;
  }) ? typeId : undefined;
}

function factoryReturn(facts: IosFacts, typeId: string | undefined, call: string, file: string, d: number): string | undefined {
  if (!typeId) return undefined;
  const t = facts.sym.typeById.get(typeId);
  if (!t) return undefined;
  const m = findMember(facts, t, call, undefined, ["func"]);
  if (!m?.decl.ret) return undefined;
  if (/^Self\b/.test(m.decl.ret)) return t.id;
  const r = facts.sym.resolveTypeText(m.decl.ret, m.file, m.decl.i);
  void file; void d;
  return r && !r.external ? r.id : undefined;
}

/** The project type a maker function returns: its declared return type, else the single accepted construction in it. */
function memberReturn(ctx: Ctx, m: MemberSym, accept: (id: string) => boolean): string | undefined {
  const facts = ctx.facts;
  const text = m.decl.ret ?? m.decl.t;
  if (text) { const r = facts.sym.resolveTypeText(text, m.file, m.decl.i); if (r && !r.external && accept(r.id)) return r.id; }
  const f = facts.files.get(m.file)!;
  const hits = new Set<string>();
  for (const r of f.refs) if (r.d === m.decl.i && r.k === "construct") { const t = resolveConstruct(facts, m.file, r); if (t && accept(t.id)) hits.add(t.id); }
  return hits.size === 1 ? [...hits][0] : undefined;
}

/**
 * Apple system screens (mail composer, share sheet, Safari, Apple Pay, pickers): the presented argument is an SDK view
 * controller the framework table knows. Containers and the bare UIViewController / UINavigationController base types
 * are not screens; alerts are dialogs (handled separately).
 */
const NOT_SYSTEM_SCREEN = new Set(["UIHostingController", "UIViewController", "UINavigationController", "UITabBarController", "UISplitViewController", "UIPageViewController", "UITableViewController", "UICollectionViewController", "UIAlertController", "UISearchController", "UIInputViewController"]);
export function systemScreen(facts: IosFacts, file: string, s: SSite, a: SArg): { name: string; how: string } | undefined {
  const isProject = (base: string) => { const r = facts.sym.resolveName(base, undefined, file, s.d); return !!r && !r.external; };
  const isScreen = (name: string | undefined) => {
    if (!name) return false;
    const base = parseTypeText(name)?.base ?? name;
    const ext = externalType(base);
    return !!ext && ext.kind === "class" && !NOT_SYSTEM_SCREEN.has(base) && (ext.concepts.some((c) => c.startsWith("ios.uikit.view-controller")) || (ext.supers ?? []).some((x) => x === "UIViewController" || x === "UINavigationController")) && !isProject(base);
  };
  const clean = (x: string | undefined) => x?.replace(/[?!]$/, "");
  for (const c of a.ctors ?? []) if (isScreen(c)) return { name: c, how: "construction" };
  if (isScreen(clean(a.cast))) return { name: clean(a.cast)!, how: "cast" };
  if (a.callBase && isScreen(a.callBase)) return { name: a.callBase, how: `factory ${a.callBase}.${a.call}` };
  if (!a.ident) return undefined;
  const f = facts.files.get(file)!;
  const b = localBinding(f, s.d, a.ident, s.l);
  if (b) {
    for (const [name, how] of [[b.ctor, "construction"], [clean(b.cast), "cast"], [clean(b.t), "annotation"], [b.callBase, `factory ${b.callBase}.${b.call}`]] as const) if (isScreen(name)) return { name: parseTypeText(name!)?.base ?? name!, how: `${a.ident}: ${how}` };
    return undefined;
  }
  const p = (s.d >= 0 ? f.decls[s.d] : undefined)?.params?.find((x) => x.n === a.ident);
  if (isScreen(clean(p?.t))) return { name: parseTypeText(clean(p!.t)!)!.base, how: `parameter ${a.ident}: ${p!.t}` };
  return undefined;
}

const VM_NAME = /(ViewModel|VM|Presenter|ViewState|Store)(Type|Protocol)?$/;

export const uikitComposition: Classifier<IosFacts> = {
  id: "ios.uikit.composition",
  after: ["ios.rule.framework-supertypes", "swift.index.references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      const src = siteSource(facts, file, s.d);
      const e = (what: string, name: string) => [ev(file, s, what, name)];
      if ([".addSubview", ".addArrangedSubview", ".insertSubview", ".insertArrangedSubview"].includes(s.callee) && s.args[0]) {
        if (!isUIView(ctx, src) && !isVC(ctx, src)) continue;
        const t = argTarget(ctx, file, s, s.args[0], (id) => isUIView(ctx, id));
        if (t && t.t.id !== src) ctx.edge(src, "ios.uikit.add-subview", t.t.id, t.conf, e(`${s.callee} (${t.how})`, t.t.name), { basis: howBasis(t.how) });
      } else if (s.callee === ".addChild" && s.args[0]) {
        const t = argTarget(ctx, file, s, s.args[0], (id) => isVC(ctx, id));
        if (t && t.t.id !== src && isVC(ctx, src)) ctx.edge(src, "ios.uikit.add-child", t.t.id, t.conf, e(`addChild (${t.how})`, t.t.name), { basis: howBasis(t.how) });
        else if (!t) for (const [id, c] of flowTargets(facts, file, s.d, s.args[0], (x) => isVC(ctx, x), s.l)) if (id !== src) ctx.edge(src, "ios.uikit.add-child", id, c, e("addChild (value flow)", sym.typeById.get(id)!.name), { basis: "inference" });
      } else if ((s.callee === ".register" || s.callee.startsWith(".dequeueReusable")) ) {
        for (const a of s.args) {
          const name = a.typeSelf ?? undefined;
          if (!name) continue;
          const r = sym.resolveTypeText(name, file, s.d);
          if (r && !r.external && (ctx.hasLabel(r.id, "ios.uikit.view.table-cell") || ctx.hasLabel(r.id, "ios.uikit.view.collection-cell"))) ctx.edge(src, "ios.uikit.registers-cell", r.id, 0.95, e(s.callee, name), { conditional: CELL_ROWS });
        }
      } else if (s.callee === "UIHostingController") {
        const a = s.args.find((x) => x.label === "rootView");
        const t = a ? argTarget(ctx, file, s, a, (id) => isView(ctx, id)) : undefined;
        // built by UI (a screen embedding it, a view hosting a SwiftUI part): that UI renders the view. Built by
        // non-UI code (a coordinator, a scene delegate, a message handler) to show it: the navigation or root edge that
        // shows the controller already targets the view; no rendering by the builder (PG-134)
        const byUI = isVC(ctx, src) || isUIView(ctx, src) || isView(ctx, src) || ctx.nodes.get(src)?.kind === "function" && (() => { const o = sym.memberById.get(src)?.owner; return !!o && (isVC(ctx, o) || isUIView(ctx, o) || isView(ctx, o)); })();
        if (t && byUI) ctx.edge(src, "ios.swiftui.hosts-root-view", t.t.id, t.conf, e(`UIHostingController(rootView:) (${t.how})`, t.t.name), { basis: howBasis(t.how), attrs: { bridge: "uikit→swiftui" } });
      }
    }
    // dequeue with a cast: let cell = tableView.dequeueReusableCell(...) as! FooCell
    for (const [file, f] of facts.files) for (const b of f.bindings) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      if (!b.cast || !b.call?.startsWith("dequeueReusable")) continue;
      const r = sym.resolveTypeText(b.cast, file, b.d);
      if (r && !r.external && (ctx.hasLabel(r.id, "ios.uikit.view.table-cell") || ctx.hasLabel(r.id, "ios.uikit.view.collection-cell"))) ctx.edge(siteSource(facts, file, b.d), "ios.uikit.registers-cell", r.id, 0.9, [ev(file, b.l, "dequeue cast", b.cast)], { conditional: CELL_ROWS });
    }
    let conformers: Map<string, Set<string>> | undefined;
    for (const t of sym.types) {
      if (facts.testFiles.has(t.file)) continue; // PG-124
      // hosting controller subclass generic over its root view, also through a project base (`ThemedHostingController<V>`)
      if (isVC(ctx, t.id)) {
        for (const s of t.inherits) {
          const p = parseTypeText(s.text);
          if (!p?.args[0]) continue;
          const r = sym.resolveTypeText(p.args[0], s.file, s.decl ?? -1);
          if (r && !r.external && isView(ctx, r.id)) ctx.edge(t.id, "ios.swiftui.hosts-root-view", r.id, 0.95, [ev(s.file, s.line, "UIHostingController generic argument", p.args[0])], { attrs: { bridge: "uikit→swiftui" } });
        }
      }
      // representables: what makeUIView / makeUIViewController returns
      if (ctx.hasLabel(t.id, "ios.swiftui.representable")) {
        for (const m of t.members) {
          if (m.kind !== "func" || !/^makeUI(View|ViewController)$/.test(m.name)) continue;
          const accept = (id: string) => isVC(ctx, id) || isUIView(ctx, id);
          let target = memberReturn(ctx, m, accept);
          let ext: string | undefined;
          if (!target && m.decl.ret) { const p = parseTypeText(m.decl.ret); if (p && externalType(p.base) && p.base !== "UIViewController" && p.base !== "UIView") ext = ensureExternal(ctx.nodes, sym, sym.externalId(p.base)); }
          if (target || ext) ctx.edge(t.id, "ios.swiftui.wraps-uikit", (target ?? ext)!, target ? 0.92 : 0.85, [ev(m.file, m.decl.l, m.name, m.decl.ret)], { attrs: { bridge: "swiftui→uikit" } });
          void target;
          target = undefined;
        }
      }
      // view controllers holding view models; UIKit types holding project subviews
      const vc = isVC(ctx, t.id), uv = isUIView(ctx, t.id);
      if ((vc || uv) && !conformers) {
        conformers = new Map();
        for (const f of ctx.edges("lang.conforms")) { const { subject: c, object: p } = f.fact as { subject: string; object: string }; const ct = sym.typeById.get(c); if (ct && !facts.testFiles.has(ct.file)) (conformers.get(p) ?? conformers.set(p, new Set()).get(p)!).add(c); }
      }
      if (!vc && !uv) continue;
      for (const m of t.members) {
        if (m.kind !== "var" || m.decl.computed || (m.decl.mods ?? []).some((x) => x === "static" || x === "class")) continue;
        const r = sym.propertyType(m);
        if (!r || r.external || r.id === t.id) continue;
        const pt = sym.typeById.get(r.id)!;
        if (isUIView(ctx, pt.id) && !attrNames(m.decl).has("IBOutlet")) ctx.edge(t.id, "ios.uikit.add-subview", pt.id, 0.75, [ev(m.file, m.decl.l, "stored subview property", m.name)]);
        else if ((vc || uv) && !isVC(ctx, pt.id) && !isView(ctx, pt.id) && !isUIView(ctx, pt.id) && (VM_NAME.test(pt.name) || /^(viewModel|vm|presenter|store)$/i.test(m.name))) {
          // declared as a protocol with one implementation in the app (`let viewModel: SignInViewModelProtocol`): the
          // object held is that implementation (PG-133); with several, the protocol is all that is known
          const impl = pt.declKind === "protocol" ? [...(conformers!.get(pt.id) ?? [])] : [];
          if (impl.length === 1) ctx.edge(t.id, "ios.uikit.holds-view-model", impl[0]!, 0.85, [ev(m.file, m.decl.l, `stored view-model property of protocol type, its one implementation`, `${m.name}: ${pt.name}`)], { attrs: { through: pt.name } });
          else ctx.edge(t.id, "ios.uikit.holds-view-model", pt.id, 0.88, [ev(m.file, m.decl.l, "stored view-model property", m.name)]);
        }
      }
    }
  },
};

/**
 * `w.rootViewController = x` on a window the same function raises above the normal level (`w.windowLevel = .alert + 1`):
 * an overlay window (a toast, HUD or banner) whose root is shown over the app's screens, not a screen of its own.
 */
export function overlayWindow(f: SFile, s: SSite): boolean {
  if (!s.base || s.base === "self") return false;
  return f.sites.some((x) => x.d === s.d && x.callee === "=windowLevel" && x.base === s.base && !/^(\.normal|UIWindow\.Level\.normal)$/.test(x.args[0]?.text.trim() ?? ""));
}

/** Modifiers whose content is a part placed on the view they modify, not the view itself. */
const PART_HOSTING = new Set([".toolbar", ".overlay", ".background", ".safeAreaInset", ".contextMenu", ".swipeActions", ".mask", ".searchSuggestions", ".alert", ".confirmationDialog"]);

const PUSH = new Set([".pushViewController", ".show", ".showViewController"]);
const PRESENT = new Set([".present", ".presentViewController"]);

export const uikitNavigation: Classifier<IosFacts> = {
  id: "ios.uikit.navigation",
  after: ["ios.rule.framework-supertypes", "swift.index.references", "swift.syntax.references", "swift.dynamic-references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    // a pushed / presented hosting controller shows its SwiftUI root view: that view is the target (bridge)
    const accept = (id: string) => isVC(ctx, id) || isView(ctx, id);
    const isAlertArg = (file: string, s: SSite, a: SArg) => {
      if (a.ctors?.includes("UIAlertController") || /UIAlertController/.test(a.text)) return true;
      // `present(makeAlert(…))`: a maker declared to return an alert (same type or same file)
      if (a.call && (!a.callBase || a.callBase === "self")) {
        const owner = ownerTypeOf(facts, file, s.d);
        const m = owner ? findMember(facts, owner, a.call, undefined, ["func"]) : undefined;
        const ret = m?.decl.ret ?? facts.files.get(file)!.decls.find((d) => d.k === "func" && d.n === a.call)?.ret;
        if (ret && /^UIAlertController[?!]?$/.test(ret.trim())) return true;
      }
      if (!a.ident) return false;
      const b = localBinding(facts.files.get(file)!, s.d, a.ident, s.l);
      if (!b) { const p = facts.files.get(file)!.decls[s.d]?.params?.find((x) => x.n === a.ident); if (p) return /^UIAlertController[?!]?$/.test((p.t ?? "").trim()); }
      if (b && (b.ctor === "UIAlertController" || b.callBase === "UIAlertController" || b.cast === "UIAlertController" || b.t === "UIAlertController")) return true;
      // a closure parameter or a chained value that can only be an alert (`showError.observeValues { alert in present(alert) }`)
      const ext = new Set<string>();
      return flowTargets(facts, file, s.d, a, accept, s.l, ext).size === 0 && ext.has("UIAlertController");
    };
    const sym0 = facts.sym;
    const segueTo = storyboardSegues(ctx);
    // functions that push / present a controller they were handed (`func show(_ vc: UIViewController) { nav.push(vc) }`):
    // the destination is whatever their callers pass, resolved at each call site below
    const wrappers = new Map<string, Wrapper>();
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if (facts.testFiles.has(file)) continue; // test code hosting or showing views is a harness, not the app (PG-124)
      let src = siteSource(facts, file, s.d);
      /** The container a construction builds: its project type (≠ the enclosing type), undefined to keep the
       * enclosing type as the source, null when the construction is UIKit's own inside a UI type that is no container. */
      const containerType = (callee: string): string | undefined | null => {
        const r = facts.sym.resolveName(callee, undefined, file, s.d);
        if (r && !r.external) return r.id !== src && isVC(ctx, r.id) ? r.id : undefined;
        const screen = (isVC(ctx, src) || isView(ctx, src)) && !["navigation", "tab-bar", "split", "page"].some((k) => ctx.hasLabel(src, `ios.uikit.view-controller.${k}`));
        return screen ? null : undefined;
      };
      if (s.callee === ".performSegue") { performSegue(ctx, segueTo, file, s, src); continue; }
      const emit = (type: string, a: SArg | undefined, conf: number, attrs: Record<string, string> = {}) => {
        if (!a) return;
        // presenting on a controller the function was handed (`func present(from vc:) { vc.present(…) }`): the
        // function navigates on its caller's behalf, whatever type it belongs to
        const recv = s.base?.replace(/[?!]$/, "");
        if (recv && f.decls[s.d]?.params?.some((p) => p.n === recv)) attrs = { ...attrs, presenter: "parameter" };
        // an alert shown with present or showDetailViewController(_:sender:) is a dialog, not a screen
        if ((type === "ios.uikit.present" || type === "ios.uikit.show-detail") && isAlertArg(file, s, a)) { ctx.edge(src, "ios.uikit.present-dialog", ensureExternal(ctx.nodes, facts.sym, facts.sym.externalId("UIAlertController")), 0.92, [ev(file, s, "present alert", a.text)], { attrs: { fn: sourceOf(facts, file, s.d) } }); return; }
        const flow = () => {
          const vs = [...flowTargets(facts, file, s.d, a, accept, s.l)].filter(([id]) => id !== src && !ctx.hasLabel(id, "ios.uikit.view-controller.alert"));
          for (const [id, c] of vs) ctx.edge(src, type, id, Math.min(conf, vs.length > 1 ? c * 0.85 : c), [ev(file, s, `${s.callee} (value flow)`, sym0.typeById.get(id)?.name)], { basis: "inference", attrs: { ...attrs, fn: sourceOf(facts, file, s.d), via: "value-flow" }, ...(vs.length > 1 ? { conditional: "one of several possible targets" } : {}) });
          return vs.length;
        };
        // a value with alternatives (`present(c ? A() : B())`, `let nav = UINavigationController(rootViewController: c ? A() : B())`):
        // every alternative, not the first construction written
        const flowed = hasAlternatives(f, s, a) ? flow() : 0;
        if (flowed > 1) return;
        // `let nav = NavigationController(rootViewController: target); present(nav)` with `target` a parameter: what is
        // shown is the caller's controller, resolved at each call site; the container is not the destination (PG-125)
        const lb0 = a.ident ? localBinding(f, s.d, a.ident, s.l) : undefined;
        const heldRoot = lb0?.ctor ? f.sites.find((x) => x.d === s.d && x.callee === lb0.ctor && x.l >= lb0.l && x.l <= lb0.l + 3)?.args.find((x) => x.label === "rootViewController") : undefined;
        if (heldRoot?.ident && f.decls[s.d]?.params?.some((p) => p.n === heldRoot.ident) && !localBinding(f, s.d, heldRoot.ident, s.l)) {
          if (attrs.via !== "wrapper") recordWrapper(ctx, wrappers, file, s, heldRoot, type, attrs);
          return;
        }
        const t = argTarget(ctx, file, s, a, accept);
        if (attrs.via !== "wrapper") for (const c of a.ctors ?? []) { const ia = navRootArg(ctx, file, s, c); if (ia?.arg.ident) recordWrapper(ctx, wrappers, file, s, ia.arg, type, attrs); }
        if (!t && (flowed || flow())) return;
        if (!t && type !== "ios.uikit.root") {
          // a controller built from a metatype chosen from data (`def.class.init()`, `item.controllerClass.init()`)
          const pool = metatypePool(ctx, file, s, a, accept).filter((x) => x.id !== src);
          for (const x of pool) ctx.edge(src, type, x.id, 0.6, [ev(file, s, `${s.callee} (controller built from a metatype)`, x.name)], { basis: "inference", attrs: { ...attrs, fn: sourceOf(facts, file, s.d), via: "metatype" }, ...(pool.length > 1 ? { conditional: "one of several possible targets" } : {}) });
          if (pool.length) return;
          const sys = systemScreen(facts, file, s, a);
          if (sys) ctx.edge(src, type, ensureExternal(ctx.nodes, facts.sym, facts.sym.externalId(sys.name)), Math.min(conf, 0.9), [ev(file, s, `${s.callee} system screen (${sys.how})`, sys.name)], { basis: howBasis(sys.how), attrs: { ...attrs, fn: sourceOf(facts, file, s.d), sdk: "apple" } });
          else if (attrs.via !== "wrapper") recordWrapper(ctx, wrappers, file, s, a, type, attrs); // UIKit's own calls only: a verb-guessed project call is a guess already
          return;
        }
        if (!t) return;
        // a controller that presents itself (`func present(from presenter:) { presenter.present(self, …) }`): the
        // presenter is whoever calls that function, so the edge leaves the function and navigation through calls
        // reaches its callers; from the type it would be a self-loop and say nothing
        const fnNode = sourceOf(facts, file, s.d);
        // a controller constructing and showing a new instance of its own class is a recursive drill-down
        // (also through a local: `let next = Self(dir: d); push(next)`)
        const lb = a.ident ? localBinding(f, s.d, a.ident, s.l) : undefined;
        const builtLocal = !!lb?.ctor && facts.sym.resolveName(lb.ctor, lb.ctorQ, file, s.d)?.id === src;
        const recursive = t.t.id === src && (/^construction$|wrapping construction$/.test(t.how) || builtLocal);
        const from = t.t.id === src && !recursive ? (fnNode !== src && ctx.nodes.get(fnNode)?.kind === "function" ? fnNode : undefined) : src;
        if (!from) return;
        const isAlert = ctx.hasLabel(t.t.id, "ios.uikit.view-controller.alert");
        ctx.edge(from, isAlert ? "ios.uikit.present-dialog" : type, t.t.id, Math.min(conf, t.conf), [ev(file, s, `${s.callee} (${t.how})`, t.t.name)], { basis: howBasis(t.how), attrs: { ...attrs, fn: sourceOf(facts, file, s.d), ...(recursive ? { recursive: "true" } : {}) } });
      };
      // a verb-named static call on a project type that declares the method (`SwiftUIScreenDriver.show(View())`, a test
      // harness hosting a view in a window): what it does is in its body, read by the wrapper pass, not guessed from the
      // verb; UIKit's own show(_:sender:) always takes a sender
      let staticHelper = false;
      if (s.base && /^[A-Z]/.test(s.base) && /^\.(push|present|show|navigate|route|open|display|go|start|embed|setRoot)/.test(s.callee)) {
        const bt = facts.sym.resolveTypeText(s.base, file, s.d);
        const bty = bt && !bt.external ? facts.sym.typeById.get(bt.id) : undefined;
        const ms = bty ? bty.members.filter((m) => m.kind === "func" && m.name === s.callee.slice(1)) : [];
        if (ms.length) {
          // its body navigates (BottomSheetSwiftUIWrapper.present presents what it is given) or it does not (a
          // harness that sets a window's root): only the first is navigation, guessed from the verb
          const navigates = ms.some((m) => (facts.files.get(m.file)?.sites ?? []).some((x) => x.d === m.decl.i && (PUSH.has(x.callee) || PRESENT.has(x.callee) || x.callee === ".showDetailViewController" || /^\.(present|push)/.test(x.callee))));
          if (!navigates) continue;
          staticHelper = true;
        }
      }
      const unlabeled = s.args.find((a) => !a.label || a.label === "_");
      // `presenter.presentFormSheet(self, …)`: self handed to another object's presenting method is what is shown;
      // `showAlert(self)` / `Router.show(self)` (no receiver, self, or a type): self is the presenter
      const selfShown = !!s.base && s.base !== "self" && !/^[A-Z]/.test(s.base);
      const first = unlabeled ?? s.args[0];
      // UIKit's push / present / showDetail take the controller unlabeled; a call of that name whose arguments are all
      // labeled (`X.present(fromViewController: self)`) is a project function: handled as a wrapper below
      // a static call on a project type is never UIKit's instance push / present: it is a helper, read by its verb
      const uikitShape = !staticHelper && (!!unlabeled || !(PUSH.has(s.callee) || PRESENT.has(s.callee) || s.callee === ".showDetailViewController"));
      if (!uikitShape) {
        const a = s.args.find((x) => (x.ctors?.length || x.ident || x.call) && !PRESENTER_LABEL.test(x.label ?? "") && (selfShown || (x.ident !== "self" && x.text.trim() !== "self")));
        emit(/^\.present/.test(s.callee) ? "ios.uikit.present" : "ios.uikit.push", a, 0.6, { presentation: /^\.present/.test(s.callee) ? "modal" : "push", via: "wrapper" });
      } else if (PUSH.has(s.callee) && (s.callee === ".pushViewController" || s.args.some((a) => a.label === "sender"))) emit("ios.uikit.push", first, s.callee === ".pushViewController" ? 0.95 : 0.85, { presentation: "push" });
      else if (PRESENT.has(s.callee)) emit("ios.uikit.present", first, 0.95, { presentation: "modal" });
      else if (s.callee === ".showDetailViewController") emit("ios.uikit.show-detail", first, 0.95, { presentation: "detail" });
      else if (s.callee === "UINavigationController" || s.callee === "UISplitViewController" || (s.args.some((a) => a.label === "rootViewController") && /^[A-Z]/.test(s.callee))) {
        // a container built here holds the root: the edge is the container's when it is a project type (PG-113's
        // SwiftUI wrapper); UIKit's own container built inside a screen to present or push it adds nothing to the
        // navigation edge that shows it (whose target is the wrapped root): no hosting by the screen (PG-125)
        const c = containerType(s.callee);
        if (c === null) continue;
        src = c ?? src;
        emit("ios.uikit.root", s.args.find((a) => a.label === "rootViewController") ?? s.args[0], 0.92, { slot: "root" });
      } else if (s.callee === ".setViewControllers" || s.callee === "=viewControllers") {
        const a = s.args[0];
        if (!a) continue;
        // `splitVC.viewControllers = [rootVC, detailNavVC]` on a project container held in a local: that container's
        // tabs / columns (PG-125)
        const recv = s.base?.replace(/[?!]$/, "");
        const held = recv && recv !== "self" ? typeOfIdent(facts, file, s.d, recv, s.l) : undefined;
        if (held && held.id !== src && isVC(ctx, held.id)) src = held.id;
        for (const c of a.ctors ?? []) emit("ios.uikit.root", { ...a, ctors: [c], ident: undefined as unknown as string, ch: undefined }, 0.9, { slot: isVC(ctx, src) && ctx.hasLabel(src, "ios.uikit.view-controller.tab-bar") ? "tab" : "root" });
        for (const id of a.text.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim()).filter((x) => /^([a-z_]\w*|\$\d)$/.test(x))) emit("ios.uikit.root", { label: undefined, text: id, ident: id } as SArg, 0.88, { slot: ctx.hasLabel(src, "ios.uikit.view-controller.tab-bar") ? "tab" : "root" });
      } else if (s.callee === "=rootViewController") emit("ios.uikit.root", s.args[0], 0.92, { slot: overlayWindow(facts.files.get(file)!, s) ? "overlay" : "root" });
      else if (/^\.(push|present|show|navigate|route|open|display|go|start|embed|setRoot)/.test(s.callee)) {
        // project wrappers (router.present(vc), coordinator.push(...)): weaker, named by verb
        // an argument naming the presenter (`from: self`, `fromViewController: vc`) is not what is shown
        const a = s.args.find((x) => (x.ctors?.length || x.ident || x.call) && !PRESENTER_LABEL.test(x.label ?? "") && (selfShown || (x.ident !== "self" && x.text.trim() !== "self")));
        emit(/^\.present/.test(s.callee) ? "ios.uikit.present" : "ios.uikit.push", a, 0.6, { presentation: /^\.present/.test(s.callee) ? "modal" : "push", via: "wrapper" });
      }
    }
    wrapperCallers(ctx, wrappers, accept);
    sceneNavigation(ctx, accept);
    objcNavigation(ctx);
  },
};

/** The shown value has alternatives: a ternary / `??` argument, or a local holding one (directly or as a wrapped root). */
function hasAlternatives(f: SFile, s: SSite, a: SArg): boolean {
  const alt = (ch: SStep[] | undefined) => !!ch && (ch[0]?.k === "alt" || (ch.length === 1 && ch[0]!.k === "ctor" && /(NavigationController|HostingController)$/.test(ch[0]!.n ?? "") && !!ch[0]!.a?.some((x) => x[0]?.k === "alt")));
  if (alt(a.ch)) return true;
  return !!a.ident && alt(localBinding(f, s.d, a.ident, s.l)?.ch);
}

/** A function that shows a controller it was handed: which parameter, and how it shows it. */
interface Wrapper { member: MemberSym; param: number; label: string | undefined; type: string; attrs: Record<string, string>; file: string; line: number }

/** The shown argument is a parameter of the enclosing function (not a local binding): remember the function as a wrapper. */
function recordWrapper(ctx: Ctx, wrappers: Map<string, Wrapper>, file: string, s: SSite, a: SArg, type: string, attrs: Record<string, string>) {
  const f = ctx.facts.files.get(file)!;
  const d = f.decls[s.d];
  if (!a.ident || !d || (d.k !== "func" && d.k !== "init") || localBinding(f, s.d, a.ident, s.l)) return;
  const param = (d.params ?? []).findIndex((p) => p.n === a.ident);
  if (param < 0) return;
  const id = sourceOf(ctx.facts, file, s.d);
  const member = ctx.facts.sym.memberById.get(id);
  if (!member || wrappers.has(id)) return;
  const p = d.params![param]!;
  wrappers.set(id, { member, param, label: p.l, type, attrs, file, line: s.l });
}

/**
 * Scene enums (PG-126): a navigator type with a factory switching over an enum to build controllers
 * (`func get(segue: Scene) -> UIViewController? { switch segue { case .userDetails(let vm): return UserViewController(…) } }`)
 * and a function taking that enum and navigating to what the factory builds (`func show(segue: Scene, sender:)`). A call
 * `navigator.show(segue: .userDetails(viewModel: vm), sender: self)` shows the controller built under that case: the
 * edge leaves the caller. The transition argument picks the edge (`.modal`: present, `.detail`: show detail; push otherwise).
 */
function sceneNavigation(ctx: Ctx, accept: (id: string) => boolean) {
  const facts = ctx.facts;
  const { sym } = facts;
  // navigator type → { enum, case → controllers, the functions that take the enum and navigate }
  const navigators = new Map<string, { scene: TypeSym; byCase: Map<string, TypeSym[]>; shows: Map<string, string | undefined> }>();
  for (const m of sym.members) {
    if (m.kind !== "func" || !m.owner || facts.testFiles.has(m.file) || isVC(ctx, m.owner) || isView(ctx, m.owner)) continue;
    if (!/ViewController\??$/.test((m.decl.ret ?? "").trim())) continue;
    const pe = (m.decl.params ?? []).map((x) => (x.t ? routeTypeOf(facts, m.file, m.decl.i, x.t) : undefined)).find((t) => t?.declKind === "enum");
    if (!pe) continue;
    const f = facts.files.get(m.file);
    if (!f) continue;
    const targets: { t: TypeSym; line?: number; file?: string }[] = [];
    for (const r of f.refs) {
      if (r.k !== "construct" || r.d !== m.decl.i) continue;
      const res = sym.resolveAt(m.file, r.l, r.c, r.n, r.q, r.d);
      if (res && !res.external && accept(res.id)) targets.push({ t: sym.typeById.get(res.id)!, line: r.l, file: m.file });
    }
    // per case, the controller returned: one built on a `return` line, else the last one built (`let split =
    // SplitViewController(); split.viewControllers = [tabs, detail]; return split` shows the split, not its children)
    const lines = readFileSync(join(facts.root, m.file), "utf8").split("\n");
    const perCase = new Map<string, { t: TypeSym; line: number }[]>();
    for (const x of targets) for (const k of caseBranches(facts, m.file, [x]).keys()) (perCase.get(k) ?? perCase.set(k, []).get(k)!).push({ t: x.t, line: x.line! });
    const byCase = new Map<string, TypeSym[]>();
    for (const [k, xs] of perCase) {
      const ret = xs.filter((x) => /^\s*return\b/.test(lines[x.line - 1] ?? ""));
      byCase.set(k, ret.length ? ret.map((x) => x.t) : [xs.reduce((a, b) => (b.line > a.line ? b : a)).t]);
    }
    if (byCase.size < 2) continue;
    const owner = sym.typeById.get(m.owner);
    if (!owner) continue;
    // the owner's functions taking the enum that call the factory: what they show is what it builds
    const shows = new Map<string, string | undefined>();
    for (const g of owner.members) {
      if (g.kind !== "func" || g.id === m.id) continue;
      const gp = (g.decl.params ?? []).find((x) => x.t && routeTypeOf(facts, g.file, g.decl.i, x.t)?.id === pe.id);
      if (!gp) continue;
      const gf = facts.files.get(g.file);
      const calls = (gf?.sites ?? []).some((x) => x.d === g.decl.i && x.callee.replace(/^\./, "") === m.name) || (gf?.refs ?? []).some((r) => r.d === g.decl.i && (r.k === "call" || r.k === "mcall") && r.n === m.name);
      if (!calls) continue;
      shows.set(g.name, gp.l ?? gp.n);
    }
    if (shows.size) navigators.set(owner.id, { scene: pe, byCase, shows });
  }
  if (!navigators.size) return;
  for (const [file, f] of facts.files) {
    if (facts.testFiles.has(file)) continue;
    for (const s of f.sites) {
      if (!s.callee.startsWith(".")) continue;
      const { t: recv } = receiverType(facts, file, s, s.base?.replace(/[?!]/g, ""));
      const nav = recv ? navigators.get(recv.id) : undefined;
      const label = nav?.shows.get(s.callee.slice(1));
      if (!nav || label === undefined && !nav.shows.has(s.callee.slice(1))) continue;
      const a = s.args.find((x) => (x.label ?? "_") === (label ?? "_")) ?? s.args[0];
      const kase = a ? /^(?:[A-Z][\w.]*)?\.([A-Za-z_]\w*)/.exec(a.text.trim())?.[1] : undefined;
      const ds = kase ? nav.byCase.get(kase) ?? [] : [];
      const src = siteSource(facts, file, s.d);
      const tr = s.args.find((x) => x.label === "transition")?.text ?? "";
      // `transition: .root(in: window)`: the window's root is replaced
      const [type, kind] = /\.root\b/.test(tr) ? ["ios.uikit.root", "root"] : /\.modal\b/.test(tr) ? ["ios.uikit.present", "modal"] : /\.detail\b/.test(tr) ? ["ios.uikit.show-detail", "detail"] : ["ios.uikit.push", "push"];
      const attrs: Record<string, string> = kind === "root" ? { slot: "root" } : { presentation: kind, via: "route value" };
      for (const d of new Set(ds)) if (d.id !== src) ctx.edge(src, type, d.id, ds.length === 1 ? 0.8 : 0.65, [ev(file, s, `${s.base ? `${s.base}` : ""}${s.callee}(.${kase}): built under case .${kase} of ${nav.scene.name}`, d.name)],
        { basis: "inference", attrs: { ...attrs, fn: sourceOf(facts, file, s.d) }, ...(ds.length > 1 ? { conditional: "one of several possible targets" } : {}) });
    }
  }
}

/**
 * Callers of navigation wrappers: the argument passed for the shown parameter, resolved at the call site like any shown
 * controller, is the destination; the edge leaves the caller. A caller that passes its own parameter on is a wrapper in
 * turn (three levels at most).
 */
function wrapperCallers(ctx: Ctx, wrappers: Map<string, Wrapper>, accept: (id: string) => boolean) {
  const facts = ctx.facts;
  if (!wrappers.size) return;
  // call positions the index attributes to each wrapper (covers receivers the syntax cannot type, `$0.present(x)`)
  const indexed = new Map<string, Set<string>>();
  for (const f of ctx.edges("lang.calls")) {
    const callee = (f.fact as { object: string }).object;
    if (!wrappers.has(callee)) continue;
    for (const c of ctx.claimsOf(f.key)) for (const e of c.evidence) if (e.file && e.line) (indexed.get(callee) ?? indexed.set(callee, new Set()).get(callee)!).add(`${e.file}:${e.line}`);
  }
  let level = new Map(wrappers);
  for (let round = 0; round < 3 && level.size; round++) {
    const next = new Map<string, Wrapper>();
    const byName = new Map<string, Wrapper[]>();
    for (const w of level.values()) (byName.get(w.member.name) ?? byName.set(w.member.name, []).get(w.member.name)!).push(w);
    for (const [file, f] of facts.files) for (const s of f.sites) {
      const ws = byName.get(s.callee.replace(/^\./, ""));
      if (!ws) continue;
      for (const w of ws) {
        if (sourceOf(facts, file, s.d) === w.member.id) continue; // recursion / the wrapper's own overloads
        const ref = f.refs.find((r) => r.l === s.l && r.n === w.member.name && (r.k === "call" || r.k === "mcall" || r.k === "static"));
        const calls = (ref && resolveCall(facts, file, ref)?.id === w.member.id) || indexed.get(w.member.id)?.has(`${file}:${s.l}`);
        if (!calls) continue;
        const a = w.label ? s.args.find((x) => x.label === w.label) : s.args.filter((x) => !x.label || x.label === "_")[0] ?? (w.param === 0 ? s.args[0] : undefined);
        if (!a) continue;
        const src = siteSource(facts, file, s.d);
        const t = argTarget(ctx, file, s, a, accept);
        const via = `parameter of ${w.member.ownerQ ? `${w.member.ownerQ}.` : ""}${w.member.name}`;
        if (t) {
          if (t.t.id === src) continue;
          const alert = ctx.hasLabel(t.t.id, "ios.uikit.view-controller.alert");
          ctx.edge(src, alert ? "ios.uikit.present-dialog" : w.type, t.t.id, Math.min(0.8, t.conf), [ev(file, s, `${s.callee}(…) (${t.how}), shown by ${w.member.name}`, t.t.name), ev(w.file, w.line, `${w.member.name} shows its parameter`)],
            { basis: "inference", attrs: { ...w.attrs, via, fn: sourceOf(facts, file, s.d) } });
          continue;
        }
        if (a.ctors?.includes("UIAlertController") || /^UIAlertController[?!]?$/.test((f.decls[s.d]?.params?.find((p) => p.n === a.ident)?.t ?? "").trim()) || (a.ident && localBinding(f, s.d, a.ident, s.l)?.ctor === "UIAlertController")) {
          ctx.edge(src, "ios.uikit.present-dialog", ensureExternal(ctx.nodes, facts.sym, facts.sym.externalId("UIAlertController")), 0.8, [ev(file, s, `${s.callee}(…) alert, shown by ${w.member.name}`, a.text)], { basis: "inference", attrs: { via, fn: sourceOf(facts, file, s.d) } });
          continue;
        }
        recordWrapper(ctx, next, file, s, a, w.type, w.attrs);
      }
    }
    for (const k of next.keys()) if (wrappers.has(k)) next.delete(k); else wrappers.set(k, next.get(k)!);
    level = next;
  }
}

/** Storyboard segues by the class of their source scene and identifier, to the class their destination shows. */
/** A segue's destination: the class it shows, or (a scene with no custom class: a plain UIViewController) the scene. */
type SegueTarget = { cls?: string; scene?: string; kind: string; file: string };
function storyboardSegues(ctx: Ctx): { byClass: Map<string, SegueTarget[]>; byId: Map<string, SegueTarget[]> } {
  const byClass = new Map<string, SegueTarget[]>(), byId = new Map<string, SegueTarget[]>();
  const docs = ctx.facts.ib.filter((d) => d.kind === "storyboard");
  const sceneIn = (file: string, id: string) => docs.find((d) => d.file === file)?.scenes.find((x) => x.id === id);
  // the class a scene shows: its own custom class, a referenced storyboard's scene, or a container's root
  const shown = (file: string, id: string, depth = 0): string | undefined => {
    const sc = sceneIn(file, id);
    if (!sc || depth > 3) return undefined;
    if (sc.placeholder?.storyboard) {
      const d = docs.find((x) => x.file.endsWith(`/${sc.placeholder!.storyboard}.storyboard`) || x.file === `${sc.placeholder!.storyboard}.storyboard`);
      const t = d && (sc.placeholder.referencedId ? d.scenes.find((x) => x.storyboardId === sc.placeholder!.referencedId) : d.scenes.find((x) => x.initial));
      return d && t ? shown(d.file, t.id, depth + 1) : undefined;
    }
    if (sc.customClass && !/^UI(Navigation|TabBar|SplitView)Controller$/.test(sc.customClass) && !/navigationController/i.test(sc.element)) return sc.customClass;
    if (/navigationController/i.test(sc.element)) {
      const root = docs.find((d) => d.file === file)?.segues.find((g) => g.source === id && g.relationship === "rootViewController");
      return root ? shown(file, root.destination, depth + 1) : undefined;
    }
    return undefined;
  };
  for (const d of docs) for (const g of d.segues) {
    if (!g.identifier || g.kind === "relationship" || g.kind === "embed" || g.kind === "unwind") continue;
    const from = d.scenes.find((x) => x.id === g.source);
    const cls = shown(d.file, g.destination);
    const dest = sceneIn(d.file, g.destination);
    // a plain scene (no custom class, not a container or a reference): the destination is the scene itself
    const plain = !cls && dest && !dest.customClass && !dest.placeholder && /^viewController$|^tableViewController$|^collectionViewController$/.test(dest.element);
    if (!cls && !plain) continue;
    const t: SegueTarget = cls ? { cls, kind: g.kind, file: d.file } : { scene: ids.resource(d.file, dest!.id), kind: g.kind, file: d.file };
    if (from?.customClass) { const k = `${from.customClass}#${g.identifier}`; (byClass.get(k) ?? byClass.set(k, []).get(k)!).push(t); }
    (byId.get(g.identifier) ?? byId.set(g.identifier, []).get(g.identifier)!).push(t);
  }
  return { byClass, byId };
}

/** `performSegue(withIdentifier: "x", sender:)`: the segue with that identifier from a scene of the calling class (or the only segue so named). */
function performSegue(ctx: Ctx, segues: ReturnType<typeof storyboardSegues>, file: string, s: SSite, src: string) {
  const { sym } = ctx.facts;
  const a = s.args.find((x) => x.label === "withIdentifier");
  const lit = a && /^"([^"\\]+)"$/.exec(a.text.trim());
  if (!lit) {
    // the identifier is a parameter of the enclosing function (`func presentToolTip(…, segueIdentifier: String)`):
    // the literals its callers in the same file pass for that parameter name the segues
    const f = ctx.facts.files.get(file)!;
    const fn = f.decls[s.d];
    const p = a?.ident && fn?.k === "func" ? fn.params?.find((x) => x.n === a.ident) : undefined;
    if (!p) return;
    const label = p.l ?? "_"; // an unlabelled parameter (`_ id: String`) is passed unlabelled
    const ids = new Set<string>();
    for (const c of f.sites) {
      if (c.callee !== `.${fn!.n}` && c.callee !== fn!.n) continue;
      const v = /^"([^"\\]+)"$/.exec(c.args.find((x) => (x.label ?? "_") === label)?.text.trim() ?? "")?.[1];
      if (v) ids.add(v);
    }
    for (const id of [...ids].sort()) performSegue(ctx, segues, file, { ...s, args: s.args.map((x) => (x === a ? { ...x, text: JSON.stringify(id), ident: undefined } : x)) } as SSite, src);
    return;
  }
  const owner = ownerTypeOf(ctx.facts, file, s.d);
  const id = lit[1]!;
  const scoped = owner ? segues.byClass.get(`${owner.name}#${id}`) : undefined;
  const any = segues.byId.get(id) ?? [];
  const cands = scoped?.length ? scoped : new Set(any.map((x) => x.cls ?? x.scene)).size === 1 ? any : [];
  const seen = new Set<string>();
  for (const c of cands) {
    const key = c.cls ?? c.scene!;
    if (seen.has(key)) continue;
    seen.add(key);
    let target: string | undefined;
    if (c.cls) { const r = sym.resolveName(c.cls, undefined, file, s.d); if (r && !r.external && r.id !== src && isVC(ctx, r.id)) target = r.id; }
    else if (ctx.nodes.has(c.scene!)) target = c.scene; // a plain view controller scene (a popover, a tip): the scene node
    if (!target) continue;
    ctx.edge(src, "ios.ib.segue", target, scoped?.length ? 0.92 : 0.85, [ev(file, s, `performSegue(withIdentifier: "${id}")`, c.cls ?? "scene"), ev(c.file, undefined, `segue kind=${c.kind}`, id)],
      { basis: scoped?.length ? "fact" : "inference", attrs: { kind: c.kind, identifier: id, via: "performSegue", fn: sourceOf(ctx.facts, file, s.d) } });
  }
}

/** Objective-C push / present / show sites (read lexically, see objc/navigation.ts): an edge when the shown controller is plain from the method. */
function objcNavigation(ctx: Ctx) {
  const { sym, objcNav, ib } = ctx.facts;
  if (!objcNav?.length) return;
  const objcClass = new Map<string, string>();
  for (const t of sym.types) if (t.language === "objc" && t.declKind === "class" && !objcClass.has(t.name)) objcClass.set(t.name, t.id);
  const byStoryboardId = new Map<string, string>();
  for (const d of ib) for (const sc of d.scenes) if (sc.storyboardId && sc.customClass && !byStoryboardId.has(sc.storyboardId)) byStoryboardId.set(sc.storyboardId, sc.customClass);
  const TYPE = { push: "ios.uikit.push", present: "ios.uikit.present", "show-detail": "ios.uikit.show-detail", root: "ios.uikit.root" } as const;
  const PRES = { push: "push", present: "modal", "show-detail": "detail", root: undefined } as const;
  const kindAttrs = (s: (typeof objcNav)[number]): Record<string, string> => (s.kind === "root" ? { slot: s.overlay ? "overlay" : "root" } : { presentation: PRES[s.kind as keyof typeof PRES]! });
  let segues: ReturnType<typeof storyboardSegues> | undefined;
  for (const s of objcNav) {
    if (s.kind === "dismiss" || s.kind === "pop" || s.kind === "pop-to-root") continue; // back navigation: ios.navigation.back
    if (ctx.facts.testFiles.has(s.file)) continue; // a test harness, not the app (PG-124)
    // a category on a project class navigates for that class; one on an SDK class (`@implementation UIViewController
    // (Extras)`) has no project type, so the site's file is the source (as for Swift code outside any project type)
    const src = objcClass.get(s.owner) ?? (s.category && ctx.nodes.get(`file:${s.file}`) ? `file:${s.file}` : undefined);
    if (s.kind === "segue") {
      if (!src || !s.segueId) continue;
      segues ??= storyboardSegues(ctx);
      const scoped = segues.byClass.get(`${s.owner}#${s.segueId}`);
      const any = segues.byId.get(s.segueId) ?? [];
      const c = scoped?.[0] ?? (new Set(any.map((x) => x.cls ?? x.scene)).size === 1 ? any[0] : undefined);
      if (!c) continue;
      const r = c.cls ? sym.resolveName(c.cls, undefined, s.file, -1) : undefined;
      const target = c.cls ? (r && !r.external && r.id !== src && isVC(ctx, r.id) ? r.id : undefined) : c.scene && ctx.nodes.has(c.scene) ? c.scene : undefined;
      if (!target) continue;
      ctx.edge(src, "ios.ib.segue", target, scoped?.length ? 0.92 : 0.85, [ev(s.file, s.line, `performSegueWithIdentifier:@"${s.segueId}"`, c.cls ?? "scene"), ev(c.file, undefined, `segue kind=${c.kind}`, s.segueId)],
        { basis: scoped?.length ? "fact" : "inference", attrs: { kind: c.kind, identifier: s.segueId, via: "performSegue", language: "objc" } });
      continue;
    }
    if (!src || !s.target) continue;
    if (s.target.how === "metatype") {
      const ids = (s.target.pool ?? []).map((n) => objcClass.get(n)).filter((x): x is string => !!x && x !== src && isVC(ctx, x));
      for (const id of ids) ctx.edge(src, TYPE[s.kind], id, 0.6, [ev(s.file, s.line, `${s.selector}: (controller built from a Class value)`, sym.typeById.get(id)?.name)],
        { basis: "inference", attrs: { ...kindAttrs(s), language: "objc", via: "metatype" }, ...(ids.length > 1 ? { conditional: "one of several possible targets" } : {}) });
      continue;
    }
    const names = s.target.types ?? [s.target.type ?? (s.target.storyboardId ? byStoryboardId.get(s.target.storyboardId) : undefined)];
    for (const name of names) {
      if (!name || name === "UIViewController") continue; // the generic base names no destination
      const r = sym.resolveName(name, undefined, s.file, -1);
      const target = r ? (r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id) : undefined;
      // a new instance of its own class, shown directly or through a local: a recursive drill-down
      const recursive = target === src && (s.target.how === "construction" || !!s.target.built);
      if (!target || (target === src && !recursive)) continue;
      const alert = s.kind !== "root" && (name === "UIAlertController" || ctx.hasLabel(target, "ios.uikit.view-controller.alert"));
      if (!alert && !isVC(ctx, target) && !(r?.external && externalType(name)?.kind !== "protocol" && /ViewController$|Controller$/.test(name))) continue;
      const conf = s.target.how === "construction" ? 0.9 : s.target.how === "storyboard-id" ? 0.85 : s.target.how === "returned" || s.target.how === "ivar" ? 0.75 : 0.8;
      ctx.edge(src, alert ? "ios.uikit.present-dialog" : TYPE[s.kind], target, names.length > 1 ? conf * 0.85 : conf, [ev(s.file, s.line, `${s.selector}: (${s.target.how})`, name)],
        { basis: s.target.how === "construction" ? "fact" : "inference", attrs: { ...(alert ? { presentation: "alert" } : kindAttrs(s)), language: "objc", ...(recursive ? { recursive: "true" } : {}), ...(s.target.how === "returned" || s.target.how === "ivar" || names.length > 1 ? { via: "value-flow" } : {}) },
          ...(names.length > 1 ? { conditional: "one of several possible targets" } : {}) });
    }
  }
}

export const injection: Classifier<IosFacts> = {
  id: "ios.di.injection",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    for (const t of sym.types) {
      if (t.declKind === "protocol") continue;
      const storedTypes = new Set(t.members.filter((m) => m.kind === "var" && !m.decl.computed).map((m) => sym.propertyType(m)?.id).filter(Boolean) as string[]);
      for (const m of t.members) {
        if (m.kind === "init") {
          for (const p of m.decl.params ?? []) {
            if (!p.t || /^@escaping|->/.test(p.t)) continue;
            const r = sym.resolveTypeText(p.t, m.file, m.decl.i);
            if (!r || r.external || r.id === t.id || !storedTypes.has(r.id)) continue;
            const pt = sym.typeById.get(r.id)!;
            if (["struct", "enum"].includes(pt.declKind) && !/(Client|Service|Repository|Interactor|Provider|Store|Manager|Environment|Dependencies|Container)$/.test(pt.name)) continue; // plain values are data, not dependencies
            ctx.edge(t.id, "ios.init-injection", r.id, 0.85, [ev(m.file, m.decl.l, "initializer parameter stored by the type", `${p.n}: ${p.t}`)]);
          }
        } else if (m.kind === "var" && wrappersOf(m.decl).includes("Dependency")) {
          const a = m.decl.attrs?.find((x) => x.n === "Dependency")?.a ?? "";
          const typeName = /^\(?\s*([A-Z][\w.]*)\.self\s*\)?$/.exec(a)?.[1];
          let target: string | undefined;
          if (typeName) { const r = sym.resolveTypeText(typeName, m.file, m.decl.i); if (r && !r.external) target = r.id; }
          else {
            const key = /^\(?\s*\\\.(\w+)\s*\)?$/.exec(a)?.[1];
            const dv = key ? sym.members.find((x) => x.ownerQ === "DependencyValues" && x.name === key) : undefined;
            const r = dv ? sym.propertyType(dv) : undefined;
            if (r && !r.external) target = r.id;
          }
          if (target) ctx.edge(t.id, "ios.tca.dependency", target, 0.9, [ev(m.file, m.decl.l, "@Dependency", a)]);
        }
      }
    }
  },
};

export const tcaRules: Classifier<IosFacts> = {
  id: "ios.tca.rules",
  after: ["ios.rule.framework-attributes", "ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    for (const [file, f] of facts.files) for (const r of f.refs) {
      if (r.k !== "construct") continue;
      const owner = ownerTypeOf(facts, file, r.d);
      if (!owner || !ctx.hasLabel(owner.id, "ios.tca.reducer")) continue;
      const t = resolveConstruct(facts, file, r);
      if (t && t.id !== owner.id && ctx.hasLabel(t.id, "ios.tca.reducer")) ctx.edge(owner.id, "ios.tca.scope", t.id, 0.9, [ev(file, r, "child reducer construction", t.name)]);
    }
    for (const m of sym.members) {
      if (m.kind !== "var" || !m.owner || !isView(ctx, m.owner) || !m.decl.t) continue;
      const p = parseTypeText(m.decl.t);
      if (!p || (p.base !== "StoreOf" && p.base !== "Store") || !p.args[0]) continue;
      const rn = p.base === "StoreOf" ? p.args[0] : p.args[0].replace(/\.State$/, "");
      const r = sym.resolveTypeText(rn, m.file, m.decl.i);
      if (r && !r.external && ctx.hasLabel(r.id, "ios.tca.reducer")) ctx.edge(m.owner, "ios.tca.store-of", r.id, 0.95, [ev(m.file, m.decl.l, m.decl.t)]);
    }
  },
};

export const deeplinks: Classifier<IosFacts> = {
  id: "ios.deeplink.rules",
  after: ["ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const targetOf = (file: string) => facts.project.fileTargets.get(file)?.[0];
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if (s.callee !== ".onOpenURL" && s.callee !== ".onContinueUserActivity") continue;
      const tg = targetOf(file);
      if (tg) ctx.edge(siteSource(facts, file, s.d), "ios.swiftui.on-open-url", tg, 0.95, [ev(file, s, s.callee)]);
    }
    for (const m of facts.sym.members) {
      if (m.kind !== "func" || !m.owner) continue;
      if (!(ctx.hasLabel(m.owner, "ios.uikit.app-delegate") || ctx.hasLabel(m.owner, "ios.uikit.scene-delegate"))) continue;
      const sig = m.sig ?? "";
      if (!/^(application\(_:open:|application\(_:continue:|scene\(_:openURLContexts:|scene\(_:continue:)/.test(sig)) continue;
      const tg = targetOf(m.file);
      if (tg) ctx.edge(m.id, "ios.uikit.open-url-delegate", tg, 0.95, [ev(m.file, m.decl.l, sig)]);
    }
  },
};

export type { SFile };
