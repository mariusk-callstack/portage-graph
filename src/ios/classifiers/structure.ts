// L0 classifiers: files, folders, build structure, Info.plist entry points, project kind.
import { readFileSync } from "node:fs";
import { stringDeclarers } from "../extract.js";
import { basename, dirname, extname, join } from "node:path";
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import type { Evidence } from "../../model/claims.js";
import { ids } from "../../model/nodes.js";
import type { IosFacts } from "../extract.js";
import type { GeneratedSource } from "../generated.js";
import { ensureExternal } from "../extract.js";
import { isAppleModule } from "../frameworks.js";
import { packagePins, pinAttrs } from "../project/packages.js";
import { fileTargetIds } from "../project/project.js";

type Ctx = ClassifierContext<IosFacts>;
/** Evidence at a line, or at a syntax position (a reference or call site: line and column, so a site inside a partly conditional line is placed exactly). */
export const ev = (file: string | undefined, at: number | { l: number; c?: number } | undefined, construct: string, note?: string): Evidence => {
  const line = typeof at === "number" ? at : at?.l, col = typeof at === "object" ? at.c : undefined;
  return { ...(file ? { file } : {}), ...(line ? { line } : {}), ...(col ? { col } : {}), construct, ...(note ? { note } : {}) };
};

const FILE_KIND: [RegExp, string][] = [
  // manifests first: Package.swift is a manifest, not a source
  [/(^|\/)Package(@swift-[\d.]+)?\.swift$/, "fs.manifest.package-swift"],
  [/\.swift$/, "fs.source.swift"], [/\.(m|mm)$/, "fs.source.objc"], [/\.(h|hh|hpp|hxx)$/, "fs.source.objc-header"], [/\.c$/, "fs.source.c"], [/\.(cc|cpp|cxx)$/, "fs.source.cpp"], [/\.metal$/, "fs.source.metal"],
  [/\.storyboard$/, "fs.resource.storyboard"], [/\.xib$/, "fs.resource.xib"], [/\.(strings|stringsdict|xcstrings)$/, "fs.resource.strings"],
  [/\.(ttf|otf)$/, "fs.resource.font"], [/\.(png|jpe?g|gif|pdf|json|mp3|mp4|wav|caf|m4a|mov|lottie|svg|heic)$/i, "fs.resource.media"],
  [/\.entitlements$/, "fs.config.entitlements"], [/\.xcconfig$/, "fs.config.xcconfig"], [/\.xcprivacy$/, "fs.config.privacy-manifest"],
  [/\.storekit$/, "fs.config.storekit"], [/\.xctestplan$/, "fs.config.test-plan"], [/\.intentdefinition$/, "fs.resource.intent-definition"], [/(^|\/)project\.pbxproj$/, "fs.manifest.pbxproj"],
  [/(^|\/)Podfile$|\.podspec(\.json)?$/, "fs.manifest.cocoapods"], [/\.xcscheme$/, "fs.manifest.xcscheme"],
];
const BUNDLE_KIND: [RegExp, string][] = [[/\.xcassets$/, "fs.resource.asset-catalog"], [/\.xcdatamodeld?$/, "fs.resource.coredata-model"]];
const VENDORED = /(^|\/)(Pods|Carthage|Vendor|Vendored|vendor|third[_-]?party|ThirdParty|External)\//;

export const fsFiles: Classifier<IosFacts> = {
  id: "ios.fs.files",
  run(ctx: Ctx) {
    const { project } = ctx.facts;
    const infoPlists = new Set(project.targets.map((t) => t.infoPlist).filter(Boolean) as string[]);
    for (const d of project.dirs) {
      ctx.label(ids.dir(d), "fs.directory", 1, [ev(d, undefined, "directory")]);
      const parent = dirname(d);
      ctx.edge(parent === "." ? ids.workspace() : ids.dir(parent), "fs.contains", ids.dir(d), 1, [ev(d, undefined, "path")]);
      if (VENDORED.test(d + "/")) ctx.label(ids.dir(d), "fs.vendored", 0.95, [ev(d, undefined, "vendored path")]);
    }
    for (const f of project.files) {
      const id = ids.file(f);
      ctx.label(id, "fs.file", 1, [ev(f, undefined, "file")]);
      const parent = dirname(f);
      ctx.edge(parent === "." ? ids.workspace() : ids.dir(parent), "fs.contains", id, 1, [ev(f, undefined, "path")]);
      let kind = BUNDLE_KIND.find(([re]) => re.test(f))?.[1] ?? FILE_KIND.find(([re]) => re.test(f))?.[1];
      if (f.endsWith(".plist") && (infoPlists.has(f) || basename(f) === "Info.plist" || /-Info\.plist$/.test(f))) kind = "fs.config.info-plist";
      if (kind) ctx.label(id, kind, 1, [ev(f, undefined, kind.startsWith("fs.config.info-plist") ? (infoPlists.has(f) ? "INFOPLIST_FILE of a target" : "file name Info.plist") : `extension ${extname(f) || basename(f)}`)]);
      if (VENDORED.test(f)) ctx.label(id, "fs.vendored", 0.95, [ev(f, undefined, "vendored path")]);
    }
  },
};

export const fsGenerated: Classifier<IosFacts> = {
  id: "ios.fs.generated",
  run(ctx: Ctx) {
    const { generatedFiles, sym } = ctx.facts;
    const attrs = (g: GeneratedSource) => ({ generator: g.generator, how: g.how });
    for (const [f, g] of generatedFiles) {
      if (!ctx.nodes.has(ids.file(f))) continue;
      ctx.label(ids.file(f), "fs.generated", g.how === "path" ? 0.85 : 0.95, [ev(f, 1, g.how === "header" ? "generator header" : g.how === "build-phase" ? "output of a generator build phase" : "generated file name or folder", g.marker)], { attrs: attrs(g) });
    }
    // a type whose declaration is generated is the generator's (extensions written by hand do not change that)
    for (const t of sym.types) {
      const g = generatedFiles.get(t.file);
      if (g && ctx.nodes.has(t.id)) ctx.label(t.id, "fs.generated", g.how === "path" ? 0.85 : 0.95, [ev(t.file, t.line, `declared in generated source (${g.generator})`, g.marker)], { attrs: attrs(g) });
    }
  },
};

export const fsTests: Classifier<IosFacts> = {
  id: "ios.fs.test-paths",
  run(ctx: Ctx) {
    const { project, testFiles } = ctx.facts;
    for (const f of testFiles) {
      const claimed = (project.fileTargets.get(f)?.length ?? 0) > 0;
      ctx.label(ids.file(f), "fs.test-source", claimed ? 0.99 : 0.85, [ev(f, undefined, claimed ? "compiled only by test targets" : "test folder / file name (no target claims the file)")]);
    }
  },
};

function targetLabel(productType: string, extensionPoint?: string): string | undefined {
  const p = productType;
  if (p === "application") return "build.target.application";
  if (p === "application.on-demand-install-capable") return "build.target.app-clip";
  if (p.startsWith("application.watchapp") || p.startsWith("watchkit")) return "build.target.watch-app";
  if (p.startsWith("app-extension") || p.includes("extension")) {
    const e = extensionPoint ?? "";
    if (/widgetkit/.test(e)) return "build.target.app-extension.widget";
    if (/share-services|ui-services|services$/.test(e)) return "build.target.app-extension.share";
    if (/usernotifications/.test(e)) return "build.target.app-extension.notification";
    if (/intents|appintents/.test(e)) return "build.target.app-extension.intents";
    if (/messages/.test(e) || p.includes("messages")) return "build.target.app-extension.messages";
    return "build.target.app-extension";
  }
  if (p.startsWith("framework")) return "build.target.framework";
  if (p.startsWith("library")) return "build.target.library";
  if (p === "bundle") return "build.target.bundle";
  if (p.startsWith("bundle.unit-test")) return "build.target.unit-tests";
  if (p.startsWith("bundle.ui-testing")) return "build.target.ui-tests";
  if (p === "tool") return "build.target.tool";
  if (p === "package.library" || p === "package.regular") return "build.target.package.library";
  if (p === "package.executable") return "build.target.package.executable";
  if (p === "package.test") return "build.target.package.test";
  if (p === "package.macro") return "build.target.package.macro";
  if (p === "package.plugin") return "build.target.package.plugin";
  if (p.startsWith("package.")) return "build.target.package";
  return undefined;
}

function buildStructure(ctx: Ctx, origin: "xcode" | "swiftpm") {
  const { project, sym } = ctx.facts;
  const byName = new Map(project.targets.map((t) => [`${t.project}|${t.name}`, t]));
  const moduleNames = new Set(project.targets.map((t) => t.moduleName));
  for (const t of project.targets.filter((x) => x.origin === origin)) {
    const projId = ids.project(t.project);
    const e = [ev(origin === "xcode" ? `${t.project}/project.pbxproj` : `${t.project === "." ? "" : t.project + "/"}Package.swift`, undefined, origin === "xcode" ? "PBXNativeTarget" : "Package.swift target")];
    if (ctx.nodes.has(projId)) {
      ctx.label(projId, origin === "xcode" ? "build.project.xcode" : "build.project.swift-package", 1, e);
      ctx.edge(projId, "build.declares-target", t.id, 1, e);
    }
    const tl = targetLabel(t.productType, t.extensionPoint);
    if (tl) ctx.label(t.id, tl, 1, [ev(e[0]!.file, undefined, `productType ${t.productType}${t.extensionPoint ? `, extension point ${t.extensionPoint}` : ""}`)]);
    else ctx.label(t.id, "build.target", 1, e);
    ctx.label(ids.module(t.moduleName), "build.module", 1, e);
    ctx.edge(t.id, "build.produces", ids.module(t.moduleName), 1, e);
    for (const s of t.sources) if (ctx.nodes.has(ids.file(s))) ctx.edge(t.id, "build.compiles", ids.file(s), 1, e);
    for (const r of t.resources) if (ctx.nodes.has(ids.file(r))) ctx.edge(t.id, "build.bundles", ids.file(r), 1, e);
    for (const c of [t.infoPlist, t.entitlements, ...t.xcconfigs]) if (c && ctx.nodes.has(ids.file(c))) ctx.edge(t.id, "build.configured-by", ids.file(c), 1, e);
    for (const d of t.dependsOnTargets) {
      const dt = byName.get(`${t.project}|${d}`) ?? project.targets.find((x) => x.name === d);
      if (dt) {
        const embeds = t.productType.startsWith("application") && (dt.productType.includes("extension") || dt.productType.startsWith("application.watchapp") || dt.productType.startsWith("framework"));
        ctx.edge(t.id, embeds ? "build.embeds" : "build.depends-on", dt.id, 1, e);
      } else if (moduleNames.has(d.replace(/[^A-Za-z0-9_]/g, "_"))) ctx.edge(t.id, "build.depends-on", ids.module(d.replace(/[^A-Za-z0-9_]/g, "_")), 1, e);
      else { const x = ids.externalModule(d); if (!ctx.nodes.has(x)) ctx.nodes.add({ id: x, kind: "external", name: d, module: d }); ctx.edge(t.id, "build.depends-on", x, 0.9, e); }
    }
    for (const p of t.packageProducts) {
      const local = project.swiftPackages.flatMap((pk) => pk.products.filter((pr) => pr.name === p).flatMap((pr) => pr.targets.map((tn) => project.targets.find((x) => x.origin === "swiftpm" && x.name === tn && x.project === (pk.path || ".")))));
      const hits = local.filter(Boolean);
      if (hits.length) for (const h of hits) ctx.edge(t.id, "build.depends-on", h!.id, 1, e);
      else { const x = ids.externalModule(p.replace(/[^A-Za-z0-9_]/g, "_")); if (!ctx.nodes.has(x)) ctx.nodes.add({ id: x, kind: "external", name: p, module: p }); ctx.edge(t.id, "build.depends-on", x, 1, e); }
    }
  }
  if (origin === "xcode") {
    // external modules
    // a third-party module a lockfile pins: its package, version, source and purl on the node (a dependency inventory
    // and an SBOM read them), and the lockfile as the label's evidence
    const pins = packagePins(project);
    for (const n of ctx.nodes.all()) if (n.kind === "external" && n.id.startsWith("xm:")) {
      const apple = isAppleModule(n.name);
      const pin = apple ? undefined : pinAttrs(n.name, pins);
      if (pin) ctx.nodes.add({ ...n, attrs: pin.attrs });
      ctx.label(n.id, apple ? "build.external-module.apple" : "build.external-module.package", apple ? 0.99 : pin ? 0.99 : 0.85, [pin ? ev(pin.lockfile, undefined, "pinned in a lockfile", `${pin.attrs["build.package"]} ${pin.attrs["build.version"] ?? ""}`.trim()) : ev(undefined, undefined, apple ? "iOS SDK module list" : "imported, not built from workspace sources")]);
    }
    void sym;
  }
}

export const manifestXcode: Classifier<IosFacts> = { id: "ios.manifest.xcodeproj", after: ["ios.manifest.swiftpm"], run: (ctx) => buildStructure(ctx, "xcode") };
export const manifestSwiftpm: Classifier<IosFacts> = { id: "ios.manifest.swiftpm", run: (ctx) => buildStructure(ctx, "swiftpm") };

export const manifestPlist: Classifier<IosFacts> = {
  id: "ios.manifest.plist",
  after: ["swift.syntax.decls", "ios.rule.framework-supertypes"],
  run(ctx: Ctx) {
    const { project, sym } = ctx.facts;
    // which targets compile anything at all (a target the project reader saw no files for may still name its classes)
    const withFiles = new Set<string>();
    for (const ts of project.fileTargets.values()) for (const id of ts) withFiles.add(id);
    for (const t of project.targets) {
      const e = [ev(t.infoPlist, undefined, "Info.plist")];
      // a test bundle sharing its app's Info.plist does not start with the app's scene delegate or storyboard
      const testBundle = /unit-test|ui-testing/.test(t.productType);
      for (const [cls, construct] of [[t.principalClass, "NSExtensionPrincipalClass"], [t.sceneDelegateClass, "UISceneDelegateClassName"]] as const) {
        if (!cls || testBundle) continue;
        // the class the target itself compiles; another target's same-named class only when the reader knows none of this
        // target's files (precision audit: two TCA demo apps resolved $(PRODUCT_MODULE_NAME).SceneDelegate to a third app's)
        const own = sym.types.filter((x) => x.name === cls && fileTargetIds(project, x.file).includes(t.id))[0];
        const ty = own ?? (withFiles.has(t.id) ? undefined : sym.types.find((x) => x.name === cls));
        if (!ty) continue;
        ctx.edge(t.id, "build.principal-class", ty.id, 1, [ev(t.infoPlist, undefined, construct, cls)]);
        // the target starts with that UI (a share extension's view controller); a non-UI class it starts with (a
        // notification service, an action request handler, a scene delegate) is its principal class, not hosted UI (PG-118)
        if (["ios.uikit.view-controller", "ios.swiftui.view"].some((l) => ctx.hasLabel(ty.id, l))) ctx.edge(t.id, "ios.manifest.root", ty.id, 1, [ev(t.infoPlist, undefined, construct, cls)], { conditional: false });
        if (construct === "NSExtensionPrincipalClass") ctx.label(ty.id, "ios.extension.principal", 1, [ev(t.infoPlist, undefined, construct, `named by ${t.name}`)]);
      }
      if (t.mainStoryboard && !testBundle) {
        // the storyboard of that name the target bundles; by name alone only when it is the only one (a tvOS demo and an
        // iOS demo both have a Main.storyboard)
        const named = ctx.facts.ib.filter((d) => basename(d.file).replace(/\.storyboard$/, "") === t.mainStoryboard && d.kind === "storyboard");
        const res = new Set(t.resources);
        const bundled = named.filter((d) => res.has(d.file));
        const sb = bundled.length === 1 ? bundled[0] : !bundled.length && named.length === 1 ? named[0] : undefined;
        const init = sb?.scenes.find((s) => s.initial);
        if (sb && init) { ctx.edge(t.id, "build.principal-class", ids.resource(sb.file, init.id), 1, [ev(t.infoPlist, undefined, "main storyboard", t.mainStoryboard)]); ctx.edge(t.id, "ios.manifest.root", ids.resource(sb.file, init.id), 1, [ev(t.infoPlist, undefined, "main storyboard", t.mainStoryboard)], { conditional: false }); }
      }
      if (t.infoPlist && ctx.nodes.has(ids.file(t.infoPlist))) for (const s of t.urlSchemes) ctx.edge(t.id, "build.declares-url-scheme", ids.file(t.infoPlist), 1, e, { attrs: { scheme: s } });
    }
  },
};

export const projectKind: Classifier<IosFacts> = {
  id: "ios.project.kind",
  run(ctx: Ctx) {
    const k = ctx.facts.kind;
    if (k.primary === "unknown") { ctx.label(ids.workspace(), "build.kind.app", 0, [ev(undefined, undefined, "no shipped deliverable found")], { polarity: "unknown" }); return; }
    ctx.label(ids.workspace(), `build.kind.${k.primary}`, k.confidence, k.evidence.slice(0, 6).map((x) => ev(undefined, undefined, "deliverables", x)), { attrs: { deliverables: k.deliverables.filter((d) => d.role === "shipped").map((d) => `${d.kind}:${d.name}`).join(", ") } });
  },
};

export { ensureExternal };

export const resourceContents: Classifier<IosFacts> = {
  id: "ios.resources.contents",
  after: ["ios.fs.files", "swift.syntax.decls", "swift.index.symbols", "objc.text.decls"],
  run(ctx: Ctx) {
    const { resources, sym } = ctx.facts;
    const KIND: Record<string, string> = { image: "fs.asset.image", color: "fs.asset.color", "app-icon": "fs.asset.app-icon", symbol: "fs.asset.symbol", data: "fs.asset.data" };
    const declares = (file: string, id: string, what: string) => { if (ctx.nodes.has(ids.file(file))) ctx.edge(ids.file(file), "fs.declares-resource", id, 1, [ev(file, undefined, what)]); };
    for (const a of resources.assets) { const id = ids.resource(a.catalog, a.name); ctx.label(id, KIND[a.kind]!, 1, [ev(a.catalog, undefined, a.path)]); declares(a.catalog, id, a.path); }
    for (const [id, s] of stringDeclarers(resources)) { ctx.label(id, "fs.string-key", 1, [ev(s.file, undefined, `"${s.key}"`)]); declares(s.file, id, `"${s.key}"`); }
    for (const e of resources.entities) {
      const id = ids.resource(e.model, e.name);
      ctx.label(id, "fs.data-entity", 1, [ev(e.model, undefined, `<entity name="${e.name}">`)]);
      declares(e.model, id, `<entity name="${e.name}">`);
      const cls = e.className?.replace(/^\./, "").split(".").pop();
      const t = cls ? sym.types.find((x) => x.name === cls && x.declKind === "class") : undefined;
      if (t) ctx.edge(id, "fs.represented-by", t.id, 1, [ev(e.model, undefined, "representedClassName", e.className)]);
    }
    // entitlements: one resource per key; associated domains register the targets the file configures for those domains
    for (const e of resources.entitlements) {
      const id = ids.resource(e.file, e.key);
      ctx.label(id, "fs.entitlement", 1, [ev(e.file, undefined, e.key)], { attrs: { key: e.key, ...(e.values.length ? { values: e.values.join(" ") } : {}) } });
      declares(e.file, id, e.key);
      if (e.key === "com.apple.developer.associated-domains") for (const t of ctx.facts.project.targets) {
        if (t.entitlements !== e.file) continue;
        for (const v of e.values) ctx.edge(t.id, "build.declares-url-scheme", ids.file(e.file), 1, [ev(e.file, undefined, "associated domain", v)], { attrs: { scheme: v } });
      }
    }
    // SiriKit intent definitions: each custom intent / type / enum, and the types Xcode generates from it
    for (const d of resources.intents) {
      const id = ids.resource(d.file, d.name);
      ctx.label(id, "fs.intent-definition", 1, [ev(d.file, undefined, `${d.kind} ${d.name}`)], { attrs: { kind: d.kind } });
      declares(d.file, id, `${d.kind} ${d.name}`);
      for (const g of d.generated) {
        const t = sym.intentTypes.get(g.name);
        if (t) ctx.edge(id, "build.generates", t, 1, [ev(d.file, undefined, `Xcode generates ${g.name}`, g.name)]);
      }
    }
  },
};

/** Code that names an entitled identifier: an app group, keychain access group or iCloud container written as a literal. */
export const entitlementUsage: Classifier<IosFacts> = {
  id: "ios.entitlements.usage",
  after: ["ios.resources.contents", "objc.index.references", "swift.syntax.decls"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const KEYS = new Set(["com.apple.security.application-groups", "keychain-access-groups", "com.apple.developer.icloud-container-identifiers", "com.apple.developer.ubiquity-container-identifiers", "com.apple.developer.ubiquity-kvstore-identifier"]);
    const ids_ = new Map<string, string[]>(); // identifier → entitlement resources
    for (const e of facts.resources.entitlements) if (KEYS.has(e.key)) for (const v of e.values) {
      const bare = v.replace(/^\$\([^)]*\)\.?/, "");
      if (bare.length < 6 || bare.includes("$(")) continue;
      (ids_.get(bare) ?? ids_.set(bare, []).get(bare)!).push(ids.resource(e.file, e.key));
    }
    if (!ids_.size) return;
    const pattern = new RegExp(`"(?:[^"\\n]*?)(${[...ids_.keys()].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})"`, "g");
    const objcOwner = new Map<string, { line: number; endLine: number; id: string; owner?: string }[]>();
    for (const m of facts.sym.objcMembers) (objcOwner.get(m.file) ?? objcOwner.set(m.file, []).get(m.file)!).push({ line: m.line, endLine: m.endLine, id: m.id, ...(m.owner ? { owner: m.owner } : {}) });
    for (const file of facts.project.files) {
      if (!/\.(swift|m|mm)$/.test(file) || facts.testFiles.has(file)) continue;
      let text: string;
      try { text = readFileSync(join(facts.root, file), "utf8"); } catch { continue; }
      if (![...ids_.keys()].some((k) => text.includes(k))) continue;
      const lines = text.split("\n");
      lines.forEach((l, i) => {
        if (/^\s*\/\//.test(l)) return;
        for (const m of l.matchAll(pattern)) {
          const line = i + 1;
          let src = ids.file(file);
          const f = facts.files.get(file);
          if (f) {
            let best: { i: number; span: number } | undefined;
            for (const d of f.decls) if (line >= d.l && line <= d.el && ["class", "struct", "enum", "actor", "extension", "func", "var", "init"].includes(d.k) && (!best || d.el - d.l < best.span)) best = { i: d.i, span: d.el - d.l };
            if (best) src = facts.sym.declNode.get(`${file}#${best.i}`) ?? src;
          } else {
            const o = (objcOwner.get(file) ?? []).filter((x) => line >= x.line && line <= x.endLine).sort((a, b) => (a.endLine - a.line) - (b.endLine - b.line))[0];
            if (o) src = o.id;
          }
          if (!ctx.nodes.has(src)) src = ids.file(file);
          for (const r of ids_.get(m[1]!) ?? []) ctx.edge(src, "ios.uses-entitlement", r, 0.9, [ev(file, line, "entitled identifier", m[1])], { attrs: { identifier: m[1]! } });
        }
      });
    }
  },
};

/** Types that implement a generated SiriKit handler protocol (`XIntentHandling`). */
export const intentHandlers: Classifier<IosFacts> = {
  id: "ios.sirikit.intents",
  after: ["swift.syntax.supertypes", "swift.index.relations", "objc.text.decls", "objc.index.references", "ios.resources.contents", "swift.macro.expansion"],
  run(ctx: Ctx) {
    const { sym } = ctx.facts;
    const handling = new Set([...sym.intentTypes].filter(([n]) => n.endsWith("IntentHandling")).map(([, id]) => id));
    if (!handling.size) return;
    for (const f of ctx.edges("lang.conforms")) {
      const { subject, object } = f.fact as { subject: string; object: string };
      if (!handling.has(object) || !sym.typeById.has(subject)) continue;
      const t = sym.typeById.get(subject)!;
      ctx.label(subject, "ios.sirikit.intent-handler", 0.95, [ev(t.file, t.line, "conforms to a generated intent handler protocol", ctx.nodes.get(object)?.name)], { derivedFrom: [f.key] });
    }
  },
};
