import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";
import { closure, COMPETENCY_QUESTIONS, unusedVocabulary } from "../src/graph/competency.js";
import { isConcept, isRelationship } from "../src/ontology/index.js";

// PG-010: the competency questions are the ontology's acceptance tests. Every one runs on the fixture app; the ones the
// fixture cannot exercise say why.
const NOT_IN_FIXTURE: Record<string, string> = {
  CQ19: "the fixture handles no URLs or user activities",
  CQ21: "the fixture has no test target",
  CQ26: "a clean build of the fixture has no disputed or conditional findings",
  CQ28: "the fixture has no dependency container",
  CQ37: "no cross-workspace decisions in a plain build (test/pack-boundary.test.ts asserts one)",
  CQ38: "domain classification is opt-in (a model or an engineer records it)",
};
const t = (n: string) => `t:MiniApp/${n}`;

describe("PG-010 competency questions", () => {
  let r: BuildResult;
  beforeAll(async () => { r = await build(resolve(__dirname, "fixtures/MiniApp"), { out: false }); }, 300_000);

  it("every question reads declared vocabulary and has a unique id", () => {
    expect(new Set(COMPETENCY_QUESTIONS.map((q) => q.id)).size).toBe(COMPETENCY_QUESTIONS.length);
    expect(COMPETENCY_QUESTIONS.length).toBeGreaterThanOrEqual(20);
    for (const q of COMPETENCY_QUESTIONS) for (const u of q.uses) expect(isConcept(u) || isRelationship(u), `${q.id} uses ${u}`).toBe(true);
  });

  for (const q of COMPETENCY_QUESTIONS) {
    it(`${q.id} ${q.question}`, () => {
      const focus = q.focus?.(r.graph);
      if (q.focus) expect(focus, `${q.id} found no node to ask about`).toBeDefined();
      const a = q.answer(r.graph, focus);
      if (NOT_IN_FIXTURE[q.id]) expect(a).toEqual([]);
      else expect(a.length, `${q.id} answered nothing`).toBeGreaterThan(0);
    });
  }

  it("answers are the right ones where the fixture fixes them", () => {
    const by = (id: string, focus?: string) => { const q = COMPETENCY_QUESTIONS.find((x) => x.id === id)!; return q.answer(r.graph, focus ?? q.focus?.(r.graph)); };
    expect(by("CQ01")).toContain(t("FeedView"));
    expect(by("CQ02")).toContain(t("MiniApp"));
    expect(by("CQ06", t("ComposeView"))).toEqual([t("RootView"), t("FeedView"), t("ComposeView")]);
    expect(by("CQ11", t("FeedView"))).toContain(t("FeedViewModel"));
    expect(by("CQ13").some((x) => x.startsWith(t("APIClient")))).toBe(true);
    const c = closure(r.graph, t("FeedView"));
    expect(c.nodes).toContain(t("FeedViewModel"));
    expect(c.syntaxOnlyShare).toBe(0); // a syntax-only build has no index to compare against: nothing is marked unindexed
  });

  it("no vocabulary is unasked: nothing to prune", () => {
    const u = unusedVocabulary();
    expect(u.concepts.every((c) => isConcept(c))).toBe(true);
    // the unified layer is what the questions are about: every app.* role is read by some question
    // every concept and relationship type serves some question (directly, as a refinement, or through unification)
    expect(u).toEqual({ concepts: [], relationships: [] });
  });
});
