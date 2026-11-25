#!/usr/bin/env node
// portage-graph CLI. Results to stdout (text on a terminal, JSON with --json or a pipe), progress to stderr.
// Exit codes: 0 ok, 2 invalid input, 3 no graph yet, 1 anything else.
import { dimensionOf } from "../ontology/index.js";
import { serveStdio } from "../mcp/server.js";
import { VIEW_LAYERS, type GraphView } from "../graph/workspace-graph.js";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "../build.js";
import { renderDocs } from "../docs/render.js";
import { prepareIndex } from "../ios/prepare.js";
import { select } from "./select.js";
import { readSnapshot } from "../graph/snapshot.js";
import type { MaterialNode } from "../graph/workspace-graph.js";
import { CLASSIFIERS, CONCEPTS, RELATIONSHIPS, validateOntology } from "../ontology/index.js";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const bool = (name: string) => argv.includes(`--${name}`);
const json = bool("json") || !process.stdout.isTTY;
const out = (v: unknown, text: () => string) => process.stdout.write(json ? JSON.stringify(v, null, 1) + "\n" : text() + "\n");
const fail = (code: number, msg: string): never => { process.stderr.write(msg + "\n"); process.exit(code); };

const USAGE = `portage-graph — iOS workspace knowledge graph

  prepare --root <dir> [--scheme S] [--workspace W | --project P] [--configuration C] [--trust-macros] [--prune] [--yes]
                                                       in a terminal without --scheme: pick from the detected schemes (--yes: take the recommended one)
                                                       build the compiler index into <dir>/.portage/derived (runs xcodebuild:
                                                       the project's build scripts, package plugins and macros; downloads packages)
  build --root <dir> [--index <DataStore|DerivedData>] [--no-recorded-index] [--out <dir>] [--disable a,b]
                                                       read-only: never runs the project's build; uses the index prepare recorded
  nodes --label <label> [--include-disputed]            nodes carrying a label (or a descendant); id or written form (swiftui:View, ViewModel)
  node <id|name>                                       labels with status, classifiers and evidence; edges
  neighbors <id|name> [--types t1,t2] [--direction out|in|both] [--depth n]
  path <from> <to> [--types t1,t2]
  disputes                                             disputed and conditional findings (escalations)
  stats
  ontology [--check]                                   vocabulary sizes; --check validates
  docs --out <dir>                                     regenerate the catalogs from the ontology data
  mcp [--root <dir>] [--index <store>]                  MCP server on stdio: builds once, answers from memory, rebuilds incrementally after changes
  build ... [--no-cache]                                incremental by default: unchanged files and an unchanged index store are reused (<root>/.portage/cache)
Common: --graph <graph.ndjson> (default <root>/.portage/graph/graph.ndjson), --json,
        --view source|platform|application   query one logical graph (L0+L1 | L2+L3 | L4) over the same store
        --no-tests                           with --view: leave test code out`;

async function loadGraph() {
  const file = flag("graph") ?? join(resolve(flag("root") ?? "."), ".portage", "graph", "graph.ndjson");
  if (!existsSync(file)) fail(3, `no graph at ${file}: run \`portage-graph build --root <dir>\` first`);
  const r = await readSnapshot(file);
  const view = flag("view");
  if (view === undefined) return r;
  if (!(view in VIEW_LAYERS)) fail(2, `--view must be one of ${Object.keys(VIEW_LAYERS).join(", ")}`);
  return { ...r, graph: r.graph.view(view as GraphView, { tests: !bool("no-tests") }) };
}
const nodeLine = (n: MaterialNode) => `${n.id}  ${n.labels.filter((l) => l.layer === "L4.application" || l.layer === "L3.architecture").map((l) => `${l.term ?? l.label}${l.status === "agreed" || l.status === "single" || l.status === "resolved" ? "" : `?${l.status}`}`).join(" ")}`;

async function main() {
  switch (cmd) {
    case "prepare": {
      const root = resolve(flag("root") ?? fail(2, "prepare needs --root"));
      const r = await prepareIndex(root, {
        ...(flag("scheme") ? { scheme: flag("scheme")! } : {}), ...(flag("workspace") ? { workspace: flag("workspace")! } : {}), ...(flag("project") ? { project: flag("project")! } : {}),
        ...(flag("configuration") ? { configuration: flag("configuration")! } : {}), trustMacros: bool("trust-macros"), prune: bool("prune"),
        ...(flag("stall-minutes") ? { stallMinutes: Number(flag("stall-minutes")) } : {}), log: (m) => process.stderr.write(m + "\n"),
        // a picker only in an interactive terminal; pipes, CI and agents get the automatic choice (or --scheme)
        ...(process.stdin.isTTY && process.stderr.isTTY && !bool("yes") ? {
          chooseScheme: async (cands: { name: string; files: number; targets: string[] }[], auto: string, total: number) => {
            const choices = cands.map((c) => ({ value: c.name, label: c.name + (c.name === auto ? "  (recommended)" : ""), detail: `${c.files}${total ? `/${total}` : ""} Swift files · ${c.targets.slice(0, 4).join(", ")}${c.targets.length > 4 ? ` +${c.targets.length - 4}` : ""}` }));
            try { return await select("Scheme to build for the index:", choices, Math.max(0, cands.findIndex((c) => c.name === auto))); }
            catch { fail(130, "prepare cancelled"); return auto; }
          },
        } : {}),
      });
      const rec = r.record;
      out(r, () => [
        `${rec.status === "ok" ? "index built" : "build failed"}: ${rec.scheme} (${rec.container}, ${rec.action}), ${rec.durationSeconds} s`,
        rec.store ? `store: ${rec.store}${rec.status === "ok" ? "" : " (partial: files the build compiled before failing)"}` : "no index store",
        ...rec.errors.map((e) => `  ${e}`), ...rec.notes.map((n) => `note: ${n}`),
        ...(rec.projectChanged.length ? [`warning: the build changed ${rec.projectChanged.length} file(s) in the project: ${rec.projectChanged.slice(0, 3).join(", ")}`] : []),
        `record: ${r.recordPath}`, `log: ${r.log}`,
      ].join("\n"));
      if (rec.status !== "ok" && !rec.store) process.exit(1);
      return;
    }
    case "build": {
      const root = flag("root") ?? fail(2, "build needs --root");
      const disable = flag("disable")?.split(",");
      const r = await build(root, { cache: !bool("no-cache"), ...(flag("index") ? { indexStore: flag("index")! } : {}), ...(bool("no-recorded-index") ? { useRecordedIndex: false } : {}), ...(flag("out") ? { out: flag("out")! } : {}), ...(disable ? { disable } : {}), log: (m) => process.stderr.write(m + "\n") });
      out({ header: r.header, files: r.files, timings: r.timings, escalations: r.escalations.length }, () => `${r.graph.order} nodes, ${r.graph.size} edges, ${r.store.size.claims} claims → ${r.files?.graphFile ?? "(not written)"}\n${r.escalations.length} escalations; timings ${JSON.stringify(r.timings)}`);
      if (r.files) writeFileSync(join(r.files.graphFile, "..", "escalations.json"), JSON.stringify(r.escalations, null, 1));
      return;
    }
    case "mcp": {
      const root = resolve(flag("root") ?? ".");
      await serveStdio(root, { ...(flag("index") ? { indexStore: flag("index")! } : {}), ...(bool("no-recorded-index") ? { useRecordedIndex: false } : {}) });
      return;
    }
    case "nodes": {
      const { graph, header } = await loadGraph();
      const label = flag("label") ?? fail(2, "nodes needs --label");
      const r = graph.withLabel(label, { includeUntrusted: bool("include-disputed") });
      out({ revision: header.createdAt, items: r.items.map((n) => n.id), uncertain: r.uncertain.map((n) => n.id) }, () => [...r.items.map(nodeLine), ...(r.uncertain.length ? [`-- not trusted (disputed / conditional): ${r.uncertain.map((n) => n.id).join(", ")}`] : [])].join("\n"));
      return;
    }
    case "node": {
      const { graph } = await loadGraph();
      const n = graph.resolve(argv[1] ?? fail(2, "node needs an id or name"))[0] ?? fail(1, `not found: ${argv[1]}`);
      const edges = { out: graph.outEdges(n.id), in: graph.inEdges(n.id) };
      out({ node: n, edges }, () => [
        `${n.id} (${n.kind}${n.declKind ? ` ${n.declKind}` : ""}) ${n.file ?? ""}${n.line ? `:${n.line}` : ""}`,
        ...n.labels.sort((a, b) => a.layer.localeCompare(b.layer)).map((l) => `  [${dimensionOf(l.label)}] ${l.term ?? l.label}  ${l.basis ?? ""}${l.from ? ` from ${l.from.join(", ")}` : ""}  ${l.status} ${l.confidence}  ${l.classifiers.join(",")}${l.reason ? `  (${l.reason})` : ""}`),
        `  out: ${edges.out.filter((e) => !e.type.startsWith("lang.has-member")).slice(0, 40).map((e) => `${e.type}→${e.target}${e.status === "disputed" ? "?" : ""}`).join("  ")}`,
        `  in:  ${edges.in.slice(0, 40).map((e) => `${e.source}→${e.type}`).join("  ")}`,
      ].join("\n"));
      return;
    }
    case "neighbors": {
      const { graph } = await loadGraph();
      const n = graph.resolve(argv[1] ?? fail(2, "neighbors needs a node"))[0] ?? fail(1, `not found: ${argv[1]}`);
      const types = flag("types")?.split(",");
      const r = graph.neighbors(n.id, { ...(types ? { types } : {}), direction: (flag("direction") as "out" | "in" | "both") ?? "out", depth: Number(flag("depth") ?? 1) });
      out(r.map((x) => ({ hop: x.hop, type: x.edge.type, direction: x.direction, node: x.node.id, status: x.edge.status, confidence: x.edge.confidence, ...(x.edge.variant ? { variant: x.edge.variant } : {}), ...(x.edge.occurs ? { occurs: x.edge.occurs } : {}) })), () => r.map((x) => `${x.hop} ${x.direction === "out" ? "→" : "←"} ${x.edge.type.padEnd(34)} ${x.node.id}${x.edge.variant ? ` [${x.edge.variant}]` : ""}${x.edge.occurs === "may" ? " (may)" : x.edge.occurs === "unknown" ? " (may?)" : ""}${x.edge.status === "agreed" ? "" : ` (${x.edge.status} ${x.edge.confidence})`}`).join("\n"));
      return;
    }
    case "path": {
      const { graph } = await loadGraph();
      const a = graph.resolve(argv[1] ?? "")[0], b = graph.resolve(argv[2] ?? "")[0];
      if (!a || !b) fail(1, "path needs two existing nodes");
      const types = flag("types")?.split(",");
      const p = graph.path(a!.id, b!.id, types ? { types } : {});
      out(p ?? null, () => (p ? p.map((e) => `${e.source} —${e.type}→ ${e.target}`).join("\n") : "no path"));
      return;
    }
    case "disputes": {
      const { graph } = await loadGraph();
      const items = graph.nodes().flatMap((n) => n.labels.filter((l) => l.status === "disputed" || l.status === "conditional").map((l) => ({ node: n.id, ...l })));
      const edges = graph.edges().filter((e) => e.status === "disputed" || e.status === "conditional");
      out({ labels: items, edges }, () => [...items.map((x) => `${x.node}  ${x.label}  ${x.status}  ${x.reason ?? ""}`), ...edges.map((e) => `${e.source} —${e.type}→ ${e.target}  ${e.status}`)].join("\n"));
      return;
    }
    case "stats": {
      const { header } = await loadGraph();
      out(header.stats, () => JSON.stringify(header.stats, null, 1));
      return;
    }
    case "ontology": {
      const issues = validateOntology();
      out({ concepts: CONCEPTS.length, relationships: RELATIONSHIPS.length, classifiers: CLASSIFIERS.length, issues }, () => `${CONCEPTS.length} concepts, ${RELATIONSHIPS.length} relationship types, ${CLASSIFIERS.length} classifiers; ${issues.length} issue(s)${issues.length ? "\n" + issues.map((i) => `${i.severity} ${i.where}: ${i.message}`).join("\n") : ""}`);
      if (bool("check") && issues.some((i) => i.severity === "error")) process.exit(1);
      return;
    }
    case "docs": {
      const dir = flag("out") ?? "docs";
      const files = renderDocs(dir, flag("emission"));
      out(files, () => files.join("\n"));
      return;
    }
    default:
      process.stdout.write(USAGE + "\n");
      if (cmd && cmd !== "help" && cmd !== "--help") process.exit(2);
  }
}

main().catch((e) => fail(1, (e as Error).stack ?? String(e)));
