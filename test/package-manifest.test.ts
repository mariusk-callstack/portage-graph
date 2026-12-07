// Static Package.swift reading (src/ios/project/package-manifest.ts).
import { describe, expect, it } from "vitest";
import { parsePackageManifest } from "../src/ios/project/package-manifest.js";

const names = (src: string) => parsePackageManifest(src, "x").targets.map((t) => t.name);

describe("Package.swift static reading", () => {
  it("reads literal targets", () => {
    expect(names(`let package = Package(name: "P", targets: [.target(name: "A"), .testTarget(name: "ATests", dependencies: ["A"])])`)).toEqual(["A", "ATests"]);
  });
  it("PG-095: an array joined to an expression keeps its literal part (`XcodeSupport.targets + [...]`)", () => {
    expect(names(`let package = Package(name: "P", targets: XcodeSupport.targets + [.target(name: "A"), .target(name: "B")])`)).toEqual(["A", "B"]);
  });
  it("PG-095: both branches of a ternary, and later `+=` / `.append` on the variable (inside `if` too)", () => {
    const src = `
var targets: [Target] = buildXCFramework ? [] : [.target(name: "Dist")]
if !flag {
    targets += [.binaryTarget(name: "Bin", url: "u", checksum: "c")]
}
targets.append(.target(name: "Extra"))
var products: [Product] = [.library(name: "L", targets: ["Dist"])]
products.append(.library(name: "M", targets: ["Extra"]))
let package = Package(name: "P", products: products, targets: targets)`;
    const m = parsePackageManifest(src, "x");
    expect(m.targets.map((t) => [t.name, t.type])).toEqual([["Dist", "regular"], ["Bin", "binary"], ["Extra", "regular"]]);
    expect(m.products.map((p) => p.name)).toEqual(["L", "M"]);
  });
});
