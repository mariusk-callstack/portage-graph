// What the shared unification (src/unify) needs from iOS: the extra conditions of the iOS rules, and the unified
// reach labels that need the iOS symbol table.
import type { ClassifierContext } from "../classifiers/contract.js";
import type { EdgeFact } from "../model/claims.js";
import type { UnificationRule } from "../ontology/index.js";
import type { UnifyHooks } from "../platform/pack.js";
import type { IosFacts } from "./extract.js";
import { ev } from "./classifiers/structure.js";

type Ctx = ClassifierContext<IosFacts>;

/** The `condition` text of each iOS rule, as code. */
function condition(ctx: Ctx, rule: UnificationRule, node: string): boolean {
  const n = ctx.nodes.get(node);
  const t = n?.kind === "type" ? ctx.facts.sym.typeById.get(node) : undefined;
  const inTests = !!t && ctx.facts.testFiles.has(t.file);
  const has = (l: string) => ctx.hasLabel(node, l);
  const isNavigator = () => ["ios.arch.container.navigation-stack", "ios.arch.container.tabs", "ios.arch.container.split", "ios.arch.container.pager"].some(has);
  switch (rule.id) {
    case "u.screen.swiftui": case "u.screen.hosted": case "u.screen.wrapped": case "u.screen.uikit":
      return !inTests && !isNavigator() && !has("ios.uikit.view-controller.alert");
    case "u.component": {
      if (inTests || has("ios.swiftui.preview-provider") || isNavigator() || has("ios.uikit.view-controller.alert")) return false;
      if (has("ios.swiftui.app")) return false;
      // a screen is also a component when other UI composes it as part of its own content (D1: roles co-occur)
      if (has("ios.uikit.view-controller")) return has("ios.arch.embedded-controller") || (has("ios.arch.screen") && composedByOtherUI(ctx, node));
      if (has("ios.arch.screen")) return composedByOtherUI(ctx, node);
      return true;
    }
    case "u.coordinator": return !has("ios.swiftui.view") && !has("ios.uikit.view-controller") && !has("ios.uikit.view");
    case "u.store.env": return !has("ios.arch.router");
    case "u.entry.app": return has("ios.swiftui.app") || has("swift.main-entry");
    case "u.entity": case "u.entry.lifecycle": case "u.entry.intent":
      return !inTests;
    case "u.vm.observable": return !inTests;
    case "u.component.composed": return !inTests && !has("ios.swiftui.preview-provider");
    case "u.ui.builder.data-source": return !inTests && !!t && t.declKind !== "protocol" && !["ios.uikit.view-controller", "ios.uikit.view", "ios.swiftui.view"].some(has);
    case "u.ui.builder": {
      const m = ctx.facts.sym.memberById.get(node);
      if (!m || ctx.facts.testFiles.has(m.file)) return false;
      const o = m.owner;
      if (!o) return true;
      return !["ios.swiftui.view", "ios.swiftui.view-modifier", "ios.swiftui.toolbar-content", "ios.swiftui.style", "ios.swiftui.layout", "ios.swiftui.app", "ios.swiftui.scene", "ios.swiftui.preview-provider", "ios.uikit.view-controller", "ios.uikit.view", "ios.widgetkit.widget"].some((l) => ctx.hasLabel(o, l));
    }
    default: return true;
  }
}

/** Relationships by which one UI artifact includes another as part of its own content (not wrappers, which are the same screen). */
const COMPOSES = ["ios.swiftui.body-child", "ios.uikit.add-subview", "ios.uikit.add-child", "ios.uikit.registers-cell"];
const UI_KINDS = ["ios.swiftui.view", "ios.uikit.view", "ios.uikit.view-controller", "ios.texture.node"];

/**
 * Is `node` composed into another UI type's content? Not counted: composition from previews or tests (design-time),
 * from its own type, or from a parent that also navigates to or hosts it (there it is a destination, not a part).
 */
function composedByOtherUI(ctx: Ctx, node: string): boolean {
  const { sym } = ctx.facts;
  const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? id;
  for (const type of COMPOSES) for (const f of ctx.edges(type, { to: node })) {
    const src = (f.fact as EdgeFact).subject, owner = ownerOf(src);
    if (owner === node) continue;
    // the composer must be UI: a non-UI builder (an app environment's root view, a tab enum's content switch) hosts
    // screens, it does not compose them
    if (!UI_KINDS.some((l) => ctx.hasLabel(owner, l))) continue;
    if (["ios.swiftui.preview", "ios.swiftui.preview-provider"].some((l) => ctx.hasLabel(src, l) || ctx.hasLabel(owner, l))) continue;
    const t = sym.typeById.get(owner);
    if (t && ctx.facts.testFiles.has(t.file)) continue;
    // a thin wrapper (a view whose body is this view) shows the same screen; it does not compose a part of itself
    if (type === "ios.swiftui.body-child" && t?.bodyRoot && sym.typeById.get(node)?.name === t.bodyRoot) continue;
    const navigates = [...ctx.edges("app.navigates-to", { to: node }), ...ctx.edges("app.hosts", { to: node })].some((n) => ownerOf((n.fact as EdgeFact).subject) === owner);
    if (navigates) continue;
    return true;
  }
  return false;
}

/** Navigation destinations among project types, and the root views scenes and app delegates show. */
function reach(ctx: Ctx): void {
  const { sym } = ctx.facts;
  for (const f of ctx.edges("app.navigates-to")) {
    const o = (f.fact as EdgeFact).object;
    if (sym.isProjectType(o)) ctx.label(o, "app.navigation-destination", Math.min(0.95, f.confidence), [ev(undefined, undefined, "target of a navigation edge", (f.fact as EdgeFact).subject)], { derivedFrom: [f.key] });
  }
  for (const type of ["ios.swiftui.scene-root", "ios.uikit.root"]) for (const f of ctx.edges(type)) {
    const s = (f.fact as EdgeFact).subject, o = (f.fact as EdgeFact).object;
    const owner = sym.memberById.get(s)?.owner ?? s;
    if (type === "ios.uikit.root" && !(ctx.hasLabel(owner, "ios.uikit.app-delegate") || ctx.hasLabel(owner, "ios.uikit.scene-delegate"))) continue;
    if (sym.isProjectType(o)) ctx.label(o, "app.root-view", Math.min(0.95, f.confidence), [ev(undefined, undefined, `${type} of ${ctx.nodes.get(owner)?.name}`)], { derivedFrom: [f.key] });
  }
}

export const iosUnifyHooks: UnifyHooks<IosFacts> = { condition, reach };
