// What resource bundles and tables declare: asset catalog entries, localized string keys, Core Data entities. Each
// becomes a resource node in the source graph (a declaration inside a resource file), so code and other resources
// can point at it and coverage can be counted.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";

export type AssetKind = "image" | "color" | "app-icon" | "symbol" | "data";
export interface Asset { catalog: string; name: string; kind: AssetKind; path: string }
export interface StringKey { file: string; table: string; key: string; language?: string }
export interface Entity { model: string; name: string; className?: string; parent?: string }
/** One key of a code-signing entitlements plist; `values` are its strings (app group ids, domains), `on` a boolean value. */
export interface Entitlement { file: string; key: string; values: string[]; on?: boolean }
/** A SiriKit intent definition entry and the declarations Xcode generates from it at build time. */
export interface IntentDef { file: string; name: string; kind: "intent" | "type" | "enum"; generated: { name: string; kind: "class" | "protocol" | "enum"; base?: string }[] }
export interface ResourceContents { assets: Asset[]; strings: StringKey[]; entities: Entity[]; entitlements: Entitlement[]; intents: IntentDef[] }

const ASSET_KIND: Record<string, AssetKind> = { imageset: "image", colorset: "color", appiconset: "app-icon", symbolset: "symbol", dataset: "data", iconset: "app-icon" };

function readJson(p: string): Record<string, unknown> | undefined { try { return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>; } catch { return undefined; } }

/** Entries of an .xcassets catalog; folders with `provides-namespace` prefix their entries' names. */
export function readAssetCatalog(root: string, catalog: string): Asset[] {
  const out: Asset[] = [];
  const walk = (rel: string, prefix: string, depth: number) => {
    let entries: string[];
    try { entries = readdirSync(join(root, rel)); } catch { return; }
    for (const e of entries.sort()) {
      const p = `${rel}/${e}`;
      const dot = e.lastIndexOf(".");
      const ext = dot > 0 ? e.slice(dot + 1) : "";
      if (ASSET_KIND[ext]) { out.push({ catalog, name: prefix + e.slice(0, dot), kind: ASSET_KIND[ext]!, path: p }); continue; }
      if (depth > 8 || ext) continue;
      try { if (!statSync(join(root, p)).isDirectory()) continue; } catch { continue; }
      const ns = (readJson(join(root, p, "Contents.json"))?.properties as Record<string, unknown> | undefined)?.["provides-namespace"] === true;
      walk(p, ns ? `${prefix}${e}/` : prefix, depth + 1);
    }
  };
  walk(catalog, "", 0);
  return out;
}

function decode(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString("utf16le", 2);
  if (buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString("utf16le"); }
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}
const unescape = (s: string) => s.replace(/\\(["\\])/g, "$1");

/** Keys of a localization table. `.strings`: `"key" = "value";` (UTF-8 or UTF-16); `.stringsdict`: top-level plist keys; `.xcstrings`: the `strings` object. */
export function readStringKeys(root: string, file: string): StringKey[] {
  let text: string;
  try { text = decode(readFileSync(join(root, file))); } catch { return []; }
  const language = /([^/]+)\.lproj\//.exec(file)?.[1];
  const table = file.split("/").pop()!.replace(/\.(strings|stringsdict|xcstrings)$/, "");
  const keys = new Set<string>();
  if (file.endsWith(".xcstrings")) { try { for (const k of Object.keys((JSON.parse(text) as { strings?: object }).strings ?? {})) keys.add(k); } catch { /* malformed */ } }
  else if (file.endsWith(".stringsdict")) {
    const body = /<dict>([\s\S]*)<\/dict>\s*<\/plist>/.exec(text)?.[1] ?? "";
    let depth = 0;
    for (const m of body.matchAll(/<(\/?)dict>|<key>([^<]*)<\/key>/g)) { if (m[1] === "/") depth--; else if (m[0] === "<dict>") depth++; else if (depth === 0 && m[2] !== undefined) keys.add(m[2]); }
  } else {
    const noComments = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of noComments.matchAll(/"((?:[^"\\]|\\.)*)"\s*=\s*"(?:[^"\\]|\\.)*"\s*;/g)) keys.add(unescape(m[1]!));
  }
  return [...keys].map((key) => ({ file, table, key, ...(language ? { language } : {}) }));
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", isArray: (name) => name === "entity" });

/** Entities of a Core Data model bundle (the current version when .xccurrentversion names one, else every version). */
export function readEntities(root: string, model: string): Entity[] {
  const dir = join(root, model);
  let versions: string[] = [];
  if (model.endsWith(".xcdatamodel")) versions = [""];
  else {
    try { versions = readdirSync(dir).filter((e) => e.endsWith(".xcdatamodel")).sort(); } catch { return []; }
    const cur = /<string>([^<]+\.xcdatamodel)<\/string>/.exec(existsSync(join(dir, ".xccurrentversion")) ? readFileSync(join(dir, ".xccurrentversion"), "utf8") : "")?.[1];
    if (cur && versions.includes(cur)) versions = [cur];
  }
  const out = new Map<string, Entity>();
  for (const v of versions) {
    let doc: Record<string, unknown>;
    try { doc = xml.parse(readFileSync(join(dir, v, "contents"), "utf8")) as Record<string, unknown>; } catch { continue; }
    const ents = ((doc.model as Record<string, unknown> | undefined)?.entity ?? []) as Record<string, string>[];
    for (const e of ents) if (e["@name"]) out.set(e["@name"], { model, name: e["@name"], ...(e["@representedClassName"] ? { className: e["@representedClassName"] } : {}), ...(e["@parentEntity"] ? { parent: e["@parentEntity"] } : {}) });
  }
  return [...out.values()];
}

export function readResourceContents(root: string, files: string[]): ResourceContents {
  const assets = files.filter((f) => f.endsWith(".xcassets")).flatMap((f) => readAssetCatalog(root, f));
  const strings = files.filter((f) => /\.(strings|stringsdict|xcstrings)$/.test(f)).flatMap((f) => readStringKeys(root, f));
  const entities = files.filter((f) => /\.xcdatamodeld?$/.test(f)).flatMap((f) => readEntities(root, f));
  const entitlements = files.filter((f) => f.endsWith(".entitlements")).flatMap((f) => readEntitlements(root, f));
  const intents = files.filter((f) => f.endsWith(".intentdefinition")).flatMap((f) => readIntentDefinition(root, f));
  return { assets, strings, entities, entitlements, intents };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const plist = (path: string): any => { try { return JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] })); } catch { return undefined; } };
/** `$(TeamIdentifierPrefix)group.x` → `group.x`: build-setting prefixes are not part of the identifier code names. */
const unprefix = (s: string) => s.replace(/^\$\([A-Za-z_]+\)\.?/, "");

/** Keys of an entitlements plist (app groups, keychain groups, associated domains, push, iCloud, …). */
export function readEntitlements(root: string, file: string): Entitlement[] {
  const d = plist(join(root, file));
  if (!d || typeof d !== "object") return [];
  return Object.entries(d as Record<string, unknown>).map(([key, v]) => {
    const values = (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string").map(unprefix);
    return { file, key, values, ...(typeof v === "boolean" ? { on: v } : {}) };
  });
}

/**
 * Custom intents, types and enums of a SiriKit .intentdefinition, with what Xcode generates for each: an intent X gives
 * XIntent (an INIntent), XIntentHandling (its handler protocol), XIntentResponse (an INIntentResponse) and
 * XIntentResponseCode; a custom type gives a class (an INObject); an enum gives an enum. System intents generate nothing.
 */
export function readIntentDefinition(root: string, file: string): IntentDef[] {
  const d = plist(join(root, file));
  if (!d) return [];
  const out: IntentDef[] = [];
  for (const i of (d.INIntents ?? []) as Record<string, unknown>[]) {
    const n = i.INIntentName as string | undefined;
    if (!n || (i.INIntentType && i.INIntentType !== "Custom")) continue;
    out.push({ file, name: n, kind: "intent", generated: [
      { name: `${n}Intent`, kind: "class", base: "INIntent" }, { name: `${n}IntentHandling`, kind: "protocol", base: "NSObjectProtocol" },
      { name: `${n}IntentResponse`, kind: "class", base: "INIntentResponse" }, { name: `${n}IntentResponseCode`, kind: "enum" },
    ] });
  }
  for (const t of (d.INTypes ?? []) as Record<string, unknown>[]) { const n = t.INTypeName as string | undefined; if (n) out.push({ file, name: n, kind: "type", generated: [{ name: n, kind: "class", base: "INObject" }] }); }
  for (const e of (d.INEnums ?? []) as Record<string, unknown>[]) { const n = e.INEnumName as string | undefined; if (n) out.push({ file, name: n, kind: "enum", generated: [{ name: n, kind: "enum" }] }); }
  return out;
}
