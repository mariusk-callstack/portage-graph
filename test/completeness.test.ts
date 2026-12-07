import { describe, expect, it } from "vitest";
import { runClassifiers, type Classifier } from "../src/classifiers/contract.js";
import { NodeRegistry } from "../src/model/nodes.js";
import { ClaimStore } from "../src/reconcile/store.js";

// Completeness is a declared predicate (ClassifierSpec.completeFor) the contract checks at the evidence.
describe("declared completeness", () => {
  const nodes = () => {
    const n = new NodeRegistry();
    n.add({ id: "f:M/A#a()", kind: "function", name: "a()" });
    n.add({ id: "f:M/B#b()", kind: "function", name: "b()" });
    n.add({ id: "file:A.swift", kind: "file", name: "A.swift", file: "A.swift" });
    return n;
  };
  const indexedOnly = (cond: string, file: string) => (cond === "indexed-file" ? file === "Indexed.swift" : true);

  it("a complete claim whose evidence fails a declared condition loses the mark, and is counted", async () => {
    const store = new ClaimStore();
    const k: Classifier<unknown> = { id: "swift.index.references", run(ctx) {
      ctx.edge("f:M/A#a()", "lang.calls", "f:M/B#b()", 1, [{ file: "Unindexed.swift", line: 3, construct: "index occurrence" }], { complete: true });
      ctx.edge("f:M/B#b()", "lang.calls", "f:M/A#a()", 1, [{ file: "Indexed.swift", line: 3, construct: "index occurrence" }], { complete: true });
    } };
    const run = await runClassifiers([k], {}, nodes(), store, () => {}, undefined, undefined, indexedOnly);
    expect(run.completenessDropped).toEqual({ "swift.index.references": 1 });
    const [lost, kept] = store.allClaims();
    expect(lost!.complete).toBeUndefined();
    expect(kept!.complete).toBe(true);
  });

  it("a denial (an absence) needs every site to satisfy the conditions", async () => {
    const store = new ClaimStore();
    const k: Classifier<unknown> = { id: "swift.index.references", run(ctx) {
      ctx.edge("f:M/A#a()", "lang.calls", "f:M/B#b()", 0.9, [{ file: "Indexed.swift", line: 3, construct: "x" }, { file: "Unindexed.swift", line: 9, construct: "x" }], { polarity: "deny", complete: true });
    } };
    const run = await runClassifiers([k], {}, nodes(), store, () => {}, undefined, undefined, indexedOnly);
    expect(run.completenessDropped["swift.index.references"]).toBe(1);
  });

  it("completeness for a fact the catalog does not declare is dropped and reported as a catalog gap", async () => {
    const store = new ClaimStore();
    const k: Classifier<unknown> = { id: "swift.syntax.decls", run(ctx) { ctx.edge("file:A.swift", "lang.declares", "f:M/A#a()", 1, [{ file: "A.swift", line: 1, construct: "declaration" }], { complete: true }); } };
    const run = await runClassifiers([k], {}, nodes(), store);
    expect(run.completenessDropped).toEqual({ "swift.syntax.decls undeclared lang.declares": 1 });
    expect(store.allClaims()[0]!.complete).toBeUndefined();
  });

  it("every completeness mark on the fixture build is declared and holds", async () => {
    const { build } = await import("../src/build.js");
    const r = await build(new URL("./fixtures/MiniApp", import.meta.url).pathname, { out: false });
    expect(r.header.stats.completenessDropped).toBeUndefined();
  }, 300_000);
});
