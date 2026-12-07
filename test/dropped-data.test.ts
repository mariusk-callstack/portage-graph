// Data a build cannot hold is dropped and reported (one bad fact loses itself, not the graph); strict throws.
import { describe, expect, it } from "vitest";
import { ContractViolation, runClassifiers, type Classifier } from "../src/classifiers/contract.js";
import { NodeRegistry } from "../src/model/nodes.js";
import { ClaimStore } from "../src/reconcile/store.js";

const nodes = (strict = false) => {
  const n = new NodeRegistry({ strict });
  n.add({ id: "f:M/A#a()", kind: "function", name: "a()" });
  n.add({ id: "f:M/B#b()", kind: "function", name: "b()" });
  return n;
};
const k: Classifier<unknown> = { id: "swift.index.references", run(ctx) {
  ctx.edge("f:M/A#a()", "lang.calls", "f:M/B#b()", 1, [{ construct: "index occurrence" }]);
  ctx.edge("f:M/A#a()", "lang.calls", "f:M/Gone#x()", 1, [{ construct: "index occurrence" }]);
  ctx.edge("f:M/B#b()", "lang.calls", "f:M/A#a()", Number.NaN, [{ construct: "index occurrence" }]);
} };

describe("data a build cannot hold", () => {
  it("a malformed node is left out and listed; strict throws", () => {
    const n = nodes();
    n.add({ id: "", kind: "function", name: "x" } as never);
    expect(n.has("")).toBe(false);
    expect(n.invalid.map((x) => x.id)).toEqual([""]);
    expect(() => nodes(true).add({ id: "", kind: "function", name: "x" } as never)).toThrow(/invalid node/);
  });
  it("claims about unknown nodes or out of range are dropped and counted, the rest kept; strict throws", async () => {
    const store = new ClaimStore();
    const run = await runClassifiers([k], {}, nodes(), store, () => {}, undefined, undefined, undefined, { strict: false });
    expect(run.emitted["swift.index.references"]).toBe(1);
    expect(run.dropped.count["swift.index.references"]).toBe(2);
    expect(run.dropped.samples["swift.index.references"]!.join(" ")).toMatch(/unknown object node f:M\/Gone#x\(\).*confidence NaN/);
    await expect(runClassifiers([k], {}, nodes(), new ClaimStore(), () => {}, undefined, undefined, undefined, { strict: true })).rejects.toThrow(ContractViolation);
  });
  it("the ontology's own invariants still throw", async () => {
    const bad: Classifier<unknown> = { id: "swift.index.references", run(ctx) { ctx.edge("f:M/A#a()", "lang.no-such", "f:M/B#b()", 1, []); } };
    await expect(runClassifiers([bad], {}, nodes(), new ClaimStore())).rejects.toThrow(/not in the ontology/);
  });
});
