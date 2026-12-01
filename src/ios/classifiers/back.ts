// L2 back navigation: where a screen can return the user. Unwind segues name their destination (the controller that
// declares the unwind action); dismiss / pop and SwiftUI's dismiss action return to whoever showed the screen, which is
// decided at run time: the targets are the screens the graph knows show it (conditional when there are several).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { Finding } from "../../model/claims.js";
import type { IosFacts } from "../extract.js";
import { relationshipDescendants } from "../../ontology/index.js";
import { localBinding, ownerTypeOf, sourceOf } from "./language.js";
import { ev } from "./structure.js";
import { caseBranches, siteSource } from "./ui.js";

type Ctx = ClassifierContext<IosFacts>;
type Back = "dismiss" | "pop" | "pop-to-root";

const STACK = new Set(["push", "segue", "link"]);
const MODAL = new Set(["modal", "sheet", "full-screen", "popover", "detail"]);

export const backNavigation: Classifier<IosFacts> = {
  id: "ios.navigation.back",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "ios.ib.storyboard", "ios.arch.flow", "swift.syntax.decls", "ios.rule.framework-supertypes", "ios.swiftui.composition"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const typeOf = (id: string): string | undefined => {
      const n = ctx.nodes.get(id);
      if (n?.kind === "type") return id;
      if (n?.kind === "function" || n?.kind === "property") { const m = sym.memberById.get(id); return m?.owner; }
      if (n?.kind === "resource") return ctx.edges("ios.ib.custom-class", { from: id }).map((f) => (f.fact as { object: string }).object).find((x) => sym.isProjectType(x));
      return undefined;
    };
    // screen → the types that show it, with how (push-like or modal-like)
    const shownBy = new Map<string, { src: string; style: "stack" | "modal" | "other"; f: Finding }[]>();
    for (const f of relationshipDescendants("app.navigates-to").flatMap((t) => ctx.edges(t))) {
      const { subject, object, type } = f.fact as { subject: string; object: string; type: string };
      if (type === "ios.uikit.root" || f.attrs?.recursive === "true") continue;
      const to = typeOf(object), from = typeOf(subject);
      // going back lands on a screen: a coordinator that showed A is not where the user returns to
      if (!to || !from || to === from || !(ctx.hasLabel(from, "ios.uikit.view-controller") || ctx.hasLabel(from, "ios.swiftui.view"))) continue;
      const p = String(f.attrs?.presentation ?? "");
      const kind = String(f.attrs?.kind ?? "");
      const style = STACK.has(p) && !(p === "segue" && /^(presentation|popoverPresentation|showDetail)$/.test(kind)) ? "stack" : MODAL.has(p) || (p === "segue" && kind) ? "modal" : "other";
      (shownBy.get(to) ?? shownBy.set(to, []).get(to)!).push({ src: from, style, f });
    }
    // a view shown only inside another view's body (a sheet's wrapper view switching over what to show) returns with
    // that view: up to two levels of body-child parents that are themselves shown
    // (or at the root of a navigation stack in that body)
    const parents = new Map<string, { p: string; f: Finding }[]>();
    for (const type of ["ios.swiftui.body-child", "ios.swiftui.stack-root"]) for (const f of ctx.edges(type)) {
      const { subject, object } = f.fact as { subject: string; object: string };
      (parents.get(object) ?? parents.set(object, []).get(object)!).push({ p: subject, f });
    }
    const presentersOf = (screen: string, depth = 0): { src: string; style: "stack" | "modal" | "other"; f: Finding }[] => {
      const own = shownBy.get(screen);
      if (own?.length || depth >= 2) return own ?? [];
      return (parents.get(screen) ?? []).flatMap(({ p, f }) => {
        const all = presentersOf(p, depth + 1);
        const sel = selecting(p, f, all);
        return sel.length ? sel : all;
      }).filter((x) => x.src !== screen);
    };
    // a dispatcher view (`struct Sheet: View { let sheetType: SheetType; var body: some View { switch sheetType {
    // case .choreForm: ChoreFormView() … } } }`) shows the view under the enum case its presenter chose: of the views
    // presenting the dispatcher, those that name that case (`sheet = .choreForm(chore: nil)`) and hold a value of
    // the enum are where the view returns
    const lines = new Map<string, string[]>();
    const textOf = (file: string) => { let l = lines.get(file); if (!l) { try { l = readFileSync(join(facts.root, file), "utf8").split("\n"); } catch { l = []; } lines.set(file, l); } return l; };
    const selecting = (dispatcher: string, child: Finding, presenters: { src: string; style: "stack" | "modal" | "other"; f: Finding }[]) => {
      const t = sym.typeById.get(dispatcher), v = sym.typeById.get((child.fact as { object: string }).object);
      if (!t || !v || presenters.length < 2) return [];
      // the enums the dispatcher switches over: nested in it, or the type of one of its properties
      const enums: { name: string; cases: Set<string> }[] = [];
      const addEnum = (e: (typeof sym.types)[number] | undefined) => { if (e?.declKind === "enum" && !enums.some((x) => x.name === e.name)) enums.push({ name: e.name, cases: new Set(e.members.filter((m) => m.kind === "case").map((m) => m.name)) }); };
      for (const x of sym.types) if (x.q.startsWith(`${t.q}.`) && !x.q.slice(t.q.length + 1).includes(".")) addEnum(x);
      for (const m of t.members) if (m.kind === "var") { const r = sym.propertyType(m); if (r && !r.external) addEnum(sym.typeById.get(r.id)); }
      if (!enums.length) return [];
      const e = ctx.claimsOf(child.key).flatMap((c) => c.evidence).find((x) => x.file === t.file || t.parts.some((p) => p.file === x.file));
      if (!e?.file || !e.line) return [];
      const names = [...caseBranches(facts, e.file, [{ t: v, line: e.line }]).keys()];
      const en = enums.find((x) => names.length && names.every((n) => x.cases.has(n)));
      if (!en) return [];
      const named = new RegExp(`(?<![\\w.])\\.(?:${names.join("|")})\\b`);
      return presenters.filter((x) => {
        const pt = sym.typeById.get(x.src);
        if (!pt || !pt.members.some((m) => m.kind === "var" && new RegExp(`\\b${en.name}\\b`).test(m.decl.t ?? ""))) return false;
        return pt.parts.some((p) => { const d = facts.files.get(p.file)?.decls[p.decl]; return !!d && textOf(p.file).slice(d.l - 1, d.el).some((l) => named.test(l.replace(/\/\/.*$/, ""))); });
      });
    };
    // more than a handful of possible return screens says nothing about where this one goes back to: no edge
    const MAX_DIRECT = 6, MAX_INHERITED = 3;
    const returnTo = (screen: string, how: Back) => {
      const inherited = !shownBy.get(screen)?.length;
      const all = presentersOf(screen);
      const want = how === "dismiss" ? "modal" : "stack";
      const pick = all.some((x) => x.style === want) ? all.filter((x) => x.style === want) : all;
      const out = new Map<string, Finding>();
      for (const x of pick) if (!out.has(x.src)) out.set(x.src, x.f);
      return out.size > (inherited ? MAX_INHERITED : MAX_DIRECT) ? new Map<string, Finding>() : out;
    };
    const emit = (type: string, src: string, screen: string, how: Back, evidence: ReturnType<typeof ev>[], fn?: string) => {
      const targets = returnTo(screen, how);
      for (const [t, f] of targets) {
        ctx.edge(src, type, t, targets.size > 1 ? 0.6 : 0.75, evidence, { basis: "inference", derivedFrom: [f.key], attrs: { how, via: "presenters", ...(fn ? { fn } : {}) }, ...(targets.size > 1 ? { conditional: "one of several possible targets" } : {}) });
      }
    };

    // 1. UIKit dismiss / pop (Swift)
    for (const [file, f] of facts.files) for (const s of f.sites) {
      let how: Back | undefined;
      const base = (s.base ?? "").replace(/[?!]/g, "");
      const ownBase = !base || /^(self|super)(\.(navigationController|presentingViewController|parent|navigationController\.presentingViewController))?$|^(navigationController|presentingViewController|parent)$/.test(base);
      if ((s.callee === ".dismiss" || s.callee === "dismiss") && s.args.some((a) => a.label === "animated") && ownBase) how = "dismiss";
      else if (s.callee === ".popViewController" && /navigationController$/.test(base)) how = "pop";
      else if (s.callee === ".popToRootViewController" && /navigationController$/.test(base)) how = "pop-to-root";
      if (!how) continue;
      const owner = ownerTypeOf(facts, file, s.d);
      if (!owner || !ctx.hasLabel(owner.id, "ios.uikit.view-controller")) continue;
      emit("ios.uikit.dismiss", siteSource(facts, file, s.d), owner.id, how, [ev(file, s, `${s.callee.replace(/^\./, "")}(animated:)`, owner.name)], sourceOf(facts, file, s.d));
    }
    // 2. UIKit dismiss / pop (Objective-C, read lexically)
    const objcClass = new Map<string, string>();
    for (const t of sym.types) if (t.language === "objc" && t.declKind === "class" && !objcClass.has(t.name)) objcClass.set(t.name, t.id);
    for (const s of facts.objcNav ?? []) {
      if (s.kind !== "dismiss" && s.kind !== "pop" && s.kind !== "pop-to-root") continue;
      const src = objcClass.get(s.owner);
      if (!src || !ctx.hasLabel(src, "ios.uikit.view-controller")) continue;
      emit("ios.uikit.dismiss", src, src, s.kind, [ev(s.file, s.line, `${s.selector}:`, s.owner)]);
    }
    // 3. SwiftUI: `@Environment(\.dismiss) var dismiss` called, or `presentationMode.wrappedValue.dismiss()`
    for (const t of sym.types) {
      if (!ctx.hasLabel(t.id, "ios.swiftui.view")) continue;
      const actions = new Set<string>(), modes = new Set<string>();
      for (const m of t.members) {
        if (m.kind !== "var") continue;
        const a = m.decl.attrs?.find((x) => x.n === "Environment" || x.n === "SwiftUI.Environment")?.a ?? "";
        if (/\\\.dismiss\b/.test(a)) actions.add(m.name);
        else if (/\\\.presentationMode\b/.test(a)) modes.add(m.name);
      }
      if (!actions.size && !modes.size) continue;
      const decls = new Set(t.members.map((m) => `${m.file}#${m.decl.i}`));
      const files = new Set(t.members.map((m) => m.file));
      let site: { file: string; l: number; c: number; d: number } | undefined;
      for (const file of files) {
        const f = facts.files.get(file)!;
        for (const s of f.sites) {
          if (!decls.has(`${file}#${s.d}`) && ownerTypeOf(facts, file, s.d)?.id !== t.id) continue;
          const base = (s.base ?? "").replace(/[?!]/g, "");
          const name = s.callee.replace(/^\./, "");
          const callsAction = actions.has(name) && (!s.base || s.base === "self") && !s.args.length && !localBinding(f, s.d, name, s.l);
          const callsMode = s.callee === ".dismiss" && [...modes].some((m) => base === `${m}.wrappedValue` || base === `self.${m}.wrappedValue`);
          if (callsAction || callsMode) { site = { file, l: s.l, c: s.c, d: s.d }; break; }
        }
        if (site) break;
        // `Button("Done", action: dismiss.callAsFunction)` / `action: dismiss`: the action passed as a value
        for (const r of f.refs) if ((r.k === "prop" || r.k === "expr") && actions.has(r.n) && !r.q && ownerTypeOf(facts, file, r.d)?.id === t.id && r.l !== t.members.find((m) => m.name === r.n)?.decl.l) { site = { file, l: r.l, c: r.c, d: r.d }; break; }
        if (site) break;
      }
      if (!site) continue;
      emit("ios.swiftui.dismiss", t.id, t.id, "dismiss", [ev(site.file, { l: site.l, c: site.c }, "dismiss environment action", t.name)], sourceOf(facts, site.file, site.d));
    }
    // 4. unwind segues: from the scene's class (performed from a control in the scene or by performSegue) to the
    // controllers declaring the unwind action
    const actionOwners = new Map<string, string[]>();
    for (const m of sym.members) {
      if (m.kind !== "func" || !m.owner) continue;
      const p0 = m.decl.params?.[0]?.t ?? "";
      if (!/UIStoryboardSegue/.test(p0) && !(m.decl.attrs ?? []).some((a) => a.n === "IBAction")) continue;
      (actionOwners.get(m.name) ?? actionOwners.set(m.name, []).get(m.name)!).push(m.owner);
    }
    // performSegue(withIdentifier:) sites by class and identifier (evidence from code)
    const codeSites = new Map<string, ReturnType<typeof ev>>();
    for (const [file, f] of facts.files) for (const s of f.sites) {
      if (s.callee !== ".performSegue" && s.callee !== "performSegue") continue;
      const lit = /^"([^"\\]+)"$/.exec(s.args.find((a) => a.label === "withIdentifier")?.text.trim() ?? "");
      const owner = ownerTypeOf(facts, file, s.d);
      if (lit && owner && !codeSites.has(`${owner.name}#${lit[1]}`)) codeSites.set(`${owner.name}#${lit[1]}`, ev(file, s, `performSegue(withIdentifier: "${lit[1]}")`));
    }
    for (const s of facts.objcNav ?? []) if (s.kind === "segue" && s.segueId && !codeSites.has(`${s.owner}#${s.segueId}`)) codeSites.set(`${s.owner}#${s.segueId}`, ev(s.file, s.line, `performSegueWithIdentifier:@"${s.segueId}"`));
    for (const d of facts.ib) {
      if (d.kind !== "storyboard") continue;
      for (const g of d.segues) {
        if (g.kind !== "unwind" || !g.unwindAction) continue;
        const from = d.scenes.find((x) => x.id === g.source)?.customClass;
        const r = from ? sym.resolveName(from, undefined, d.file, -1) : undefined;
        if (!r || r.external) continue;
        const name = g.unwindAction.replace(/:.*$/, "");
        const owners = [...new Set(actionOwners.get(name) ?? [])].filter((o) => o !== r.id && ctx.hasLabel(o, "ios.uikit.view-controller"));
        const code = g.identifier ? codeSites.get(`${from}#${g.identifier}`) : undefined;
        for (const o of owners) {
          ctx.edge(r.id, "ios.ib.unwind", o, owners.length > 1 ? 0.7 : 0.9, [...(code ? [code] : []), ev(d.file, undefined, `unwind segue${g.identifier ? ` "${g.identifier}"` : ""} → ${g.unwindAction}`, sym.typeById.get(o)?.name)],
            { basis: owners.length > 1 ? "inference" : "fact", attrs: { how: "unwind", action: g.unwindAction, ...(g.identifier ? { identifier: g.identifier } : {}) }, ...(owners.length > 1 ? { conditional: "one of several possible targets" } : {}) });
        }
      }
    }
  },
};
