// Canonical NDJSON snapshots: one object per line (a single JSON document fails at ~500k nodes in V8), sorted keys and
// a stable order so the same graph gives the same bytes. graph.ndjson holds the header, the vocabulary (the definition
// of every label and relationship type it uses), nodes and edges; claims.ndjson holds every claim with its evidence (the
// provenance behind each finding).
import type { PlatformId } from "../ontology/types.js";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, mkdirSync, openSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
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

export interface SnapshotHeader { format: "portage-graph/1"; ontologyVersion: string; /** ontologyDigest() of the vocabulary the graph was built with */ ontologyDigest?: string; createdAt: string; root: string; /** first part of global ids: `<workspace>:<node id>` */ workspace: string; /** increases by one with every snapshot written to the same place whose content differs (`digest`) */ revision: number; /** content digest of the vocabulary, nodes, edges and claims (not this header): equal graphs, equal digests */ digest?: string; platforms: PlatformId[]; unsupported?: { id: string; name: string; evidence: string }[]; stats: Record<string, unknown> }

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

/**
 * Lines to a file in ~1 MB writes: a snapshot is never held as one string (Kickstarter: 170 MB each for graph and
 * claims, which as line arrays, joined strings and UTF-8 buffers raised the build's peak from 2.1 to 3.9 GB).
 * Same bytes as `lines.join("\n") + "\n"`.
 */
function lineWriter(file: string, hash?: ReturnType<typeof createHash>): { line(s: string): void; close(): void } {
  const fd = openSync(file, "w");
  let buf: string[] = [], size = 0, any = false;
  const flush = () => { if (buf.length) { const s = buf.join("\n") + "\n"; hash?.update(s); writeSync(fd, s); buf = []; size = 0; } };
  return {
    line(s) { buf.push(s); size += s.length; any = true; if (size >= 1 << 20) flush(); },
    close() { if (!any) writeSync(fd, "\n"); flush(); closeSync(fd); },
  };
}

/**
 * Write graph.ndjson and claims.ndjson. The header records a digest of everything after it (vocabulary, nodes, edges,
 * claims), computed while writing: the body goes to a temporary file and the header, which needs the digest, is put in
 * front of it (nothing is serialised twice). `revisionFor(digest)` sets the header's revision: a build whose content
 * equals the snapshot already there keeps its revision.
 */
export function writeSnapshot(dir: string, header: SnapshotHeader, graph: WorkspaceGraph, claims: Claim[], opts: { revisionFor?: (digest: string) => number } = {}): { graphFile: string; claimsFile: string; digest: string; revision: number } {
  mkdirSync(dir, { recursive: true });
  const graphFile = join(dir, "graph.ndjson"), body = join(dir, "graph.ndjson.body.tmp"), claimsFile = join(dir, "claims.ndjson");
  const hash = createHash("sha256");
  try {
    const g = lineWriter(body, hash);
    try {
      for (const v of vocabularyOf(graph)) g.line(canonical({ v }));
      for (const n of graph.nodes().sort((a, b) => a.id.localeCompare(b.id))) g.line(canonical({ n: { ...n, labels: [...n.labels].sort((a, b) => a.label.localeCompare(b.label)) } }));
      for (const e of graph.edges().sort((a, b) => a.id.localeCompare(b.id))) g.line(canonical({ e }));
    } finally { g.close(); }
    const c = lineWriter(claimsFile, hash);
    try { for (const x of [...claims].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) c.line(canonical({ c: x })); } finally { c.close(); }
    const digest = hash.digest("hex").slice(0, 16);
    header.digest = digest;
    header.revision = opts.revisionFor?.(digest) ?? header.revision;
    // header line, then the body, in ~1 MB copies
    const out = openSync(`${graphFile}.tmp`, "w");
    try {
      writeSync(out, canonical({ h: header }) + "\n");
      const inp = openSync(body, "r"), buf = Buffer.alloc(1 << 20);
      try { for (let n; (n = readSync(inp, buf, 0, buf.length, null)) > 0;) writeSync(out, buf, 0, n); } finally { closeSync(inp); }
    } finally { closeSync(out); }
    renameSync(`${graphFile}.tmp`, graphFile);
    return { graphFile, claimsFile, digest, revision: header.revision };
  } finally { rmSync(body, { force: true }); }
}

/** The header of a snapshot without reading the rest (its first line). */
export function readHeader(file: string): SnapshotHeader | undefined {
  try {
    const fd = openSync(file, "r"); const buf = Buffer.alloc(1 << 20); const n = readSync(fd, buf, 0, buf.length, 0); closeSync(fd);
    const first = buf.subarray(0, n).toString("utf8").split("\n")[0]!;
    return (JSON.parse(first) as { h?: SnapshotHeader }).h;
  } catch { return undefined; }
}

/**
 * Read a snapshot. `validate`: check every line against the published line schema (SnapshotLineSchema) and throw at the
 * first that fails, with its line number (a snapshot from another tool or version). `danglingEdges` counts edges whose
 * endpoint is not in the snapshot: they are left out.
 */
export async function readSnapshot(file: string, opts: { validate?: boolean } = {}): Promise<{ header: SnapshotHeader; graph: WorkspaceGraph; vocabulary: VocabularyEntry[]; danglingEdges: number }> {
  const graph = new WorkspaceGraph();
  let header: SnapshotHeader | undefined;
  const vocabulary: VocabularyEntry[] = [];
  const edges: MaterialEdge[] = [];
  const schema = opts.validate ? (await import("./schema.js")).SnapshotLineSchema : undefined;
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let at = 0;
  for await (const line of rl) {
    at++;
    if (!line) continue;
    const o = JSON.parse(line);
    if (schema) {
      const v = schema.safeParse(o);
      if (!v.success) throw new Error(`${file}:${at}: not a snapshot line: ${v.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    }
    if (o.h) header = o.h;
    else if (o.v) vocabulary.push(o.v as VocabularyEntry);
    else if (o.n) graph.addNode(o.n as MaterialNode);
    else if (o.e) edges.push(o.e as MaterialEdge);
  }
  let danglingEdges = 0;
  for (const e of edges) { if (graph.node(e.source) && graph.node(e.target)) graph.addEdge(e); else danglingEdges++; }
  if (!header) throw new Error(`${file}: no header`);
  return { header, graph, vocabulary, danglingEdges };
}
