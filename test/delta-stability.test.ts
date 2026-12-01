// Deltas carry only what changed: claim ids are content hashes (stable across builds), and a graph compares equal to
// itself read back from its snapshot, so a rebuild of unchanged input is an empty delta.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { diffGraphs, isEmptyDelta } from "../src/graph/delta.js";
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
});
