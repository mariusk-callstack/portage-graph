import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import type { PlatformId } from "../src/ontology/types.js";
import type { PlatformPack } from "../src/platform/pack.js";
import { detectPlatforms, resolvePacks, validatePacks } from "../src/platform/registry.js";

const made: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "pg-plat-")); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// stand-ins for packs that do not exist yet: only the composition logic is under test
const fake = (id: string, ext?: string[]): PlatformPack => ({ id: id as PlatformId, name: id, languages: [], ...(ext ? { extends: ext as PlatformId[] } : {}), detect: () => undefined, classifiers: [] });

describe("platform packs", () => {
  it("the shipped packs agree with the ontology", () => {
    expect(validatePacks()).toEqual([]);
  });
  it("detects iOS from an Xcode project or a Swift package", () => {
    const d = detectPlatforms(resolve(__dirname, "fixtures/MiniApp"));
    expect(d.packs.map((p) => p.pack)).toEqual(["ios"]);
    expect(d.packs[0]!.evidence.join(" ")).toMatch(/Package\.swift/);
  });
  it("recognises platforms it cannot analyse yet, and a build says so instead of producing a partial graph", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "react-native": "0.76.0", expo: "52.0.0" } }));
    mkdirSync(join(dir, "app"));
    writeFileSync(join(dir, "app", "profile.tsx"), "export default function Profile() { return null }\n");
    const d = detectPlatforms(dir);
    expect(d.packs).toEqual([]);
    expect(d.unsupported.map((u) => u.id)).toEqual(["react-native", "expo"]);
    await expect(build(dir, { out: false })).rejects.toThrow(/no supported platform.*React Native/);
  });
  it("an extension runs after its base and brings it along (Expo extends React Native, it does not duplicate it)", () => {
    const packs = [fake("rn"), fake("expo", ["rn"]), fake("android")];
    expect(resolvePacks(["expo" as PlatformId], packs).map((p) => p.id)).toEqual(["rn", "expo"]);
    expect(resolvePacks(["android", "expo"] as PlatformId[], packs).map((p) => p.id)).toEqual(["android", "rn", "expo"]);
    expect(() => resolvePacks(["a" as PlatformId], [fake("a", ["b"]), fake("b", ["a"])])).toThrow(/cycle/);
    expect(() => resolvePacks(["kmp" as PlatformId], packs)).toThrow(/no platform pack kmp/);
  });
  it("an extension pack without an extractor needs a base", () => {
    expect(validatePacks([{ ...fake("ios"), extract: undefined }]).join(" ")).toMatch(/no extractor and extends nothing/);
  });
});
