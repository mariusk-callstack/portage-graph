// L2 back navigation: where a screen can return the user. Unwind segues name their destination (the controller that
// declares the unwind action); dismiss / pop and SwiftUI's dismiss action return to whoever showed the screen, which is
// decided at run time: the targets are the screens the graph knows show it (conditional when there are several).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { Finding } from "../../model/claims.js";
import { relationshipDescendants } from "../../ontology/index.js";
import { localBinding, ownerTypeOf, sourceOf } from "./language.js";
import { exprType } from "./wiring.js";
import type { IosFacts } from "../extract.js";
import { ev } from "./structure.js";
import { caseBranches, siteSource } from "./ui.js";

type Ctx = ClassifierContext<IosFacts>;
type Back = "dismiss" | "pop" | "pop-to-root";

const STACK = new Set(["push", "segue", "link"]);
const MODAL = new Set(["modal", "sheet", "full-screen", "popover", "detail"]);

export const backNavigation: Classifier<IosFacts> = {
  id: "ios.navigation.back",
  after: ["ios.uikit.navigation", "ios.swiftui.navigation", "ios.model.navigation", "ios.ib.storyboard", "ios.arch.flow", "swift.syntax.decls", "ios.rule.framework-supertypes", "ios.swiftui.composition", "ios.uikit.composition", "ios.arch.screens", "ios.arch.containers"],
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
    const isScreen = (id: string) => ctx.hasLabel(id, "ios.uikit.view-controller") || ctx.hasLabel(id, "ios.swiftui.view");
    // a project controller an expression names: a controller class, or a protocol exactly one controller class outside
    // the tests conforms to (`weak var webViewController: WebViewControllerProtocol?`)
    const controllerOf = (id: string | undefined): string | undefined => {
      if (!id || !sym.isProjectType(id)) return undefined;
      if (ctx.hasLabel(id, "ios.uikit.view-controller")) return id;
      if (sym.typeById.get(id)?.declKind !== "protocol") return undefined;
      const vcs = [...new Set(ctx.edges("lang.conforms", { to: id }).map((c) => (c.fact as { subject: string }).subject))]
        .filter((x) => ctx.hasLabel(x, "ios.uikit.view-controller") && !facts.testFiles.has(sym.typeById.get(x)?.file ?? ""));
      return vcs.length === 1 ? vcs[0] : undefined;
    };
    const objcRecv = new Map<string, string>(); // file:line → class name of the receiver of a present / push
    for (const s of facts.objcNav ?? []) if ((s.kind === "present" || s.kind === "push") && s.receiver && !s.receiver.container) objcRecv.set(`${s.file}:${s.line}`, s.receiver.type);
    const presentingReceiver = (f: Finding): string | undefined => {
      for (const e of ctx.claimsOf(f.key).flatMap((c) => c.evidence)) {
        if (!e.file || !e.line) continue;
        const oc = objcRecv.get(`${e.file}:${e.line}`);
        if (oc) return controllerOf(sym.types.find((t) => t.language === "objc" && t.declKind === "class" && t.name === oc)?.id);
        const s = facts.files.get(e.file)?.sites.find((x) => x.l === e.line && (e.col === undefined || x.c === e.col) && /^\.(present|push|show)/i.test(x.callee));
        const base = s?.base?.replace(/[?!]/g, "");
        if (!s || !base || /^(self|super)$/.test(base)) continue;
        const r = exprType(ctx, e.file, s.d, base, s.l);
        return controllerOf(r && !r.external ? r.id : undefined);
      }
      return undefined;
    };
    // more than a handful of possible return screens says nothing about where this one goes back to: no edge
    const MAX_DIRECT = 6, MAX_INHERITED = 3;
    // a part of a screen that shows another screen (a toolbar menu presenting a sheet) is not where the user returns: the
    // screens it is part of are, found up the composition (PG-116). A UI type with no screen above it keeps itself.
    const composers = new Map<string, string[]>();
    for (const t of ["ios.swiftui.body-child", "ios.uikit.add-subview", "ios.uikit.add-child", "ios.uikit.registers-cell"]) for (const f of ctx.edges(t)) {
      const { subject, object } = f.fact as { subject: string; object: string };
      const s = typeOf(subject);
      if (s && s !== object) (composers.get(object) ?? composers.set(object, []).get(object)!).push(s);
    }
    const isScreenType = (id: string) => ctx.hasLabel(id, "ios.arch.screen") || ["navigation-stack", "tabs", "split", "pager"].some((k) => ctx.hasLabel(id, `ios.arch.container.${k}`));
    const screensAbove = (id: string): string[] => {
      if (isScreenType(id)) return [id];
      const out = new Set<string>(), seen = new Set([id]);
      let level = [id];
      for (let d = 0; d < 4 && level.length; d++) {
        const next: string[] = [];
        for (const x of level) for (const p of composers.get(x) ?? []) {
          if (seen.has(p)) continue;
          seen.add(p);
          if (ctx.facts.testFiles.has(sym.typeById.get(p)?.file ?? "") || ctx.hasLabel(p, "ios.swiftui.preview-provider")) continue;
          if (isScreenType(p)) out.add(p); else next.push(p);
        }
        level = next;
      }
      return out.size ? [...out] : [id];
    };
    // screen → the types that show it, with how (push-like or modal-like)
    const shownBy = new Map<string, { src: string; style: "stack" | "modal" | "other"; f: Finding; through?: string }[]>();
    // type → what its code shows (project types and SDK controllers such as UIImagePickerController)
    const shows = new Map<string, Finding>();
    for (const f of relationshipDescendants("app.navigates-to").flatMap((t) => ctx.edges(t))) {
      const { subject, object, type } = f.fact as { subject: string; object: string; type: string };
      if (type === "ios.uikit.root" || f.attrs?.recursive === "true") continue;
      const to = typeOf(object);
      let from = typeOf(subject);
      // shown by code outside a screen (a handler, a coordinator) on a controller it holds
      // (`webViewController?.presentOverlayController(controller:)`): that controller is where the user returns
      if (from && to && !isScreen(from)) from = presentingReceiver(f) ?? from;
      const shown = to ?? (ctx.nodes.get(object)?.kind === "external" ? object : undefined);
      if (from && shown && !shows.has(`${from}|${shown}`)) shows.set(`${from}|${shown}`, f);
      // going back lands on a screen: a coordinator that showed A is not where the user returns to
      if (!to || !from || to === from || !(ctx.hasLabel(from, "ios.uikit.view-controller") || ctx.hasLabel(from, "ios.swiftui.view"))) continue;
      const p = String(f.attrs?.presentation ?? "");
      const kind = String(f.attrs?.kind ?? "");
      const style = STACK.has(p) && !(p === "segue" && /^(presentation|popoverPresentation|showDetail)$/.test(kind)) ? "stack" : MODAL.has(p) || (p === "segue" && kind) ? "modal" : "other";
      // a component in more screens than a handful (a row in every list) says nothing about where its sheet returns: it
      // contributes no return screen, and the screens that show this one directly still do
      const above = screensAbove(from).filter((s) => s !== to);
      if (above[0] !== from && above.length > MAX_DIRECT) continue;
      for (const s of above) (shownBy.get(to) ?? shownBy.set(to, []).get(to)!).push({ src: s, style, f, ...(s !== from ? { through: from } : {}) });
    }
    // a view shown only inside another view's body (a sheet's wrapper view switching over what to show) returns with
    // that view: up to two levels of body-child parents that are themselves shown
    // (or at the root of a navigation stack in that body)
    const parents = new Map<string, { p: string; f: Finding }[]>();
    for (const type of ["ios.swiftui.body-child", "ios.swiftui.stack-root"]) for (const f of ctx.edges(type)) {
      const { subject, object } = f.fact as { subject: string; object: string };
      (parents.get(object) ?? parents.set(object, []).get(object)!).push({ p: subject, f });
    }
    const presentersOf = (screen: string, depth = 0): { src: string; style: "stack" | "modal" | "other"; f: Finding; through?: string }[] => {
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
    const selecting = (dispatcher: string, child: Finding, presenters: { src: string; style: "stack" | "modal" | "other"; f: Finding; through?: string }[]) => {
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
        const pt = sym.typeById.get(x.through ?? x.src);
        if (!pt || !pt.members.some((m) => m.kind === "var" && new RegExp(`\\b${en.name}\\b`).test(m.decl.t ?? ""))) return false;
        return pt.parts.some((p) => { const d = facts.files.get(p.file)?.decls[p.decl]; return !!d && textOf(p.file).slice(d.l - 1, d.el).some((l) => named.test(l.replace(/\/\/.*$/, ""))); });
      });
    };
    const returnTo = (screen: string, how: Back) => {
      const inherited = !shownBy.get(screen)?.length;
      const all = presentersOf(screen);
      const want = how === "dismiss" ? "modal" : "stack";
      const pick = all.some((x) => x.style === want) ? all.filter((x) => x.style === want) : all;
      const out = new Map<string, { f: Finding; through?: string }>();
      for (const x of pick) if (!out.has(x.src)) out.set(x.src, { f: x.f, ...(x.through ? { through: x.through } : {}) });
      // the cap counts presenters: a component standing for the few screens it is part of counts once
      const presenters = new Set([...out.values()].map((x, i) => x.through ?? [...out.keys()][i]));
      return presenters.size > (inherited ? MAX_INHERITED : MAX_DIRECT) ? new Map<string, { f: Finding; through?: string }>() : out;
    };
    const emit = (type: string, src: string, screen: string, how: Back, evidence: ReturnType<typeof ev>[], fn?: string, extra: Record<string, string> = {}) => {
      const targets = returnTo(screen, how);
      for (const [t, { f, through }] of targets) {
        ctx.edge(src, type, t, targets.size > 1 ? 0.6 : 0.75, evidence, { basis: "inference", derivedFrom: [f.key], attrs: { how, via: "presenters", ...extra, ...(fn ? { fn } : {}), ...(through ? { through } : {}) }, ...(targets.size > 1 ? { conditional: "one of several possible targets" } : {}) });
      }
    };
    /** Back navigation on a receiver other than self: `x.dismiss(animated:)`, `x.navigationController?.popViewController`. */
    const typedBack = (callee: string, base: string, animated: boolean): { how: Back; head: string; container: string } | undefined => {
      const m = /(?:^|\.)(navigationController\.presentingViewController|navigationController|presentingViewController|parent)$/.exec(base);
      const container = m?.[1] ?? "", head = m ? base.slice(0, m.index) : base;
      if (!head || /^(self|super)$/.test(head)) return undefined;
      if ((callee === ".dismiss" || callee === "dismiss") && animated) return { how: "dismiss", head, container };
      if (callee === ".popViewController" && container === "navigationController") return { how: "pop", head, container };
      if (callee === ".popToRootViewController" && container === "navigationController") return { how: "pop-to-root", head, container };
      return undefined;
    };
    // the controller `recv` is dismissed or popped by code in `owner`: one the owner (a screen) showed itself returns the
    // user to the owner; another project controller returns to the screens that show it
    const backOn = (src: string, owner: string, recv: string, how: Back, container: string, evidence: ReturnType<typeof ev>[], fn?: string) => {
      if (recv === owner) return;
      const showed = how === "dismiss" && !container && isScreen(owner) ? shows.get(`${owner}|${recv}`) : undefined;
      if (showed) {
        // from the function that dismisses (the type itself would be a self-loop)
        const from = src !== owner ? src : fn && fn !== owner && ctx.nodes.get(fn)?.kind === "function" ? fn : undefined;
        if (from) ctx.edge(from, "ios.uikit.dismiss", owner, 0.75, evidence, { basis: "inference", derivedFrom: [showed.key], attrs: { how, via: "presented", dismissed: recv, ...(fn ? { fn } : {}) } });
        return;
      }
      // a screen dismissing a controller handed to it (a delegate callback) most likely presented it itself; unless the graph
      // knows it did, that is no edge. A coordinator or router acts for the screens that show the controller.
      if (!isScreen(owner) && sym.isProjectType(recv) && ctx.hasLabel(recv, "ios.uikit.view-controller")) emit("ios.uikit.dismiss", src, recv, how, evidence, fn, { dismissed: recv });
    };

    // 1. UIKit dismiss / pop (Swift)
    for (const [file, f] of facts.files) for (const s of f.sites) {
      let how: Back | undefined;
      const base = (s.base ?? "").replace(/[?!]/g, "");
      const ownBase = !base || /^(self|super)(\.(navigationController|presentingViewController|parent|navigationController\.presentingViewController))?$|^(navigationController|presentingViewController|parent)$/.test(base);
      if ((s.callee === ".dismiss" || s.callee === "dismiss") && s.args.some((a) => a.label === "animated") && ownBase) how = "dismiss";
      else if (s.callee === ".popViewController" && /navigationController$/.test(base)) how = "pop";
      else if (s.callee === ".popToRootViewController" && /navigationController$/.test(base)) how = "pop-to-root";
      const owner = ownerTypeOf(facts, file, s.d);
      if (!owner) continue;
      const evidence = [ev(file, s, `${s.callee.replace(/^\./, "")}(animated:)`, owner.name)];
      if (how && ctx.hasLabel(owner.id, "ios.uikit.view-controller")) {
        emit("ios.uikit.dismiss", siteSource(facts, file, s.d), owner.id, how, evidence, sourceOf(facts, file, s.d));
        continue;
      }
      // a controller the code holds or was handed (`picker.dismiss(animated:)`, `router.source.navigationController?
      // .popViewController(animated:)`): typed by the syntax
      const typed = typedBack(s.callee, base, s.args.some((a) => a.label === "animated"));
      if (!typed) continue;
      const r = exprType(ctx, file, s.d, typed.head, s.l);
      if (r) backOn(siteSource(facts, file, s.d), owner.id, r.id, typed.how, typed.container, evidence, sourceOf(facts, file, s.d));
    }
    // 2. UIKit dismiss / pop (Objective-C, read lexically)
    const objcClass = new Map<string, string>();
    for (const t of sym.types) if (t.language === "objc" && t.declKind === "class" && !objcClass.has(t.name)) objcClass.set(t.name, t.id);
    for (const s of facts.objcNav ?? []) {
      if (s.kind !== "dismiss" && s.kind !== "pop" && s.kind !== "pop-to-root") continue;
      const src = objcClass.get(s.owner);
      if (!src) continue;
      if (s.receiver) {
        // `[picker dismissViewControllerAnimated:…]`, `[controller.navigationController popViewControllerAnimated:…]`
        const c = s.receiver.container ?? "";
        if (s.kind !== "dismiss" && c !== "navigationController") continue;
        const recv = objcClass.get(s.receiver.type) ?? (/^(UIViewController|id|NSObject)$/.test(s.receiver.type) ? undefined : sym.externalId(s.receiver.type));
        // the method it is in (from the index), the source when the target is the class itself
        const method = sym.objcMembers.find((m) => m.kind === "func" && m.owner === src && m.file === s.file && m.line <= s.line && s.line <= m.endLine)?.id;
        if (recv) backOn(src, src, recv, s.kind, c, [ev(s.file, s.line, `[${s.receiver.name}${c ? `.${c}` : ""} ${s.selector}:]`, s.owner)], method);
        continue;
      }
      if (!ctx.hasLabel(src, "ios.uikit.view-controller")) continue;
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
