// L4 unification: platform findings → unified labels, by the rules in ontology/unification.ts. Every unified claim
// carries derivedFrom (the platform finding keys) and sourceSemantics (the platform concept), and its confidence never
// exceeds the platform finding's (nor the rule's ceiling). Platform labels stay on the node.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact, Finding, LabelFact } from "../../model/claims.js";
import { ids } from "../../model/nodes.js";
import { combineIndependent } from "../../reconcile/reconcile.js";
import { conceptAncestors, UNIFICATION_RULES, type UnificationRule } from "../../ontology/index.js";
import type { IosFacts } from "../extract.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;
const label = (f: Finding) => (f.fact as LabelFact).label;

/** Extra conditions per rule (the `condition` text in the table, as code). */
function conditionHolds(ctx: Ctx, rule: UnificationRule, node: string): boolean {
  const n = ctx.nodes.get(node);
  const t = n?.kind === "type" ? ctx.facts.sym.typeById.get(node) : undefined;
  const inTests = !!t && ctx.facts.testFiles.has(t.file);
  const has = (l: string) => ctx.hasLabel(node, l);
  const isNavigator = () => ["ios.arch.container.navigation-stack", "ios.arch.container.tabs", "ios.arch.container.split", "ios.arch.container.pager"].some(has);
  switch (rule.id) {
    case "u.screen.swiftui": case "u.screen.hosted": case "u.screen.wrapped": case "u.screen.uikit":
      return !inTests && !isNavigator() && !has("ios.uikit.view-controller.alert");
    case "u.component": {
      if (inTests || has("ios.swiftui.preview-provider") || has("ios.arch.screen") || isNavigator() || has("ios.uikit.view-controller.alert")) return false;
      if (has("ios.uikit.view-controller")) return has("ios.arch.embedded-controller");
      if (has("ios.swiftui.app")) return false;
      return true;
    }
    case "u.coordinator": return !has("ios.swiftui.view") && !has("ios.uikit.view-controller") && !has("ios.uikit.view");
    case "u.store.env": return !has("ios.arch.router");
    case "u.entry.app": return has("ios.swiftui.app") ? has("swift.main-entry") || true : has("swift.main-entry") && (has("ios.uikit.app-delegate") || !has("ios.swiftui.app"));
    case "u.entity": case "u.error": case "u.entry.lifecycle": case "u.entry.intent":
      return !inTests && !(rule.id === "u.error" && (has("ios.swiftui.view") || has("ios.uikit.view-controller") || has("ios.arch.service")));
    case "u.vm.observable": return !inTests;
    default: return true;
  }
}

/** Rules in dependency order: screens and navigators before components (component needs their absence). */
const ORDER = (r: UnificationRule) => (r.id === "u.component" ? 2 : r.id.startsWith("u.screen") || r.id.startsWith("u.nav") ? 0 : 1);

export const unifyLabels: Classifier<IosFacts> = {
  id: "unify.labels",
  after: ["ios.arch.screens", "ios.arch.containers", "ios.arch.state-holders", "ios.arch.coordinators", "ios.arch.data", "ios.arch.services", "ios.arch.di", "ios.arch.tests", "ios.naming.roles", "ios.rule.framework-supertypes", "ios.rule.framework-attributes", "swift.rule.conformance", "ios.fs.test-paths", "ios.manifest.plist"],
  run(ctx: Ctx) {
    // several rules can project the same unified label (an XCTest case that is also declared in test code). Projections
    // whose platform findings rest on independent claim groups corroborate each other (combined as reconciliation
    // does); overlapping ones do not (the strongest counts).
    type Cand = { rule: UnificationRule; conf: number; from: Finding; supporting: Finding[]; groups: Set<string> };
    const cands = new Map<string, { node: string; list: Cand[] }>();
    for (const rule of [...UNIFICATION_RULES].sort((a, b) => ORDER(a) - ORDER(b))) {
      const done = new Set<string>();
      for (const from of rule.from) for (const node of ctx.nodesWithLabel(from)) {
        if (done.has(node)) continue;
        const supporting = ctx.labels(node).filter((f) => (rule.exact ? label(f) === from : conceptAncestors(label(f)).includes(from)));
        if (!supporting.length || !conditionHolds(ctx, rule, node)) continue;
        done.add(node);
        const top = supporting.sort((a, b) => b.confidence - a.confidence)[0]!;
        const groups = new Set(ctx.claimsOf(top.key).filter((c) => top.support.includes(c.id)).map((c) => c.group));
        const key = `${node}|${rule.target}`;
        (cands.get(key) ?? cands.set(key, { node, list: [] }).get(key)!).list.push({ rule, conf: Math.min(rule.ceiling, top.confidence), from: top, supporting, groups });
      }
    }
    for (const { node, list } of cands.values()) {
      list.sort((a, b) => b.conf - a.conf);
      const used = new Set<string>(), ps: number[] = [];
      for (const c of list) if (![...c.groups].some((g) => used.has(g))) { ps.push(c.conf); c.groups.forEach((g) => used.add(g)); }
      const best = list[0]!, n = ctx.nodes.get(node);
      const conf = Math.min(Math.max(...list.map((c) => c.rule.ceiling)), combineIndependent(ps));
      ctx.label(node, best.rule.target, conf, list.map((c) => ev(n?.file, n?.line, `unified from ${label(c.from)}`, c.rule.id)), { derivedFrom: [...new Set(list.flatMap((c) => c.supporting.map((f) => f.key)))], attrs: { sourceSemantics: label(best.from), platform: "ios", rule: list.map((c) => c.rule.id).join(",") } });
    }
  },
};

export const unifyReach: Classifier<IosFacts> = {
  id: "unify.reach",
  after: ["unify.labels", "ios.arch.flow", "ios.arch.dependencies"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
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
    for (const f of ctx.edges("app.handles-deeplink")) {
      const s = (f.fact as EdgeFact).subject;
      if (ctx.nodes.get(s)?.kind === "type" || ctx.nodes.get(s)?.kind === "function") ctx.label(s, "app.deeplink-handler", 0.9, [ev(undefined, undefined, "handles opened URLs / user activities")], { derivedFrom: [f.key] });
    }
    // incoming dependencies per project type (members roll up)
    const ownerOf = (id: string) => sym.memberById.get(id)?.owner ?? (sym.isProjectType(id) ? id : id);
    const incoming = new Map<string, Set<string>>();
    for (const f of ctx.edges("app.depends-on")) {
      const fact = f.fact as EdgeFact;
      if (fact.type.startsWith("build.")) continue;
      const o = ownerOf(fact.object), s = ownerOf(fact.subject);
      if (o === s || !sym.isProjectType(o)) continue;
      (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add(s);
    }
    for (const f of ctx.edges("ios.ib.custom-class")) { const o = (f.fact as EdgeFact).object; (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add((f.fact as EdgeFact).subject); }
    for (const f of ctx.edges("build.principal-class")) { const o = (f.fact as EdgeFact).object; (incoming.get(o) ?? incoming.set(o, new Set()).get(o)!).add((f.fact as EdgeFact).subject); }
    const isTestNode = (id: string) => { const n = ctx.nodes.get(id); return !!n?.file && facts.testFiles.has(n.file); };
    const frameworkEntry = (id: string) => ["app.entry", "ios.swiftui.app", "ios.uikit.app-delegate", "ios.uikit.scene-delegate", "ios.extension.principal", "ios.widgetkit.widget-bundle", "ios.widgetkit.widget", "ios.appintents.intent", "ios.appintents.entity", "ios.appintents.shortcuts-provider", "swift.objc-exposed", "ios.swiftui.preview-provider", "ios.xctest.case", "ios.swift-testing.suite", "ios.coredata.managed-object", "ios.swiftui.environment-key", "ios.swiftui.preference-key"].some((l) => ctx.hasLabel(id, l));
    for (const t of sym.types) {
      if (facts.testFiles.has(t.file) || t.declKind === "protocol" || t.declKind === "typealias" || t.parent) continue;
      const inc = [...(incoming.get(t.id) ?? [])];
      if (inc.length && inc.every(isTestNode)) ctx.label(t.id, "app.test-only", 0.8, [ev(t.file, t.line, "referenced only from test code", `${inc.length} referrer(s)`)]);
      else if (!inc.length && !frameworkEntry(t.id) && !facts.generatedFiles.has(t.file)) {
        // members used by others count (static API, extensions called through the type)
        ctx.label(t.id, "app.unreachable", facts.index && sym.indexedFiles.has(t.file) ? 0.7 : 0.5, [ev(t.file, t.line, "no incoming reference from workspace code, IB or the manifest; no framework entry")]);
      }
    }
    void ids;
  },
};
