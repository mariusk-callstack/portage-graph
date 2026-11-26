// What kind of iOS project is this: an app, an SDK, both, or tooling?
// Deterministic, from manifests only (Xcode targets, Package.swift products,
// podspecs, XCFramework build scripts). Produces the harness's `ProjectKind`.
import { dirname } from "node:path";
import type { ProjectFacts as FsFacts } from "./project.js";

export type DeliverableKind =
  | "app" | "app-extension" | "app-clip" | "watch-app"
  | "framework" | "static-library" | "package-library" | "cocoapod" | "xcframework"
  | "macro" | "build-plugin" | "command-line-tool" | "test-bundle";
export type DeliverableRole = "shipped" | "sample" | "internal" | "build-mirror" | "test";
export interface Deliverable { name: string; kind: DeliverableKind; role: DeliverableRole; evidence: string[] }
export interface ProjectKind {
  primary: "app" | "sdk" | "app-and-sdk" | "tooling" | "unknown";
  confidence: number;
  deliverables: Deliverable[];
  evidence: string[];
}

/** A path segment (or name part) that starts with example/demo/sample: `Examples/`, `DemoApps/`, `Kingfisher-Demo.xcodeproj`. */
const SAMPLE_RE = /(^|[/_\- ])(examples?|demos?|samples?|playground|showcase)/i;
/** A target whose project or sources live under a tests folder is test scaffolding (a test host app), not a deliverable. */
const TESTS_RE = /(^|\/)(tests?|uitests|integrationtests|testapps?)(\/|$)/i;

function targetKind(productType: string): DeliverableKind | undefined {
  if (productType === "application") return "app";
  if (productType === "application.on-demand-install-capable") return "app-clip";
  if (productType.startsWith("application.watchapp") || productType.startsWith("watchkit")) return "watch-app";
  if (productType.startsWith("app-extension") || productType === "extensionkit-extension" || productType.startsWith("tv-app-extension")) return "app-extension";
  if (productType === "framework" || productType === "framework.static") return "framework";
  if (productType === "library.static" || productType === "library.dynamic") return "static-library";
  if (productType.startsWith("bundle.unit-test") || productType.startsWith("bundle.ui-testing")) return "test-bundle";
  if (productType === "tool") return "command-line-tool";
  return undefined;
}

export function classifyProject(fs: FsFacts): ProjectKind {
  const out: Deliverable[] = [];
  const sdkSignals: string[] = [];
  if (fs.podspecs.length) sdkSignals.push(`podspec: ${fs.podspecs.join(", ")}`);
  if (fs.xcframeworkScripts.length) sdkSignals.push(`builds an XCFramework: ${fs.xcframeworkScripts.join(", ")}`);
  const rootPkg = fs.swiftPackages.find((p) => p.path === "");
  const linked = new Set(fs.targets.flatMap((t) => t.packageProducts));
  const appTargets = fs.targets.filter((t) => targetKind(t.productType) === "app");
  const appFolders = appTargets.flatMap((t) => [...t.syncedFolders, ...t.sources.map((s) => dirname(s))]);

  // Xcode targets
  for (const t of fs.targets) {
    const kind = targetKind(t.productType);
    if (!kind) continue;
    const ev = [`Xcode target, productType ${t.productType}`];
    let role: DeliverableRole = "shipped";
    const where = [t.project, ...t.sources.slice(0, 20), ...t.syncedFolders];
    const linksOwnSdk = t.packageProducts.some((p) => rootPkg?.products.some((x) => x.name === p && x.type === "library"));
    if (kind === "test-bundle") role = "test";
    else if (where.some((w) => TESTS_RE.test(w))) { role = "test"; ev.push(`lives under a tests folder (${t.project})`); }
    else if (["app", "watch-app", "app-clip", "app-extension", "command-line-tool"].includes(kind) && (SAMPLE_RE.test(t.name) || where.some((w) => SAMPLE_RE.test(w)))) { role = "sample"; ev.push(`name or folder says example/demo/sample (${t.project})`); }
    else if (kind === "app" && sdkSignals.length && linksOwnSdk) { role = "sample"; ev.push("app that links the repository's own package library"); }
    // an SDK repository's apps in nested projects are harnesses (script/test-carthage, size tests) or demos, not products
    else if (kind === "app" && sdkSignals.length && t.project.includes("/")) { role = "sample"; ev.push(`app in a nested project of an SDK repository (${t.project})`); }
    else if (kind === "app" && sdkSignals.length && fs.targets.some((o) => targetKind(o.productType) === "framework" && t.dependsOnTargets.includes(o.name))) { role = "sample"; ev.push("app that embeds the repository's own SDK framework"); }
    else if ((kind === "framework" || kind === "static-library") && !sdkSignals.length && !rootPkg && fs.targets.some((o) => o.dependsOnTargets.includes(t.name) && ["app", "command-line-tool"].includes(targetKind(o.productType) ?? ""))) { role = "internal"; ev.push("only embedded by an app or tool in this project"); }
    else if ((kind === "framework" || kind === "static-library") && !sdkSignals.length && !rootPkg && appTargets.length && t.name.includes(fs.targets.find((o) => targetKind(o.productType) === "command-line-tool")?.name ?? "\u0000")) { role = "internal"; ev.push("support framework of a repository tool"); }
    else if (kind === "command-line-tool" && appTargets.length) { role = "internal"; ev.push("a tool next to the app (build tooling)"); }
    out.push({ name: t.name, kind, role, evidence: ev });
  }

  // Swift package products
  for (const pkg of fs.swiftPackages) {
    for (const p of pkg.products) {
      const kind: DeliverableKind | undefined = p.type === "library" ? "package-library" : p.type === "executable" ? "command-line-tool" : p.type === "plugin" ? "build-plugin" : p.type === "macro" ? "macro" : undefined;
      if (!kind) continue;
      const ev = [`Package.swift${pkg.path ? ` in ${pkg.path}` : ""}: .${p.type}(${p.name})`];
      let role: DeliverableRole = "shipped";
      const paths = pkg.targets.filter((t) => p.targets.includes(t.name)).map((t) => [pkg.path, t.path ?? `Sources/${t.name}`].filter(Boolean).join("/"));
      if (paths.some((x) => appFolders.some((f) => f === x || f.startsWith(x + "/") || x.startsWith(f + "/")))) {
        role = "build-mirror"; ev.push(`its sources (${paths.join(", ")}) are the app's own sources`);
      } else if (pkg.path !== "" && linked.has(p.name) && !sdkSignals.length) {
        role = "internal"; ev.push("local package linked by an app target");
      } else if (pkg.path !== "" && !sdkSignals.length && !rootPkg && appTargets.length) {
        role = "internal"; ev.push("local package in an app repository with no published package, pod or XCFramework");
      } else if (pkg.path !== "" && SAMPLE_RE.test(pkg.path)) {
        role = "sample"; ev.push("package inside an example/demo folder");
      }
      out.push({ name: p.name, kind, role, evidence: ev });
    }
  }
  for (const spec of fs.podspecs) out.push({ name: spec.split("/").pop()!.replace(/\.podspec(\.json)?$/, ""), kind: "cocoapod", role: "shipped", evidence: [`podspec ${spec}`] });
  if (fs.xcframeworkScripts.length) out.push({ name: "xcframework", kind: "xcframework", role: "shipped", evidence: fs.xcframeworkScripts.map((f) => `-create-xcframework in ${f}`) });

  const shipped = (ks: DeliverableKind[]) => out.filter((d) => d.role === "shipped" && ks.includes(d.kind));
  const apps = shipped(["app", "app-clip", "watch-app"]);
  const libs = shipped(["framework", "static-library", "package-library", "cocoapod", "xcframework"]);
  const tools = shipped(["macro", "build-plugin", "command-line-tool"]);
  const evidence: string[] = [];
  let primary: ProjectKind["primary"];
  let confidence: number;
  if (apps.length && libs.length) {
    primary = "app-and-sdk"; confidence = 0.6;
    evidence.push(`ships app(s) ${apps.map((a) => a.name).join(", ")} and libraries ${libs.map((l) => l.name).join(", ")}`);
  } else if (apps.length) {
    primary = "app"; confidence = 0.95;
    evidence.push(`ships ${apps.map((a) => `${a.kind} ${a.name}`).join(", ")}; no library is published`);
  } else if (libs.length) {
    primary = "sdk"; confidence = sdkSignals.length || libs.some((l) => l.kind === "package-library") ? 0.95 : 0.8;
    evidence.push(`ships ${libs.map((l) => `${l.kind} ${l.name}`).join(", ")}`);
    const samples = out.filter((d) => d.role === "sample");
    if (samples.length) evidence.push(`sample app(s): ${samples.map((s) => s.name).join(", ")}`);
  } else if (tools.length) {
    primary = "tooling"; confidence = 0.9; evidence.push(`ships ${tools.map((t) => `${t.kind} ${t.name}`).join(", ")}`);
  } else if (out.some((d) => d.role === "sample" && ["app", "app-clip", "watch-app"].includes(d.kind))) {
    // a repository that is itself an example / demo app: the sample is the deliverable
    primary = "app"; confidence = 0.6;
    evidence.push(`only sample app(s): ${out.filter((d) => d.role === "sample").map((d) => d.name).join(", ")}; the repository is itself an example app`);
  } else {
    primary = "unknown"; confidence = 0.3; evidence.push("no shipped app, library or tool found in the manifests");
  }
  for (const d of out.filter((x) => x.role === "build-mirror" || x.role === "internal")) evidence.push(`${d.name} is ${d.role === "build-mirror" ? "a build mirror of the app, not an SDK" : "an internal module"}`);
  out.sort((a, b) => a.role.localeCompare(b.role) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return { primary, confidence, deliverables: out, evidence };
}
