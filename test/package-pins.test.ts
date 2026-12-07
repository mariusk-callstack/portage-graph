// Third-party modules carry the version their lockfile pins: Package.resolved (v1 and v2+) and Podfile.lock, matched by
// the project's product → package record first, by name otherwise, and never guessed.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readProject } from "../src/ios/project/project.js";
import { packagePins, pinAttrs } from "../src/ios/project/packages.js";

function withRoot(files: Record<string, string>, f: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "pg-pins-"));
  try {
    for (const [p, c] of Object.entries(files)) { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), c); }
    f(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

describe("package pins", () => {
  it("reads v2 and v1 Package.resolved and the PODS section of Podfile.lock", () => {
    withRoot({
      "Package.resolved": JSON.stringify({ version: 2, pins: [{ identity: "grdb.swift", kind: "remoteSourceControl", location: "https://github.com/groue/GRDB.swift.git", state: { revision: "abc", version: "6.29.0" } }] }),
      "Old/Package.resolved": JSON.stringify({ version: 1, object: { pins: [{ package: "Swift-Collections", repositoryURL: "https://github.com/apple/swift-collections", state: { revision: "def", version: "1.1.0" } }] } }),
      "Podfile.lock": "PODS:\n  - Alamofire (5.8.1)\n  - Firebase/Core (10.1.0):\n    - FirebaseAnalytics (= 10.1.0)\n  - FirebaseAnalytics (10.1.0)\n\nDEPENDENCIES:\n  - Alamofire (~> 5.8)\n",
    }, (root) => {
      const p = readProject(root);
      expect(p.resolvedPins.map((x) => [x.identity, x.version]).sort()).toEqual([["grdb.swift", "6.29.0"], ["swift-collections", "1.1.0"]]);
      expect(p.podPins.map((x) => [x.name, x.version])).toEqual([["Alamofire", "5.8.1"], ["Firebase", "10.1.0"], ["FirebaseAnalytics", "10.1.0"]]);
      const pins = packagePins(p);
      expect(pinAttrs("GRDB", pins)?.attrs).toMatchObject({ "build.package": "grdb.swift", "build.package-manager": "swiftpm", "build.version": "6.29.0", "build.purl": "pkg:swift/github.com/groue/GRDB.swift@6.29.0" });
      expect(pinAttrs("Collections", pins)?.attrs["build.version"]).toBe("1.1.0");
      expect(pinAttrs("Alamofire", pins)?.attrs).toMatchObject({ "build.package-manager": "cocoapods", "build.version": "5.8.1", "build.purl": "pkg:cocoapods/Alamofire@5.8.1" });
      expect(pinAttrs("FirebaseAuth", pins)).toBeUndefined(); // no record, no name match: no guess
    });
  });

  it("a linked product resolves to its package by URL, over a name match", () => {
    const pins = packagePins({
      resolvedPins: [{ identity: "firebase-ios-sdk", location: "https://github.com/firebase/firebase-ios-sdk.git", version: "11.0.0", file: "Package.resolved" }],
      podPins: [],
      productPackages: [{ product: "FirebaseAuth", url: "git@github.com:firebase/firebase-ios-sdk" }],
    });
    expect(pinAttrs("FirebaseAuth", pins)?.attrs).toMatchObject({ "build.package": "firebase-ios-sdk", "build.version": "11.0.0" });
  });

  it("lockfiles that disagree give every version, and no purl", () => {
    const pins = packagePins({
      resolvedPins: [
        { identity: "zip", location: "https://github.com/marmelroy/Zip", version: "2.1.2", file: "A/Package.resolved" },
        { identity: "zip", location: "https://github.com/marmelroy/Zip", version: "2.1.1", file: "B/Package.resolved" },
      ],
      podPins: [],
    });
    const a = pinAttrs("Zip", pins)!.attrs;
    expect(a["build.versions"]).toEqual(["2.1.1", "2.1.2"]);
    expect(a["build.version"]).toBeUndefined();
    expect(a["build.purl"]).toBeUndefined();
  });
});
