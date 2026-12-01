// A module's public interface (PG-012): member-level lang.exports for Swift and Objective-C.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../src/build.js";
import { accessModel } from "../src/ios/access.js";
import { ROLE, type IOcc } from "../src/ios/index/indexstore.js";
import { readObjc } from "../src/ios/objc/reader.js";
import { readProject } from "../src/ios/project/project.js";
import { SymbolTable } from "../src/ios/symbols.js";

function write(root: string, files: Record<string, string>) {
  for (const [f, s] of Object.entries(files)) { mkdirSync(join(root, dirname(f)), { recursive: true }); writeFileSync(join(root, f), s); }
  return root;
}

const SWIFT = `import Foundation
public struct Client {
  public init() {}
  public func send() {}
  func helper() {}
  package func pkg() {}
  @_spi(Testing) public func reset() {}
  public private(set) var count = 0
  private var secret = 0
  public subscript(index: Int) -> Int { index }
  public struct Inner { public var x = 0 }
  struct Hidden { public var y = 0 }
}
open class Base: NSObject {
  open func override() {}
  @objc public func bridged() {}
  public static let shared = Base()
  @IBAction func tapped(_ sender: Any) {}
}
public enum Mode { case fast, slow }
enum Internal { case a }
public extension String { func shout() -> String { self } }
extension Client {
  public func later() {}
  func notExported() {}
}
@objcMembers public class Bridge: NSObject {
  public func exposed() {}
  @nonobjc public func swiftOnly() {}
}
@_spi(Internal) public struct Secret { public func s() {} }
package struct PackageOnly { public func p() {} }
public func freeFunc() {}
func internalFree() {}
public protocol Proto {
  func req()
  var p: Int { get }
}
`;

describe("exports: the member-level public interface (Swift)", () => {
  let r: BuildResult;
  const exportsOf = () => new Map(r.graph.edges().filter((e) => e.type === "lang.exports" && e.source === "module:Kit").map((e) => [e.target, e.attrs ?? {}]));
  beforeAll(async () => {
    const root = write(mkdtempSync(join(tmpdir(), "pg-exports-")), {
      "Package.swift": '// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Kit", products: [.library(name: "Kit", targets: ["Kit"])], targets: [.target(name: "Kit")])\n',
      "Sources/Kit/Kit.swift": SWIFT,
    });
    r = await build(root, { out: false, useRecordedIndex: false });
  }, 900_000);

  it("public / open types and members of exported types, public extensions' members, enum cases and protocol requirements", () => {
    const x = exportsOf();
    const exported = [
      "t:Kit/Client", "f:Kit/Client#init()", "f:Kit/Client#send()", "f:Kit/Client#reset()", "p:Kit/Client#count", "f:Kit/Client#subscript(index:)", "t:Kit/Client.Inner", "p:Kit/Client.Inner#x",
      "t:Kit/Base", "f:Kit/Base#override()", "f:Kit/Base#bridged()", "p:Kit/Base#shared",
      "t:Kit/Mode", "e:Kit/Mode#fast", "e:Kit/Mode#slow", "f:Kit/String#shout()", "f:Kit/Client#later()",
      "t:Kit/Bridge", "f:Kit/Bridge#exposed()", "f:Kit/Bridge#swiftOnly()", "t:Kit/Secret", "f:Kit/Secret#s()",
      "f:Kit/freeFunc()", "t:Kit/Proto", "f:Kit/Proto#req()", "p:Kit/Proto#p",
    ];
    for (const id of exported) expect(x.has(id), id).toBe(true);
    const not = ["f:Kit/Client#helper()", "f:Kit/Client#pkg()", "p:Kit/Client#secret", "t:Kit/Client.Hidden", "p:Kit/Client.Hidden#y", "f:Kit/Base#tapped(_:)", "t:Kit/Internal", "e:Kit/Internal#a",
      "f:Kit/Client#notExported()", "t:Kit/PackageOnly", "f:Kit/PackageOnly#p()", "f:Kit/internalFree()"];
    for (const id of not) expect(x.has(id), id).toBe(false);
    expect(x.size).toBe(exported.length);
  });
  it("access, @_spi groups and Objective-C visibility are attributes of the export", () => {
    const x = exportsOf();
    expect(x.get("t:Kit/Base")).toMatchObject({ access: "open" });
    expect(x.get("f:Kit/Base#override()")).toMatchObject({ access: "open" });
    expect(x.get("f:Kit/Client#send()")).toEqual({ access: "public" });
    expect(x.get("f:Kit/Client#reset()")).toMatchObject({ access: "public", spi: "Testing" });
    expect(x.get("f:Kit/Secret#s()")).toMatchObject({ spi: "Internal" }); // an SPI type's members are SPI
    expect(x.get("f:Kit/Base#bridged()")).toMatchObject({ objc: true });
    expect(x.get("f:Kit/Bridge#exposed()")).toMatchObject({ objc: true }); // @objcMembers
    expect(x.get("f:Kit/Bridge#swiftOnly()")?.objc).toBeUndefined(); // @nonobjc
    expect(x.get("f:Kit/Client#send()")?.objc).toBeUndefined();
    // Objective-C visibility is a label on every exposed member, exported or not
    expect(r.store.hasLabel("f:Kit/Base#tapped(_:)", "swift.objc-exposed")).toBe(true);
    expect(r.store.hasLabel("f:Kit/Bridge#exposed()", "swift.objc-exposed")).toBe(true);
    expect(r.store.hasLabel("f:Kit/Bridge#swiftOnly()", "swift.objc-exposed")).toBe(false);
  });
});

const HEADERS = {
  "Kit.h": "@interface KitClient : NSObject\n- (void)send;\n@property (nonatomic) NSInteger count;\n@end\n@interface NSString (Kit)\n- (NSString *)kit_shout;\n@end\n",
  "KitPrivate.h": "@interface KitClient (Private)\n- (void)reset;\n@end\n@interface KitInternal : NSObject\n- (void)run;\n@end\n",
  "KitClient.m": "@interface KitHidden : NSObject\n@end\n@implementation KitHidden\n@end\n@implementation KitClient\n- (void)send {}\n- (void)reset {}\n- (void)helper {}\n@end\n",
};

describe("exports: Objective-C public headers", () => {
  it("SwiftPM: headers under publicHeadersPath are public; types in other headers or only in .m files are not", async () => {
    const root = write(mkdtempSync(join(tmpdir(), "pg-exports-objc-")), {
      "Package.swift": '// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Kit", targets: [.target(name: "Kit", publicHeadersPath: "api")])\n',
      "Sources/Kit/api/Kit.h": HEADERS["Kit.h"], "Sources/Kit/KitPrivate.h": HEADERS["KitPrivate.h"], "Sources/Kit/KitClient.m": HEADERS["KitClient.m"],
    });
    const project = readProject(root);
    expect(project.headerVisibility.get("Sources/Kit/api/Kit.h")).toBe("public");
    expect(project.headerVisibility.get("Sources/Kit/KitPrivate.h")).toBe("project");
    const r = await build(root, { out: false, useRecordedIndex: false });
    const exported = r.graph.edges().filter((e) => e.type === "lang.exports").map((e) => [e.source, e.target]);
    const mod = r.graph.nodes().find((n) => n.name === "KitClient" && n.kind === "type")!.module;
    expect(exported).toEqual([["module:Kit", `t:${mod}/KitClient`]]);
  });

  it("Xcode: the Public header attribute; members (from the index) are exported when a public header declares them and their class is exported", () => {
    const root = mkdtempSync(join(tmpdir(), "pg-exports-xc-"));
    // a minimal project.pbxproj (plutil reads JSON plists): a framework target installing Kit.h Public, KitPrivate.h Private
    const objects: Record<string, unknown> = {
      ROOT: { isa: "PBXGroup", children: ["F1", "F2", "F3"], sourceTree: "<group>" },
      F1: { isa: "PBXFileReference", path: "Kit.h", sourceTree: "<group>" }, F2: { isa: "PBXFileReference", path: "KitPrivate.h", sourceTree: "<group>" }, F3: { isa: "PBXFileReference", path: "KitClient.m", sourceTree: "<group>" },
      B1: { isa: "PBXBuildFile", fileRef: "F1", settings: { ATTRIBUTES: ["Public"] } }, B2: { isa: "PBXBuildFile", fileRef: "F2", settings: { ATTRIBUTES: ["Private"] } }, B3: { isa: "PBXBuildFile", fileRef: "F3" },
      HP: { isa: "PBXHeadersBuildPhase", files: ["B1", "B2"] }, SP: { isa: "PBXSourcesBuildPhase", files: ["B3"] },
      CFG: { isa: "XCBuildConfiguration", name: "Debug", buildSettings: { PRODUCT_NAME: "Kit" } }, CL: { isa: "XCConfigurationList", buildConfigurations: ["CFG"] },
      T: { isa: "PBXNativeTarget", name: "Kit", productType: "com.apple.product-type.framework", buildPhases: ["HP", "SP"], buildConfigurationList: "CL", dependencies: [] },
      P: { isa: "PBXProject", mainGroup: "ROOT", targets: ["T"] },
    };
    write(root, { "Kit.xcodeproj/project.pbxproj": JSON.stringify({ archiveVersion: 1, objectVersion: 56, rootObject: "P", objects }), ...HEADERS });
    const project = readProject(root);
    expect([...project.headerVisibility].sort()).toEqual([["Kit.h", "public"], ["KitPrivate.h", "private"]]);
    const objc = ["Kit.h", "KitPrivate.h", "KitClient.m"].flatMap((f) => readObjc(root, f));
    const sym = new SymbolTable(project, new Map(), objc);
    const occ = (file: string, usr: string, name: string, kind: string, line: number, roles = ROLE.declaration): [string, IOcc] => [file, { usr, name, kind, roles, line, col: 1, module: "", system: false, rels: [] }];
    const occs = [
      occ("Kit.h", "c:objc(cs)KitClient", "KitClient", "class", 1), occ("Kit.h", "c:objc(cs)KitClient(im)send", "send", "instanceMethod", 2), occ("Kit.h", "c:objc(cs)KitClient(py)count", "count", "instanceProperty", 3),
      occ("Kit.h", "c:objc(cs)NSString(im)kit_shout", "kit_shout", "instanceMethod", 6),
      occ("KitPrivate.h", "c:objc(cs)KitClient(im)reset", "reset", "instanceMethod", 2), occ("KitPrivate.h", "c:objc(cs)KitInternal(im)run", "run", "instanceMethod", 5),
      occ("KitClient.m", "c:objc(cs)KitClient(im)send", "send", "instanceMethod", 6, ROLE.definition), occ("KitClient.m", "c:objc(cs)KitClient(im)reset", "reset", "instanceMethod", 7, ROLE.definition),
      occ("KitClient.m", "c:objc(cs)KitClient(im)helper", "helper", "instanceMethod", 8, ROLE.definition),
    ];
    const byFile = new Map<string, IOcc[]>();
    for (const [f, o] of occs) (byFile.get(f) ?? byFile.set(f, []).get(f)!).push(o);
    sym.attachObjcIndex(byFile);
    const access = accessModel({ sym, files: new Map(), objc, project });
    const exported = sym.objcMembers.filter((m) => access.objcMemberExport(m, sym.objcDeclSites.get(m.id) ?? [])).map((m) => m.id).sort();
    const mod = sym.moduleOf("Kit.h");
    expect(exported).toEqual([`f:${mod}/KitClient#send`, `f:${mod}/NSString#kit_shout`, `p:${mod}/KitClient#count`]);
    expect(access.objcMemberExport(sym.objcMembers.find((m) => m.name === "send")!, sym.objcDeclSites.get(`f:${mod}/KitClient#send`)!)).toMatchObject({ access: "public", objc: true, header: "Kit.h", module: "Kit" });
    const types = sym.types.filter((t) => access.typeExport(t.id)).map((t) => t.name);
    expect(types).toEqual(["KitClient"]); // KitInternal: a private header; KitHidden: only in a .m
  });
});
