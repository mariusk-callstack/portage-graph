// Canonical NDJSON snapshots: one object per line (a single JSON document fails at ~500k nodes in V8), sorted keys and
// a stable order so the same graph gives the same bytes. graph.ndjson holds the header, nodes and edges; claims.ndjson
// holds every claim with its evidence (the provenance behind each finding).
import type { PlatformId } from "../ontology/types.js";
import { closeSync, createReadStream, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Claim } from "../model/claims.js";
import { WorkspaceGraph, type MaterialEdge, type MaterialNode } from "./workspace-graph.js";

/** A node id that stays unique when graphs of several workspaces are merged (ids are workspace-local). */
export const globalId = (header: Pick<SnapshotHeader, "workspace">, id: string): string => `${header.workspace}:${id}`;

export interface SnapshotHeader { format: "portage-graph/1"; ontologyVersion: string; createdAt: string; root: string; /** first part of global ids: `<workspace>:<node id>` */ workspace: string; /** increases by one with every snapshot written to the same place */ revision: number; platforms: PlatformId[]; unsupported?: { id: string; name: string; evidence: string }[]; stats: Record<string, unknown> }

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export function writeSnapshot(dir: string, header: SnapshotHeader, graph: WorkspaceGraph, claims: Claim[]): { graphFile: string; claimsFile: string } {
  mkdirSync(dir, { recursive: true });
  const lines = [canonical({ h: header })];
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

export async function readSnapshot(file: string): Promise<{ header: SnapshotHeader; graph: WorkspaceGraph }> {
  const graph = new WorkspaceGraph();
  let header: SnapshotHeader | undefined;
  const edges: MaterialEdge[] = [];
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const o = JSON.parse(line);
    if (o.h) header = o.h;
    else if (o.n) graph.addNode(o.n as MaterialNode);
    else if (o.e) edges.push(o.e as MaterialEdge);
  }
  for (const e of edges) graph.addEdge(e);
  if (!header) throw new Error(`${file}: no header`);
  return { header, graph };
}
