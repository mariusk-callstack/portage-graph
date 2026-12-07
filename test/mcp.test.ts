import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Drives the real server over stdio, as an MCP client would.
const ROOT = resolve(__dirname, "fixtures/MiniApp");
let dir: string;
let proc: ReturnType<typeof spawn>;
let buf = "";
const waiting = new Map<number, (m: Record<string, unknown>) => void>();
let next = 1;
const call = (method: string, params: object = {}) => new Promise<Record<string, unknown>>((res) => { const id = next++; waiting.set(id, res); proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
const tool = async (name: string, args: object = {}) => { const r = (await call("tools/call", { name, arguments: args })).result as { structuredContent?: Record<string, unknown>; isError?: boolean; content: { text: string }[] }; if (r.isError) throw new Error(r.content[0]!.text); return r.structuredContent!; };

describe("MCP server", () => {
  beforeAll(async () => {
    dir = mkdtempSync(`${tmpdir()}/pg-mcp-`);
    cpSync(ROOT, dir, { recursive: true });
    proc = spawn(process.execPath, ["--import", "tsx", resolve(__dirname, "../src/cli/main.ts"), "mcp", "--root", dir], { stdio: ["pipe", "pipe", "pipe"] });
    proc.stdout!.on("data", (d: Buffer) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); }
    });
  }, 60_000);
  afterAll(() => { proc?.kill(); rmSync(dir, { recursive: true, force: true }); });

  it("initializes and lists tools", async () => {
    const init = (await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })).result as { serverInfo: { name: string }; capabilities: object };
    expect(init.serverInfo.name).toBe("portage-graph");
    proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const tools = ((await call("tools/list")).result as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["status", "find_nodes", "get_node", "neighbors", "path", "unknowns", "ontology", "classify_domain", "rebuild"]));
  }, 120_000);

  it("answers from memory with revision, classifications per dimension and uncertainty", async () => {
    const found = await tool("find_nodes", { label: "Screen", budget: 100000, view: "application" });
    expect((found.items as { id: string }[]).map((x) => x.id)).toContain("t:MiniApp/SettingsScreenController");
    const node = await tool("get_node", { node: "SettingsScreenController" });
    const c = node.classifications as Record<string, { label: string; confidence: number | null; basis?: string }[]>;
    expect(c.language!.map((x) => x.label)).toContain("swift:Class");
    expect(c.framework!.map((x) => x.label)).toContain("uikit:ViewController");
    expect(c.architectural!.map((x) => x.label)).toContain("Screen");
    expect(c.behavioral).toEqual([expect.objectContaining({ label: "unknown", confidence: null })]); // deferred dimension
    expect(node.revision).toBe(1);
  }, 120_000);

  it("records a domain classification and applies it in the next revision", async () => {
    const rec = await tool("classify_domain", { node: "SettingsScreenController", name: "Settings", confidence: 0.7, note: "test" });
    expect(rec.recorded).toMatchObject({ label: "domain:Settings", confidence: 0.7 });
    const node = await tool("get_node", { node: "SettingsScreenController" });
    expect(node.revision).toBe(2);
    expect((node.classifications as Record<string, { label: string; confidence: number; by: string[] }[]>).domain).toEqual([expect.objectContaining({ label: "domain:Settings", confidence: 0.7, by: ["model.domain"] })]);
  }, 120_000);

  it("lists unknowns and the vocabulary", async () => {
    const u = await tool("unknowns");
    expect((u.counts as { dynamicReferences: number }).dynamicReferences).toBeGreaterThan(0);
    const o = await tool("ontology", { search: "lifecycle" });
    expect((o.labels as { label: string }[]).map((x) => x.label)).toContain("uikit:LifecycleMethod");
    expect((o.dimensions as { id: string }[]).map((d) => d.id)).toEqual(["physical", "language", "framework", "architectural", "domain", "behavioral"]);
  }, 120_000);
});
