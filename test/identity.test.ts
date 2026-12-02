// Identity and the compiler's USR as a secondary key (PG-011). The fixtures have no index store, so the index is
// synthetic: definition occurrences at the declarations' lines, as indexstore-extract reports them.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { diffGraphs, applyDelta, isEmptyDelta, matchRenames, deltaToNdjson } from "../src/graph/delta.js";
import { DeltaLineSchema } from "../src/graph/schema.js";
import { WorkspaceGraph, type MaterialNode } from "../src/graph/workspace-graph.js";
import { ROLE, usrKey, type IOcc } from "../src/ios/index/indexstore.js";
import { readObjc } from "../src/ios/objc/reader.js";
import { readProject } from "../src/ios/project/project.js";
import { SymbolTable } from "../src/ios/symbols.js";
import { parseSwift } from "../src/ios/syntax/run.js";

const FILE = "Sources/Kit/Kit.swift";
function pkg(swift: string, extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "pg-usr-"));
  mkdirSync(join(root, "Sources/Kit"), { recursive: true });
  writeFileSync(join(root, "Package.swift"), '// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Kit", targets: [.target(name: "Kit")])\n');
  writeFileSync(join(root, FILE), swift);
  for (const [f, s] of Object.entries(extra)) writeFileSync(join(root, f), s);
  return root;
}
const def = (usr: string, name: string, kind: string, line: number): IOcc => ({ usr, name, kind, roles: ROLE.definition, line, col: 3, module: "Kit", system: false, rels: [] });
async function table(root: string, occs?: IOcc[]): Promise<SymbolTable> {
  const project = readProject(root);
  const files = await parseSwift(root, [FILE]);
  const index = occs ? new Map([[FILE, occs]]) : undefined;
  const sym = new SymbolTable(project, files, [], index);
  if (index) sym.attachIndex(index);
  return sym;
}
const graphOf = (sym: SymbolTable): WorkspaceGraph => {
  const g = new WorkspaceGraph();
  for (const t of sym.types) g.addNode({ id: t.id, kind: "type", name: t.name, language: "swift", ...(sym.nodeUsr.get(t.id) ? { usr: sym.nodeUsr.get(t.id) } : {}), labels: [] });
  for (const m of sym.members) g.addNode({ id: m.id, kind: m.kind === "var" ? "property" : "function", name: m.name, language: "swift", ...(sym.nodeUsr.get(m.id) ? { usr: sym.nodeUsr.get(m.id) } : {}), labels: [] });
  return g;
};

const SRC = [
  "public protocol Loader {", //                1
  "  func load() -> Int", //                     2
  "}", //                                        3
  "extension Loader {", //                       4
  "  func load() -> Int { 1 }", //               5  default implementation: another symbol
  "}", //                                        6
  "public struct Fmt {", //                      7
  "  func make() {}", //                         8
  "  static func make() {}", //                  9
  "  func value() -> Int { 0 }", //              10
  "  func value() -> String { \"\" }", //        11
  "  func format(_ x: [Int]) {}", //             12
  "  func format(_ x: Array<Int>) {}", //        13 one symbol spelled twice (the index says so)
  "  var shared = 1", //                         14
  "  static var shared = 2", //                  15
  "}", //                                        16
].join("\n");
const OCCS = [
  def("s:3Kit6LoaderP", "Loader", "protocol", 1), def("s:3Kit6LoaderP4loadSiyF", "load()", "instanceMethod", 2), def("s:3Kit6LoaderPAAE4loadSiyF", "load()", "instanceMethod", 5),
  def("s:3Kit3FmtV", "Fmt", "struct", 7), def("s:3Kit3FmtV4makeyyF", "make()", "instanceMethod", 8), def("s:3Kit3FmtV4makeyyFZ", "make()", "staticMethod", 9),
  def("s:3Kit3FmtV5valueSiyF", "value()", "instanceMethod", 10), def("s:3Kit3FmtV5valueSSyF", "value()", "instanceMethod", 11),
  def("s:3Kit3FmtV6formatyySaySiGF", "format(_:)", "instanceMethod", 12), def("s:3Kit3FmtV6formatyySaySiGF", "format(_:)", "instanceMethod", 13),
  def("s:3Kit3FmtV6sharedSivp", "shared", "instanceProperty", 14), def("s:3Kit3FmtV6sharedSivpZ", "shared", "staticProperty", 15),
];

describe("identity: the compiler's USR as a secondary key", () => {
  beforeAll(async () => { await parseSwift(pkg("struct S {}\n"), [FILE]); }, 900_000); // the Swift helper is built on first use
  it("usrKey drops the module where the USR starts with it, and only there", () => {
    expect(usrKey("s:8podcasts13OptionsPickerC")).toBe("s:13OptionsPickerC");
    expect(usrKey("c:@M@podcasts@objc(cs)Foo")).toBe("c:@objc(cs)Foo");
    expect(usrKey("c:objc(cs)Foo(im)bar:")).toBe("c:objc(cs)Foo(im)bar:");
  });

  it("without an index, spelling decides: parameter types tell overloads apart, everything else merges", async () => {
    const sym = await table(pkg(SRC));
    const ids = sym.members.map((m) => m.id).sort();
    expect(ids).toEqual(["f:Kit/Fmt#format(_:)[Array<Int>]", "f:Kit/Fmt#format(_:)[[Int]]", "f:Kit/Fmt#make()", "f:Kit/Fmt#value()", "f:Kit/Loader#load()", "p:Kit/Fmt#shared"]);
    expect(sym.nodeUsr.size).toBe(0);
  });

  it("with an index, one USR is one member and distinct USRs are distinct members, told apart readably", async () => {
    const sym = await table(pkg(SRC), OCCS);
    const ids = sym.members.map((m) => m.id).sort();
    expect(ids).toEqual([
      "f:Kit/Fmt#format(_:)", // [Int] and Array<Int>: one symbol, no suffix
      "f:Kit/Fmt#make()", "f:Kit/Fmt#make(){static}",
      "f:Kit/Fmt#value(){->Int}", "f:Kit/Fmt#value(){->String}",
      "f:Kit/Loader#load()", "f:Kit/Loader#load(){extension}", // requirement and default implementation
      "p:Kit/Fmt#shared", "p:Kit/Fmt#shared{static}",
    ]);
    // every node the index resolved carries its USR (module-free), types included
    expect(sym.nodeUsr.get("t:Kit/Fmt")).toBe("s:3FmtV");
    expect(sym.nodeUsr.get("f:Kit/Fmt#make(){static}")).toBe("s:3FmtV4makeyyFZ");
    expect(sym.nodeUsr.get("f:Kit/Loader#load(){extension}")).toBe("s:6LoaderPAAE4loadSiyF");
    for (const m of sym.members) expect(sym.nodeUsr.has(m.id)).toBe(true);
    // the join resolves each USR to its own node
    expect(sym.nodeOfUsr("s:3Kit3FmtV5valueSSyF")).toBe("f:Kit/Fmt#value(){->String}");
    const st = sym.identityStats;
    expect(st.bySpelling).toMatchObject({ typeSuffixed: 2, mergedDistinct: 4 });
    expect(st).toMatchObject({ typeSuffixed: 0, splitByUsr: 4, mergedByUsr: 1 });
  });

  it("extensions told apart by their where clauses; initializers by their generic constraints, never by a return type", async () => {
    const src = [
      "public struct Box<T> {}", //                                                   1
      "extension Box where T == Int { public var size: Int { 0 } }", //               2
      "extension Box where T == String { public var size: Int { 1 } }", //            3
      "public struct Pub {", //                                                       4
      "  public init<S: Sequence>(_ s: S) {}", //                                     5
      "  public init<S: Collection>(_ s: S) {}", //                                   6
      "}", //                                                                         7
    ].join("\n");
    const sym = await table(pkg(src), [def("s:3Kit3BoxV", "Box", "struct", 1), def("s:3Kit3BoxVAASiRszlE4sizeSivp", "size", "instanceProperty", 2), def("s:3Kit3BoxVAASSRszlE4sizeSivp", "size", "instanceProperty", 3),
      def("s:3Kit3PubV", "Pub", "struct", 4), def("s:3Kit3PubVyACxcSTRzlufc", "init(_:)", "constructor", 5), def("s:3Kit3PubVyACxcSlRzlufc", "init(_:)", "constructor", 6)]);
    expect(sym.members.map((m) => m.id).sort()).toEqual([
      "f:Kit/Pub#init(_:){<S: Collection>}", "f:Kit/Pub#init(_:){<S: Sequence>}",
      "p:Kit/Box#size{extension ->Int where T == Int}", "p:Kit/Box#size{extension ->Int where T == String}",
    ]);
  });

  it("Objective-C: a class method beside an instance method with one selector is `+name`; types and members carry their USR", async () => {
    const h = "@interface Thing : NSObject\n+ (instancetype)shared;\n- (instancetype)shared;\n@end\n";
    const root = pkg("struct S {}\n", { "Sources/Kit/Thing.h": h });
    const project = readProject(root);
    const sym = new SymbolTable(project, await parseSwift(root, [FILE]), readObjc(root, "Sources/Kit/Thing.h"));
    const occ = (usr: string, name: string, kind: string, line: number): IOcc => ({ usr, name, kind, roles: ROLE.declaration, line, col: 1, module: "", system: false, rels: [] });
    sym.attachObjcIndex(new Map([["Sources/Kit/Thing.h", [occ("c:objc(cs)Thing", "Thing", "class", 1), occ("c:objc(cs)Thing(cm)shared", "shared", "classMethod", 2), occ("c:objc(cs)Thing(im)shared", "shared", "instanceMethod", 3)]]]));
    const mod = sym.moduleOf("Sources/Kit/Thing.h");
    expect(sym.objcMembers.map((m) => m.id).sort()).toEqual([`f:${mod}/Thing#+shared`, `f:${mod}/Thing#shared`]);
    expect(sym.nodeOfUsr("c:objc(cs)Thing(cm)shared")).toBe(`f:${mod}/Thing#+shared`);
    expect(sym.nodeUsr.get(`t:${mod}/Thing`)).toBe("c:objc(cs)Thing");
    expect(sym.nodeUsr.get(`f:${mod}/Thing#shared`)).toBe("c:objc(cs)Thing(im)shared");
  });
});

describe("deltas: a node whose id changed but whose USR did not is renamed, not removed and added", () => {
  it("an overload added beside a method changes its id; the USR matches the two", async () => {
    const v1 = "public struct Fmt {\n  func format(_ x: Int) {}\n}\n";
    const v2 = "public struct Fmt {\n  func format(_ x: Int) {}\n  func format(_ x: String) {}\n}\n";
    const intUsr = def("s:3Kit3FmtV6formatyySiF", "format(_:)", "instanceMethod", 2);
    const a = graphOf(await table(pkg(v1), [def("s:3Kit3FmtV", "Fmt", "struct", 1), intUsr]));
    const b = graphOf(await table(pkg(v2), [def("s:3Kit3FmtV", "Fmt", "struct", 1), intUsr, def("s:3Kit3FmtV6formatyySSF", "format(_:)", "instanceMethod", 3)]));
    const d = diffGraphs(a, b, 1, 2);
    expect(d.nodes.renamed.map((r) => [r.from, r.n.id])).toEqual([["f:Kit/Fmt#format(_:)", "f:Kit/Fmt#format(_:)[Int]"]]);
    expect(d.nodes.added.map((n) => n.id)).toEqual(["f:Kit/Fmt#format(_:)[String]"]);
    expect(d.nodes.removed).toEqual([]);
    for (const line of deltaToNdjson(d).split("\n").filter(Boolean)) expect(DeltaLineSchema.safeParse(JSON.parse(line)).success).toBe(true);
    applyDelta(a, d);
    expect(isEmptyDelta(diffGraphs(a, b, 2, 2))).toBe(true);
    applyDelta(a, d); // idempotent
    expect(isEmptyDelta(diffGraphs(a, b, 2, 2))).toBe(true);
  });

  it("a move to another module keeps the module-free USR; an ambiguous or missing USR matches nothing", () => {
    const n = (id: string, usr?: string): MaterialNode => ({ id, kind: "type", name: id, language: "swift", ...(usr ? { usr: usrKey(usr) } : {}), labels: [] });
    expect(matchRenames([n("t:App/Foo", "s:3App3FooV")], [n("t:Clip/Foo", "s:4Clip3FooV")]).map((r) => [r.from, r.n.id])).toEqual([["t:App/Foo", "t:Clip/Foo"]]);
    expect(matchRenames([n("t:A/Foo", "s:1A3FooV"), n("t:B/Foo", "s:1B3FooV")], [n("t:C/Foo", "s:1C3FooV")])).toEqual([]);
    expect(matchRenames([n("t:A/Foo")], [n("t:B/Foo")])).toEqual([]);
    expect(matchRenames([n("t:A/Foo", "s:1A3FooV")], [{ ...n("p:A/foo", "s:1A3FooV"), kind: "property" }])).toEqual([]); // another kind is another declaration
  });
});

describe("external identity of Objective-C protocols named like a class (PG-092)", () => {
  it("the NSObject protocol is NSObjectProtocol, as Swift imports it; the class keeps its name", async () => {
    const sym = await table(pkg("public struct S {}\n"));
    expect(sym.externalId("NSObject", undefined, "class")).toBe("x:ObjectiveC/NSObject");
    expect(sym.externalId("NSObject", undefined, "protocol")).toBe(sym.externalId("NSObjectProtocol", undefined, "protocol"));
    expect(sym.externalId("NSCopying", undefined, "protocol")).toBe("x:Foundation/NSCopying"); // no class of that name: unchanged
  });
});
