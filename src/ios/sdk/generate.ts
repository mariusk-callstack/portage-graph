// Generates sdk-types.json: every public top-level type of the installed iOS SDK (class, protocol, struct, enum), its
// Swift name, module and direct supertypes, as the compiler reports them (`swift-symbolgraph-extract`). Not part of a
// build: run it when the SDK changes, and commit the result, so that a graph does not depend on the Xcode installed.
//   npx tsx src/ios/sdk/generate.ts [--jobs 12]
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIND: Record<string, string> = { "swift.class": "c", "swift.protocol": "p", "swift.struct": "s", "swift.enum": "e" };
const TARGET = "arm64-apple-ios18.0";

interface Sym { identifier: { precise: string }; kind: { identifier: string }; pathComponents: string[]; accessLevel: string }
interface Rel { kind: string; source: string; target: string; targetFallback?: string }

async function main() {
  const jobs = Number(process.argv[process.argv.indexOf("--jobs") + 1]) || 12;
  const sdk = spawnSync("xcrun", ["--sdk", "iphoneos", "--show-sdk-path"], { encoding: "utf8" }).stdout.trim();
  const version = spawnSync("xcrun", ["--sdk", "iphoneos", "--show-sdk-version"], { encoding: "utf8" }).stdout.trim();
  const modules = new Set<string>();
  for (const [dir, ext] of [["System/Library/Frameworks", ".framework"], ["usr/lib/swift", ".swiftmodule"]] as const)
    for (const e of readdirSync(join(sdk, dir))) if (e.endsWith(ext) && !e.startsWith("_")) modules.add(e.slice(0, -ext.length));
  // the modules Swift imports implicitly (Task, AsyncStream, Regex), and the test frameworks of the platform (XCTestCase)
  for (const m of ["_Concurrency", "_StringProcessing"]) modules.add(m);
  const devFrameworks = join(sdk, "../../Library/Frameworks");
  for (const m of ["XCTest", "Testing"]) modules.add(m);
  const out = mkdtempSync(join(tmpdir(), "pg-sdk-"));
  const list = [...modules].sort();
  let next = 0, done = 0;
  const failed: string[] = [];
  const worker = async () => {
    while (next < list.length) {
      const m = list[next++]!;
      const ok = await new Promise<boolean>((res) => {
        const p = spawn("xcrun", ["swift-symbolgraph-extract", "-module-name", m, "-target", TARGET, "-sdk", sdk, "-F", devFrameworks, "-I", join(sdk, "../../usr/lib"), "-output-dir", out, "-minimum-access-level", "public"], { stdio: "ignore" });
        p.on("close", (code) => res(code === 0));
      });
      if (!ok) failed.push(m);
      if (++done % 25 === 0) process.stderr.write(`${done}/${list.length}\n`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));

  // name → module → entry; a precise id is declared in one module's own graph (`<Module>.symbols.json`)
  const types = new Map<string, Map<string, { k: string; s?: string[] }>>();
  // a module's own graph is <Module>.symbols.json; the implicitly imported _Concurrency / _StringProcessing write theirs as <Module>@Swift
  for (const f of readdirSync(out).filter((x) => /^([^@]+|_\w+@Swift)\.symbols\.json$/.test(x)).sort()) {
    const module = f.slice(0, -".symbols.json".length).replace(/@Swift$/, "");
    const g = JSON.parse(readFileSync(join(out, f), "utf8")) as { symbols: Sym[]; relationships: Rel[] };
    const byId = new Map(g.symbols.map((s) => [s.identifier.precise, s]));
    const supers = new Map<string, string[]>();
    for (const r of g.relationships) {
      if (r.kind !== "inheritsFrom" && r.kind !== "conformsTo") continue;
      const src = byId.get(r.source);
      if (!src || src.pathComponents.length !== 1) continue;
      const k = KIND[src.kind.identifier];
      // a class keeps its superclass; a protocol keeps the protocols it refines (conformances of classes are not hierarchy)
      if (!((k === "c" && r.kind === "inheritsFrom") || (k === "p" && r.kind === "conformsTo"))) continue;
      const t = byId.get(r.target)?.pathComponents.join(".") ?? r.targetFallback?.split(".").pop();
      if (!t || t.startsWith("_")) continue;
      (supers.get(r.source) ?? supers.set(r.source, []).get(r.source)!).push(t);
    }
    for (const s of g.symbols) {
      const k = KIND[s.kind.identifier];
      const name = s.pathComponents[0]!;
      if (!k || s.pathComponents.length !== 1 || (s.accessLevel !== "public" && s.accessLevel !== "open") || name.startsWith("_")) continue;
      const byMod = types.get(name) ?? types.set(name, new Map()).get(name)!;
      if (byMod.has(module)) continue;
      const sup = [...new Set(supers.get(s.identifier.precise) ?? [])].sort();
      byMod.set(module, { k, ...(sup.length ? { s: sup } : {}) });
    }
  }
  rmSync(out, { recursive: true, force: true });
  // compact: name → [module, kind, ...supers] per module
  const json: Record<string, (string | string[])[][]> = {};
  for (const name of [...types.keys()].sort()) json[name] = [...types.get(name)!].sort(([a], [b]) => a.localeCompare(b)).map(([m, e]) => [m, e.k, ...(e.s ?? [])]);
  const file = join(dirname(fileURLToPath(import.meta.url)), "sdk-types.json");
  writeFileSync(file, JSON.stringify({ sdk: `iphoneos${version}`, target: TARGET, failed: failed.sort(), types: json }) + "\n");
  process.stderr.write(`${Object.keys(json).length} type names from ${list.length - failed.length} modules (${failed.length} failed) → ${file}\n`);
}
void main();
