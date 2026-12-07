// endpoints.ts <graph.ndjson> [--json | --tsv]: every trusted edge checked against the declared endpoints of its relationship
// type and of each relationship it refines (source and target kinds, expected labels with their IS-A ancestors).
// A member (function, property) stands for its type: it satisfies an expected label its owner type carries, so a
// router's `navigate(to:)` is a coordinator endpoint. External nodes are never checked for labels (a workspace does
// not label SDK types), nor build targets (unified labels are never put on build structure). Prints violations grouped by relationship, side and reason, most frequent first, with
// examples; exit code 1 when there is any. --tsv prints every violation, one per line (relationship, side, reason, edge
// type, source, target, source file of the edge's first evidence).
//
//   npx tsx eval/endpoints.ts App/.portage/graph/graph.ndjson
import { readFileSync } from "node:fs";
import { conceptAncestors, relationship, relationshipAncestors } from "../src/ontology/index.js";

const [file, flag] = process.argv.slice(2);
if (!file) { console.error("usage: endpoints.ts <graph.ndjson> [--json | --tsv]"); process.exit(2); }
type N = { id: string; kind: string; labels?: { label: string; status?: string }[] };
type E = { source: string; target: string; type: string; status?: string; evidence?: { file?: string; line?: number }[] };
const nodes = new Map<string, N>(); const edges: E[] = [];
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line) continue;
  const o = JSON.parse(line);
  if (o.n) nodes.set(o.n.id, o.n); else if (o.e) edges.push(o.e);
}
const labelCache = new Map<string, Set<string>>();
function labelsOf(id: string): Set<string> {
  let s = labelCache.get(id);
  if (s) return s;
  s = new Set();
  for (const l of nodes.get(id)?.labels ?? []) if (l.status !== "denied") for (const a of [l.label, ...conceptAncestors(l.label)]) s.add(a);
  labelCache.set(id, s);
  return s;
}
/** `f:M/T#m()` / `p:M/T#x` → `t:M/T`, when that type is a node. */
const ownerOf = (id: string) => { const m = /^[fp]:([^#]+)#/.exec(id); const t = m ? `t:${m[1]}` : undefined; return t && nodes.has(t) ? t : undefined; };

const out = new Map<string, { n: number; examples: string[] }>();
const all: string[] = [];
let checked = 0;
for (const e of edges) {
  if (e.status === "denied" || e.status === "disputed") continue;
  checked++;
  for (const rid of [e.type, ...relationshipAncestors(e.type)]) {
    const r = relationship(rid);
    if (!r) continue;
    for (const [side, end, id] of [["source", r.source, e.source], ["target", r.target, e.target]] as const) {
      const kind = nodes.get(id)?.kind ?? "missing";
      let why = "";
      if (end.kinds?.length && !end.kinds.includes(kind as never)) why = `kind ${kind} not in ${end.kinds.join("/")}`;
      // build targets never carry unified labels (the unified graph is fed by the platform graph, not by build structure),
      // so an expected label is not asked of a target endpoint
      else if (end.expectLabels?.length && kind !== "external" && kind !== "target") {
        const owner = ownerOf(id);
        const ok = end.expectLabels.some((l) => labelsOf(id).has(l) || (owner && labelsOf(owner).has(l)));
        if (!ok) why = `lacks ${end.expectLabels.join(" | ")}`;
      }
      if (!why) continue;
      const key = `${rid}\t${side}\t${why}\t(as ${e.type})`;
      const v = out.get(key) ?? out.set(key, { n: 0, examples: [] }).get(key)!;
      v.n++;
      if (v.examples.length < 3) v.examples.push(`${e.source} -> ${e.target}`);
      if (flag === "--tsv") all.push([rid, side, why, e.type, e.source, e.target, e.evidence?.[0]?.file ? `${e.evidence[0].file}:${e.evidence[0].line ?? ""}` : ""].join("\t"));
    }
  }
}
const rows = [...out].sort((a, b) => b[1].n - a[1].n);
if (flag === "--tsv") console.log(all.join("\n"));
else if (flag === "--json") console.log(JSON.stringify({ checked, violations: rows.map(([k, v]) => ({ key: k, ...v })) }, null, 1));
else {
  console.log(`${checked} trusted edges checked; ${rows.reduce((a, [, v]) => a + v.n, 0)} endpoint violations in ${rows.length} groups`);
  for (const [k, v] of rows) { console.log(`${String(v.n).padStart(5)}  ${k}`); for (const x of v.examples) console.log(`         ${x}`); }
}
process.exit(rows.length ? 1 : 0);
