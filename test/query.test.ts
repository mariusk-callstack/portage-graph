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
