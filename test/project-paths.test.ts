// Path build settings of a project nested below the workspace root resolve against the project's folder (SRCROOT).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readProject } from "../src/ios/project/project.js";

const PBX = (settings: string) => `// !$*UTF8*$!
{
  archiveVersion = 1; objectVersion = 56;
  objects = {
    P1 = { isa = PBXProject; buildConfigurationList = L0; mainGroup = G1; targets = ( T1 ); };
    G1 = { isa = PBXGroup; children = ( ); sourceTree = "<group>"; };
    T1 = { isa = PBXNativeTarget; name = App; productType = "com.apple.product-type.application"; buildConfigurationList = L1; buildPhases = ( ); dependencies = ( ); };
    L0 = { isa = XCConfigurationList; buildConfigurations = ( C0 ); };
    C0 = { isa = XCBuildConfiguration; name = Debug; buildSettings = { }; };
    L1 = { isa = XCConfigurationList; buildConfigurations = ( C1 ); };
    C1 = { isa = XCBuildConfiguration; name = Debug; buildSettings = { ${settings} }; };
  };
  rootObject = P1;
}
`;

describe("project path settings", () => {
  it("INFOPLIST_FILE and CODE_SIGN_ENTITLEMENTS of a nested project are relative to its folder", () => {
    const root = mkdtempSync(join(tmpdir(), "pg-proj-"));
    try {
      mkdirSync(join(root, "ios/Sub/App.xcodeproj"), { recursive: true });
      writeFileSync(join(root, "ios/Sub/App.xcodeproj/project.pbxproj"), PBX(`INFOPLIST_FILE = App/Info.plist; CODE_SIGN_ENTITLEMENTS = "$(SRCROOT)/App/App.entitlements"; PRODUCT_NAME = App;`));
      const t = readProject(root).targets.find((x) => x.name === "App")!;
      expect(t).toBeDefined();
      expect(t.infoPlist).toBe("ios/Sub/App/Info.plist"); // relative: under the project's folder
      expect(t.entitlements).toBe("ios/Sub/App/App.entitlements"); // through $(SRCROOT): the same folder, once
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
