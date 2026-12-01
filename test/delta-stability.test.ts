// Deltas carry only what changed: claim ids are content hashes (stable across builds), and a graph compares equal to
// itself read back from its snapshot, so a rebuild of unchanged input is an empty delta.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { applyDelta, applyDeltas, deltaFromNdjson, deltaToNdjson, diffGraphs, isEmptyDelta, RevisionMismatch } from "../src/graph/delta.js";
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
});
