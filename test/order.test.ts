import { describe, expect, it } from "vitest";
import { ContractViolation, orderIssues, topoSort, type Classifier } from "../src/classifiers/contract.js";
import { iosPack } from "../src/ios/pack.js";
import { unifyClassifiers } from "../src/unify/unify.js";

const all = [...iosPack.classifiers, ...unifyClassifiers([iosPack])] as Classifier<unknown>[];
const k = (id: string, extra: Partial<Classifier<unknown>> = {}): Classifier<unknown> => ({ id, run() {}, ...extra });

describe("PG-002 classifier order against declared inputs", () => {
  it("PG-002 every emitter of a declared input is ordered against its reader", () => {
    expect(orderIssues(all)).toEqual([]);
  });
  it("PG-002 an unordered emitter / reader pair is reported", () => {
    // ios.arch.flow reads ios.uikit.push, which ios.uikit.navigation emits
    expect(orderIssues([k("ios.uikit.navigation"), k("ios.arch.flow")]).join()).toMatch(/ios.arch.flow reads ios.uikit.push, which ios.uikit.navigation emits/);
    expect(orderIssues([k("ios.uikit.navigation"), k("ios.arch.flow", { after: ["ios.uikit.navigation"] })])).toEqual([]);
    // `before`: the reader deliberately runs first
    expect(orderIssues([k("ios.uikit.navigation"), k("ios.arch.flow", { before: ["ios.uikit.navigation"] })])).toEqual([]);
  });
  it("PG-002 topoSort throws on an after / before id that no catalog classifier has", () => {
    expect(() => topoSort([k("ios.arch.flow", { after: ["ios.no-such-classifier"] })])).toThrow(ContractViolation);
    expect(() => topoSort([k("ios.arch.flow", { before: ["ios.no-such-classifier"] })])).toThrow(ContractViolation);
  });
  it("PG-002 a known but absent classifier (disabled, another pack) is skipped", () => {
    expect(topoSort([k("ios.arch.flow", { after: ["ios.uikit.navigation"] })]).map((c) => c.id)).toEqual(["ios.arch.flow"]);
  });
  it("PG-002 before orders the named classifier after this one", () => {
    expect(topoSort([k("ios.uikit.navigation"), k("ios.arch.flow", { before: ["ios.uikit.navigation"] })]).map((c) => c.id)).toEqual(["ios.arch.flow", "ios.uikit.navigation"]);
  });
  it("PG-002 the index supertype check runs before macro expansion (it would deny macro-added conformances)", () => {
    const order = topoSort(all).map((c) => c.id);
    expect(order.indexOf("swift.index.relations")).toBeLessThan(order.indexOf("swift.macro.expansion"));
    expect(order.indexOf("swift.macro.expansion")).toBeLessThan(order.indexOf("ios.sirikit.intents"));
  });
});
