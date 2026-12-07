// What a build could not read is reported, not silently missing: Swift files with syntax errors and project problems.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { buildOverview } from "../src/graph/overview.js";

describe("unreadable input", () => {
  it("a Swift file with syntax errors is flagged on its node and counted in the header", async () => {
    const root = mkdtempSync(join(tmpdir(), "pg-unreadable-"));
    try {
      cpSync(resolve(__dirname, "fixtures/MiniApp"), root, { recursive: true });
      writeFileSync(join(root, "Sources/MiniApp/Broken.swift"), "struct Broken {\n  func f( {\n}\n");
      const r = await build(root, { out: false, cache: false });
      const ios = (r.header.stats.platforms as Record<string, Record<string, unknown>>)["ios"]!;
      expect(ios["parseErrors"]).toEqual({ files: 1, first: ["Sources/MiniApp/Broken.swift"] });
      expect(r.graph.node("file:Sources/MiniApp/Broken.swift")?.attrs?.["fs.parse-errors"]).toBe(true);
      expect(r.graph.ofKind("file").filter((f) => f.attrs?.["fs.parse-errors"]).length).toBe(1);
      expect(buildOverview(r.graph, r.graph.view("application")).markdown).toMatch(/1 source file\(s\) with syntax errors.*Broken\.swift/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 300_000);
});
