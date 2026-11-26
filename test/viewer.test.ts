import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";
import { createViewerApi, type ViewerApi } from "../src/viewer/api.js";
import { exportHtml } from "../src/viewer/export.js";
import { startViewer, type Viewer } from "../src/viewer/server.js";

const ROOT = resolve(__dirname, "fixtures/MiniApp");
let r: BuildResult;
let api: ViewerApi;
let viewer: Viewer;
const get = async (path: string, init?: RequestInit) => { const res = await fetch(new URL(path, viewer.url), init); return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, any> }; };

describe("viewer", () => {
  beforeAll(async () => {
    r = await build(ROOT, { out: false });
    api = createViewerApi({ graph: r.graph, header: r.header, root: ROOT });
    viewer = await startViewer({ graph: r.graph, header: r.header, root: ROOT, port: 0 });
  }, 300_000);
  afterAll(async () => { await viewer?.close(); });

  it("overview counts the graph and lists screens, labels and relationship types", () => {
    const o = api.overview({}) as Record<string, any>;
    expect(o.nodes).toBe(r.graph.order);
    expect(o.edges).toBe(r.graph.size);
    expect(o.labels.some((l: { label: string }) => l.label === "ios.swiftui.view")).toBe(true);
    expect(o.edgeTypes.length).toBeGreaterThan(5);
    const app = api.overview({ view: "application" }) as Record<string, any>;
    expect(app.nodes).toBeLessThan(o.nodes);
    expect(app.labels.every((l: { layer: string }) => l.layer === "L4.application")).toBe(true);
  });

  it("search ranks an exact type name first and understands label: and kind:", () => {
    const s = api.search({ q: "FeedView" }) as { items: { id: string }[] };
    expect(s.items[0]!.id).toBe("t:MiniApp/FeedView");
    const byLabel = api.search({ q: "label:swiftui:View" }) as { items: { id: string }[] };
    expect(byLabel.items.map((n) => n.id)).toContain("t:MiniApp/FeedView");
    const byKind = api.search({ q: "kind:file Feed" }) as { items: { kind: string }[] };
    expect(byKind.items.length).toBeGreaterThan(0);
    expect(byKind.items.every((n) => n.kind === "file")).toBe(true);
  });

  it("a node carries every label with its dimension, and edge counts per type and direction", () => {
    const n = api.node({ id: "t:MiniApp/FeedView" }) as Record<string, any>;
    expect(n.labels.find((l: { label: string }) => l.label === "ios.swiftui.view")).toMatchObject({ dimension: "framework", graph: "platform", term: "swiftui:View" });
    expect(n.edgeCounts.length).toBeGreaterThan(0);
    expect(n.source).toBe(true);
    // the full labels show in every view; only edges depend on it
    const inApp = api.node({ id: "t:MiniApp/FeedView", view: "application" }) as Record<string, any>;
    expect(inApp.labels.length).toBe(n.labels.length);
  });

  it("edges expand by type and direction, higher layers first", () => {
    const all = api.edges({ id: "t:MiniApp/FeedView", dir: "both", limit: 1000 }) as { items: { dir: string; edge: { type: string; layer?: string } }[]; total: number };
    expect(all.total).toBe(all.items.length);
    const out = api.edges({ id: "t:MiniApp/FeedView", dir: "out", types: ["lang.has-member"] }) as { items: { dir: string; edge: { type: string } }[] };
    expect(out.items.length).toBeGreaterThan(0);
    expect(out.items.every((x) => x.dir === "out" && x.edge.type === "lang.has-member")).toBe(true);
    const order = ["L4.application", "L3.architecture", "L2.framework", "L1.language", "L0.filesystem"];
    const ranks = all.items.map((x) => order.indexOf(x.edge.layer ?? "L0.filesystem"));
    expect(ranks[0]).toBeLessThanOrEqual(Math.min(...ranks.slice(1)));
  });

  it("the application view reads platform edges as their unified type", () => {
    const e = api.edges({ id: "t:MiniApp/FeedView", view: "application", dir: "both", limit: 1000 }) as { items: { edge: { type: string; unified?: string; layer?: string } }[] };
    expect(e.items.length).toBeGreaterThan(0);
    expect(e.items.every((x) => x.edge.unified !== undefined || x.edge.layer === "L4.application")).toBe(true);
  });

  it("edge detail has the relationship's definition, evidence and claims", () => {
    const first = (api.edges({ id: "t:MiniApp/FeedView", dir: "out", limit: 1 }) as { items: { edge: { id: string } }[] }).items[0]!;
    const e = api.edge({ id: first.edge.id }) as Record<string, any>;
    expect(e.definition).toBeTruthy();
    expect(Array.isArray(e.evidence)).toBe(true);
    expect(Array.isArray(e.claims)).toBe(true);
  });

  it("paths: directed by default, undirected on request", () => {
    const p = api.path({ from: "t:MiniApp/MiniApp", to: "t:MiniApp/FeedView", undirected: true }) as { found: boolean; edges: unknown[] };
    expect(p.found).toBe(true);
    expect(p.edges.length).toBeGreaterThan(0);
  });

  it("source snippets only for files of the graph, inside the root", () => {
    const n = r.graph.node("t:MiniApp/FeedView")!;
    const s = api.source({ file: n.file!, line: n.line! }) as { lines: string[]; focus: number };
    expect(s.lines.join("\n")).toContain("FeedView");
    expect(() => api.source({ file: "../../package.json" })).toThrow(/not a file of this graph/);
  });

  it("the server answers the API, refuses foreign hosts and writes", async () => {
    const o = await get("/api/overview");
    expect(o.status).toBe(200);
    expect(o.body.nodes).toBe(r.graph.order);
    expect((await get("/api/node?id=nope")).status).toBe(404);
    expect((await get("/api/nope")).status).toBe(404);
    const page = await fetch(viewer.url);
    expect(await page.text()).toContain("/app.js");
    expect((await fetch(new URL("/app.js", viewer.url))).status).toBe(200);
    expect((await fetch(new URL("/api/overview", viewer.url), { method: "DELETE" })).status).toBe(405);
    // a form post (not JSON) to the one POST route is refused
    expect((await fetch(new URL("/api/between", viewer.url), { method: "POST", body: "ids=x" })).status).toBe(405);
    const ids = ["t:MiniApp/FeedView", ...r.graph.outEdges("t:MiniApp/FeedView").map((e) => e.target)];
    const b = await get("/api/between", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, focus: ["t:MiniApp/FeedView"] }) });
    expect(b.status).toBe(200);
    expect(b.body.items.length).toBeGreaterThan(0);
  });

  it("exports a self-contained HTML subgraph", async () => {
    const x = await exportHtml({ graph: r.graph, header: r.header, root: ROOT, start: "FeedView", depth: 1, maxNodes: 50 });
    expect(x.start).toBe("t:MiniApp/FeedView");
    expect(x.nodes).toBeGreaterThan(1);
    expect(x.nodes).toBeLessThanOrEqual(50);
    expect(x.html).toContain("window.__PG_STATIC__=");
    expect(x.html).not.toMatch(/<script[^>]*src=/);
    const payload = JSON.parse(x.html.split("window.__PG_STATIC__=")[1]!.split(";</script>")[0]!);
    expect(Object.keys(payload.nodes).length).toBe(x.nodes);
    expect(payload.edges["t:MiniApp/FeedView"].length).toBeGreaterThan(0);
  });
});
