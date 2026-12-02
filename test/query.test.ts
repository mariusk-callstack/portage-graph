// Path-pattern queries: matches agree with typed traversal, hop bounds and node constraints hold, witnesses are paths.
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";
import { estimateTokens } from "../src/graph/budget.js";
import { matchPattern } from "../src/graph/query.js";
import { createTools } from "../src/mcp/server.js";

let r: BuildResult;
beforeAll(async () => { r = await build(resolve(__dirname, "fixtures/MiniApp"), { out: false }); }, 300_000);

describe("path-pattern queries", () => {
  it("one step equals the typed traversal it describes", () => {
    const g = r.graph;
    const res = matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.navigates-to"], max: 3, to: { label: "Screen" } }] });
    expect(res.matches.length).toBeGreaterThan(0);
    for (const s of g.screens().items) {
      const viaTraversal = new Set(g.neighbors(s.id, { types: ["app.navigates-to"], depth: 3 }).filter((x) => x.node.labels.some((l) => l.label === "app.screen" && ["agreed", "single", "resolved"].includes(l.status))).map((x) => x.node.id));
      const viaMatch = new Set(res.matches.filter((m) => m.start === s.id).map((m) => m.end));
      expect([...viaMatch].sort()).toEqual([...viaTraversal].sort());
    }
    for (const m of res.matches) { // each witness is a chain from start to end of at most 3 edges
      expect(m.path.length).toBeGreaterThan(0); expect(m.path.length).toBeLessThanOrEqual(3);
      let at = m.start; for (const e of m.path) { expect([e.from, e.to]).toContain(at); at = e.from === at ? e.to : e.from; }
      expect(at).toBe(m.end);
    }
  });
  it("min hops, a negated label and two steps", () => {
    const g = r.graph;
    const one = matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.navigates-to"], min: 1, max: 1 }] });
    const atLeast2 = matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.navigates-to"], min: 2, max: 3 }] });
    for (const m of atLeast2.matches) expect(m.path.length).toBeGreaterThanOrEqual(2);
    expect(new Set(atLeast2.matches.map((m) => `${m.start}>${m.end}`)).size).toBe(atLeast2.matches.length);
    const notScreen = matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.navigates-to"], to: { not: { label: "Screen" } } }] });
    for (const m of notScreen.matches) expect(g.node(m.end)!.labels.some((l) => l.label === "app.screen" && l.status !== "denied" && l.status !== "disputed")).toBe(false);
    const two = matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.navigates-to"] }, { types: ["app.navigates-to"] }] });
    for (const m of two.matches) expect(m.path.length).toBe(2);
    expect(one.matches.length).toBeGreaterThan(0);
    expect(() => matchPattern(g, { from: { label: "NoSuchLabel" }, steps: [{ types: ["app.calls"] }] })).toThrow(/unknown label/);
    expect(() => matchPattern(g, { from: { label: "Screen" }, steps: [{ types: ["app.no-such"] }] })).toThrow(/unknown relationship/);
  });
  it("the MCP match tool answers within its budget", async () => {
    const live = { root: "/w", revision: 1, current: async () => r, lastDelta: undefined, stale: [], lastReuse: {}, invalidate() {} } as never;
    const t = createTools(live).find((x) => x.name === "match")!;
    for (const budget of [80, 400, 3000]) {
      const res = await t.run({ from: { label: "Screen" }, steps: [{ types: ["app.depends-on", "app.navigates-to"], max: 3 }], budget });
      expect(estimateTokens(JSON.stringify(res))).toBeLessThanOrEqual(budget);
    }
  });
});

describe("application view identity (PG-085)", () => {
  it("a member's edge lifted to its type and the type's own edge to the same target are one edge", async () => {
    const { WorkspaceGraph } = await import("../src/graph/workspace-graph.js");
    const g = new WorkspaceGraph();
    const lab = (label: string, layer: "L4.application" | "L1.language") => ({ label, layer, status: "single" as const, confidence: 0.9, classifiers: ["t"] });
    g.addNode({ id: "t:M/A", kind: "type", name: "A", labels: [lab("app.screen", "L4.application")] } as never);
    g.addNode({ id: "t:M/B", kind: "type", name: "B", labels: [lab("app.screen", "L4.application")] } as never);
    g.addNode({ id: "f:M/A#go()", kind: "function", name: "go()", labels: [lab("swift.method", "L1.language")] } as never);
    const e = (source: string) => ({ id: `${source}|ios.uikit.push|t:M/B`, type: "ios.uikit.push", source, target: "t:M/B", status: "single" as const, confidence: 0.9, classifiers: ["t"] });
    g.addEdge({ id: "t:M/A|lang.has-member|f:M/A#go()", type: "lang.has-member", source: "t:M/A", target: "f:M/A#go()", status: "single", confidence: 1, classifiers: ["t"] });
    g.addEdge(e("t:M/A")); g.addEdge(e("f:M/A#go()"));
    const app = g.view("application");
    const pushes = app.edges().filter((x) => x.type === "ios.uikit.push");
    expect(pushes.map((x) => x.id)).toEqual(["t:M/A|ios.uikit.push|t:M/B"]);
  });
});

describe("ontology signatures on a graph (PG-086)", () => {
  it("reports edges outside their type's domain or range, labels on kinds they do not apply to, and irreflexive self-loops", async () => {
    const { WorkspaceGraph } = await import("../src/graph/workspace-graph.js");
    const { checkSignatures, checkShapes } = await import("../src/ontology/shapes.js");
    const g = new WorkspaceGraph();
    const lab = (label: string) => ({ label, layer: "L1.language" as const, status: "single" as const, confidence: 1, classifiers: ["t"] });
    g.addNode({ id: "t:M/A", kind: "type", name: "A", labels: [lab("swift.class")] } as never);
    g.addNode({ id: "e:M/A#x", kind: "enum-case", name: "x", labels: [lab("swift.property")] } as never);
    const edge = (source: string, type: string, target: string) => ({ id: `${source}|${type}|${target}`, type, source, target, status: "single" as const, confidence: 1, classifiers: ["t"] });
    g.addEdge(edge("e:M/A#x", "fs.contains", "t:M/A"));
    g.addEdge(edge("t:M/A", "lang.inherits", "t:M/A"));
    const res = Object.fromEntries(checkSignatures(g).map((r) => [r.shape, r]));
    expect(Object.keys(res).sort()).toEqual(["applies-to:swift.property", "domain:fs.contains", "irreflexive:lang.inherits", "range:fs.contains"]);
    expect(res["irreflexive:lang.inherits"]!.severity).toBe("violation");
    expect(checkShapes(g).some((r) => r.shape === "domain:fs.contains")).toBe(true);
    expect(checkShapes(g, []).length).toBe(0); // an explicit list checks only that list
  });
});
