import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ProjectFacts, Target } from "../src/ios/project/project.js";
import { describeStep, detectToolSteps, missingInputs, templateNames, templateSteps } from "../src/ios/setup.js";

const made: string[] = [];
const repo = (files: Record<string, string>) => {
  const d = mkdtempSync(join(tmpdir(), "pg-setup-"));
  made.push(d);
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), text); }
  return d;
};
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const all = () => true, none = () => false;
const target = (t: Partial<Target>): Target => ({ id: `target:${t.name}`, name: "App", project: "App.xcodeproj", origin: "xcode", moduleName: "App", productType: "application", xcconfigs: [], sources: [], resources: [], syncedFolders: [], packageProducts: [], dependsOnTargets: [], dependsOnProducts: [], urlSchemes: [], ...t });
const facts = (root: string, targets: Target[], files: string[]): ProjectFacts => ({ root, files, targets } as unknown as ProjectFacts);

describe("setup: tool steps a fresh clone needs", () => {
  it("pod install where a Podfile has no Pods/, or Pods/ differs from Podfile.lock; nothing when installed", () => {
    const fresh = repo({ "Podfile": "platform :ios, '15.0'\ntarget 'App' do\nend\n", "Podfile.lock": "PODS:\n  - A (1.0)\n", "App.xcodeproj/project.pbxproj": "" });
    expect(detectToolSteps(fresh, all).steps.map(describeStep)).toEqual(["pod install"]);
    const stale = repo({ "Podfile": "", "Podfile.lock": "PODS:\n  - A (2.0)\n", "Pods/Manifest.lock": "PODS:\n  - A (1.0)\n", "App.xcodeproj/project.pbxproj": "" });
    expect(detectToolSteps(stale, all).steps[0]?.why).toMatch(/out of date/);
    const ok = repo({ "Podfile": "", "Podfile.lock": "PODS:\n  - A (1.0)\n", "Pods/Manifest.lock": "PODS:\n  - A (1.0)\n", "App.xcodeproj/project.pbxproj": "" });
    expect(detectToolSteps(ok, all)).toEqual({ steps: [], cannot: [] });
    // a Podfile in an example folder is installed there
    const nested = repo({ "Example/Podfile": "", "Example/Demo.xcodeproj/project.pbxproj": "" });
    expect(detectToolSteps(nested, all).steps.map(describeStep)).toEqual(["(in Example) pod install"]);
    // without CocoaPods it is reported, not run
    expect(detectToolSteps(fresh, none)).toMatchObject({ steps: [], cannot: [expect.stringMatching(/install CocoaPods and run `pod install`/)] });
  });
  it("xcodegen generate for a project.yml whose project is not generated, before pod install", () => {
    const r = repo({ "project.yml": "name: Vinylogue\noptions:\n  bundleIdPrefix: com.x\n", "Podfile": "project 'Vinylogue.xcodeproj'\n" });
    expect(detectToolSteps(r, all).steps.map((s) => s.kind)).toEqual(["xcodegen", "pod-install"]);
    const generated = repo({ "project.yml": "name: Vinylogue\n", "Vinylogue.xcodeproj/project.pbxproj": "" });
    expect(detectToolSteps(generated, all).steps).toEqual([]);
    expect(detectToolSteps(r, (n) => n !== "xcodegen").cannot[0]).toMatch(/XcodeGen project; install xcodegen/);
  });
  it("a Tuist project is generated when tuist is installed, and reported when it is not", () => {
    const r = repo({ "Project.swift": "import ProjectDescription\n", "Tuist/Config.swift": "" });
    expect(detectToolSteps(r, all).steps.map(describeStep)).toEqual(["tuist generate --no-open"]);
    expect(detectToolSteps(r, (n) => n !== "tuist")).toMatchObject({ steps: [], cannot: [expect.stringMatching(/Tuist project .*tuist is not installed/)] });
  });
});

describe("setup: configuration files a project needs and the repository lacks", () => {
  it("spells templates the usual ways", () => {
    expect(templateNames("Basic-Car-Maintenance.xcconfig")).toEqual(expect.arrayContaining(["Basic-Car-Maintenance.xcconfig.template", "Basic-Car-Maintenance.template.xcconfig", "Basic-Car-Maintenance.example.xcconfig"]));
    expect(templateNames("Vinylogue/Secrets.swift")).toEqual(expect.arrayContaining(["Secrets.example.swift", "Secrets.swift.example"]));
  });
  it("copies a template next to the file or anywhere in the repository; reports secrets, files without a template and files outside", () => {
    const r = repo({ "Car.xcconfig.template": "KEY =\n", "Secrets.example.swift": "enum Secrets {}\n", "App/Info.plist": "", "App/Config.xcconfig": '#include "../../Shared/Developer.xcconfig"\n#include? "Local.xcconfig"\n' });
    const f = facts(r, [
      target({ name: "App", xcconfigs: ["Car.xcconfig", "App/Config.xcconfig"], sources: ["App/Core/Secrets.swift", "App/Main.swift"], resources: ["App/GoogleService-Info.plist", "App/logo.png"], infoPlist: "App/Info.plist" }),
    ], ["Car.xcconfig.template", "Secrets.example.swift", "App/Info.plist", "App/Config.xcconfig"]);
    writeFileSync(join(r, "App", "Main.swift"), "");
    expect(missingInputs(r, f).map((m) => m.file)).toEqual(["../Shared/Developer.xcconfig", "App/Core/Secrets.swift", "App/GoogleService-Info.plist", "Car.xcconfig"]);
    const plan = templateSteps(r, f);
    expect(plan.steps.map(describeStep)).toEqual(["cp Secrets.example.swift App/Core/Secrets.swift", "cp Car.xcconfig.template Car.xcconfig"]);
    expect(plan.cannot).toEqual([
      expect.stringMatching(/^\.\.\/Shared\/Developer\.xcconfig .*outside the repository/),
      expect.stringMatching(/^App\/GoogleService-Info\.plist .*no template \(a secret or service configuration/),
    ]);
  });
  it("build-phase sources the project reader set aside count; a same-named file elsewhere is the reader's path, not a gap", () => {
    const r = repo({ "Secrets.example.swift": "", "App/Core/Other/Keys.swift": "" });
    const f = { ...facts(r, [], ["Secrets.example.swift", "App/Core/Other/Keys.swift"]), missingSources: [{ file: "App/Core/Secrets.swift", targets: ["App"] }, { file: "App/Core/Keys.swift", targets: ["App"] }] } as ProjectFacts;
    expect(templateSteps(r, f).steps.map(describeStep)).toEqual(["cp Secrets.example.swift App/Core/Secrets.swift"]);
    expect(templateSteps(r, f).cannot).toEqual([]);
  });
  it("Info.plist and entitlements are relative to the project's folder; Pods/ files are pod install's", () => {
    const r = repo({ "Examples/Demo/Demo/Info.plist": "" });
    const f = facts(r, [target({ project: "Examples/Demo/Demo.xcodeproj", infoPlist: "Demo/Info.plist", entitlements: "Demo/Demo.entitlements", xcconfigs: ["Pods/Target Support Files/Pods-Demo/Pods-Demo.debug.xcconfig"] })], []);
    expect(missingInputs(r, f).map((m) => m.file)).toEqual(["Examples/Demo/Demo/Demo.entitlements"]);
  });
});
