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
      // a controller embedded somewhere is a component there, even when it is also shown as a screen elsewhere
      if (has("ios.uikit.view-controller")) return has("ios.arch.embedded-controller");
      if (has("ios.arch.screen")) return false;
      if (has("ios.swiftui.app")) return false;
      return true;
    }
    case "u.coordinator": return !has("ios.swiftui.view") && !has("ios.uikit.view-controller") && !has("ios.uikit.view");
    case "u.store.env": return !has("ios.arch.router");
    case "u.entry.app": return has("ios.swiftui.app") || has("swift.main-entry");
    case "u.entity": case "u.entry.lifecycle": case "u.entry.intent":
      return !inTests;
    case "u.vm.observable": return !inTests;
    default: return true;
  }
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
