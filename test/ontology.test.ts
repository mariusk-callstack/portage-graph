import { describe, expect, it } from "vitest";
import { CONCEPTS, RELATIONSHIPS, checkUnificationRule, conceptAncestors, excludes, relationshipAncestors, sees, unifiedRelationship, validateOntology } from "../src/ontology/index.js";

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
  it("the hierarchy is a DAG and co-occurring roles are not exclusive", () => {
    expect(conceptAncestors("app.screen")).toEqual(expect.arrayContaining(["app.ui", "app.navigation-destination"]));
    expect(excludes("app.state.holder", "app.service")).toBe(false); // an observable store can also be a service
    expect(excludes("app.data.model.entity", "app.data.source.database")).toBe(false); // active record
    expect(excludes("app.screen", "app.component")).toBe(false); // pushed here, embedded there
    expect(excludes("app.screen", "app.navigator")).toBe(true); // alternatives of one kind stay exclusive
    expect(excludes("app.state.holder.view-model", "app.state.holder.store")).toBe(true);
  });
  it("ancestors and exclusions", () => {
    expect(conceptAncestors("ios.swiftui.hosting-controller")).toContain("ios.uikit.view-controller");
    expect(excludes("app.navigator.tabs", "app.screen")).toBe(true);
    expect(excludes("app.state.holder.view-model", "app.state.holder")).toBe(false);
  });
  it("has a sizeable vocabulary", () => {
    expect(CONCEPTS.length).toBeGreaterThan(150);
    expect(RELATIONSHIPS.length).toBeGreaterThan(60);
  });
});

describe("ontology: room for more platforms", () => {
  it("core vocabulary is shared, platform vocabulary stays with its platform, unified only builds on unified", () => {
    expect(sees("ios", "core")).toBe(true);
    expect(sees("core", "ios")).toBe(false);
    expect(sees("unified", "ios")).toBe(false);
    expect(sees("ios", "unified")).toBe(false);
    expect(sees("ios", "unified", true)).toBe(true); // a platform relationship refines a unified one
    expect(RELATIONSHIPS.find((r) => r.id === "lang.calls")?.scope).toBe("core");
    expect(CONCEPTS.find((c) => c.id === "fs.file")?.scope).toBe("core");
    expect(CONCEPTS.find((c) => c.id === "build.project.xcode")?.scope).toBe("ios");
  });
  it("a UI construct is not by itself a screen: screens, navigators and routes need usage evidence", () => {
    const bad = checkUnificationRule({ id: "u.bad", target: "app.screen", from: ["ios.swiftui.view"], condition: "always", preserved: [], ceiling: 0.9 });
    expect(bad.join(" ")).toMatch(/usage evidence/);
    expect(checkUnificationRule({ id: "u.ok", target: "app.screen", from: ["ios.arch.screen.swiftui-destination"], condition: "always", preserved: [], ceiling: 0.9 })).toEqual([]);
  });
  it("a unification rule reads one platform's evidence, never core or unified vocabulary", () => {
    expect(checkUnificationRule({ id: "u.mixed", target: "app.component", from: ["ios.swiftui.view", "fs.file"], condition: "always", preserved: [], ceiling: 0.9 }).join(" ")).toMatch(/exactly one platform/);
  });
  it("unified UI roles admit the artifacts other platforms use (a function component, a route file)", () => {
    for (const id of ["app.screen", "app.component", "app.route"]) expect(CONCEPTS.find((c) => c.id === id)?.appliesTo).toEqual(expect.arrayContaining(["type", "function", "file"]));
  });
});


describe("D1 roles that co-occur do not exclude each other", () => {
  it("D1 a type may be both screen and component, and both state holder and service", () => {
    expect(excludes("app.screen", "app.component")).toBe(false);
    expect(excludes("app.state.holder", "app.service")).toBe(false);
    // alternatives of one kind still do
    expect(excludes("app.screen", "app.navigator")).toBe(true);
    expect(excludes("app.state.holder.view-model", "app.state.holder.store")).toBe(true);
  });
  it("D1 definitions say so (no 'never shown as a screen', no 'not itself state')", () => {
    const def = (id: string) => CONCEPTS.find((c) => c.id === id)!.definition;
    expect(def("app.component")).not.toMatch(/never itself shown as a screen/);
    expect(def("app.service")).not.toMatch(/not itself state/);
  });
});

import { axiomsOf, rigidityOf, CONCEPTS as ALL_CONCEPTS, RELATIONSHIPS as ALL_RELS } from "../src/ontology/index.js";
describe("PG-006 relation axioms and rigidity are ontology data", () => {
  it("inherits vs conforms is a declared, symmetric disjointness; inherits is functional and acyclic", () => {
    expect(axiomsOf("lang.inherits")).toMatchObject({ functional: true, acyclic: true, disjointWith: ["lang.conforms"] });
    expect(axiomsOf("lang.conforms")?.disjointWith).toEqual(["lang.inherits"]);
    expect(axiomsOf("lang.specializes")).toMatchObject({ transitive: true });
    expect(axiomsOf("lang.specializes")?.acyclic).toBeUndefined(); // `protocol D: VC` with `VC: D` is legal Swift
    expect(ALL_RELS.filter((r) => r.disjointWith?.length).every((r) => r.disjointWith!.every((d) => ALL_RELS.find((x) => x.id === d)?.disjointWith?.includes(r.id)))).toBe(true);
  });
  it("kinds are rigid, roles anti-rigid, query answers derived; no kind refines a role", () => {
    expect(rigidityOf("swift.class")).toBe("rigid");
    expect(rigidityOf("app.screen")).toBe("anti-rigid");
    expect(rigidityOf("app.unreachable")).toBe("derived-query");
    for (const c of ALL_CONCEPTS) for (const p of c.parents) expect(rigidityOf(c.id) === "rigid" && rigidityOf(p) === "anti-rigid").toBe(false);
  });
});

import { ontologyTurtle } from "../src/ontology/export.js";
describe("OWL 2 / SKOS / PROV-O export", () => {
  it("declares every concept as a class and every relationship as a property, with the axioms", () => {
    const ttl = ontologyTurtle();
    for (const c of ALL_CONCEPTS) expect(ttl).toContain(`pg:id ${JSON.stringify(c.id)}`);
    for (const r of ALL_RELS) expect(ttl).toContain(`pg:id ${JSON.stringify(r.id)}`);
    expect(ttl).toMatch(/pg:lang_inherits a owl:ObjectProperty, owl:FunctionalProperty, owl:IrreflexiveProperty/);
    expect(ttl).toMatch(/owl:propertyDisjointWith pg:lang_conforms/);
    expect(ttl).toMatch(/pg:derivedFrom a owl:ObjectProperty ; rdfs:subPropertyOf prov:wasDerivedFrom/);
    expect(ttl).not.toMatch(/rdfs:domain pg:(app|ios|swift)_/); // endpoint labels are expectations, never domains
  });
});

describe("overrides and protocol witnesses are distinct relationships (PG-089)", () => {
  it("both refine lang.depends-on, neither refines the other, and the index is complete for both", async () => {
    const { relationshipAncestors, classifierSpec } = await import("../src/ontology/index.js");
    expect(relationshipAncestors("lang.implements-requirement")).toEqual(["lang.implements-requirement", "lang.depends-on"]);
    expect(relationshipAncestors("lang.overrides")).not.toContain("lang.implements-requirement");
    expect(classifierSpec("swift.index.relations")!.completeFor!.facts).toEqual(expect.arrayContaining(["lang.overrides", "lang.implements-requirement"]));
  });
});

describe("ontology versioning (PG-093)", () => {
  it("the vocabulary's digest is pinned to ONTOLOGY_VERSION: changing the vocabulary means bumping the version", async () => {
    const { ontologyDigest, ONTOLOGY_VERSION } = await import("../src/ontology/index.js");
    // when this fails after an ontology change: bump ONTOLOGY_VERSION (major: removed or changed meaning; minor: added or
    // widened), say why in its comment, and pin the new digest here
    expect({ [ONTOLOGY_VERSION]: ontologyDigest() }).toEqual({ "1.2.0": "b5c9b5d653835d82" });
  });
});
