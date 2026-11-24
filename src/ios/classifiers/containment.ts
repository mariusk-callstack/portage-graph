// How UI types are shown and held (facets), and counter-evidence: what a type's containment or shape contradicts.
// Containment reads the same edges as the screen rules, so it shares their correlation group: a contradiction inside
// the group is decided by the margin, else the finding is disputed. Shape reads declarations only.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact, Finding } from "../../model/claims.js";
import type { IosFacts } from "../extract.js";
import type { SArg } from "../syntax/types.js";
import { ev } from "./structure.js";
import { argTarget, siteSource } from "./ui.js";
import { flowTargets, returnedTargets } from "./valueflow.js";

type Ctx = ClassifierContext<IosFacts>;
const obj = (f: Finding) => (f.fact as EdgeFact).object;
const subj = (f: Finding) => (f.fact as EdgeFact).subject;
const F = "ios.arch.shown";
const isVC = (ctx: Ctx, id: string) => ctx.hasLabel(id, "ios.uikit.view-controller");

const BY_EDGE: Record<string, string> = {
  "ios.uikit.push": "pushed", "ios.uikit.show-detail": "pushed", "ios.swiftui.navigation-link": "pushed", "ios.swiftui.navigation-destination": "pushed",
  "ios.uikit.present": "modal", "ios.swiftui.sheet": "modal", "ios.swiftui.full-screen-cover": "modal", "ios.swiftui.popover": "modal",
  "ios.uikit.root": "root", "ios.swiftui.scene-root": "root", "ios.swiftui.stack-root": "root", "ios.swiftui.tab": "tab",
  "ios.uikit.add-child": "embedded", "ios.ib.embed": "embedded",
};

export const containment: Classifier<IosFacts> = {
  id: "ios.arch.containment",
  after: ["ios.uikit.navigation", "ios.uikit.composition", "ios.swiftui.navigation", "ios.swiftui.composition", "ios.ib.storyboard", "ios.arch.flow", "ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const inTest = (id: string) => facts.testFiles.has(ctx.nodes.get(id)?.file ?? "");
    const mark = (id: string, facet: string, conf: number, what: string, f?: Finding) => {
      const t = sym.typeById.get(id);
      if (t && !facts.testFiles.has(t.file)) ctx.label(id, `${F}.${facet}`, conf, [ev(t.file, t.line, what)], f ? { derivedFrom: [f.key] } : {});
    };
    for (const [type, facet] of Object.entries(BY_EDGE)) for (const f of ctx.edges(type)) {
      if (inTest(subj(f))) continue;
      const kind = f.attrs?.overlay === "true" ? "overlay" : f.attrs?.slot === "page" ? "page" : f.attrs?.slot === "tab" ? "tab" : facet;
      mark(obj(f), kind, Math.min(0.95, f.confidence), type, f);
    }
    for (const f of ctx.edges("app.navigates-to")) if ((f.fact as EdgeFact).type === "app.navigates-to" && !inTest(subj(f))) mark(obj(f), "pushed", Math.min(0.8, f.confidence), "navigation through calls", f);
    // `container.addSubview(child.view)`: the child's view is placed inside another controller
    for (const [file, f] of facts.files) {
      if (facts.testFiles.has(file)) continue;
      for (const s of f.sites) {
        if (!/^\.(addSubview|insertSubview|addArrangedSubview|insertArrangedSubview)$/.test(s.callee) || !s.args[0]) continue;
        const m = /^(?:self\.)?([a-z_]\w*)[?!]?\.view[?!]?$/.exec(s.args[0].text.trim());
        if (!m) continue;
        const t = argTarget(ctx, file, s, { text: m[1]!, ident: m[1]! } as SArg, (id) => isVC(ctx, id));
        if (!t) for (const [id, c] of flowTargets(facts, file, s.d, { text: m[1]!, ident: m[1]! }, (x) => isVC(ctx, x), s.l)) if (id !== siteSource(facts, file, s.d)) mark(id, "embedded", Math.min(0.75, c), "its view is added to another view (value flow)");
        if (t && t.t.id !== siteSource(facts, file, s.d)) mark(t.t.id, "embedded", Math.min(0.85, t.conf), "its view is added to another view");
      }
    }
    // pages: what a page data source returns or keeps
    for (const t of sym.types) {
      const source = t.inherits.some((s) => /(^|\.)UIPageViewControllerDataSource$/.test(s.text)) || ctx.hasLabel(t.id, "ios.uikit.view-controller.page");
      if (!source) continue;
      for (const m of t.members) {
        const f = facts.files.get(m.file);
        if (!f) continue;
        const texts: string[] = [];
        if (m.kind === "var" && !m.decl.computed) { const el = /^\[\s*([\w.]+)\s*\]\??$/.exec((m.decl.t ?? "").trim())?.[1]; if (el) texts.push(el); }
        if (m.kind === "func" && (m.decl.params ?? []).some((p) => /^viewController(Before|After)$/.test(p.l ?? ""))) { for (const [id, c] of returnedTargets(facts, m, (x) => isVC(ctx, x))) if (id !== t.id) mark(id, "page", c, `page returned by ${t.name}`); }
        for (const x of texts) { const r = sym.resolveTypeText(x.replace(/[?!]$/, ""), m.file, m.decl.i); if (r && !r.external && r.id !== t.id && isVC(ctx, r.id)) mark(r.id, "page", 0.85, `page of ${t.name}`); }
      }
    }
    // a view hosted by a dedicated hosting controller is shown the way its host is (not by the code that builds a host)
    const hosts = ctx.edges("ios.swiftui.hosts-root-view").filter((f) => isVC(ctx, subj(f)) && ctx.claimsOf(f.key).some((c) => c.evidence.some((e) => e.construct === "UIHostingController generic argument")));
    for (const f of hosts) for (const k of ["pushed", "modal", "root", "tab", "page", "embedded", "overlay"]) if (ctx.hasLabel(subj(f), `${F}.${k}`)) mark(obj(f), k, 0.8, `shown as its host ${ctx.nodes.get(subj(f))?.name} is`, f);
  },
};

/** Denials. A screen must be shown; embedded, overlay and page controllers that are never shown contradict it. */
export const counterEvidence: Classifier<IosFacts> = {
  id: "ios.arch.counter-evidence",
  after: ["ios.arch.containment", "ios.arch.screens"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const has = (id: string, k: string) => ctx.hasLabel(id, `${F}.${k}`);
    const shown = (id: string) => ["pushed", "modal", "root", "tab"].some((k) => has(id, k));
    for (const t of sym.types) {
      if (!isVC(ctx, t.id) || shown(t.id)) continue;
      const deny = (conf: number, why: string) => ctx.label(t.id, "ios.arch.screen.view-controller", conf, [ev(t.file, t.line, why)], { polarity: "deny" });
      if (has(t.id, "embedded")) deny(0.8, "embedded in another controller and never pushed, presented or set as a root");
      else if (has(t.id, "overlay")) deny(0.75, "root of a raised window only");
      else if (has(t.id, "page")) deny(0.6, "page of a pager, never shown on its own: a flow step or a part of the pager's screen");
      else continue;
      for (const f of ctx.edges("ios.swiftui.hosts-root-view", { from: t.id })) {
        const v = obj(f), vt = sym.typeById.get(v);
        if (vt && !shown(v) && ctx.edges("ios.swiftui.hosts-root-view", { to: v }).every((h) => !shown(subj(h)))) ctx.label(v, "ios.arch.screen.hosted-view", 0.85, [ev(vt.file, vt.line, "hosted only by controllers that are never shown", t.name)], { polarity: "deny", derivedFrom: [f.key] });
      }
    }
  },
};

/** Roles a declaration's own shape contradicts. */
export const shapeCounter: Classifier<IosFacts> = {
  id: "ios.shape.counter-evidence",
  after: ["ios.arch.data", "ios.arch.services", "ios.naming.roles", "ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    for (const t of sym.types) {
      const deny = (label: string, conf: number, why: string) => { if (ctx.hasLabel(t.id, label)) ctx.label(t.id, label, conf, [ev(t.file, t.line, why)], { polarity: "deny" }); };
      if (/Builder$/.test(t.name) && t.members.some((m) => m.kind === "func" && /^(build|set|add)/.test(m.name))) for (const l of ["app.data.model", "app.data.model.dto"]) deny(l, 0.9, "a builder: it makes the data, it is not the data");
      const sdk = ctx.edges("lang.inherits", { from: t.id }).map((f) => ctx.nodes.get(obj(f))).find((n) => n?.kind === "external" && n.name !== "NSObject" && n.name !== "Operation");
      if (sdk) deny("app.service", 0.75, `subclass of the SDK class ${sdk.name}: framework plumbing`);
    }
  },
};
