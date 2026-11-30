// L4 unification, shared by all platforms: platform findings → unified labels, by the rules in
// ontology/unification.ts. Every unified claim carries derivedFrom (the platform finding keys) and sourceSemantics (the
// platform concept), and its confidence never exceeds the platform finding's (nor the rule's ceiling). Platform labels
// stay on the node. A rule reads one platform's concepts; that platform's pack supplies the rule's extra condition.
import type { Classifier, ClassifierContext } from "../classifiers/contract.js";
import type { EdgeFact, Finding, LabelFact } from "../model/claims.js";
import { conceptAncestors, platformOfRule, UNIFICATION_RULES, type UnificationRule } from "../ontology/index.js";
import type { PlatformId } from "../ontology/types.js";
import type { PlatformPack } from "../platform/pack.js";
import { combineIndependent } from "../reconcile/reconcile.js";

/** The facts of every active pack, by platform. */
export type PackFacts = Map<PlatformId, unknown>;
const label = (f: Finding) => (f.fact as LabelFact).label;
const ev = (file: string | undefined, line: number | undefined, construct: string, note?: string) => ({ ...(file ? { file } : {}), ...(line ? { line } : {}), construct, ...(note ? { note } : {}) });

/** Rules in dependency order: screens and navigators before components (component needs their absence). */
const ORDER = (r: UnificationRule) => (r.target === "app.component" ? 2 : conceptAncestors(r.target).some((c) => c === "app.screen" || c === "app.navigator") ? 0 : 1);

/** The unification classifiers for a set of active packs; they run after every pack classifier. */
export function unifyClassifiers(packs: readonly PlatformPack[]): Classifier<PackFacts>[] {
  const after = packs.flatMap((p) => p.classifiers.map((c) => c.id));
  const forPack = <F>(ctx: ClassifierContext<PackFacts>, p: PlatformPack<F>) => ({ ...ctx, facts: ctx.facts.get(p.id) as F }) as ClassifierContext<F>;
  const active = new Map(packs.map((p) => [p.id, p]));

  const labels: Classifier<PackFacts> = {
    id: "unify.labels",
    after,
    run(ctx) {
      // several rules can project the same unified label (an XCTest case that is also declared in test code). Projections
      // whose platform findings rest on independent claim groups corroborate each other (combined as reconciliation
      // does); overlapping ones do not (the strongest counts).
      type Cand = { rule: UnificationRule; conf: number; from: Finding; supporting: Finding[]; groups: Set<string>; held: string[]; failed: string[] };
      const cands = new Map<string, { node: string; list: Cand[] }>();
      for (const rule of [...UNIFICATION_RULES].sort((a, b) => ORDER(a) - ORDER(b))) {
        const pack = active.get(platformOfRule(rule));
        if (!pack) continue;
        const pctx = forPack(ctx, pack);
        const done = new Set<string>();
        for (const from of rule.from) for (const node of ctx.nodesWithLabel(from)) {
          if (done.has(node)) continue;
          const supporting = ctx.labels(node).filter((f) => (rule.exact ? label(f) === from : conceptAncestors(label(f)).includes(from)));
          if (!supporting.length) continue;
          // the rule's condition, with the label queries it asked about this node: the claim's in- and out-list
          const own = (q: string) => q.slice(2, q.lastIndexOf("|")) === node;
          const cond = pack.unify?.condition ? ctx.queries(() => pack.unify!.condition!(pctx, rule, node)) : { value: true, held: [], failed: [] };
          if (!cond.value) continue;
          done.add(node);
          const top = supporting.sort((a, b) => b.confidence - a.confidence)[0]!;
          const groups = new Set(ctx.claimsOf(top.key).filter((c) => top.support.includes(c.id)).map((c) => c.group));
          const key = `${node}|${rule.target}`;
          (cands.get(key) ?? cands.set(key, { node, list: [] }).get(key)!).list.push({ rule, conf: Math.min(rule.ceiling, top.confidence), from: top, supporting, groups, held: cond.held.filter(own), failed: cond.failed.filter(own) });
        }
      }
      for (const { node, list } of cands.values()) {
        list.sort((a, b) => b.conf - a.conf);
        const used = new Set<string>(), ps: number[] = [];
        for (const c of list) if (![...c.groups].some((g) => used.has(g))) { ps.push(c.conf); c.groups.forEach((g) => used.add(g)); }
        const best = list[0]!, n = ctx.nodes.get(node);
        const conf = Math.min(Math.max(...list.map((c) => c.rule.ceiling)), combineIndependent(ps));
        const platforms = [...new Set(list.map((c) => platformOfRule(c.rule)))].join(",");
        // each candidate rule is its own justification: only the conditions they all share bind the claim
        const shared = (k: "held" | "failed") => list.slice(1).reduce((acc, c) => acc.filter((q) => c[k].includes(q)), list[0]![k]);
        ctx.label(node, best.rule.target, conf, list.map((c) => ev(n?.file, n?.line, `unified from ${label(c.from)}`, c.rule.id)), { derivedFrom: [...new Set(list.flatMap((c) => c.supporting.map((f) => f.key)))], requires: shared("held"), unless: shared("failed"), attrs: { sourceSemantics: label(best.from), platform: platforms, rule: list.map((c) => c.rule.id).join(",") } });
      }
    },
  };

  const reach: Classifier<PackFacts> = {
    id: "unify.reach",
    after: ["unify.labels", ...after],
    run(ctx) {
      for (const p of packs) p.unify?.reach?.(forPack(ctx, p));
      // platform-independent: whatever handles an opened URL or activity is a deep-link handler
      for (const f of ctx.edges("app.handles-deeplink")) {
        const s = (f.fact as EdgeFact).subject;
        if (ctx.nodes.get(s)?.kind === "type" || ctx.nodes.get(s)?.kind === "function") ctx.label(s, "app.deeplink-handler", 0.9, [ev(undefined, undefined, "handles opened URLs / user activities")], { derivedFrom: [f.key] });
      }
    },
  };
  return [labels, reach];
}
