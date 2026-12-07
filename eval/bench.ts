// Runtime benchmark of the graph on real workspaces (the design deck measured synthetic graphs and asked for this on
// real repositories). For each graph.ndjson: snapshot size, load time, retained memory, label-index lookup, typed
// two-hop neighborhood queries, shortest paths, and budgeted context / overview builds.
//   npx tsx eval/bench.ts <graph.ndjson>... [--json out.json]
// Run each graph in a fresh process for clean memory numbers (the script measures one graph per process when given
// --one; the default runs every graph in a child process).
import { execFileSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { buildContext } from "../src/graph/context.js";
import { buildOverview } from "../src/graph/overview.js";
import { readSnapshot } from "../src/graph/snapshot.js";

const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : undefined;
const files = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json");

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length * 0.95)] ?? 0; };
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }

async function one(file: string) {
  global.gc?.();
  const before = process.memoryUsage();
  let t = performance.now();
  const { graph } = await readSnapshot(file);
  const loadMs = performance.now() - t;
  global.gc?.();
  const after = process.memoryUsage();
  const nodes = graph.nodes(), rand = rng(20261202);
  const sample = Array.from({ length: Math.min(1000, nodes.length) }, () => nodes[Math.floor(rand() * nodes.length)]!.id);
  // label index lookup
  t = performance.now(); for (let i = 0; i < 100; i++) graph.withLabel("app.screen"); const screensUs = ((performance.now() - t) / 100) * 1000;
  // typed two-hop neighborhood (renders, calls, reads) from random nodes
  const typed = ["lang.calls", "lang.reads", "app.renders"];
  const hop: number[] = []; let reached = 0;
  for (const id of sample) { const s = performance.now(); reached += graph.neighbors(id, { types: typed, depth: 2 }).length; hop.push((performance.now() - s) * 1000); }
  // shortest path between random pairs over all trusted edges
  const pathMs: number[] = [];
  for (let i = 0; i < 50; i++) { const a = sample[i]!, b = sample[sample.length - 1 - i]!; const s = performance.now(); graph.path(a, b, { maxDepth: 6 }); pathMs.push(performance.now() - s); }
  // budgeted contexts for every screen, and the overview
  const app = graph.view("application", { tests: false });
  const screens = graph.screens().items;
  const ctxMs: number[] = [];
  for (const s of screens.slice(0, 200)) { const st = performance.now(); buildContext(graph, app, s.id, { budget: 1000 }); ctxMs.push(performance.now() - st); }
  t = performance.now(); const ov = buildOverview(graph, app, { budget: 1500 }); const overviewMs = performance.now() - t;
  return {
    graph: file, bytes: statSync(file).size, nodes: graph.order, edges: graph.size,
    loadMs: Math.round(loadMs), retainedMB: Math.round((after.heapUsed - before.heapUsed) / 1e6), rssMB: Math.round(after.rss / 1e6),
    screensLookupUs: +screensUs.toFixed(1), twoHopUs: { median: +median(hop).toFixed(1), p95: +p95(hop).toFixed(1), meanReached: +(reached / sample.length).toFixed(1) },
    pathMs: { median: +median(pathMs).toFixed(2), p95: +p95(pathMs).toFixed(2) },
    contextMs: { n: ctxMs.length, median: +median(ctxMs).toFixed(2), p95: +p95(ctxMs).toFixed(2) }, overviewMs: Math.round(overviewMs), overviewTokens: ov.tokens,
  };
}

if (args.includes("--one")) {
  process.stdout.write(JSON.stringify(await one(files[0]!)) + "\n");
} else {
  const rows = files.map((f) => JSON.parse(execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", new URL(import.meta.url).pathname, f, "--one"], { encoding: "utf8", maxBuffer: 1 << 26 })) as Awaited<ReturnType<typeof one>>);
  for (const r of rows) console.log(`${r.graph.split("/").slice(-2, -1)[0]!.padEnd(18)} ${String(r.nodes).padStart(7)} nodes ${String(r.edges).padStart(8)} edges ${(r.bytes / 1e6).toFixed(0).padStart(4)} MB  load ${r.loadMs} ms  heap ${r.retainedMB} MB  2-hop ${r.twoHopUs.median} µs (p95 ${r.twoHopUs.p95})  path ${r.pathMs.median} ms  context ${r.contextMs.median} ms (p95 ${r.contextMs.p95})  overview ${r.overviewMs} ms`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 1) + "\n");
}
