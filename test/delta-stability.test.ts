// Deltas carry only what changed: claim ids are content hashes (stable across builds), and a graph compares equal to
// itself read back from its snapshot, so a rebuild of unchanged input is an empty delta.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { applyDelta, applyDeltas, deltaFromNdjson, deltaToNdjson, diffClaims, diffGraphs, isEmptyDelta, RevisionMismatch } from "../src/graph/delta.js";
import { readSnapshot, writeSnapshot } from "../src/graph/snapshot.js";

const ROOT = resolve(__dirname, "fixtures/MiniApp");

describe("delta stability", () => {
  it("rebuilding unchanged input gives the same claim ids and an empty delta, also against the written snapshot", async () => {
    const a = await build(ROOT, { out: false, cache: false }), b = await build(ROOT, { out: false, cache: false });
    const ids = (r: typeof a) => r.store.allClaims().map((c) => c.id).sort();
    expect(ids(a)).toEqual(ids(b));
    expect(new Set(ids(a)).size).toBe(ids(a).length);
    expect(isEmptyDelta(diffGraphs(a.graph, b.graph, 1, 2))).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "pg-delta-"));
    try {
      writeSnapshot(dir, a.header, a.graph, a.store.allClaims());
      const back = (await readSnapshot(join(dir, "graph.ndjson"))).graph;
      expect(isEmptyDelta(diffGraphs(back, b.graph, 1, 2))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 300_000);
  it("deltas apply only at their revision, in order, and round-trip through NDJSON", async () => {
    const r = await build(ROOT, { out: false });
    const g1 = r.graph.view("source"), g2 = r.graph.view("source"), g3 = r.graph.view("source");
    const victim = g2.nodes().find((n) => n.kind === "type")!;
    g2.dropNode(victim.id); g3.dropNode(victim.id);
    g3.addNode({ id: "t:MiniApp/Later", kind: "type", name: "Later", labels: [] });
    const d12 = diffGraphs(g1, g2, 1, 2), d23 = diffGraphs(g2, g3, 2, 3);
    expect(deltaFromNdjson(deltaToNdjson(d23))).toEqual(d23);
    const target = r.graph.view("source");
    expect(() => applyDelta(target, d23, 1)).toThrow(RevisionMismatch); // revision 1 cannot take a 2 → 3 delta
    expect(() => applyDeltas(target, 1, [d23])).toThrow(RevisionMismatch); // a gap: nothing applied
    expect(target.node(victim.id)).toBeDefined();
    expect(applyDeltas(target, 1, [d23, d12])).toBe(3); // out of order in, applied in order
    expect(isEmptyDelta(diffGraphs(target, g3, 3, 3))).toBe(true);
    expect(applyDelta(target, d23, 3)).toBe(3); // already applied
  }, 300_000);
  it("a rebuild that changes nothing keeps its revision; a change writes the next revision, its delta and the chain", async () => {
    const out = mkdtempSync(join(tmpdir(), "pg-rev-"));
    try {
      const a = await build(ROOT, { out, cache: false, delta: true });
      expect(a.header.revision).toBe(1);
      expect(a.header.digest).toMatch(/^[0-9a-f]{16}$/);
      const b = await build(ROOT, { out, cache: false, delta: true });
      expect(b.header.revision).toBe(1); // same content, same digest: no new revision, no delta
      expect(b.header.digest).toBe(a.header.digest);
      expect(existsSync(join(out, "delta.ndjson"))).toBe(false);
      // a decision changes the graph: revision 2, with a delta naming both digests, kept in deltas/
      const victim = a.graph.nodes().find((n) => n.kind === "type")!;
      const c = await build(ROOT, { out, cache: false, delta: true, decisions: [{ subject: victim.id, label: "app.service", polarity: "affirm" }] });
      expect(c.header.revision).toBe(2);
      const d = deltaFromNdjson(readFileSync(join(out, "deltas", "1-2.ndjson"), "utf8"));
      expect(readFileSync(join(out, "delta.ndjson"), "utf8")).toBe(readFileSync(join(out, "deltas", "1-2.ndjson"), "utf8"));
      expect([d.fromDigest, d.toDigest]).toEqual([a.header.digest, c.header.digest]);
      expect(d.claims!.added.length).toBeGreaterThan(0); // the decision's claim: a reader can keep claims.ndjson in step
      expect(d.nodes.updated.map((n) => n.id)).toContain(victim.id);
      // the snapshot read back, with every line checked against the published schema
      const back = await readSnapshot(join(out, "graph.ndjson"), { validate: true });
      expect(back.header.digest).toBe(c.header.digest);
      expect(back.danglingEdges).toBe(0);
      // the delta applies to revision 1 with revision 1's digest, not to another build's revision 1
      const g1 = a.graph;
      expect(() => applyDelta(g1, d, 1, "0000000000000000")).toThrow(RevisionMismatch);
      expect(applyDelta(g1, d, 1, a.header.digest)).toBe(2);
      expect(() => applyDelta(g1, d, 2, "0000000000000000")).toThrow(RevisionMismatch); // "already applied", but not this one
      // a line that is not a snapshot line is caught when validating
      appendFileSync(join(out, "graph.ndjson"), JSON.stringify({ n: { id: 7 } }) + "\n");
      await expect(readSnapshot(join(out, "graph.ndjson"), { validate: true })).rejects.toThrow(/not a snapshot line/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 300_000);
  it("claims in a delta: added in full, removed by id, round-tripped", () => {
    const c = (id: string) => ({ id, fact: { kind: "label" as const, subject: "t:M/A", label: "swift.struct" }, classifier: "swift.syntax.decls", group: "syntax", polarity: "affirm" as const, confidence: 1, evidence: [] });
    const claims = diffClaims(["c1", "c2"], [c("c2"), c("c3")] as never);
    expect(claims.added.map((x) => x.id)).toEqual(["c3"]);
    expect(claims.removed).toEqual(["c1"]);
    const d = { format: "portage-graph-delta/1" as const, fromRevision: 1, toRevision: 2, fromDigest: "a", toDigest: "b", claims, nodes: { added: [], updated: [], removed: [], renamed: [] }, edges: { added: [], updated: [], removed: [] } };
    expect(deltaFromNdjson(deltaToNdjson(d))).toEqual(d);
    expect(isEmptyDelta(d)).toBe(false);
  });
  it("a graph built in memory and read back from its snapshot answer a cut-off traversal alike", async () => {
    const r = await build(ROOT, { out: false, cache: false });
    const dir = mkdtempSync(join(tmpdir(), "pg-order-"));
    try {
      writeSnapshot(dir, r.header, r.graph, r.store.allClaims());
      const back = (await readSnapshot(join(dir, "graph.ndjson"))).graph;
      const ans = (g: typeof back, id: string) => g.neighbors(id, { direction: "both", limit: 2 }).map((x) => `${x.node.id}|${x.edge.id}`);
      for (const n of r.graph.nodes()) expect(ans(back, n.id)).toEqual(ans(r.graph, n.id));
      const lines = readFileSync(join(dir, "claims.ndjson"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { c: { id: string } }).c.id);
      expect(lines).toEqual([...lines].sort()); // claims by id: the same graph, the same bytes
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 300_000);
});
