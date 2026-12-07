// Token budgets: the estimate is an upper bound of real tokenizers, and every agent-facing answer stays within its
// budget (context, overview and every MCP tool), pages through what did not fit, and says what it left out.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";
import { estimateTokens, fitJson, joinedCost, lineCost } from "../src/graph/budget.js";
import { buildContext } from "../src/graph/context.js";
import { buildOverview } from "../src/graph/overview.js";
import { createTools } from "../src/mcp/server.js";
import { isRuntimeRelationship } from "../src/ontology/index.js";

const ROOT = resolve(__dirname, "fixtures/MiniApp");
let r: BuildResult;
beforeAll(async () => { r = await build(ROOT, { out: false }); }, 300_000);

describe("token estimate", () => {
  it("never under-counts the recorded real token counts of library answers", () => {
    const { items } = JSON.parse(readFileSync(resolve(__dirname, "fixtures/tokens.json"), "utf8")) as { items: { s: string; o200k: number; cl100k: number; anthropic: number }[] };
    expect(items.length).toBeGreaterThan(50);
    for (const x of items) expect(estimateTokens(x.s)).toBeGreaterThanOrEqual(Math.max(x.o200k, x.cl100k, x.anthropic));
    // and characters / 4 (the earlier rule) does under-count most of them
    expect(items.filter((x) => x.s.length / 4 < Math.max(x.o200k, x.cl100k, x.anthropic)).length).toBeGreaterThan(items.length / 2);
  });
  it("is additive over lines joined by newlines", () => {
    const lines = ["## Focus", "- **ProfileView** `t:App/ProfileView` · Screen · swiftui:View", "", "  behavior: CALLS ×2", '{"a":[1,2],"b":"x"}'];
    expect(joinedCost(lines.map(lineCost))).toBe(estimateTokens(lines.join("\n")));
  });
});

describe("fitJson", () => {
  const answer = { revision: 3, items: Array.from({ length: 300 }, (_, i) => ({ id: `t:App/Type${i}`, labels: ["Screen", "swiftui:View"] })), uncertain: Array.from({ length: 40 }, (_, i) => `t:App/U${i}`), nested: { list: Array.from({ length: 50 }, (_, i) => i) } };
  it("fits every budget, cuts lists in step and pages through them", () => {
    for (const budget of [40, 80, 200, 1000, 5000, 100000]) {
      const f = fitJson(answer, ["items", "uncertain", "nested.list"], budget);
      expect(estimateTokens(JSON.stringify(f))).toBeLessThanOrEqual(budget);
    }
    const seen: string[] = [];
    let offset = 0;
    for (let page = 0; page < 100; page++) {
      const f = fitJson(answer, ["items"], 800, { offset });
      seen.push(...(f.items as { id: string }[]).map((x) => x.id));
      if (f.truncated?.nextOffset === undefined) break;
      expect(f.truncated.omitted!.items).toBe(300 - f.truncated.nextOffset);
      offset = f.truncated.nextOffset;
    }
    expect(seen).toEqual(answer.items.map((x) => x.id)); // every item exactly once, in order
    const whole = fitJson(answer, ["items", "uncertain"], 1_000_000);
    expect(whole.truncated).toBeUndefined();
    const nested = { revision: 1, nested: answer.nested };
    expect((fitJson(nested, ["nested.list"], 60).nested as { list: number[] }).list.length).toBeLessThan(50);
  });
});

describe("agent context within a hard budget", () => {
  it("every budget and task holds; paging returns every reachable node once", () => {
    const g = r.graph, app = g.view("application");
    const focus = "t:MiniApp/OccursHostViewController";
    for (const task of ["migrate", "impact", "understand"] as const)
      for (const budget of [20, 60, 150, 400, 1000, 4000]) expect(buildContext(g, app, focus, { budget, task }).tokens).toBeLessThanOrEqual(budget);
    // paging: the parts together show every reachable node exactly once
    const all = buildContext(g, app, focus, { budget: 100_000, task: "understand" });
    expect(all.omitted).toBe(0);
    let offset = 0, shown = 0;
    for (let i = 0; i < 200; i++) {
      const c = buildContext(g, app, focus, { budget: 260, task: "understand", offset });
      shown += c.shown;
      if (c.nextOffset === undefined) break;
      expect(c.markdown).toMatch(new RegExp(`offset ${c.nextOffset}`));
      offset = c.nextOffset;
    }
    expect(shown).toBe(all.reachable);
  });
  it("impact follows incoming relationships; several foci share one budget", () => {
    const g = r.graph, app = g.view("application");
    const screens = g.screens().items.map((n) => n.id);
    const target = screens.find((s) => app.inEdges(s).some((e) => e.type.startsWith("app.navigates-to") || e.unified === "app.navigates-to"))!;
    expect(target).toBeDefined();
    const c = buildContext(g, app, target, { task: "impact", budget: 2000 });
    expect(c.reachable).toBeGreaterThan(0);
    expect(c.markdown).toMatch(/## What depends on it/);
    expect(c.markdown).toMatch(/← via/);
    const multi = buildContext(g, app, screens.slice(0, 3), { budget: 600 });
    expect(multi.tokens).toBeLessThanOrEqual(600);
    expect(multi.markdown.match(/^- \*\*/gm)?.length).toBe(3);
  });
  it("names the focus's static behaviour instead of calling it unknown when it has run-time relationships", () => {
    const g = r.graph, app = g.view("application");
    const withBehaviour = g.screens().items.find((n) => app.outEdges(n.id).some((e) => e.status !== "denied" && isRuntimeRelationship(e.unified ?? e.type)))!;
    expect(buildContext(g, app, withBehaviour.id, { budget: 400 }).markdown).toMatch(/behavior \(static; possible at run time\): /);
  });
  it("an exact counter can replace the estimate", () => {
    const g = r.graph, app = g.view("application");
    const chars = (s: string) => s.length; // a strict counter: one token per character
    const c = buildContext(g, app, "t:MiniApp/OccursHostViewController", { budget: 300, count: chars });
    expect(c.markdown.length).toBeLessThanOrEqual(300);
  });
});

describe("workspace overview", () => {
  it("fits its budget, keeps every section represented and counts what did not fit", () => {
    const g = r.graph, app = g.view("application");
    for (const budget of [40, 150, 400, 1500, 8000]) expect(buildOverview(g, app, { budget }).tokens).toBeLessThanOrEqual(budget);
    const o = buildOverview(g, app, { budget: 400 });
    expect(o.markdown).toMatch(/## Workspace/);
    expect(o.sections.screens!.shown).toBeGreaterThan(0);
    const big = buildOverview(g, app, { budget: 100_000 });
    for (const s of Object.values(big.sections)) expect(s.shown).toBe(s.total);
  });
});

describe("MCP answers within their budgets", () => {
  it("every tool answer fits the budget it was given (and the default)", async () => {
    const live = { root: ROOT, revision: 1, current: async () => r, lastDelta: undefined, stale: [], lastReuse: {}, invalidate() {} } as never;
    const tools = createTools(live);
    const T = (n: string) => tools.find((t) => t.name === n)!;
    const screen = r.graph.screens().items[0]!.id;
    const calls: [string, Record<string, unknown>][] = [["find_nodes", { label: "Screen" }], ["get_node", { node: screen }], ["screens", {}], ["neighbors", { node: screen, depth: 3, direction: "both" }], ["unknowns", {}], ["ontology", {}], ["context", { node: screen }], ["overview", {}]];
    for (const [name, args] of calls) for (const budget of [60, 300, 1500, undefined]) {
      const res = (await T(name).run({ ...args, ...(budget ? { budget } : {}) })) as { markdown?: string };
      const text = JSON.stringify(res); // what the client receives: the whole answer, not only its Markdown
      expect(estimateTokens(text), `${name} ${budget}`).toBeLessThanOrEqual(budget ?? (name === "context" ? 1000 : name === "overview" ? 1500 : 4000));
    }
    expect((T("ontology").inputSchema as { properties: Record<string, unknown> }).properties.budget).toBeDefined();
    const page1 = (await T("ontology").run({ budget: 400 })) as { labels: { id: string }[]; truncated: { nextOffset: number } };
    const page2 = (await T("ontology").run({ budget: 400, offset: page1.truncated.nextOffset })) as { labels: { id: string }[] };
    expect(page2.labels[0]!.id).not.toBe(page1.labels[0]!.id);
  });
});
