import { describe, expect, it } from "vitest";
import type { Claim, Fact } from "../src/model/claims.js";
import { combineIndependent, reconcileFact } from "../src/reconcile/reconcile.js";
import { ClaimStore } from "../src/reconcile/store.js";

const F: Fact = { kind: "label", subject: "t:App/ProfileCard", label: "app.screen" };
let n = 0;
const c = (classifier: string, group: string, polarity: Claim["polarity"], confidence: number, extra: Partial<Claim> = {}): Claim =>
  ({ id: `c${++n}`, fact: F, classifier, group, polarity, confidence, evidence: [], ...extra });

describe("reconcileFact", () => {
  it("one source is single", () => {
    expect(reconcileFact([c("a", "g1", "affirm", 0.8)])!.status).toBe("single");
  });
  it("independent agreement is agreed and stronger than either", () => {
    const f = reconcileFact([c("a", "g1", "affirm", 0.7), c("b", "g2", "affirm", 0.7)])!;
    expect(f.status).toBe("agreed");
    expect(f.confidence).toBeGreaterThan(0.7);
  });
  it("correlated agreement counts once", () => {
    const f = reconcileFact([c("a", "g1", "affirm", 0.7), c("b", "g1", "affirm", 0.7)])!;
    expect(f.status).toBe("single");
    expect(f.confidence).toBeCloseTo(0.7);
  });
  it("different confidences for the same finding: the group keeps its strongest", () => {
    expect(reconcileFact([c("a", "g1", "affirm", 0.6), c("b", "g1", "affirm", 0.9)])!.confidence).toBeCloseTo(0.9);
  });
  it("contradiction within the margin is disputed (the deck's ProfileCard case)", () => {
    const f = reconcileFact([c("llm", "llm", "affirm", 0.4), c("router", "structure", "deny", 0.6)])!;
    expect(f.status).toBe("disputed");
  });
  it("a clear margin resolves and names the loser", () => {
    const f = reconcileFact([c("llm", "llm", "affirm", 0.4), c("router", "structure", "deny", 0.9)])!;
    expect(f.status).toBe("denied");
    expect(f.against.length).toBe(1);
  });
  it("a complete classifier settles against a weaker independent one", () => {
    const f = reconcileFact([c("syntax", "syntax", "affirm", 0.95), c("index", "compiler", "deny", 0.9, { complete: true })])!;
    expect(f.status).toBe("denied");
    expect(f.decidedBy).toBe("index");
  });
  it("an engineer wins", () => {
    const f = reconcileFact([c("index", "compiler", "deny", 1, { complete: true }), c("human.assert", "human", "affirm", 1)])!;
    expect(f.status).toBe("resolved");
  });
  it("only unknowns is unknown", () => {
    expect(reconcileFact([c("a", "g1", "unknown", 0)])!.status).toBe("unknown");
  });
  it("combines in log-odds, capped", () => {
    expect(combineIndependent([0.99, 0.99, 0.99])).toBe(0.99);
    expect(combineIndependent([0.5, 0.8])).toBeCloseTo(0.8);
  });
});

describe("ClaimStore constraints", () => {
  it("exclusive labels: a clear winner denies the other", () => {
    const s = new ClaimStore();
    s.add({ fact: { kind: "label", subject: "x", label: "app.screen" }, classifier: "a", group: "g1", polarity: "affirm", confidence: 0.9, evidence: [] });
    s.add({ fact: { kind: "label", subject: "x", label: "app.component" }, classifier: "b", group: "g2", polarity: "affirm", confidence: 0.5, evidence: [] });
    expect(s.hasLabel("x", "app.screen")).toBe(true);
    expect(s.hasLabel("x", "app.component")).toBe(false);
  });
  it("exclusive labels within margin: both disputed", () => {
    const s = new ClaimStore();
    s.add({ fact: { kind: "label", subject: "x", label: "app.screen" }, classifier: "a", group: "g1", polarity: "affirm", confidence: 0.7, evidence: [] });
    s.add({ fact: { kind: "label", subject: "x", label: "app.component" }, classifier: "b", group: "g2", polarity: "affirm", confidence: 0.68, evidence: [] });
    expect(s.labelFindings("x", true).map((f) => f.status)).toEqual(["disputed", "disputed"]);
  });
  it("inherits vs conforms: the complete index wins", () => {
    const s = new ClaimStore();
    s.add({ fact: { kind: "edge", subject: "a", type: "lang.inherits", object: "b" }, classifier: "syn", group: "syntax", polarity: "affirm", confidence: 0.93, evidence: [] });
    s.add({ fact: { kind: "edge", subject: "a", type: "lang.conforms", object: "b" }, classifier: "idx", group: "compiler", polarity: "affirm", confidence: 1, complete: true, evidence: [] });
    expect(s.edges("lang.specializes", { from: "a" }).map((f) => (f.fact as { type: string }).type)).toEqual(["lang.conforms"]);
  });
  it("queries match refinements", () => {
    const s = new ClaimStore();
    s.add({ fact: { kind: "edge", subject: "a", type: "ios.uikit.push", object: "b" }, classifier: "k", group: "syntax", polarity: "affirm", confidence: 0.9, evidence: [] });
    expect(s.edges("app.navigates-to").length).toBe(1);
    expect(s.edges("app.depends-on").length).toBe(1);
    expect(s.edges("app.renders").length).toBe(0);
  });
});
