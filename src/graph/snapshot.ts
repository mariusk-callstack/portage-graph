// Canonical NDJSON snapshots: one object per line (a single JSON document fails at ~500k nodes in V8), sorted keys and
// a stable order so the same graph gives the same bytes. graph.ndjson holds the header, the vocabulary (the definition
// of every label and relationship type it uses), nodes and edges; claims.ndjson holds every claim with its evidence (the
// provenance behind each finding).
import type { PlatformId } from "../ontology/types.js";
import { closeSync, createReadStream, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Claim } from "../model/claims.js";
import { axiomsOf, concept, conceptAncestors, dimensionOf, rigidityOf, familyOf, GRAPH_OF_LAYER, labelDisplay, relationship, relationshipAncestors, relationshipDisplay, unifiedRelationship } from "../ontology/index.js";
import { WorkspaceGraph, type MaterialEdge, type MaterialNode } from "./workspace-graph.js";

/** A node id that stays unique when graphs of several workspaces are merged (ids are workspace-local). */
export const globalId = (header: Pick<SnapshotHeader, "workspace">, id: string): string => `${header.workspace}:${id}`;
/**
 * The workspace and local id of a global id (`<workspace>:<id>`), or of a foreign node id standing for one
 * (`xw:<workspace>:<id>`). The workspace name ends at the first ":".
 */
export function parseGlobalId(g: string): { workspace: string; id: string } | undefined {
  const s = g.startsWith("xw:") ? g.slice(3) : g, i = s.indexOf(":");
  return i > 0 && i < s.length - 1 ? { workspace: s.slice(0, i), id: s.slice(i + 1) } : undefined;
}

export interface SnapshotHeader { format: "portage-graph/1"; ontologyVersion: string; createdAt: string; root: string; /** first part of global ids: `<workspace>:<node id>` */ workspace: string; /** increases by one with every snapshot written to the same place */ revision: number; platforms: PlatformId[]; unsupported?: { id: string; name: string; evidence: string }[]; stats: Record<string, unknown> }

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** One vocabulary entry (`v` line): what a label or relationship type means. */
export interface VocabularyEntry {
  id: string; kind: "label" | "relationship"; term: string; name: string; definition: string; layer?: string; graph?: string; dimension?: string;
  parents: string[]; excludes?: string[]; unified?: string; family?: string; notes?: string;
  /** Labels: OntoClean rigidity (rigid kind, anti-rigid role, or a derived graph-query answer). */
  rigidity?: "rigid" | "anti-rigid" | "derived-query";
  /** Relationships: their logical characteristics (PG-006). */
  axioms?: { disjointWith?: string[]; functional?: boolean; inverseFunctional?: boolean; acyclic?: boolean; transitive?: boolean; irreflexive?: boolean; inverse?: string };
}

/** The definitions of every label and relationship type the graph uses, and of their ancestors (sorted by kind, id). */
export function vocabularyOf(graph: WorkspaceGraph): VocabularyEntry[] {
  const labels = new Set<string>(), rels = new Set<string>();
  for (const n of graph.nodes()) for (const l of n.labels) for (const a of conceptAncestors(l.label)) labels.add(a);
  for (const e of graph.edges()) for (const a of relationshipAncestors(e.type)) rels.add(a);
  const out: VocabularyEntry[] = [];
  for (const id of [...labels].sort()) {
    const c = concept(id);
    if (!c) continue;
    out.push({ id, kind: "label", term: labelDisplay(id), name: c.name, definition: c.definition, layer: c.layer, graph: GRAPH_OF_LAYER[c.layer], dimension: dimensionOf(id),
      parents: c.parents, ...(c.excludes?.length ? { excludes: c.excludes } : {}), ...(c.notes ? { notes: c.notes } : {}), rigidity: rigidityOf(id) });
  }
  for (const id of [...rels].sort()) {
    const r = relationship(id);
    if (!r) continue;
    const u = unifiedRelationship(id);
    out.push({ id, kind: "relationship", term: relationshipDisplay(id), name: r.name, definition: r.definition, layer: r.layer, graph: GRAPH_OF_LAYER[r.layer],
      parents: r.parent ? [r.parent] : [], ...(u && u !== id ? { unified: u } : {}), ...(familyOf(id) ? { family: familyOf(id) } : {}), ...(axiomsOf(id) ? { axioms: axiomsOf(id)! } : {}) });
  }
  return out;
}

export function writeSnapshot(dir: string, header: SnapshotHeader, graph: WorkspaceGraph, claims: Claim[]): { graphFile: string; claimsFile: string } {
  mkdirSync(dir, { recursive: true });
  const lines = [canonical({ h: header })];
  for (const v of vocabularyOf(graph)) lines.push(canonical({ v }));
  for (const n of graph.nodes().sort((a, b) => a.id.localeCompare(b.id))) lines.push(canonical({ n: { ...n, labels: [...n.labels].sort((a, b) => a.label.localeCompare(b.label)) } }));
  for (const e of graph.edges().sort((a, b) => a.id.localeCompare(b.id))) lines.push(canonical({ e }));
  const graphFile = join(dir, "graph.ndjson");
  writeFileSync(graphFile, lines.join("\n") + "\n");
  const claimsFile = join(dir, "claims.ndjson");
  writeFileSync(claimsFile, claims.map((c) => canonical({ c })).join("\n") + "\n");
  return { graphFile, claimsFile };
}

/** The header of a snapshot without reading the rest (its first line). */
export function readHeader(file: string): SnapshotHeader | undefined {
  try {
    const fd = openSync(file, "r"); const buf = Buffer.alloc(1 << 20); const n = readSync(fd, buf, 0, buf.length, 0); closeSync(fd);
    const first = buf.subarray(0, n).toString("utf8").split("\n")[0]!;
    return (JSON.parse(first) as { h?: SnapshotHeader }).h;
  } catch { return undefined; }
}

export async function readSnapshot(file: string): Promise<{ header: SnapshotHeader; graph: WorkspaceGraph; vocabulary: VocabularyEntry[] }> {
  const graph = new WorkspaceGraph();
  let header: SnapshotHeader | undefined;
  const vocabulary: VocabularyEntry[] = [];
  const edges: MaterialEdge[] = [];
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const o = JSON.parse(line);
    if (o.h) header = o.h;
    else if (o.v) vocabulary.push(o.v as VocabularyEntry);
    else if (o.n) graph.addNode(o.n as MaterialNode);
    else if (o.e) edges.push(o.e as MaterialEdge);
  }
  for (const e of edges) graph.addEdge(e);
  if (!header) throw new Error(`${file}: no header`);
  return { header, graph, vocabulary };
}
