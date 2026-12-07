// L1 conformance labels and L2 framework labels from the transitive supertype closure, plus attribute-based labels
// and Interface Builder.
import { basename } from "node:path";
import { edgeQuery, type Classifier, type ClassifierContext } from "../../classifiers/contract.js";
import type { EdgeFact } from "../../model/claims.js";
import { ids } from "../../model/nodes.js";
import { concept } from "../../ontology/index.js";
import { ensureExternal, type IosFacts } from "../extract.js";
import { APPLE_MODULES, externalType, knownExternal } from "../frameworks.js";
import { macOnlyFile } from "../project/project.js";
import { attrNames, wrappersOf } from "./language.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;

interface Reached { name: string; confidence: number; path: string[]; via: string; module?: string; /** the supertype edges of the path, as edge queries */ edges: string[] }

/**
 * External framework types a project type reaches through trusted supertype edges (and the table's own hierarchy).
 * `without` leaves out supertype edges (as `E|lang.specializes|from|to` queries): used to find the edges a label needs.
 */
export function closure(ctx: Ctx, typeId: string, without?: ReadonlySet<string>): Reached[] {
  const out = new Map<string, Reached>();
  const seen = new Set<string>();
  const queue: { id: string; conf: number; path: string[]; via: string; edges: string[] }[] = [{ id: typeId, conf: 1, path: [], via: "", edges: [] }];
  while (queue.length) {
    const cur = queue.shift()!;
    if (seen.has(cur.id) || cur.path.length > 12) continue;
    seen.add(cur.id);
    for (const f of ctx.edges("lang.specializes", { from: cur.id })) {
      const obj = (f.fact as EdgeFact).object;
      const n = ctx.nodes.get(obj);
      if (!n) continue;
      const q = edgeQuery("lang.specializes", cur.id, obj);
      if (without?.has(q)) continue;
      const conf = Math.min(cur.conf, f.confidence);
      const via = cur.via || (f.decidedBy ?? "");
      const edges = [...cur.edges, q];
      if (n.kind === "external") {
        const visitExt = (name: string, c: number, path: string[], depth: number, module?: string) => {
          if (depth > 6) return;
          const prev = out.get(name);
          if (!prev || prev.confidence < c) out.set(name, { name, confidence: c, path, via, edges, ...(module && module !== "_" ? { module } : {}) });
          for (const s of knownExternal(name)?.supers ?? []) visitExt(s, c, [...path, s], depth + 1);
        };
        visitExt(n.name, conf, [...cur.path, n.name], 0, n.module);
      } else queue.push({ id: obj, conf, path: [...cur.path, n.name], via, edges });
    }
  }
  return [...out.values()];
}

/**
 * The supertype edges a label from the closure cannot do without (on every path to an external type that gives it):
 * the label's truth-maintenance preconditions. An edge on the best path is necessary when, without it, no path reaches a
 * type giving the label any more; edges with an alternative route are not conditions.
 */
function necessaryEdges(ctx: Ctx, typeId: string, best: Reached, gives: (r: Reached) => boolean): string[] {
  return best.edges.filter((q) => !closure(ctx, typeId, new Set([q])).some(gives));
}

function labelByClosure(ctx: Ctx, layer: "L1.language" | "L2.framework") {
  const { sym, files } = ctx.facts;
  for (const t of [...sym.types, ...sym.generatedTypes]) {
    if (t.declKind === "protocol" && layer === "L2.framework") continue; // a protocol refining View is not itself a view
    const imports = new Set((files.get(t.file)?.imports ?? []).map((i) => i.m.split(".")[0]!));
    const reached = closure(ctx, t.id);
    const macOnly = macOnlyFile(ctx.facts.project, t.file);
    const best = new Map<string, Reached>();
    for (const r of reached) {
      // the import check disambiguates a name where it is written; reached through a project supertype, that supertype's
      // own file already resolved it (a JobRecord subclass need not import GRDB to be a GRDB record)
      const direct = r.path.length <= 1;
      const ext = externalType(r.name, direct && imports.size ? imports : undefined);
      for (const c of ext?.concepts ?? []) {
        if (concept(c)?.layer !== layer) continue;
        // a type only macOS targets compile is AppKit code: a UIKit name it reaches is a shared macro's iOS branch
        if (c.startsWith("ios.uikit.") && macOnly) continue;
        if (layer === "L1.language" && t.declKind === "protocol") continue;
        // Swift language facts are about Swift declarations: an Objective-C class inheriting NSObject is not "a Swift
        // declaration exposed to Objective-C" (precision audit: 4 of 5 new swift.objc-exposed labels were @interfaces)
        if (c.startsWith("swift.") && t.language && t.language !== "swift") continue;
        const prev = best.get(c);
        if (!prev || prev.confidence < r.confidence) best.set(c, r);
      }
    }
    // SwiftData's @Model synthesises an Observable conformance: the type is a persistence model, not an @Observable state object
    if (best.has("ios.observation.observable") && t.attrs.some((a) => a.n === "Model" || a.n === "SwiftData.Model")) best.delete("ios.observation.observable");
    // narrow reading: a View written in SwiftUI, not a UIKit wrapper
    const view = best.get("ios.swiftui.view") ?? [...best].find(([c]) => c === "ios.swiftui.shape")?.[1];
    if (layer === "L2.framework" && best.has("ios.swiftui.view") && ![...best.keys()].some((c) => c.startsWith("ios.swiftui.representable"))) best.set("ios.swiftui.native-view", view!);
    const gives = (c: string) => (r: Reached) => (externalType(r.name, r.path.length <= 1 && imports.size ? imports : undefined)?.concepts ?? []).includes(c) || (c === "ios.swiftui.native-view" && (externalType(r.name)?.concepts ?? []).includes("ios.swiftui.view"));
    for (const [c, r] of best) ctx.label(t.id, c, Math.min(0.99, r.confidence), [ev(t.file, t.line, "supertype closure", [t.name, ...r.path].join(" → "))], { attrs: { via: r.via }, requires: necessaryEdges(ctx, t.id, r, gives(c)), unless: [] });
    if (layer === "L2.framework") for (const d of thirdPartyDelegates(ctx, t.id, reached)) {
      ctx.label(t.id, "ios.thirdparty.delegate", Math.min(0.9, d.r.confidence), [ev(t.file, t.line, "supertype closure", `${[t.name, ...d.r.path].join(" → ")} (${d.why})`)], { attrs: { via: d.r.via, protocol: d.r.name } });
    }
  }
}

/**
 * External *Delegate protocols a type reaches that belong to a third-party SDK: not an Apple type by the framework table,
 * not in an Apple module (when the index names the module), and the type's files import a module that is neither Apple's
 * nor the project's. External already means "no project source declares it", so local packages never count.
 */
function thirdPartyDelegates(ctx: Ctx, typeId: string, reached = closure(ctx, typeId)): { r: Reached; why: string }[] {
  const cands = reached.filter((r) => /Delegate$/.test(r.name) && !externalType(r.name) && !(r.module && APPLE_MODULES.has(r.module)));
  if (!cands.length) return [];
  const { sym, files } = ctx.facts;
  const t = sym.types.find((x) => x.id === typeId) ?? sym.generatedTypes.find((x) => x.id === typeId);
  if (!t) return [];
  const typeFiles = new Set([t.file, ...t.members.map((m) => m.file)]);
  const sdks = new Set<string>();
  for (const f of typeFiles) for (const i of files.get(f)?.imports ?? []) {
    const m = i.m.split(".")[0]!;
    if (!APPLE_MODULES.has(m) && !sym.projectModules.has(m) && !m.startsWith("_")) sdks.add(m);
  }
  return cands.filter((r) => sdks.size || r.module).map((r) => ({ r, why: r.module ? `module ${r.module}` : `imports ${[...sdks].slice(0, 3).join(", ")}` }));
}

export const conformanceRule: Classifier<IosFacts> = { id: "swift.rule.conformance", after: ["swift.index.relations", "swift.syntax.supertypes", "objc.text.decls", "objc.index.references", "swift.macro.expansion"], run: (ctx) => labelByClosure(ctx, "L1.language") };
export const frameworkSupertypes: Classifier<IosFacts> = { id: "ios.rule.framework-supertypes", after: ["swift.index.relations", "swift.syntax.supertypes", "objc.text.decls", "objc.index.references", "swift.macro.expansion"], run: (ctx) => labelByClosure(ctx, "L2.framework") };

const WRAPPER_LABEL: Record<string, string> = {
  State: "ios.swiftui.state", StateObject: "ios.swiftui.state-object", ObservedObject: "ios.swiftui.observed-object", EnvironmentObject: "ios.swiftui.environment-object",
  Environment: "ios.swiftui.environment", Binding: "ios.swiftui.binding", Bindable: "ios.swiftui.bindable", AppStorage: "ios.swiftui.app-storage",
  SceneStorage: "ios.swiftui.scene-storage", FocusState: "ios.swiftui.focus-state", Namespace: "ios.swiftui.namespace", Query: "ios.swiftdata.query",
  Published: "ios.combine.published",
};

export const frameworkAttributes: Classifier<IosFacts> = {
  id: "ios.rule.framework-attributes",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const { sym, files } = ctx.facts;
    for (const t of sym.types) {
      if (t.language !== "swift") continue;
      const a = new Set(t.attrs.map((x) => x.n.replace(/^(Observation|SwiftData|ComposableArchitecture|Perception)\./, "")));
      const e = (what: string) => [ev(t.file, t.line, `@${what}`)];
      if (a.has("Observable") || a.has("ObservableState") || a.has("Perceptible")) ctx.label(t.id, "ios.observation.observable", 1, e([...a].find((x) => ["Observable", "ObservableState", "Perceptible"].includes(x))!));
      if (a.has("Model")) {
        const imports = new Set((files.get(t.file)?.imports ?? []).map((i) => i.m));
        if (imports.has("SwiftData") || t.declKind === "class") ctx.label(t.id, "ios.swiftdata.model", imports.has("SwiftData") ? 1 : 0.8, e("Model"));
      }
      if (a.has("Reducer")) ctx.label(t.id, "ios.tca.reducer", 1, e("Reducer"));
      if (a.has("DependencyClient")) ctx.label(t.id, "ios.tca.dependency-client", 1, e("DependencyClient"));
      if (a.has("Suite") || t.members.some((m) => m.kind === "func" && attrNames(m.decl).has("Test"))) ctx.label(t.id, "ios.swift-testing.suite", 1, e(a.has("Suite") ? "Suite" : "Test method"));
    }
    const observable = new Set(sym.types.filter((t) => t.attrs.some((x) => x.n === "Observable" || x.n === "Observation.Observable")).map((t) => t.id));
    for (const m of sym.members) {
      const d = m.decl;
      if (d.k === "var") {
        const ws = wrappersOf(d);
        const imports = new Set((files.get(m.file)?.imports ?? []).map((i) => i.m));
        for (const w of ws) {
          const lab = WRAPPER_LABEL[w];
          if (!lab) continue;
          if (lab.startsWith("ios.swiftui") && !imports.has("SwiftUI") && !imports.has("SwiftData") && (w === "State" || w === "Binding" || w === "Environment")) continue; // a project wrapper with the same name
          ctx.label(m.id, lab, 1, [ev(m.file, d.l, `@${w}`)]);
        }
        const a = attrNames(d);
        if (a.has("IBOutlet") || a.has("IBOutletCollection")) ctx.label(m.id, "ios.uikit.ib-outlet", 1, [ev(m.file, d.l, "@IBOutlet")]);
        if (m.ownerQ === "EnvironmentValues" && (a.has("Entry") || d.computed)) ctx.label(m.id, "ios.swiftui.environment-entry", 1, [ev(m.file, d.l, a.has("Entry") ? "@Entry in EnvironmentValues" : "EnvironmentValues extension property")]);
        if (m.owner && observable.has(m.owner) && !d.computed && !(d.mods ?? []).some((x) => x === "static" || x === "let") && !a.has("ObservationIgnored")) ctx.label(m.id, "ios.observation.tracked", 1, [ev(m.file, d.l, "stored var of an @Observable class")]);
      } else if (d.k === "func") {
        const a = attrNames(d);
        if (a.has("IBAction") || a.has("IBSegueAction")) ctx.label(m.id, "ios.uikit.ib-action", 1, [ev(m.file, d.l, "@IBAction")]);
      }
    }
    for (const [file, f] of files) {
      const preview = f.macros.find((x) => x.n === "Preview");
      if (preview) ctx.label(ids.file(file), "ios.swiftui.preview", 1, [ev(file, preview.l, "#Preview")]);
    }
  },
};

export const interfaceBuilder: Classifier<IosFacts> = {
  id: "ios.ib.storyboard",
  after: ["swift.syntax.decls", "ios.rule.framework-attributes"],
  run(ctx: Ctx) {
    const { ib, sym } = ctx.facts;
    const sceneById = new Map<string, { file: string; id: string; cls?: string }>();
    const idByStoryboardId = new Map<string, string>();
    for (const doc of ib) for (const s of doc.scenes) {
      const rid = ids.resource(doc.file, s.id);
      sceneById.set(`${doc.file}#${s.id}`, { file: doc.file, id: rid, ...(s.customClass ? { cls: s.customClass } : {}) });
      if (s.storyboardId) idByStoryboardId.set(`${basename(doc.file).replace(/\.storyboard$/, "")}#${s.storyboardId}`, rid);
      if (doc.kind === "storyboard") ctx.label(rid, s.initial ? "ios.ib.initial-scene" : "ios.ib.scene", 1, [ev(doc.file, undefined, `<${s.element}>`, s.customClass)]);
      else ctx.label(rid, "ios.ib.nib-view", 1, [ev(doc.file, undefined, `<${s.element}>`, s.customClass)]);
      if (s.customClass) {
        const t = sym.ibClass(s.customClass, doc.file, s.customModule);
        const target = t ? t.id : ensureExternal(ctx.nodes, sym, sym.externalId(s.customClass));
        ctx.edge(rid, "ios.ib.custom-class", target, t ? 1 : 0.9, [ev(doc.file, undefined, "customClass", s.customClass)]);
      }
    }
    for (const doc of ib) for (const sg of doc.segues) {
      const a = sceneById.get(`${doc.file}#${sg.source}`);
      let b = sceneById.get(`${doc.file}#${sg.destination}`);
      if (!a || !b) continue;
      // storyboard references: follow to the referenced scene in the other storyboard
      const destScene = doc.scenes.find((s) => s.id === sg.destination);
      if (destScene?.placeholder?.storyboard) {
        const target = destScene.placeholder.referencedId ? idByStoryboardId.get(`${destScene.placeholder.storyboard}#${destScene.placeholder.referencedId}`) : ib.find((d) => basename(d.file) === `${destScene.placeholder!.storyboard}.storyboard`)?.scenes.find((s) => s.initial) && ids.resource(ib.find((d) => basename(d.file) === `${destScene.placeholder!.storyboard}.storyboard`)!.file, ib.find((d) => basename(d.file) === `${destScene.placeholder!.storyboard}.storyboard`)!.scenes.find((s) => s.initial)!.id);
        if (target) b = { file: doc.file, id: target };
      }
      const e = [ev(doc.file, undefined, `segue kind=${sg.kind}${sg.relationship ? ` relationship=${sg.relationship}` : ""}`, sg.identifier)];
      if (sg.kind === "relationship" || sg.kind === "embed") ctx.edge(a.id, "ios.ib.embed", b.id, 1, e, { conditional: false });
      else if (sg.kind !== "unwind") ctx.edge(a.id, "ios.ib.segue", b.id, 1, e, { attrs: { kind: sg.kind } });
    }
    // outlets: type → outlet's declared type
    for (const m of sym.members) {
      if (m.decl.k !== "var" || !m.owner || !attrNames(m.decl).has("IBOutlet")) continue;
      const r = sym.propertyType(m);
      if (!r) continue;
      ctx.edge(m.owner, "ios.ib.outlet", r.external ? ensureExternal(ctx.nodes, sym, r.id) : r.id, 0.95, [ev(m.file, m.decl.l, "@IBOutlet", m.name)]);
    }
  },
};

const VC_LIFECYCLE = new Set(["loadView", "viewDidLoad", "viewWillAppear", "viewIsAppearing", "viewDidAppear", "viewWillDisappear", "viewDidDisappear", "viewWillLayoutSubviews", "viewDidLayoutSubviews",
  "viewWillTransition", "traitCollectionDidChange", "didReceiveMemoryWarning", "prepare", "shouldPerformSegue", "willMove", "didMove", "updateViewConstraints", "viewSafeAreaInsetsDidChange", "setEditing",
  "layoutSubviews", "draw", "awakeFromNib", "prepareForReuse", "updateConstraints", "sizeThatFits", "intrinsicContentSize", "tintColorDidChange", "didMoveToSuperview", "didMoveToWindow", "willMove", "safeAreaInsetsDidChange", "prepareForInterfaceBuilder"]);
const APP_LIFECYCLE = /^(application|scene|windowScene|applicationDidBecomeActive|applicationWillResignActive|applicationDidEnterBackground|applicationWillEnterForeground|applicationWillTerminate|applicationDidReceiveMemoryWarning|applicationSignificantTimeChange|sceneDidDisconnect|sceneDidBecomeActive|sceneWillResignActive|sceneWillEnterForeground|sceneDidEnterBackground|stateRestorationActivity)$/;

export const frameworkMembers: Classifier<IosFacts> = {
  id: "ios.rule.framework-members",
  after: ["ios.rule.framework-supertypes", "ios.rule.framework-attributes", "swift.syntax.decls"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    for (const m of sym.members) {
      const d = m.decl, o = m.owner;
      const e = (what: string) => [ev(m.file, d.l, what)];
      const has = (l: string) => !!o && ctx.hasLabel(o, l);
      if (d.k === "var" || d.k === "func") {
        const isBody = m.name === "body" && ((d.k === "var" && (has("ios.swiftui.view") || has("ios.swiftui.app") || has("ios.swiftui.scene") || has("ios.swiftui.toolbar-content"))) || (d.k === "func" && has("ios.swiftui.view-modifier")));
        if (isBody) ctx.label(m.id, "ios.swiftui.body", 1, e("body requirement"));
        else if (attrNames(d).has("ViewBuilder") || attrNames(d).has("ToolbarContentBuilder") || /^some\s+(SwiftUI\.)?(View|ToolbarContent)$/.test((d.k === "var" ? d.t : d.ret)?.trim() ?? "")) ctx.label(m.id, "ios.swiftui.view-builder", 1, e(attrNames(d).has("ViewBuilder") ? "@ViewBuilder" : attrNames(d).has("ToolbarContentBuilder") ? "@ToolbarContentBuilder" : (d.k === "var" ? d.t : d.ret)!.trim()));
      }
      if (d.k !== "func" || !o) continue;
      if ((d.mods ?? []).includes("override") && VC_LIFECYCLE.has(m.name) && (has("ios.uikit.view-controller") || has("ios.uikit.view"))) ctx.label(m.id, "ios.uikit.lifecycle-method", 1, e(`override ${m.name}`));
      else if (APP_LIFECYCLE.test(m.name) && (has("ios.uikit.app-delegate") || has("ios.uikit.scene-delegate"))) ctx.label(m.id, "ios.uikit.app-lifecycle-method", 1, e(m.name));
    }
  },
};
