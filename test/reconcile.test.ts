import { describe, expect, it } from "vitest";
import type { Claim, Fact } from "../src/model/claims.js";
import { combineIndependent, reconcileFact } from "../src/reconcile/reconcile.js";
import { ClaimStore } from "../src/reconcile/store.js";

const F: Fact = { kind: "label", subject: "t:App/ProfileCard", label: "app.screen" };
let n = 0;
const c = (classifier: string, group: string, polarity: Claim["polarity"], confidence: number, extra: Partial<Claim> = {}): Claim =>
  ({ id: `c${++n}`, fact: F, classifier, group, polarity, confidence, evidence: [], ...extra });

describe("reconcileFact", () => {
  it("engineers who contradict each other leave the fact disputed, in either order (PG-091)", () => {
    for (const order of [["affirm", "deny"], ["deny", "affirm"]] as const) {
      const f = reconcileFact([c("ios.arch.screens", "rules", "affirm", 0.8), ...order.map((p) => c("human.assert", "human", p, 1))])!;
      expect(f.status).toBe("disputed");
      expect(f.reason).toMatch(/engineers disagree/);
    }
  });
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
    s.add({ fact: { kind: "label", subject: "x", label: "app.navigator" }, classifier: "b", group: "g2", polarity: "affirm", confidence: 0.5, evidence: [] });
    expect(s.hasLabel("x", "app.screen")).toBe(true);
    expect(s.hasLabel("x", "app.navigator")).toBe(false);
  });
  it("exclusive labels within margin: both disputed", () => {
    const s = new ClaimStore();
    s.add({ fact: { kind: "label", subject: "x", label: "app.screen" }, classifier: "a", group: "g1", polarity: "affirm", confidence: 0.7, evidence: [] });
    s.add({ fact: { kind: "label", subject: "x", label: "app.navigator" }, classifier: "b", group: "g2", polarity: "affirm", confidence: 0.68, evidence: [] });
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

describe("PG-001 constraint outcomes are a pure function of claims", () => {
  type Spec = [label: string, group: string, confidence: number];
  const lab = (s: ClaimStore, node: string, [label, group, confidence]: Spec, polarity: Claim["polarity"] = "affirm", classifier = `k.${group}`) =>
    s.add({ fact: { kind: "label", subject: node, label }, classifier, group, polarity, confidence, evidence: [] });
  const status = (s: ClaimStore, node: string) =>
    Object.fromEntries(s.labelFindings(node, true).map((f) => [(f.fact as { label: string }).label, f.status]).sort());
  const perms = <T>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));

  it("PG-001 stale denial: overturning the winner restores the loser", () => {
    const s = new ClaimStore();
    lab(s, "t", ["swift.class", "rules", 0.9]);
    lab(s, "t", ["swift.struct", "structure", 0.6]);
    expect(status(s, "t")).toEqual({ "swift.class": "single", "swift.struct": "denied" });
    lab(s, "t", ["swift.class", "human", 0.99], "deny", "human.assert");
    expect(status(s, "t")).toEqual({ "swift.class": "denied", "swift.struct": "single" });
    expect(s.labelFindings("t", true).find((f) => (f.fact as { label: string }).label === "swift.struct")!.reason).not.toMatch(/excluded/);
  });

  it("PG-001 stale dispute: overturning one side of a dispute restores the other", () => {
    const s = new ClaimStore();
    lab(s, "t", ["app.screen", "g1", 0.7]);
    lab(s, "t", ["app.navigator", "g2", 0.68]);
    expect(status(s, "t")).toEqual({ "app.navigator": "disputed", "app.screen": "disputed" });
    lab(s, "t", ["app.navigator", "human", 0.99], "deny", "human.assert");
    expect(status(s, "t")).toEqual({ "app.navigator": "denied", "app.screen": "single" });
  });

  it("PG-001 three mutually exclusive labels: same result for every insertion order", () => {
    const cases: Spec[][] = [
      [["swift.class", "g1", 0.9], ["swift.struct", "g2", 0.6], ["swift.enum", "g3", 0.3]],
      [["swift.class", "g1", 0.9], ["swift.struct", "g2", 0.85], ["swift.enum", "g3", 0.3]],
      [["app.screen", "g1", 0.7], ["app.navigator", "g2", 0.65], ["app.dialog", "g3", 0.62]],
    ];
    for (const specs of cases) {
      const results = perms(specs).map((order) => { const s = new ClaimStore(); for (const x of order) { lab(s, "t", x); s.flush(); } return status(s, "t"); });
      for (const r of results) expect(r).toEqual(results[0]);
    }
    // the expected outcomes themselves
    const one = (specs: Spec[]) => { const s = new ClaimStore(); for (const x of specs) lab(s, "t", x); return status(s, "t"); };
    expect(one(cases[0]!)).toEqual({ "swift.class": "single", "swift.enum": "denied", "swift.struct": "denied" });
    expect(one(cases[1]!)).toEqual({ "swift.class": "disputed", "swift.enum": "denied", "swift.struct": "disputed" });
    expect(one(cases[2]!)).toEqual({ "app.dialog": "disputed", "app.navigator": "disputed", "app.screen": "disputed" });
  });

  it("PG-001 a denied label no longer excludes a third (chains resolve by priority, in any order)", () => {
    // screen excludes navigator, navigator excludes component, screen does not exclude component: navigator loses to
    // screen, so nothing standing excludes component (the pairwise pass denied component too when it came first)
    const specs: Spec[] = [["app.component", "g3", 0.3], ["app.navigator", "g2", 0.6], ["app.screen", "g1", 0.9]];
    for (const order of perms(specs)) {
      const s = new ClaimStore();
      for (const x of order) lab(s, "t", x);
      expect(status(s, "t")).toEqual({ "app.component": "single", "app.navigator": "denied", "app.screen": "single" });
    }
  });

  const edge = (s: ClaimStore, type: string, group: string, confidence: number, extra: Partial<Claim> = {}) =>
    s.add({ fact: { kind: "edge", subject: "a", type, object: "b" }, classifier: extra.classifier ?? `k.${group}`, group, polarity: extra.polarity ?? "affirm", confidence, evidence: [], ...(extra.complete ? { complete: true } : {}) });
  const estatus = (s: ClaimStore) => Object.fromEntries(s.edges("lang.specializes", { from: "a", includeUntrusted: true }).map((f) => [(f.fact as { type: string }).type, f.status]).sort());

  it("PG-001 exclusive edges: overturning the winner restores the loser", () => {
    const s = new ClaimStore();
    edge(s, "lang.inherits", "syntax", 0.93);
    edge(s, "lang.conforms", "compiler", 1, { complete: true });
    expect(estatus(s)).toEqual({ "lang.conforms": "single", "lang.inherits": "denied" });
    edge(s, "lang.conforms", "human", 0.99, { classifier: "human.assert", polarity: "deny" });
    expect(estatus(s)).toEqual({ "lang.conforms": "denied", "lang.inherits": "single" });
  });

  it("PG-001 exclusive edges: same result for every insertion order", () => {
    const specs: [string, string, number][] = [["lang.inherits", "syntax", 0.9], ["lang.conforms", "compiler", 0.6]];
    const results = perms(specs).map((order) => { const s = new ClaimStore(); for (const [t, g, c] of order) { edge(s, t, g, c); s.flush(); } return estatus(s); });
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0]).toEqual({ "lang.conforms": "denied", "lang.inherits": "single" });
  });
});

describe("PG-007 truth maintenance for derived claims", () => {
  const A: Fact = { kind: "edge", subject: "t:A", type: "lang.conforms", object: "t:P" };
  const B: Fact = { kind: "label", subject: "t:A", label: "ios.sirikit.intent-handler" };
  const add = (s: ClaimStore, fact: Fact, classifier: string, group: string, polarity: Claim["polarity"], confidence: number, extra: Partial<Claim> = {}) =>
    s.add({ fact, classifier, group, polarity, confidence, evidence: [], ...extra });
  const st = (s: ClaimStore, f: Fact) => s.finding(f)!.status;

  it("PG-007 confirm: B derives from A, then C denies A: B becomes conditional", () => {
    const s = new ClaimStore();
    add(s, A, "swift.syntax.supertypes", "syntax", "affirm", 0.9);
    const aKey = s.finding(A)!.key;
    add(s, B, "ios.sirikit.intents", "rules", "affirm", 0.95, { derivedFrom: [aKey] });
    s.settleDerivations();
    expect(st(s, B)).toBe("single");
    add(s, A, "swift.index.relations", "compiler", "deny", 0.95, { complete: true });
    expect(st(s, A)).toBe("denied");
    expect(st(s, B)).toBe("single"); // before the pass: the stale trust PG-007 describes
    s.settleDerivations();
    expect(st(s, B)).toBe("conditional");
    expect(s.finding(B)!.reason).toMatch(/no longer trusted/);
  });

  it("PG-007 any one trusted input is enough (merged claims list alternatives)", () => {
    const s = new ClaimStore();
    const A2: Fact = { ...A, object: "t:Q" };
    add(s, A, "k1", "syntax", "affirm", 0.9); add(s, A2, "k1", "syntax", "affirm", 0.9);
    add(s, B, "ios.sirikit.intents", "rules", "affirm", 0.95, { derivedFrom: [s.finding(A)!.key, s.finding(A2)!.key] });
    add(s, A, "human.assert", "human", "deny", 0.99);
    s.settleDerivations();
    expect(st(s, B)).toBe("single");
  });

  it("PG-007 an independent, underived claim keeps the finding trusted", () => {
    const s = new ClaimStore();
    add(s, A, "k1", "syntax", "affirm", 0.9);
    add(s, B, "ios.sirikit.intents", "rules", "affirm", 0.95, { derivedFrom: [s.finding(A)!.key] });
    add(s, B, "k.direct", "structure", "affirm", 0.7);
    add(s, A, "human.assert", "human", "deny", 0.99);
    s.settleDerivations();
    expect(st(s, B)).toBe("agreed");
  });

  it("PG-007 propagates through chains, and mutual support alone is not support", () => {
    const s = new ClaimStore();
    const C: Fact = { kind: "label", subject: "t:A", label: "app.screen" };
    add(s, A, "k1", "syntax", "affirm", 0.9);
    add(s, B, "kb", "rules", "affirm", 0.95, { derivedFrom: [s.finding(A)!.key] });
    add(s, C, "kc", "rules", "affirm", 0.95, { derivedFrom: [s.finding(B)!.key] });
    // a loop: B also derived from C
    add(s, B, "kb2", "rules2", "affirm", 0.9, { derivedFrom: [s.finding(C)!.key] });
    add(s, A, "human.assert", "human", "deny", 0.99);
    s.settleDerivations();
    expect(st(s, B)).toBe("conditional");
    expect(st(s, C)).toBe("conditional");
  });

  it("PG-007 a later change reverts the pass: restoring the input restores trust", () => {
    const s = new ClaimStore();
    add(s, A, "k1", "syntax", "affirm", 0.6);
    add(s, B, "kb", "rules", "affirm", 0.95, { derivedFrom: [s.finding(A)!.key] });
    add(s, A, "k2", "compiler", "deny", 0.95);
    s.settleDerivations();
    expect(st(s, B)).toBe("conditional");
    add(s, A, "human.assert", "human", "affirm", 0.99);
    expect(st(s, B)).toBe("single");
    s.settleDerivations();
    expect(st(s, B)).toBe("single");
  });

  // preconditions (in-list) and guards (out-list) on the fact's own nodes
  const VC: Fact = { kind: "label", subject: "t:A", label: "ios.uikit.view-controller" };
  const SCREEN: Fact = { kind: "label", subject: "t:A", label: "ios.arch.screen.view-controller" };
  const ALERT: Fact = { kind: "label", subject: "t:A", label: "ios.uikit.view-controller.alert" };

  it("a precondition that loses trust makes the claim conditional", () => {
    const s = new ClaimStore();
    add(s, VC, "ios.rule.framework-supertypes", "rules", "affirm", 0.95);
    add(s, SCREEN, "ios.arch.screens", "structure", "affirm", 0.9, { requires: ["L|t:A|ios.uikit.view-controller"] });
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("single");
    add(s, VC, "human.assert", "human", "deny", 1);
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("conditional");
    expect(s.finding(SCREEN)!.reason).toMatch(/L\|t:A\|ios.uikit.view-controller \(no longer holds\)/);
  });

  it("a precondition is answered by a refinement of the label, as hasLabel answers it", () => {
    const s = new ClaimStore();
    add(s, ALERT, "ios.rule.framework-supertypes", "rules", "affirm", 0.95); // an alert is a view controller
    add(s, SCREEN, "ios.arch.screens", "structure", "affirm", 0.9, { requires: ["L|t:A|ios.uikit.view-controller"] });
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("single");
  });

  it("a guard that becomes true makes the claim conditional", () => {
    const s = new ClaimStore();
    add(s, SCREEN, "ios.arch.screens", "structure", "affirm", 0.9, { unless: ["L|t:A|ios.uikit.view-controller"] });
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("single");
    add(s, ALERT, "human.assert", "human", "affirm", 1); // a refinement satisfies the guarded query
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("conditional");
    expect(s.finding(SCREEN)!.reason).toMatch(/now holds/);
  });

  // edge conditions: E|type|from|to, answered by a trusted edge of the type or a refinement (* = any endpoint)
  const INH: Fact = { kind: "edge", subject: "t:A", type: "lang.inherits", object: "x:UIKit/UIViewController" };
  const CONF: Fact = { kind: "edge", subject: "t:A", type: "lang.conforms", object: "x:UIKit/UIViewController" };

  it("an edge precondition that loses trust makes the claim conditional; a refinement still answers it", () => {
    const s = new ClaimStore();
    add(s, INH, "swift.syntax.supertypes", "syntax", "affirm", 0.9);
    add(s, VC, "ios.rule.framework-supertypes", "rules", "affirm", 0.95, { requires: ["E|lang.specializes|t:A|x:UIKit/UIViewController"] });
    s.settleDerivations();
    expect(st(s, VC)).toBe("single");
    add(s, INH, "human.assert", "human", "deny", 1);
    s.settleDerivations();
    expect(st(s, VC)).toBe("conditional");
    expect(s.finding(VC)!.reason).toMatch(/E\|lang.specializes\|t:A\|x:UIKit\/UIViewController \(no longer holds\)/);
    add(s, CONF, "swift.syntax.supertypes", "syntax", "affirm", 0.9); // another refinement of specializes on the pair
    s.settleDerivations();
    expect(st(s, VC)).toBe("single");
  });

  it("an open-endpoint edge guard; a claim's own finding never violates its out-list", () => {
    const s = new ClaimStore();
    const PUSH: Fact = { kind: "edge", subject: "t:A", type: "ios.uikit.push", object: "t:B" };
    add(s, PUSH, "ios.uikit.navigation", "structure", "affirm", 0.9, { unless: ["E|app.navigates-to|t:A|*"] });
    s.settleDerivations();
    expect(st(s, PUSH)).toBe("single"); // its own edge answers the query; that is not a change
    add(s, { kind: "edge", subject: "t:A", type: "ios.uikit.present", object: "t:C" }, "human.assert", "human", "affirm", 1);
    s.settleDerivations();
    expect(st(s, PUSH)).toBe("conditional");
  });

  it("merged sites keep only the conditions they share", () => {
    const s = new ClaimStore();
    add(s, VC, "k1", "rules", "affirm", 0.95);
    add(s, SCREEN, "ios.arch.screens", "structure", "affirm", 0.9, { requires: ["L|t:A|ios.uikit.view-controller"], unless: ["L|t:A|app.test"] });
    add(s, SCREEN, "ios.arch.screens", "structure", "affirm", 0.9, { unless: ["L|t:A|app.test"] });
    const merged = s.claimsFor(s.finding(SCREEN)!.key)[0]!;
    expect(merged.requires).toBeUndefined();
    expect(merged.unless).toEqual(["L|t:A|app.test"]);
    add(s, VC, "human.assert", "human", "deny", 1);
    s.settleDerivations();
    expect(st(s, SCREEN)).toBe("single"); // the second site never needed it
  });
});

describe("PG-006 relation axioms in reconciliation", () => {
  const add2 = (s: ClaimStore, fact: Fact, classifier: string, group: string, polarity: "affirm" | "deny", confidence: number) =>
    s.add({ fact, classifier, group, polarity, confidence, evidence: [{ construct: "test" }] });
  const inh = (from: string, to: string): Fact => ({ kind: "edge", subject: from, type: "lang.inherits", object: to });
  const st2 = (s: ClaimStore, f: Fact) => s.finding(f)?.status;

  it("functional: a class has one superclass; the weaker target is denied, a near tie is disputed", () => {
    const s = new ClaimStore();
    add2(s, inh("t:A", "t:B"), "swift.index.relations", "compiler", "affirm", 0.99);
    add2(s, inh("t:A", "t:C"), "swift.syntax.supertypes", "syntax", "affirm", 0.7);
    expect(st2(s, inh("t:A", "t:B"))).toBe("single");
    expect(st2(s, inh("t:A", "t:C"))).toBe("denied");
    expect(s.finding(inh("t:A", "t:C"))!.reason).toMatch(/functional/);
    const t = new ClaimStore();
    add2(t, inh("t:A", "t:B"), "k1", "syntax", "affirm", 0.8);
    add2(t, inh("t:A", "t:C"), "k2", "rules", "affirm", 0.78);
    expect([st2(t, inh("t:A", "t:B")), st2(t, inh("t:A", "t:C"))]).toEqual(["disputed", "disputed"]);
  });

  it("functional: two resolutions of the same written name are one superclass, not rivals", () => {
    const s = new ClaimStore();
    add2(s, inh("t:A", "x:ext/BaseRecord"), "objc.text.decls", "syntax", "affirm", 0.8);
    add2(s, inh("t:A", "t:Vendor/BaseRecord"), "objc.index.references", "compiler", "affirm", 0.99);
    expect(st2(s, inh("t:A", "x:ext/BaseRecord"))).toBe("single");
    expect(st2(s, inh("t:A", "t:Vendor/BaseRecord"))).toBe("single");
  });

  it("functional constraint is a pure function of the claims: overturning the winner restores the other target", () => {
    const s = new ClaimStore();
    add2(s, inh("t:A", "t:B"), "swift.index.relations", "compiler", "affirm", 0.99);
    add2(s, inh("t:A", "t:C"), "swift.syntax.supertypes", "syntax", "affirm", 0.7);
    add2(s, inh("t:A", "t:B"), "human.assert", "human", "deny", 1);
    expect(st2(s, inh("t:A", "t:B"))).toBe("denied");
    expect(st2(s, inh("t:A", "t:C"))).toBe("single");
  });

  it("a later edge of another type on the same pair does not undo a functional denial (order independence)", () => {
    // Bark: the index's base RealmSwiftObject (complete) and syntax's RealmSwift/Object; a reference edge to the losing
    // target arriving later recomputed the denied superclass and left both trusted
    const s = new ClaimStore();
    s.add({ fact: inh("t:A", "x:ext/BaseObjC"), classifier: "swift.index.relations", group: "compiler", polarity: "affirm", confidence: 1, complete: true, evidence: [{ construct: "t" }] });
    add2(s, inh("t:A", "x:Mod/Base"), "swift.syntax.supertypes", "syntax", "affirm", 0.95);
    expect(st2(s, inh("t:A", "x:Mod/Base"))).toBe("denied");
    add2(s, { kind: "edge", subject: "t:A", type: "lang.references", object: "x:Mod/Base" }, "swift.syntax.references", "syntax", "affirm", 0.8);
    expect(st2(s, inh("t:A", "x:Mod/Base"))).toBe("denied");
    expect(st2(s, inh("t:A", "x:ext/BaseObjC"))).toBe("single");
  });

  it("a new superclass candidate does not undo the subject's disjointness denials (inherits vs conforms)", () => {
    const s = new ClaimStore();
    const conf: Fact = { kind: "edge", subject: "t:A", type: "lang.conforms", object: "t:B" };
    s.add({ fact: inh("t:A", "t:B"), classifier: "swift.index.relations", group: "compiler", polarity: "affirm", confidence: 0.99, complete: true, evidence: [{ construct: "t" }] });
    add2(s, conf, "swift.syntax.supertypes", "syntax", "affirm", 0.85);
    expect(st2(s, conf)).toBe("denied");
    add2(s, inh("t:A", "t:C"), "swift.syntax.supertypes", "syntax", "affirm", 0.6);
    expect(st2(s, conf)).toBe("denied");
    expect(st2(s, inh("t:A", "t:C"))).toBe("denied");
    expect(st2(s, inh("t:A", "t:B"))).toBe("single");
  });

  it("acyclic: an inheritance cycle disputes its weakest edge, and the overlay reverts on the next change", () => {
    const s = new ClaimStore();
    add2(s, inh("t:A", "t:B"), "k1", "syntax", "affirm", 0.9);
    add2(s, inh("t:B", "t:C"), "k1", "syntax", "affirm", 0.9);
    add2(s, inh("t:C", "t:A"), "k1", "syntax", "affirm", 0.6);
    expect(s.settleDerivations().cycles).toBe(1);
    expect(st2(s, inh("t:C", "t:A"))).toBe("disputed");
    expect(s.finding(inh("t:C", "t:A"))!.reason).toMatch(/acyclic/);
    expect(st2(s, inh("t:A", "t:B"))).toBe("single");
    add2(s, inh("t:C", "t:A"), "human.assert", "human", "deny", 1);
    expect(s.settleDerivations().cycles).toBe(0);
    expect(st2(s, inh("t:A", "t:B"))).toBe("single");
  });
});
