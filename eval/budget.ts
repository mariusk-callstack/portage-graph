// Token-budget benchmark: every agent-facing answer (each MCP tool, context for three tasks and several foci, overview)
// at budgets 300 / 1,000 / 4,000 / 16,000 on real graphs, checked against the estimate here and against real
// tokenizers by eval/tokens.py. Also how many reachable nodes a 1,000-token context shows per screen.
//   npx tsx eval/budget.ts <answers.jsonl> <graph.ndjson>...
//   python3 eval/tokens.py <answers.jsonl>        (needs tiktoken; optional ANTHROPIC_TOKENIZER_DIR, see the script)
import { appendFileSync, writeFileSync } from "node:fs";
import { estimateTokens } from "../src/graph/budget.js";
import { buildContext } from "../src/graph/context.js";
import { readSnapshot } from "../src/graph/snapshot.js";
import { createTools, DEFAULT_BUDGET } from "../src/mcp/server.js";

const [out, ...files] = process.argv.slice(2);
writeFileSync(out!, "");
let n = 0, over = 0, ctx = 0, shown = 0, ctxTokens = 0;
for (const file of files) {
  const { header, graph } = await readSnapshot(file);
  const r = { graph, header, packs: [], facts: new Map(), timings: {} };
  const live = { root: "/workspace", revision: 1, current: async () => r, lastDelta: undefined, stale: [], lastReuse: {}, invalidate() {} } as never;
  const tools = createTools(live);
  const T = (name: string) => tools.find((t) => t.name === name)!;
  const screens = graph.screens().items.slice(0, 6).map((x) => x.id);
  const calls: [string, Record<string, unknown>][] = [];
  for (const budget of [300, 1000, 4000, 16000]) {
    calls.push(["overview", { budget }], ["screens", { budget }], ["unknowns", { budget }], ["ontology", { budget }], ["find_nodes", { label: "Screen", budget }]);
    for (const s of screens) calls.push(["get_node", { node: s, budget }], ["neighbors", { node: s, depth: 2, budget }], ["context", { node: s, budget }], ["context", { node: s, budget, task: "impact" }], ["context", { node: screens.slice(0, 3), budget, task: "understand" }]);
  }
  for (const s of screens) calls.push(["neighbors", { node: s, depth: 2 }], ["get_node", { node: s }]);
  for (const [name, args] of calls) {
    const res = (await T(name).run(args)) as { markdown?: string };
    const text = JSON.stringify(res); // the whole answer the client receives
    const budget = (args.budget as number | undefined) ?? (name === "context" ? 1000 : name === "overview" ? 1500 : DEFAULT_BUDGET);
    const est = estimateTokens(text);
    n++; if (est > budget) over++;
    appendFileSync(out!, JSON.stringify({ graph: file.split("/").slice(-2)[0], tool: name, budget, est, chars: text.length, text }) + "\n");
  }
  const app = graph.view("application", { tests: false });
  for (const s of graph.screens().items) { const c = buildContext(graph, app, s.id, { budget: 1000 }); ctx++; shown += c.shown; ctxTokens += c.tokens; }
}
console.log(JSON.stringify({ answers: n, overBudgetByEstimate: over, contexts1000: ctx, meanShown: +(shown / ctx).toFixed(2), tokensPerShownNode: +(ctxTokens / shown).toFixed(1) }));
