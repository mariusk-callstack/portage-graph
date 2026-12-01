// PG-013: a second platform pack (test-only, test/stub-pack.ts) runs through the shared pipeline with nothing
// platform-specific in shared code: its vocabulary validates, its nodes validate, its unification lands on the shared
// app.* concepts, and the shared views treat its test code and structure as the iOS pack's.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, structural, type BuildResult } from "../src/build.js";
import { GraphNodeSchema, SnapshotLineSchema } from "../src/graph/schema.js";
import { NodeRegistry } from "../src/model/nodes.js";
import { CONCEPTS, concept, labelDisplay, PLATFORM_EXTENDS, PLATFORM_IDS, testLabels, validateOntology } from "../src/ontology/index.js";
import type { PlatformId } from "../src/ontology/types.js";
import { detectPlatforms, PACKS, registerPack, validatePacks } from "../src/platform/registry.js";
import { STUB, STUB_ONTOLOGY, stubPack } from "./stub-pack.js";

const ROOT = resolve(__dirname, "fixtures/StubApp");
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const t = (name: string) => `t:StubApp/${name}`;

describe("a second platform pack through the shared pipeline", () => {
  let r: BuildResult, out: string;
  beforeAll(async () => {
    registerPack(stubPack);
    out = mkdtempSync(join(tmpdir(), "pg-stub-")); made.push(out);
    r = await build(ROOT, { out });
  });

  it("registering it extends the ontology, which still validates, and the packs agree with it", () => {
    expect(PLATFORM_IDS).toContain(STUB);
    expect(PLATFORM_EXTENDS[STUB]).toEqual([]);
    expect(validateOntology().filter((i) => i.severity === "error")).toEqual([]);
    expect(validatePacks()).toEqual([]);
    expect(PACKS.map((p) => p.id)).toEqual(["ios", STUB]);
    // its written forms follow the shared rules: <platform>.arch.* → the platform, <platform>.<framework>.* → the framework
    expect(labelDisplay("stub.arch.screen")).toBe("stub:Screen");
    expect(labelDisplay("stub.testing.case")).toBe("testing:StubTestCase");
    expect(labelDisplay("stubscript.class")).toBe("stubscript:Class");
  });

  it("is detected, and a build runs only it", () => {
    expect(detectPlatforms(ROOT).packs.map((d) => d.pack)).toEqual([STUB]);
    expect(r.header.platforms).toEqual([STUB]);
    expect(r.undeclaredReads).toEqual({});
  });

  it("its nodes validate, in its own language", () => {
    const home = r.graph.node(t("Home"))!;
    expect(home.language).toBe("stubscript");
    for (const n of r.graph.nodes()) expect(GraphNodeSchema.safeParse(n).success).toBe(true);
    for (const line of readFileSync(join(out, "graph.ndjson"), "utf8").split("\n").filter(Boolean)) expect(SnapshotLineSchema.safeParse(JSON.parse(line)).success).toBe(true);
    // a language no active pack declares is refused by the build's registry; the schema itself takes any language name
    expect(GraphNodeSchema.safeParse({ id: "t:X/Y", kind: "type", name: "Y", language: "kotlin" }).success).toBe(true);
    const reg = new NodeRegistry({ languages: new Set(stubPack.languages) });
    expect(() => reg.add({ id: "t:X/Y", kind: "type", name: "Y", language: "kotlin" })).toThrow(/language kotlin is not declared/);
  });

  it("its unification lands on the shared app.* concepts", () => {
    const labels = (id: string) => r.graph.node(id)!.labels.map((l) => l.label).sort();
    expect(labels(t("Home"))).toEqual(["app.screen", "stub.arch.screen", "stubscript.class"]);
    expect(labels(t("HomeTest"))).toEqual(["app.test", "stub.testing.case", "stubscript.class"]);
    expect(r.graph.screens().items.map((n) => n.id)).toEqual([t("Detail"), t("Home")]);
    const screen = r.graph.node(t("Home"))!.labels.find((l) => l.label === "app.screen")!;
    expect(screen.attrs).toMatchObject({ platform: STUB, rule: "u.stub.screen", sourceSemantics: "stub.arch.screen" });
    // its relationship refines the shared navigation relationship
    const e = r.graph.edges().find((x) => x.type === "stub.arch.opens")!;
    expect([e.source, e.target, e.unified, e.attrs?.presentation]).toEqual([t("Home"), t("Detail"), "app.navigates-to", "push"]);
  });

  it("the shared views work for it: application graph, test code left out on request", () => {
    expect(testLabels()).toContain("stub.testing.case");
    const app = r.graph.view("application");
    expect(app.nodes().map((n) => n.id).sort()).toEqual([t("Detail"), t("Home"), t("HomeTest")]);
    expect(app.edges().map((e) => `${e.unified} ${e.source} -> ${e.target}`)).toEqual([`app.navigates-to ${t("Home")} -> ${t("Detail")}`]);
    expect(r.graph.view("application", { tests: false }).nodes().map((n) => n.id).sort()).toEqual([t("Detail"), t("Home")]);
    expect(r.graph.view("platform").nodes().length).toBe(3);
    expect(r.graph.view("source").node(t("Home"))!.labels.map((l) => l.label)).toEqual(["stubscript.class"]);
  });

  it("the structure split in build reads its structure namespace", () => {
    const isStructure = structural([stubPack]);
    expect(isStructure("stubscript.class")).toBe(true);
    expect(isStructure("lang.calls")).toBe(true);
    expect(isStructure("stub.arch.screen")).toBe(false);
    expect(isStructure("swift.struct")).toBe(false); // iOS structure is iOS's, not the stub's
    expect(structural()("swift.struct")).toBe(true);
  });

  it("a pack whose ontology breaks the rules is refused and leaves nothing behind", () => {
    const before = { concepts: CONCEPTS.length, platforms: [...PLATFORM_IDS], packs: PACKS.length };
    const bad = "stub2" as PlatformId;
    const twoPlatforms = { ...stubPack, id: bad, ontology: { platform: bad, concepts: [{ ...STUB_ONTOLOGY.concepts![2]!, id: "stub2.arch.screen", scope: bad }], unification: [{ id: "u.stub2.screen", target: "app.screen", from: ["stub2.arch.screen", "stub.arch.screen"], condition: "always", preserved: [], ceiling: 0.9 }], classifiers: [] } };
    expect(() => registerPack(twoPlatforms)).toThrow(/a rule unifies the evidence of exactly one platform/);
    const outOfScope = { ...stubPack, id: bad, ontology: { platform: bad, concepts: [{ ...STUB_ONTOLOGY.concepts![0]!, id: "stub2.thing", scope: "core" as const }] } };
    expect(() => registerPack(outOfScope)).toThrow(/a platform adds only its own vocabulary/);
    const badCalibration = { ...stubPack, id: bad, ontology: undefined, languages: ["stubscript"], calibration: [{ classifier: "swift.syntax.references", fact: "lang.calls", accuracy: 0.5, n: 1, source: "test" }] };
    expect(() => registerPack(badCalibration)).toThrow(/calibration cell for swift.syntax.references, a ios classifier/);
    expect({ concepts: CONCEPTS.length, platforms: [...PLATFORM_IDS], packs: PACKS.length }).toEqual(before);
    expect(concept("stub2.arch.screen")).toBeUndefined();
    expect(validateOntology().filter((i) => i.severity === "error")).toEqual([]);
  });
});
