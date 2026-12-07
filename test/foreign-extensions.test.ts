// Members and conformances another module's extension adds to a type do not pull that module into the type's closure.
import { describe, expect, it } from "vitest";
import { closure } from "../src/graph/competency.js";
import { WorkspaceGraph, type MaterialEdge } from "../src/graph/workspace-graph.js";

const edge = (type: string, source: string, target: string, attrs?: Record<string, string>): MaterialEdge =>
  ({ id: `${source}|${type}|${target}`, type, source, target, status: "single", confidence: 1, classifiers: ["test"], ...(attrs ? { attrs } : {}) });

describe("extensions in another module", () => {
  it("a retroactive conformance (addedIn) is not the type's dependency", () => {
    const g = new WorkspaceGraph();
    for (const [id, module] of [["t:Pkg/Feed", "Pkg"], ["t:Pkg/Store", "Pkg"], ["t:App/IconProvider", "App"], ["t:App/AppTheme", "App"]] as const) g.addNode({ id, kind: "type", name: id, module, labels: [] });
    g.addEdge(edge("lang.references", "t:Pkg/Feed", "t:Pkg/Store"));
    g.addEdge(edge("lang.conforms", "t:Pkg/Feed", "t:App/IconProvider", { addedIn: "App" }));
    g.addEdge(edge("lang.references", "t:App/IconProvider", "t:App/AppTheme"));
    expect(closure(g, "t:Pkg/Feed").nodes).toEqual(["t:Pkg/Store"]);
    g.addEdge(edge("lang.conforms", "t:Pkg/Store", "t:App/IconProvider")); // the type's own conformance is followed
    expect(closure(g, "t:Pkg/Feed").nodes).toEqual(["t:App/AppTheme", "t:App/IconProvider", "t:Pkg/Store"]);
  });
});
