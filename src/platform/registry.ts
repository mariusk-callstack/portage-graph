// The platform packs this library ships, and which of them a workspace needs.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { iosPack } from "../ios/pack.js";
import { classifierSpec, extendOntology } from "../ontology/index.js";
import { PLATFORM_EXTENDS, PLATFORM_IDS, type PlatformId } from "../ontology/types.js";
import { registerCalibration } from "../reconcile/calibration.js";
import type { PackDetection, PlatformPack } from "./pack.js";

/** The registered packs: the shipped ones, then any registered with `registerPack`. */
export const PACKS: readonly PlatformPack[] = [];
export const packById = (id: PlatformId): PlatformPack | undefined => PACKS.find((p) => p.id === id);

/**
 * Make a pack available to builds (detection, `platforms: [id]`): its vocabulary joins the ontology (when it brings
 * one) and its calibration cells the table. Refused, with nothing changed, when its ontology does not validate or the
 * pack does not agree with it (validatePacks).
 */
export function registerPack(pack: PlatformPack): void {
  if (PACKS.some((p) => p.id === pack.id)) throw new Error(`platform pack ${pack.id} is already registered`);
  if (pack.ontology && pack.ontology.platform !== pack.id) throw new Error(`pack ${pack.id} brings the ontology of ${pack.ontology.platform}`);
  const undo = pack.ontology ? extendOntology(pack.ontology) : () => {};
  const issues = validatePacks([...PACKS, pack]);
  if (issues.length) { undo(); throw new Error(`platform pack ${pack.id} invalid: ${issues.join("; ")}`); }
  try { registerCalibration(pack.calibration ?? []); } catch (e) { undo(); throw e; }
  (PACKS as PlatformPack[]).push(pack);
}
registerPack(iosPack);

/**
 * Platforms recognised but not analysed yet. Detecting them lets a build say what it skipped instead of producing
 * a silently partial graph (a React Native app analysed only through its ios/ folder).
 */
const UNSUPPORTED: { id: string; name: string; test(root: string, pkg?: Record<string, unknown>): string | undefined }[] = [
  { id: "react-native", name: "React Native", test: (_, pkg) => (dep(pkg, "react-native") ? "package.json depends on react-native" : undefined) },
  { id: "expo", name: "Expo (extends React Native)", test: (_, pkg) => (dep(pkg, "expo") ? "package.json depends on expo" : undefined) },
  { id: "android", name: "Android (Views, Jetpack Compose)", test: (root) => ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "android/build.gradle", "android/build.gradle.kts", "app/src/main/AndroidManifest.xml"].find((f) => existsSync(join(root, f))) },
  { id: "flutter", name: "Flutter", test: (root) => (existsSync(join(root, "pubspec.yaml")) ? "pubspec.yaml" : undefined) },
];
const dep = (pkg: Record<string, unknown> | undefined, name: string) => !!pkg && [pkg.dependencies, pkg.devDependencies].some((d) => !!d && typeof d === "object" && name in (d as object));

export interface Detection { packs: PackDetection[]; unsupported: { id: string; name: string; evidence: string }[] }

/** The supported platforms present in the workspace, and the recognised ones this library cannot analyse yet. */
export function detectPlatforms(root: string, packs: readonly PlatformPack[] = PACKS): Detection {
  let pkg: Record<string, unknown> | undefined;
  try { pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<string, unknown>; } catch { /* none */ }
  const found = packs.map((p) => p.detect(root)).filter((d): d is PackDetection => !!d);
  const unsupported = UNSUPPORTED.flatMap((u) => { const e = u.test(root, pkg); return e ? [{ id: u.id, name: u.name, evidence: e }] : []; });
  return { packs: found, unsupported };
}

/**
 * The packs to run, bases before their extensions. An extension needs its bases (Expo without React Native is not
 * a workspace this library can read), so they are added; an unknown id is an error.
 */
export function resolvePacks(ids: readonly PlatformId[], packs: readonly PlatformPack[] = PACKS): PlatformPack[] {
  const out: PlatformPack[] = [];
  const visit = (id: PlatformId, path: PlatformId[]) => {
    if (out.some((p) => p.id === id)) return;
    if (path.includes(id)) throw new Error(`platform packs extend each other in a cycle: ${[...path, id].join(" → ")}`);
    const p = packs.find((x) => x.id === id);
    if (!p) throw new Error(`no platform pack ${id}`);
    for (const b of p.extends ?? []) visit(b, [...path, id]);
    out.push(p);
  };
  for (const id of ids) visit(id, []);
  return out;
}

/** The shipped packs agree with the ontology: one pack per platform id, extending what its ontology extends. */
export function validatePacks(packs: readonly PlatformPack[] = PACKS): string[] {
  const out: string[] = [];
  for (const id of PLATFORM_IDS) if (packs.filter((p) => p.id === id).length !== 1) out.push(`platform ${id} needs exactly one pack`);
  for (const p of packs) {
    const a = [...(p.extends ?? [])].sort().join(","), b = [...(PLATFORM_EXTENDS[p.id] ?? [])].sort().join(",");
    if (a !== b) out.push(`pack ${p.id} extends [${a}] but its ontology extends [${b}]`);
    if (!p.extract && !(p.extends ?? []).length) out.push(`pack ${p.id} has no extractor and extends nothing: it would have no facts`);
    if (p.extract && !p.languages.length) out.push(`pack ${p.id} reads sources but declares no language`);
    for (const l of p.languages) if (!/^[a-z][a-z0-9+#-]*$/.test(l)) out.push(`pack ${p.id}: language ${l} is not a lower-case name`);
    // a pack calibrates its own classifiers only: a cell for another platform's classifier would be applied to it silently
    for (const c of p.calibration ?? []) { const s = classifierSpec(c.classifier); if (!s) out.push(`pack ${p.id}: calibration cell for unknown classifier ${c.classifier}`); else if (s.scope !== p.id) out.push(`pack ${p.id}: calibration cell for ${c.classifier}, a ${s.scope} classifier`); }
  }
  return out;
}
