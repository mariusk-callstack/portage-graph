// ios.model.navigation: offline Apex votes on unresolved navigation calls, cached; the build reads the cache only (PG-096).
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { readSnapshot } from "../src/graph/snapshot.js";
import { LlmClient, llmConfig, type LlmConfig } from "../src/llm/apex.js";
import { coveredSites, loadNavVotes, NAV_VOTES_FILE, navSites, navUnanimous, parseNavAnswers, runNavVotes } from "../src/llm/nav-votes.js";
import { calibrate } from "../src/reconcile/calibration.js";

const KEY = "sk-test-secret-456";
const cfg = (over: Partial<LlmConfig> = {}): LlmConfig => ({ ...llmConfig({}, () => KEY), maxRetries: 2, ...over });
const reply = (content: string) => new Response(JSON.stringify({ model: "apex-x", choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });

// a present whose argument the rules cannot type (a lookup behind a container), a sheet built by a stored closure, and
// an already resolved push (not asked)
const FIXTURE = `import UIKit
import SwiftUI

final class ModelNavSettings: UIViewController {}
final class ModelNavAbout: UIViewController {}
final class ModelNavHome: UIViewController {
  lazy var screens: [String: () -> UIViewController] = ["settings": { ModelNavSettings() }, "about": { ModelNavAbout() }]
  func openSettings() {
    guard let next = screens["settings"]?() else { return }
    present(UINavigationController(rootViewController: next), animated: true)
  }
  lazy var dialogs: [String: (UIAlertController.Style) -> UIViewController] = ["warn": { UIAlertController(title: "Warn", message: nil, preferredStyle: $0) }]
  func warn() {
    let style: UIAlertController.Style = .alert
    guard let dialog = dialogs["warn"]?(style) else { return }
    present(dialog, animated: true)
  }
  func openAbout() {
    navigationController?.pushViewController(ModelNavAbout(), animated: true)
  }
}

struct ModelNavPane: View { var body: some View { Text("pane") } }
struct ModelNavRoot: View {
  @State var shown = false
  let make: () -> AnyView = { AnyView(ModelNavPane()) }
  var body: some View {
    VStack {
      Text("root").sheet(isPresented: $shown) { make() }
      NavigationLink(value: 1) { ModelNavPane() }
    }
  }
}
`;

describe("navigation votes", () => {
  it("parses answers; only a unanimous answer naming a listed candidate counts", () => {
    expect([...parseNavAnswers('```json\n{"answers":{"S1":" A ","S2":"unknown","S3":4}}\n```')]).toEqual([["S1", "A"], ["S2", "unknown"]]);
    const candidates = [{ name: "A", id: "t:A" }, { name: "B", id: "t:B" }];
    expect(navUnanimous({ votes: ["A", "A", "A"], candidates })).toEqual({ name: "A", id: "t:A" });
    expect(navUnanimous({ votes: ["A", "A", "B"], candidates })).toBeUndefined();
    expect(navUnanimous({ votes: ["C", "C", "C"], candidates })).toBeUndefined();
    expect(navUnanimous({ votes: ["unknown", "unknown", "unknown"], candidates })).toBeUndefined();
    expect(navUnanimous({ votes: ["A", "A"], candidates })).toBeUndefined();
  });
  it("calibration: model navigation edges use the measured cell", () => {
    expect(calibrate("ios.model.navigation", "ios.uikit.present", 0.8).calibrated).toBe(true);
  });
});

describe("ios.model.navigation in a build (cache only, reproducible)", () => {
  const dir = mkdtempSync(join(tmpdir(), "pg-navvotes-"));
  const file = "Sources/MiniApp/ModelNav.swift";
  const graphFile = () => join(dir, ".portage", "graph", "graph.ndjson");
  const claimsFile = () => join(dir, ".portage", "graph", "claims.ndjson");
  const graphOf = async () => (await readSnapshot(graphFile())).graph;
  const canon = (g: Awaited<ReturnType<typeof graphOf>>) => JSON.stringify({ n: g.nodes().map((n) => [n.id, n.labels.map((l) => [l.label, l.status, l.confidence])]).sort(), e: g.edges().map((e) => [e.id, e.status, e.confidence]).sort() });
  let before = "";
  let calls = 0;
  /** Answers the candidate the test expects: the settings screen for UIKit, the pane for SwiftUI. */
  const fake = (async (_url: string, init: RequestInit) => {
    calls++;
    const user = (JSON.parse(String(init.body)) as { messages: { content: string }[] }).messages[1]!.content;
    const answers: Record<string, string> = {};
    for (const m of user.matchAll(/### (S\d+)\n[^\n]*\n[^\n]*\ncandidates: ([^\n]*)\n```\w+\n([\s\S]*?)\n```/g)) {
      const cands = m[2]!.split(" | ");
      answers[m[1]!] = /dialogs\[/.test(m[3]!) ? (cands.find((c) => c === "UIAlertController") ?? "unknown") : cands.find((c) => /ModelNavSettings|ModelNavPane/.test(c)) ?? "unknown";
    }
    return reply(JSON.stringify({ answers }));
  }) as typeof fetch;

  beforeAll(async () => {
    cpSync(resolve(__dirname, "fixtures/MiniApp"), dir, { recursive: true, filter: (p) => !p.includes(".portage") });
    writeFileSync(join(dir, file), FIXTURE);
    await build(dir, {});
    before = canon(await graphOf());
  }, 300_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the unresolved calls (not the typed push), with candidates from the graph", async () => {
    const g = await graphOf();
    const sites = navSites(dir, g, await coveredSites(claimsFile())).filter((s) => s.file === file);
    const byKind = Object.fromEntries(sites.filter((s) => s.source.name !== "warn()").map((s) => [s.kind.id, s]));
    expect(sites.map((s) => `${s.kind.id} ${s.source.name}`).sort()).toEqual(["present openSettings()", "present warn()", "sheet body"]);
    expect(byKind.present!.candidates.map((c) => c.name)).toEqual(expect.arrayContaining(["ModelNavSettings", "ModelNavAbout"]));
    expect(byKind.present!.candidates.map((c) => c.name)).not.toContain("ModelNavHome");
    // containers are never candidates (the answer is their root); a value NavigationLink's closure is its label: not asked
    expect(byKind.present!.candidates.map((c) => c.name)).not.toContain("UINavigationController");
    expect(byKind.present!.source.name).toBe("openSettings()");
    expect(byKind.sheet!.candidates.map((c) => c.name)).toContain("ModelNavPane");
  });

  it("asks once, writes the cache without the key, and reuses it", async () => {
    const g = await graphOf();
    const r = await runNavVotes(dir, g, claimsFile(), new LlmClient(cfg(), { fetch: fake, sleep: async () => {} }));
    expect(r.asked).toBeGreaterThanOrEqual(2);
    expect(r.calls).toBe(Math.ceil(r.asked / 8) * 3);
    expect(readFileSync(NAV_VOTES_FILE(dir), "utf8")).not.toContain(KEY);
    calls = 0;
    const again = await runNavVotes(dir, g, claimsFile(), new LlmClient(cfg(), { fetch: fake }));
    expect(again).toMatchObject({ asked: 0, reused: r.asked });
    expect(calls).toBe(0);
  });

  it("the build emits unanimous answers as model edges, and the same cache gives the same graph", async () => {
    const r = await build(dir, {});
    const g = await graphOf();
    const present = g.edges().find((e) => e.type === "ios.uikit.present" && e.target.endsWith("ModelNavSettings") && e.source.includes("openSettings"));
    expect(present).toBeDefined();
    expect(present!.attrs).toMatchObject({ via: "model", presentation: "modal" });
    const sheet = g.edges().find((e) => e.type === "ios.swiftui.sheet" && e.target.endsWith("ModelNavPane") && e.claims.length);
    expect(sheet).toBeDefined();
    // an answer naming an alert is a dialog, as the rules record it
    const dialog = g.edges().find((e) => e.source.includes("warn()") && e.attrs?.via === "model");
    expect(dialog?.type).toBe("ios.uikit.present-dialog");
    const f = r.store.edgeFindings?.(present!.source)?.find((x) => x.fact.kind === "edge" && x.fact.target === present!.target);
    if (f) expect(r.store.claimsFor(f.key).map((c) => [c.classifier, c.group])).toEqual([["ios.model.navigation", "llm"]]);
    expect(r.header.stats.modelNavigationVotes).toMatchObject({ stale: 0 });
    expect((r.header.stats.modelNavigationVotes as { emitted: number }).emitted).toBeGreaterThanOrEqual(2);
    const a = canon(g);
    await build(dir, {});
    expect(canon(await graphOf())).toBe(a);
    expect(a).not.toBe(before);
  }, 300_000);

  it("an edited excerpt makes its vote stale; without the cache the graph is the rule-only graph", async () => {
    const p = join(dir, file);
    const src = readFileSync(p, "utf8");
    writeFileSync(p, src.replace("else { return }", "else { return } // edited"));
    const r = await build(dir, {});
    expect((r.header.stats.modelNavigationVotes as { stale: number }).stale).toBeGreaterThanOrEqual(1);
    expect((await graphOf()).edges().some((e) => e.type === "ios.uikit.present" && e.target.endsWith("ModelNavSettings") && e.source.includes("openSettings"))).toBe(false);
    writeFileSync(p, src);
    rmSync(NAV_VOTES_FILE(dir));
    expect(loadNavVotes(dir)).toBeUndefined();
    await build(dir, {});
    expect(canon(await graphOf())).toBe(before);
    expect(existsSync(NAV_VOTES_FILE(dir))).toBe(false);
  }, 300_000);
});
