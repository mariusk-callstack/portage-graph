// model.roles: offline Apex votes, cached; the build reads the cache only (PG-094).
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { readSnapshot } from "../src/graph/snapshot.js";
import { LlmClient, LlmFatalError, llmConfig, type LlmConfig } from "../src/llm/apex.js";
import { candidates, loadVotes, parseAnswers, runVotes, unanimous, VOTES_FILE } from "../src/llm/role-votes.js";
import { calibrate } from "../src/reconcile/calibration.js";

const KEY = "sk-test-secret-123";
const cfg = (over: Partial<LlmConfig> = {}): LlmConfig => ({ ...llmConfig({}, () => KEY), maxRetries: 2, ...over });
const reply = (content: string, status = 200) => new Response(JSON.stringify({ model: "apex-x", choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 0 } } }), { status });

describe("Apex client", () => {
  it("sends thinking off (reasoning_effort none), temperature 0, the vote's seed, JSON mode, and never follows redirects", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const c = new LlmClient(cfg(), { fetch: (async (url: string, init: RequestInit) => { seen = { url, init }; return reply("{}"); }) as typeof fetch });
    await c.chat([{ role: "user", content: "hi" }], 9);
    const body = JSON.parse(String(seen!.init.body));
    expect(seen!.url).toBe("https://api.callstack.ai/v1/chat/completions");
    expect(body).toMatchObject({ model: "apex", reasoning_effort: "none", temperature: 0, seed: 9, response_format: { type: "json_object" } });
    expect(seen!.init.redirect).toBe("manual");
    expect((seen!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(c.usage).toMatchObject({ requests: 1, inputTokens: 10, outputTokens: 5, reasoningTokens: 0, models: ["apex-x"] });
  });
  it("retries 429 / 5xx, stops on 401 with the key scrubbed from the message", async () => {
    let n = 0;
    const flaky = new LlmClient(cfg(), { fetch: (async () => (++n < 3 ? new Response("busy", { status: 503 }) : reply("{\"answers\":{}}"))) as typeof fetch, sleep: async () => {} });
    expect((await flaky.chat([{ role: "user", content: "x" }])).content).toBe("{\"answers\":{}}");
    expect(flaky.usage.retries).toBe(2);
    const denied = new LlmClient(cfg(), { fetch: (async () => new Response(`bad key ${KEY}`, { status: 401 })) as typeof fetch, sleep: async () => {} });
    const err = await denied.chat([{ role: "user", content: "x" }]).catch((e) => e as Error);
    expect(err).toBeInstanceOf(LlmFatalError);
    expect(err.message).not.toContain(KEY);
    expect(denied.usage.requests).toBe(1);
  });
  it("refuses to start without a key", () => {
    expect(() => new LlmClient(llmConfig({}, () => undefined))).toThrow(LlmFatalError);
  });
});

describe("votes", () => {
  it("parses answers; unknown roles abstain; only agreement of all votes counts", () => {
    const a = parseAnswers('{"answers":{"T1":"app.screen","T2":"none","T3":"ui.thing"}}');
    expect([...a]).toEqual([["T1", "app.screen"], ["T2", "none"], ["T3", "abstain"]]);
    expect(unanimous(["app.screen", "app.screen", "app.screen"])).toBe("app.screen");
    expect(unanimous(["app.screen", "app.screen", "app.component"])).toBeUndefined();
    expect(unanimous(["abstain", "abstain", "abstain"])).toBeUndefined();
    expect(unanimous(["app.screen", "app.screen"])).toBeUndefined();
  });
  it("calibration: every model.roles fact uses the unanimous-vote cell", () => {
    expect(calibrate("model.roles", "app.service", 0.5)).toEqual({ p: 0.91, calibrated: true });
  });
});

describe("model.roles in a build (cache only, reproducible)", () => {
  const dir = mkdtempSync(join(tmpdir(), "pg-votes-"));
  const graphOf = async () => { const { graph } = await readSnapshot(join(dir, ".portage", "graph", "graph.ndjson")); return graph; };
  const canon = (g: Awaited<ReturnType<typeof graphOf>>) => JSON.stringify({ n: g.nodes().map((n) => [n.id, n.labels.map((l) => [l.label, l.status, l.confidence])]).sort(), e: g.edges().map((e) => [e.id, e.status, e.confidence]).sort() });
  let before = "";
  let target = "";
  const role = "app.service";
  /** Every vote names `role` for every type, except seed 9, which says "none" for `split`. */
  let split = "";
  let calls = 0;
  const fake = (async (_url: string, init: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init.body)) as { seed: number; messages: { content: string }[] };
    const user = body.messages[1]!.content;
    const answers: Record<string, string> = {};
    for (const m of user.matchAll(/### (T\d+)\nname: ([^\s(]+)/g)) answers[m[1]!] = body.seed === 9 && m[2] === split ? "none" : role;
    return reply(JSON.stringify({ answers }));
  }) as typeof fetch;

  beforeAll(async () => {
    cpSync(resolve(__dirname, "fixtures/MiniApp"), dir, { recursive: true, filter: (p) => !p.includes(".portage") });
    await build(dir, {});
    before = canon(await graphOf());
  }, 300_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("asks only open types (no role, not test code), writes the cache, and reuses it without calling again", async () => {
    const g = await graphOf();
    const cs = candidates(g);
    expect(cs.length).toBeGreaterThan(1);
    for (const c of cs) expect(c.node.labels.some((l) => ["app.screen", "app.component", "app.service", "app.test", "app.data.model"].includes(l.label) && l.status !== "disputed")).toBe(false);
    // an entry (the app, a widget, an intent) is that entry: never asked (PG-136)
    for (const c of cs) expect(c.node.labels.some((l) => l.label.startsWith("app.entry") && l.status !== "disputed")).toBe(false);
    expect(g.ofKind("type").some((n) => n.labels.some((l) => l.label.startsWith("app.entry")))).toBe(true);
    target = cs[0]!.node.id;
    split = cs[1]!.node.qname ?? cs[1]!.node.name;
    const client = new LlmClient(cfg(), { fetch: fake, sleep: async () => {} });
    const r = await runVotes(dir, g, [], client, { max: 5, batch: 3 });
    expect(r.asked).toBe(5);
    expect(r.calls).toBe(6); // 2 batches x 3 votes
    expect(readFileSync(VOTES_FILE(dir), "utf8")).not.toContain(KEY);
    calls = 0;
    const again = await runVotes(dir, g, [], new LlmClient(cfg(), { fetch: fake }), { max: 5, batch: 3 });
    expect(again).toMatchObject({ asked: 0, reused: 5 });
    expect(calls).toBe(0);
  });

  it("the build applies unanimous votes only, as group llm, and the same cache gives the same graph", async () => {
    const r1 = await build(dir, {});
    const f = r1.store.labelFindings(target).find((x) => x.fact.kind === "label" && x.fact.label === role);
    expect(f?.status).toBe("single");
    expect(r1.store.claimsFor(f!.key).map((c) => [c.classifier, c.group, c.confidence])).toEqual([["model.roles", "llm", 0.9]]);
    const splitId = loadVotes(dir)!.entries.find((e) => e.votes.includes("none"))!.node;
    expect(r1.store.hasLabel(splitId, role)).toBe(false);
    expect(r1.header.stats.modelVotes).toMatchObject({ applied: 4, split: 1, stale: 0 });
    const a = canon(await graphOf());
    await build(dir, {});
    expect(canon(await graphOf())).toBe(a);
    expect(a).not.toBe(before);
  }, 300_000);

  it("a changed declaration makes its votes stale; without the cache the graph is the rule-only graph", async () => {
    const e = loadVotes(dir)!.entries.find((x) => x.node === target)!;
    const p = join(dir, e.file);
    const lines = readFileSync(p, "utf8").split("\n");
    lines.splice(e.line, 0, "    // edited");
    writeFileSync(p, lines.join("\n"));
    const r = await build(dir, {});
    expect(r.header.stats.modelVotes).toMatchObject({ stale: 1 });
    expect(r.store.hasLabel(target, role)).toBe(false);
    lines.splice(e.line, 1);
    writeFileSync(p, lines.join("\n"));
    rmSync(VOTES_FILE(dir));
    await build(dir, {});
    expect(canon(await graphOf())).toBe(before);
    expect(existsSync(VOTES_FILE(dir))).toBe(false);
  }, 300_000);
});
