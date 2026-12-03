#!/usr/bin/env node
// portage-graph CLI. Results to stdout (text on a terminal, JSON with --json or a pipe), progress to stderr.
// Exit codes: 0 ok, 2 invalid input, 3 no graph yet, 1 anything else.
import { dimensionOf } from "../ontology/index.js";
import { serveStdio } from "../mcp/server.js";
import { VIEW_LAYERS, type GraphView } from "../graph/workspace-graph.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { LlmClient, llmConfig } from "../llm/apex.js";
import { candidates, loadVotes, runVotes, unanimous, VOTES, VOTES_FILE } from "../llm/role-votes.js";
import { coveredSites, NAV_VOTES, NAV_VOTES_FILE, navSites, navUnanimous, runNavVotes } from "../llm/nav-votes.js";
import { join, resolve } from "node:path";
import { build } from "../build.js";
import { renderDocs } from "../docs/render.js";
import { buildContext, type ContextTask } from "../graph/context.js";
import { buildOverview } from "../graph/overview.js";
import { matchPattern, type Pattern } from "../graph/query.js";
import { jsonSchemas } from "../graph/schema.js";
import { detectPlatforms, resolvePacks } from "../platform/registry.js";
import type { PlatformId } from "../ontology/types.js";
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

const USAGE = `portage-graph — workspace knowledge graph (platforms: iOS; detected per workspace)

  detect [--root <dir>]                                 which platforms the workspace holds (and recognised ones not supported yet)
  prepare (iOS) [--extra-schemes N | --one-scheme] [--extra-minutes M] [--no-setup] [--root <dir>] [--scheme S] [--workspace W | --project P] [--configuration C] [--trust-macros] [--prune] [--yes]
                                                       in a terminal without --scheme: pick from the detected schemes (--yes: take the recommended one)
                                                       build the compiler index into ~/.portage-graph/derived (runs xcodebuild:
                                                       the project's build scripts, package plugins and macros; downloads packages)
  build [--root <dir>] [--delta] [--workspace name] [--platform ios] [--index <DataStore|DerivedData>] [--no-recorded-index] [--out <dir>] [--disable a,b]
                                                       read-only: never runs the project's build; uses the index prepare recorded
  nodes --label <label> [--include-disputed]            nodes carrying a label (or a descendant); id or written form (swiftui:View, ViewModel)
  node <id|name>                                       labels with status, classifiers and evidence; edges
  screens                                              every Screen (disputed ones listed apart)
  overview [--budget 1500] [--with-tests]                 a token-budgeted Markdown map of the workspace for an agent: entry points,
                                                       screens and where they lead, navigators, state, services, data
  context <id|name>[,<id|name>…] [--task migrate|impact|understand] [--budget 1000] [--hops n] [--direction out|in|both]
          [--follow t1,t2] [--offset n]                a token-budgeted Markdown neighborhood for an agent: ranked, uncertainty
                                                       listed; --offset (the nextOffset printed) gives the next part
  neighbors <id|name> [--types t1,t2] [--direction out|in|both] [--depth n]
  path <from> <to> [--types t1,t2]
  match '<pattern json>'                               path-pattern query: {"from":{"label":"Screen"},"steps":[{"types":["app.depends-on"],"max":4,"to":{"label":"app.data.source.database"}}]}
  disputes                                             disputed and conditional findings (escalations)
  stats
  ontology [--check]                                   vocabulary sizes; --check validates
  docs --out <dir>                                     regenerate the catalogs and the OWL 2 / SKOS / PROV-O export (ontology.ttl) from the ontology data
  schema [--out docs/schema]                           JSON Schemas of the snapshot, claims and delta formats (from the Zod contract)
  view [--root <dir> | --graph <file>] [--start <id|name>] [--port 4173] [--host 127.0.0.1] [--open]
                                                       explore the built graph in a browser: search, expand on demand, labels with
                                                       claims and evidence, relationships by type, paths, unknowns, source snippets
  view --html <file> [--start <id|name>] [--depth 2] [--max-nodes 400] [--view v]
                                                       a self-contained HTML explorer of one subgraph (no server)
  votes [--root <dir>] [--roles | --navigation] [--max 400] [--max-sites 2000] [--batch 10] [--parallel 4] [--dry-run]
                                                       ask a language model (Apex, thinking off; PORTAGE_LLM_* or the keychain item
                                                       portage-apex) for the roles of types the rules left open, 3 blind votes each;
                                                       answers go to <root>/.portage/model-votes.json, which builds read (never the model);
                                                       --navigation: unresolved forward navigation calls, the screen shown picked from the
                                                       candidate screens the graph offers (.portage/model-nav-votes.json)
  mcp [--root <dir>] [--index <store>]                  MCP server on stdio: builds once, answers from memory, rebuilds incrementally after changes
  build ... [--no-cache]                                incremental by default: unchanged files and an unchanged index store are reused (<root>/.portage/cache)
Common: --graph <graph.ndjson> (default <root>/.portage/graph/graph.ndjson), --json,
        --view source|platform|application   query one logical graph (L0+L1 | L2+L3 | L4) over the same store
        --no-tests                           with --view: leave test code out`;

async function loadGraph() {
  const file = flag("graph") ?? join(resolve(flag("root") ?? "."), ".portage", "graph", "graph.ndjson");
  if (!existsSync(file)) fail(3, `no graph at ${file}: run \`portage-graph build\` in the workspace (or --root <dir>) first`);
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
      const root = resolve(flag("root") ?? ".");
      const det = detectPlatforms(root);
      for (const u of det.unsupported) process.stderr.write(`platform ${u.name} detected (${u.evidence}) but not supported yet\n`);
      const packs = resolvePacks(flag("platform") ? [flag("platform") as PlatformId] : det.packs.map((d) => d.pack)).filter((p) => p.prepare);
      if (!packs.length) fail(2, `nothing to prepare in ${root}: no supported platform with a compiler index found`);
      const options = {
        ...(flag("scheme") ? { scheme: flag("scheme")! } : {}), ...(flag("workspace") ? { workspace: flag("workspace")! } : {}), ...(flag("project") ? { project: flag("project")! } : {}),
        ...(flag("configuration") ? { configuration: flag("configuration")! } : {}), trustMacros: bool("trust-macros"), prune: bool("prune"),
        ...(flag("stall-minutes") ? { stallMinutes: Number(flag("stall-minutes")) } : {}), log: (m: string) => process.stderr.write(m + "\n"),
        ...(flag("extra-schemes") ? { extraSchemes: Number(flag("extra-schemes")) } : {}), ...(bool("one-scheme") ? { extraSchemes: 0 } : {}),
        ...(flag("extra-minutes") ? { extraMinutes: Number(flag("extra-minutes")) } : {}), ...(bool("no-setup") ? { setup: false } : {}),
        // a picker only in an interactive terminal; pipes, CI and agents get the automatic choice (or --scheme)
        ...(process.stdin.isTTY && process.stderr.isTTY && !bool("yes") ? {
          chooseScheme: async (cands: { name: string; files: number; targets: string[] }[], auto: string, total: number) => {
            const choices = cands.map((c) => ({ value: c.name, label: c.name + (c.name === auto ? "  (recommended)" : ""), detail: `${c.files}${total ? `/${total}` : ""} Swift files · ${c.targets.slice(0, 4).join(", ")}${c.targets.length > 4 ? ` +${c.targets.length - 4}` : ""}` }));
            try { return await select("Scheme to build for the index:", choices, Math.max(0, cands.findIndex((c) => c.name === auto))); }
            catch { fail(130, "prepare cancelled"); return auto; }
          },
          // the setup a fresh clone needs runs the project's own tools (pod install downloads and runs pods): ask first
          confirmSetup: async (steps: { kind: string; cwd: string; command?: string[]; from?: string; to?: string }[], cannot: string[]) => {
            for (const c of cannot) process.stderr.write(`setup prepare cannot do: ${c}\n`);
            if (!steps.length) return true;
            process.stderr.write(`setup before the build:\n${steps.map((x) => `  ${x.command ? x.command.join(" ") : `copy ${x.from} → ${x.to}`}${x.cwd ? ` (in ${x.cwd})` : ""}`).join("\n")}\n`);
            try { return (await select("Run these setup steps?", [{ value: "yes", label: "yes, run them" }, { value: "no", label: "no, build without them" }], 0)) === "yes"; }
            catch { fail(130, "prepare cancelled"); return false; }
          },
        } : {}),
      };
      const results: { platform: string; ok: boolean; result: unknown }[] = [];
      let usable = true;
      for (const p of packs) {
        const r = await p.prepare!(root, options);
        results.push({ platform: p.id, ok: r.ok, result: r.result });
        if (!r.ok && !r.partial) usable = false;
        if (!json) process.stdout.write(`${packs.length > 1 ? `[${p.id}] ` : ""}${r.lines.join("\n")}\n`);
      }
      if (json) process.stdout.write(JSON.stringify(results.length === 1 ? results[0]!.result : results, null, 1) + "\n");
      if (!usable) process.exit(1);
      return;
    }
    case "detect": {
      const root = resolve(flag("root") ?? ".");
      const det = detectPlatforms(root);
      out(det, () => [...det.packs.map((d) => `${d.pack}: ${d.evidence.join(", ")}`), ...det.unsupported.map((u) => `${u.id} (not supported yet): ${u.evidence}`), ...(det.packs.length || det.unsupported.length ? [] : ["no platform recognised"])].join("\n"));
      return;
    }
    case "build": {
      const root = flag("root") ?? ".";
      const disable = flag("disable")?.split(",");
      const r = await build(root, { cache: !bool("no-cache"), ...(bool("delta") ? { delta: true } : {}), ...(flag("workspace") ? { workspace: flag("workspace")! } : {}), ...(flag("platform") ? { platforms: flag("platform")!.split(",") as PlatformId[] } : {}), ...(flag("index") ? { indexStore: flag("index")! } : {}), ...(bool("no-recorded-index") ? { useRecordedIndex: false } : {}), ...(flag("out") ? { out: flag("out")! } : {}), ...(disable ? { disable } : {}), log: (m) => process.stderr.write(m + "\n") });
      out({ header: r.header, files: r.files, timings: r.timings, escalations: r.escalations.length }, () => `${r.graph.order} nodes, ${r.graph.size} edges, ${r.store.size.claims} claims → ${r.files?.graphFile ?? "(not written)"}\n${r.escalations.length} escalations; timings ${JSON.stringify(r.timings)}`);
      if (r.files) writeFileSync(join(r.files.graphFile, "..", "escalations.json"), JSON.stringify(r.escalations, null, 1));
      if (r.files) writeFileSync(join(r.files.graphFile, "..", "review.json"), JSON.stringify(r.review, null, 1));
      return;
    }
    case "votes": {
      // offline, explicit: asks the model (Apex, thinking off) and writes .portage/model-votes.json; the next build reads it
      const { header, graph } = await loadGraph();
      const root = header.root;
      const reviewFile = join(flag("graph") ? resolve(flag("graph")!, "..") : join(resolve(flag("root") ?? "."), ".portage", "graph"), "review.json");
      const review = existsSync(reviewFile) ? JSON.parse(readFileSync(reviewFile, "utf8")) : [];
      const graphDir = flag("graph") ? resolve(flag("graph")!, "..") : join(resolve(flag("root") ?? "."), ".portage", "graph");
      // what to ask: --roles, --navigation, or both (neither flag)
      const doRoles = bool("roles") || !bool("navigation"), doNav = bool("navigation") || !bool("roles");
      if (doNav) {
        const covered = await coveredSites(join(graphDir, "claims.ndjson"));
        const sites = navSites(root, graph, covered);
        const nmax = Number(flag("max-sites") ?? 2000);
        if (bool("dry-run")) out({ navigationSites: Math.min(sites.length, nmax), byKind: Object.fromEntries([...new Set(sites.map((x) => x.kind.id))].map((k) => [k, sites.filter((x) => x.kind.id === k).length])), maxCalls: Math.ceil(Math.min(sites.length, nmax) / 8) * NAV_VOTES },
          () => `${Math.min(sites.length, nmax)} unresolved navigation site(s) with candidates, at most ${Math.ceil(Math.min(sites.length, nmax) / 8) * NAV_VOTES} model calls`);
        else {
          let client: LlmClient;
          try { client = new LlmClient(llmConfig()); } catch (e) { return fail(2, (e as Error).message); }
          const log = (m: string) => process.stderr.write(m + "\n");
          log(`navigation: asking ${client.cfg.model} (reasoning ${client.cfg.reasoningEffort ?? "default"}) about ${Math.min(sites.length, nmax)} site(s), ${NAV_VOTES} votes each`);
          const r = await runNavVotes(root, graph, join(graphDir, "claims.ndjson"), client, { max: nmax, parallel: Number(flag("parallel") ?? 4), log });
          const tally = { unanimousTarget: 0, unanimousUnknown: 0, split: 0 };
          for (const e of r.cache.entries) { if (navUnanimous(e)) tally.unanimousTarget++; else if (e.votes.every((v) => v === "unknown")) tally.unanimousUnknown++; else tally.split++; }
          const { cache: _c, ...run } = r; void _c;
          out({ navigation: { ...run, ...tally, usage: client.usage, file: NAV_VOTES_FILE(root) } }, () => `navigation: ${r.sites} site(s); asked ${r.asked}, reused ${r.reused}; ${r.calls} calls, ${r.failedCalls} failed\n` +
            `cache: ${tally.unanimousTarget} unanimous target(s), ${tally.unanimousUnknown} unanimous "unknown", ${tally.split} split (not used)\n→ ${NAV_VOTES_FILE(root)}`);
        }
        if (!doRoles) return;
      }
      const max = Number(flag("max") ?? 400), batch = Number(flag("batch") ?? 10);
      if (bool("dry-run")) {
        const cs = candidates(graph, review).slice(0, max);
        const cached = loadVotes(root);
        out({ candidates: cs.length, confirm: cs.filter((c) => c.reason === "confirm").length, cachedEntries: cached?.entries.length ?? 0, maxCalls: Math.ceil(cs.length / batch) * VOTES },
          () => `${cs.length} type(s) to ask (${cs.filter((c) => c.reason === "confirm").length} confirmations), at most ${Math.ceil(cs.length / batch) * VOTES} model calls; ${cached?.entries.length ?? 0} cached answer(s)`);
        return;
      }
      let client: LlmClient;
      try { client = new LlmClient(llmConfig()); } catch (e) { return fail(2, (e as Error).message); }
      const log = (m: string) => process.stderr.write(m + "\n");
      log(`asking ${client.cfg.model} at ${new URL(client.cfg.baseUrl).host} (reasoning ${client.cfg.reasoningEffort ?? "default"}), ${VOTES} votes per type`);
      const r = await runVotes(root, graph, review, client, { max, batch, parallel: Number(flag("parallel") ?? 4), log });
      const tally = { unanimousRole: 0, unanimousNone: 0, split: 0 };
      for (const e of r.cache.entries) { const u = unanimous(e.votes); if (u === "none") tally.unanimousNone++; else if (u) tally.unanimousRole++; else tally.split++; }
      const { cache: _c, ...run } = r; void _c;
      out({ ...run, ...tally, usage: client.usage, file: VOTES_FILE(root) }, () => `asked ${r.asked}, reused ${r.reused} cached (${r.stale} re-asked: code changed); ${r.calls} calls, ${r.failedCalls} failed\n` +
        `cache: ${tally.unanimousRole} unanimous role(s), ${tally.unanimousNone} unanimous "no role", ${tally.split} split (not used)\n` +
        `tokens: ${client.usage.inputTokens} in, ${client.usage.outputTokens} out, ${client.usage.reasoningTokens} reasoning; model ${client.usage.models.join(", ") || "?"}\n` +
        `→ ${VOTES_FILE(root)}; rebuild (portage-graph build) to apply`);
      return;
    }
    case "view": {
      const file = flag("graph") ?? join(resolve(flag("root") ?? "."), ".portage", "graph", "graph.ndjson");
      if (!existsSync(file)) fail(3, `no graph at ${file}: run \`portage-graph build\` in the workspace (or --root <dir>) first`);
      process.stderr.write(`loading ${file}…\n`);
      const t0 = performance.now();
      const { header, graph } = await readSnapshot(file);
      const claimsFile = join(file, "..", "claims.ndjson");
      const src = { graph, header, ...(existsSync(claimsFile) ? { claimsFile } : {}), ...(flag("root") ? { root: resolve(flag("root")!) } : {}) };
      process.stderr.write(`${graph.order} nodes, ${graph.size} edges in ${Math.round(performance.now() - t0)} ms\n`);
      const html = flag("html");
      if (html) {
        const { exportHtml } = await import("../viewer/export.js");
        const v = flag("view") as "full" | "source" | "platform" | "application" | undefined;
        const r = await exportHtml({ ...src, ...(flag("start") ? { start: flag("start")! } : {}), ...(flag("depth") ? { depth: Number(flag("depth")) } : {}), ...(flag("max-nodes") ? { maxNodes: Number(flag("max-nodes")) } : {}), ...(v ? { view: v } : {}), tests: !bool("no-tests"), out: resolve(html) });
        out({ out: r.out, bytes: r.bytes, nodes: r.nodes, edges: r.edges, start: r.start, truncated: r.truncated }, () => `${r.out}: ${r.nodes} nodes, ${r.edges} edges, ${(r.bytes / 1024).toFixed(0)} KiB${r.truncated ? " (cut at the node budget)" : ""}`);
        return;
      }
      const { startViewer } = await import("../viewer/server.js");
      const v = await startViewer({ ...src, port: Number(flag("port") ?? 4173), host: flag("host") ?? "127.0.0.1", ...(flag("start") ? { start: flag("start")! } : {}) });
      process.stderr.write(`Portage Graph viewer: ${v.url}  (Ctrl+C to stop)\n`);
      if (bool("open")) { const { spawn } = await import("node:child_process"); spawn(process.platform === "darwin" ? "open" : "xdg-open", [v.url], { stdio: "ignore", detached: true }).unref(); }
      const stop = () => { v.close().finally(() => process.exit(0)); };
      process.on("SIGINT", stop); process.on("SIGTERM", stop);
      await new Promise(() => {});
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
    case "schema": {
      const dir = resolve(flag("out") ?? "docs/schema");
      mkdirSync(dir, { recursive: true });
      for (const [f, s] of Object.entries(jsonSchemas())) writeFileSync(join(dir, f), JSON.stringify(s, null, 1) + "\n");
      out({ dir, files: Object.keys(jsonSchemas()) }, () => `JSON Schemas written to ${dir}: ${Object.keys(jsonSchemas()).join(", ")}`);
      return;
    }
    case "screens": {
      const { graph } = await loadGraph();
      const r = graph.screens();
      out({ items: r.items.map((n) => n.id), uncertain: r.uncertain.map((n) => n.id) }, () => [...r.items.map(nodeLine), ...(r.uncertain.length ? [`-- not trusted (disputed / conditional): ${r.uncertain.map((n) => n.id).join(", ")}`] : [])].join("\n"));
      return;
    }
    case "context": {
      const { graph } = await loadGraph();
      const refs = (argv[1] ?? fail(2, "context needs a node")).split(",");
      const ids = refs.map((x) => (graph.resolve(x)[0] ?? fail(1, `not found: ${x}`)).id);
      const task = flag("task");
      if (task && !["migrate", "impact", "understand"].includes(task)) fail(2, "--task must be migrate, impact or understand");
      const c = buildContext(graph, graph.view("application", { tests: !bool("with-tests") }), ids, {
        budget: Number(flag("budget") ?? 1000), ...(task ? { task: task as ContextTask } : {}), ...(flag("hops") ? { hops: Number(flag("hops")) } : {}),
        ...(flag("direction") ? { direction: flag("direction") as "out" | "in" | "both" } : {}), ...(flag("follow") ? { follow: flag("follow")!.split(",") } : {}), ...(flag("offset") ? { offset: Number(flag("offset")) } : {}),
      });
      out(c, () => `${c.markdown}\n\n(${c.tokens} tokens; ${c.shown} of ${c.reachable} reachable shown${c.nextOffset !== undefined ? `; next part: --offset ${c.nextOffset}` : ""})`);
      return;
    }
    case "overview": {
      const { graph } = await loadGraph();
      const o = buildOverview(graph, graph.view("application", { tests: bool("with-tests") }), { budget: Number(flag("budget") ?? 1500), tests: bool("with-tests") });
      out(o, () => `${o.markdown}\n\n(${o.tokens} tokens)`);
      return;
    }
    case "match": {
      const { graph } = await loadGraph();
      const res = matchPattern(graph, JSON.parse(argv[1] ?? fail(2, "match needs a pattern (JSON)")) as Pattern);
      out(res, () => [...res.matches.map((m) => `${m.start} → ${m.end}  (${m.path.map((e) => e.type).join(" · ")})`), `${res.matches.length} matches from ${res.examined} of ${res.starts} start nodes${res.capped ? " (capped)" : ""}`].join("\n"));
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
