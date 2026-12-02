// Fixes from the 2026-12-02 precision audit of the round's gains (each case is one the judges found wrong).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { readObjcRuntime } from "../src/ios/objc/runtime.js";
import { otherPlatformOnlyFile, type ProjectFacts } from "../src/ios/project/project.js";
import { usrNesting } from "../src/ios/symbols.js";

describe("PG-075 index macro members are owned where their USR nests them", () => {
  it("reads the nesting of a Swift USR, private discriminators and the module skipped", () => {
    expect(usrNesting("s:15NavigateAndLoadV6ActionO12AllCasePathsV")).toEqual(["NavigateAndLoad", "Action", "AllCasePaths"]);
    expect(usrNesting("s:4Test5Child33_562C5ECCD38F1CAE2088AEEDB421C04FLLV6ActionO12AllCasePathsV")).toEqual(["Child", "Action", "AllCasePaths"]);
    expect(usrNesting("s:4main3FooV3barSivp")).toEqual(["Foo", "bar"]);
    expect(usrNesting("c:objc(cs)Foo")).toBeUndefined();
  });
});

describe("PG-078 a declaration only other Apple platforms compile ranks below the iOS one", () => {
  it("watchOS, tvOS and macOS-only files are other-platform; shared and iOS files are not", () => {
    const p = {
      targets: [{ id: "t:watch", sdk: "watchos" }, { id: "t:tv", sdk: "appletvos" }, { id: "t:ios", sdk: "iphoneos" }, { id: "t:mac", sdk: "macosx" }],
      fileTargets: new Map([["Watch/CHLogic+watchOS.m", ["t:watch"]], ["TV/A.m", ["t:tv"]], ["iOS/CHLogic+iOS.m", ["t:ios"]], ["Shared/B.m", ["t:ios", "t:watch"]], ["OSX/C.m", ["t:mac"]]]),
    } as unknown as ProjectFacts;
    expect(otherPlatformOnlyFile(p, "Watch/CHLogic+watchOS.h")).toBe(true);
    expect(otherPlatformOnlyFile(p, "TV/A.m")).toBe(true);
    expect(otherPlatformOnlyFile(p, "OSX/C.h")).toBe(true);
    expect(otherPlatformOnlyFile(p, "iOS/CHLogic+iOS.h")).toBe(false);
    expect(otherPlatformOnlyFile(p, "Shared/B.m")).toBe(false);
    expect(otherPlatformOnlyFile(p, "Unknown.h")).toBe(false);
  });
});

describe("PG-077 a C function inside an @implementation ends the method before it", () => {
  it("a swizzle in a C helper after a method belongs to no method", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcfn-"));
    try {
      writeFileSync(join(dir, "V.m"), [
        "@implementation UIView (Empty)",
        "- (void)setEmptyView:(UIView *)view { objc_setAssociatedObject(self, &key, view, OBJC_ASSOCIATION_RETAIN); }",
        "void swizzleUpdates(id self)",
        "{",
        "  Method m = class_getInstanceMethod([self class], @selector(reloadData));",
        "  method_setImplementation(m, (IMP)swizzledReload);",
        "}",
        "- (void)other { [[NSNotificationCenter defaultCenter] postNotificationName:@\"x\" object:nil]; }",
        "@end",
      ].join("\n"));
      const sites = readObjcRuntime(dir, "V.m");
      const sw = sites.find((s) => s.kind === "swizzle")!;
      expect(sw).toBeDefined();
      expect(sw.selector).toBeUndefined(); // not -setEmptyView:
      expect(sites.find((s) => s.kind !== "swizzle")?.selector).toBe("other"); // a method after the helper is still found
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

const PBX = (targets: { id: string; name: string; type: string; settings: string; files?: string[] }[]) => `// !$*UTF8*$!
{
  archiveVersion = 1; objectVersion = 56;
  objects = {
    P1 = { isa = PBXProject; buildConfigurationList = L0; mainGroup = G1; targets = ( ${targets.map((t) => t.id).join(", ")} ); };
    G1 = { isa = PBXGroup; children = ( ${targets.flatMap((t) => (t.files ?? []).map((_, i) => `FR${t.id}${i}`)).join(", ")} ); sourceTree = "<group>"; };
    L0 = { isa = XCConfigurationList; buildConfigurations = ( C0 ); };
    C0 = { isa = XCBuildConfiguration; name = Debug; buildSettings = { SDKROOT = iphoneos; }; };
${targets.map((t) => `    ${t.id} = { isa = PBXNativeTarget; name = ${t.name}; productType = "com.apple.product-type.${t.type}"; buildConfigurationList = L${t.id}; buildPhases = ( S${t.id} ); dependencies = ( ); };
    S${t.id} = { isa = PBXSourcesBuildPhase; files = ( ${(t.files ?? []).map((_, i) => `BF${t.id}${i}`).join(", ")} ); };
${(t.files ?? []).map((f, i) => `    BF${t.id}${i} = { isa = PBXBuildFile; fileRef = FR${t.id}${i}; };\n    FR${t.id}${i} = { isa = PBXFileReference; path = ${f}; sourceTree = "<group>"; };`).join("\n")}
    L${t.id} = { isa = XCConfigurationList; buildConfigurations = ( C${t.id} ); };
    C${t.id} = { isa = XCBuildConfiguration; name = Debug; buildSettings = { ${t.settings} }; };`).join("\n")}
  };
  rootObject = P1;
}
`;
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>UIApplicationSceneManifest</key><dict><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict>
<key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string></dict></array></dict></dict>
</dict></plist>`;

describe("PG-079 Info.plist roots name what the target itself starts with", () => {
  it("a test bundle sharing the app's Info.plist has no root; an app without its own scene delegate gets no other app's", async () => {
    const root = mkdtempSync(join(tmpdir(), "pg-roots-"));
    try {
      mkdirSync(join(root, "App.xcodeproj"), { recursive: true });
      writeFileSync(join(root, "App.xcodeproj/project.pbxproj"), PBX([
        { id: "TA", name: "App", type: "application", settings: "INFOPLIST_FILE = App/Info.plist; PRODUCT_NAME = App;", files: ["App/SceneDelegate.swift"] },
        { id: "TT", name: "AppTests", type: "bundle.unit-test", settings: "INFOPLIST_FILE = App/Info.plist; PRODUCT_NAME = AppTests;", files: ["AppTests/AppTests.swift"] },
        { id: "TB", name: "Other", type: "application", settings: "INFOPLIST_FILE = Other/Info.plist; PRODUCT_NAME = Other;", files: ["Other/OtherApp.swift"] },
      ]));
      for (const d of ["App", "AppTests", "Other"]) mkdirSync(join(root, d));
      writeFileSync(join(root, "App/Info.plist"), PLIST);
      writeFileSync(join(root, "Other/Info.plist"), PLIST);
      writeFileSync(join(root, "App/SceneDelegate.swift"), "import UIKit\nclass SceneDelegate: UIResponder, UIWindowSceneDelegate { var window: UIWindow? }\n");
      writeFileSync(join(root, "AppTests/AppTests.swift"), "import XCTest\nfinal class AppTests: XCTestCase {}\n");
      writeFileSync(join(root, "Other/OtherApp.swift"), "import SwiftUI\n@main struct OtherApp: App { var body: some Scene { WindowGroup { Text(\"x\") } } }\n");
      const r = await build(root, { out: false, cache: false, useRecordedIndex: false });
      const roots = r.graph.edges().filter((e) => e.type === "ios.manifest.root").map((e) => `${e.source.split("#").pop()} → ${e.target}`);
      expect(roots).toContain("App → t:App/SceneDelegate");
      expect(roots.some((x) => x.startsWith("AppTests "))).toBe(false);
      expect(roots.some((x) => x.startsWith("Other "))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 300_000);
});
