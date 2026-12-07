// Per-layer label vocabularies. Every concept belongs to one namespace, and every namespace to one logical graph:
// the source graph (fs, build, swift, objc), the platform semantic graph (swiftui, uikit, combine, …, and `ios` for
// iOS architecture) or the unified application graph (bare terms). A label reads `namespace:Term` (`swift:Method`,
// `uikit:ViewController`, `ios:Coordinator`) except on the unified layer, where it is the bare term (`StateHolder`).
// The id stays the stable key; the term is how people and queries name it.
import { PLATFORM_IDS, type Concept, type Layer } from "./types.js";

export type GraphName = "source" | "platform" | "application";
export const GRAPH_OF_LAYER: Record<Layer, GraphName> = {
  "L0.filesystem": "source", "L1.language": "source", "L2.framework": "platform", "L3.architecture": "platform", "L4.application": "application",
};

/** Platform concepts about SDK membership rather than one framework (Apple vs third-party delegates). */
const SDK_NS = new Set(["external", "thirdparty", "framework"]);

/**
 * Namespace of a concept id: `app.*` → app; under a platform id, `<platform>.arch.*` → the platform and
 * `<platform>.<framework>.*` → the framework (`ios.arch.*` → ios, `ios.swiftui.*` → swiftui); else the first segment.
 */
export function namespaceOf(id: string): string {
  const p = id.split(".");
  if (p[0] === "app") return "app";
  if ((PLATFORM_IDS as readonly string[]).includes(p[0]!)) return p[1] === "arch" ? p[0]! : SDK_NS.has(p[1]!) ? "sdk" : p[1]!;
  return p[0]!;
}

/** Words that repeat the namespace in a concept's name ("SwiftUI view" in swiftui → "View"). */
const NS_WORDS: Record<string, string[]> = {
  swiftui: ["swiftui"], uikit: ["uikit"], swift: ["swift"], objc: ["objective", "c"], ios: ["ios"], xctest: ["xctest"], "swift-testing": ["swift", "testing"],
  coredata: ["core", "data"], swiftdata: ["swiftdata"], tca: ["tca"], grdb: ["grdb"], realm: ["realm"], texture: ["texture"], ib: ["storyboard"],
};

/** Term from the concept's name: namespace words, parentheses, "@" and alternatives after "/" removed; PascalCase. */
export function generatedTerm(c: Pick<Concept, "id" | "name">): string {
  const ns = namespaceOf(c.id);
  const drop = new Set(NS_WORDS[ns] ?? []);
  const words = c.name.replace(/\(.*?\)/g, " ").split(" / ")[0]!.replace(/[@#]/g, "").split(/[\s-]+/).filter((w) => w && !drop.has(w.toLowerCase()));
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
}

/** Where the generated term reads badly. */
const TERM_OVERRIDES: Record<string, string> = {
  "ios.uikit.delegate": "Delegate", "ios.xctest.case": "TestCase", "fs.config.info-plist": "InfoPlist", "build.target.app-extension.share": "ShareExtension",
  "ios.extension.principal": "PrincipalClass", "ios.framework.delegate": "AppleDelegate",
};

export function termOfConcept(c: Pick<Concept, "id" | "name">): string { return TERM_OVERRIDES[c.id] ?? generatedTerm(c); }
/** How a label is written: `namespace:Term`, or the bare term on the unified layer. */
export function displayOfConcept(c: Pick<Concept, "id" | "name">): string { const ns = namespaceOf(c.id); return ns === "app" ? termOfConcept(c) : `${ns}:${termOfConcept(c)}`; }

/** Where an upper-case relationship term should differ from its id. */
const REL_TERM_OVERRIDES: Record<string, string> = { "app.injects": "CONSUMES", "app.extends": "EXTENDS", "app.depends-on": "DEPENDS_ON" };
/**
 * How a relationship is written: `NAVIGATES_TO` for unified and shared source relationships, `uikit:PUSH` for a
 * platform one. Edge marks follow it: `~` inferred or derived (not stated by a parser, compiler or manifest),
 * `?` may happen (every site conditional).
 */
export function displayOfRelationship(r: { id: string; scope: string }): string {
  if (REL_TERM_OVERRIDES[r.id]) return REL_TERM_OVERRIDES[r.id]!;
  const tail = r.id.split(".").slice(r.scope === "unified" || r.scope === "core" ? 1 : 2).join("_");
  const term = tail.replace(/[-.]/g, "_").toUpperCase();
  return r.scope === "unified" || r.scope === "core" ? term : `${namespaceOf(r.id)}:${term}`;
}
export function edgeMarks(e: { basis?: string; occurs?: string }): string {
  return (e.basis && e.basis !== "fact" ? "~" : "") + (e.occurs === "may" ? "?" : "");
}
