import { describe, expect, it } from "vitest";
import { CONCEPTS, RELATIONSHIPS, conceptAncestors, excludes, relationshipAncestors, unifiedRelationship, validateOntology } from "../src/ontology/index.js";

describe("ontology", () => {
  it("validates without errors", () => {
    const errors = validateOntology().filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });
  it("has no warnings", () => {
    const w = validateOntology().filter((i) => i.severity === "warning");
    expect(w.map((x) => `${x.where}: ${x.message}`)).toEqual([]);
  });
  it("refinements reach unified roots", () => {
    expect(relationshipAncestors("ios.uikit.push")).toEqual(["ios.uikit.push", "app.navigates-to", "app.depends-on"]);
    expect(unifiedRelationship("ios.swiftui.body-child")).toBe("app.renders");
    expect(unifiedRelationship("lang.inherits")).toBeUndefined(); // source edges never refine unified ones
    expect(relationshipAncestors("lang.inherits")).toEqual(["lang.inherits", "lang.specializes", "lang.depends-on"]);
    expect(unifiedRelationship("ios.arch.specializes")).toBe("app.extends");
    expect(unifiedRelationship("swift.extends-type")).toBeUndefined();
  });
  it("ancestors and exclusions", () => {
    expect(conceptAncestors("ios.swiftui.hosting-controller")).toContain("ios.uikit.view-controller");
    expect(excludes("app.screen", "app.component")).toBe(true);
    expect(excludes("app.navigator.tabs", "app.screen")).toBe(true);
    expect(excludes("app.state.holder.view-model", "app.state.holder")).toBe(false);
  });
  it("has a sizeable vocabulary", () => {
    expect(CONCEPTS.length).toBeGreaterThan(150);
    expect(RELATIONSHIPS.length).toBeGreaterThan(60);
  });
});
