import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildContainer, hashSources, indexRecordPath, indexSettings, pickScheme, recordedIndex, schemeDetails, schemeFiles, scriptFailures } from "../src/ios/prepare.js";

const made: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "pg-prep-")); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

describe("prepare: what to build", () => {
  it("picks the iOS app scheme that compiles the most files, not tests, extensions or other platforms", () => {
    const cov = new Map([["App", 300], ["AppWidget", 20], ["App-macOS", 310], ["AppTests", 400]]);
    expect(pickScheme(["App", "AppWidget", "App-macOS", "AppTests"], ["App"], cov)).toBe("App");
    expect(pickScheme(["NetNewsWire", "NetNewsWire-iOS"], [], new Map())).toBe("NetNewsWire-iOS");
    expect(pickScheme(["Food Truck", "Food Truck All"], ["Food Truck"], new Map([["Food Truck", 60], ["Food Truck All", 81]]))).toBe("Food Truck All");
  });
  it("prefers a root workspace, then the shallowest non-sample project, then Package.swift", () => {
    const a = tmp(); mkdirSync(join(a, "App.xcworkspace")); mkdirSync(join(a, "App.xcodeproj"));
    expect(buildContainer(a, ["App.xcodeproj"])?.args).toEqual(["-workspace", "App.xcworkspace"]);
    const b = tmp(); mkdirSync(join(b, "App.xcodeproj"));
    expect(buildContainer(b, ["Examples/Demo.xcodeproj", "App.xcodeproj"])?.args).toEqual(["-project", "App.xcodeproj"]);
    const c = tmp(); writeFileSync(join(c, "Package.swift"), "");
    expect(buildContainer(c, [])?.label).toBe("Package.swift");
  });
});

describe("prepare: recorded index", () => {
  it("is used by build, minus files changed since it was built", () => {
    const root = tmp();
    writeFileSync(join(root, "A.swift"), "struct A {}\n");
    writeFileSync(join(root, "B.swift"), "struct B {}\n");
    const store = join(root, ".portage", "derived", "Index.noindex", "DataStore");
    mkdirSync(store, { recursive: true });
    writeFileSync(indexRecordPath(root), JSON.stringify({ status: "ok", store, container: "App.xcodeproj", scheme: "App", action: "build-for-testing", builtAt: "x", durationSeconds: 1, fileHashes: hashSources(root, ["A.swift", "B.swift"]), errors: [], notes: [], projectChanged: [] }));
    expect([...recordedIndex(root, ["A.swift", "B.swift"])!.stale]).toEqual([]);
    writeFileSync(join(root, "B.swift"), "struct B { let x = 1 }\n");
    const r = recordedIndex(root, ["A.swift", "B.swift"])!;
    expect(r.store).toBe(store);
    expect([...r.stale]).toEqual(["B.swift"]);
  });
  it("is ignored when there is no record or the store is gone", () => {
    const root = tmp();
    expect(recordedIndex(root, [])).toBeUndefined();
    mkdirSync(join(root, ".portage"));
    writeFileSync(indexRecordPath(root), JSON.stringify({ status: "ok", store: join(root, "missing"), fileHashes: {} }));
    expect(recordedIndex(root, [])).toBeUndefined();
  });
});

describe("prepare: why a build failed", () => {
  it("a failing build script is reported with its phase, target and last output (no `error:` line to find)", () => {
    const log = ["PhaseScriptExecution Colors /d/Script-1.sh (in target 'PreBuildActions' from project 'podcasts')", "    cd /r", "    export A=1", "    /bin/sh -c /d/Script-1.sh",
      "ruby scripts/themes/generate_themes.rb", "rbenv: version `3.4.9' is not installed (set by /r/.ruby-version)", "make: *** [generate_colors] Error 1", "Command PhaseScriptExecution failed with a nonzero exit code"].join("\n");
    expect(scriptFailures(log, "/r")).toEqual(["build script \"Colors\" (target PreBuildActions) failed: ruby scripts/themes/generate_themes.rb | rbenv: version `3.4.9' is not installed (set by .ruby-version) | make: *** [generate_colors] Error 1"]);
  });
});

describe("prepare: schemes testing through a test plan", () => {
  const scheme = (build: string[], test: string[] = [], plan?: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<Scheme>\n   <BuildAction>\n${build.map((b) => `      <BuildableReference BlueprintName = "${b}" ReferencedContainer = "container:App.xcodeproj"></BuildableReference>\n`).join("")}   </BuildAction>\n   <TestAction buildConfiguration = "Debug">\n${plan ? `      <TestPlans>\n         <TestPlanReference reference = "container:${plan}" default = "YES"></TestPlanReference>\n      </TestPlans>\n` : ""}      <Testables>\n${test.map((t) => `         <TestableReference skipped = "NO"><BuildableReference BlueprintName = "${t}"></BuildableReference></TestableReference>\n`).join("")}      </Testables>\n   </TestAction>\n</Scheme>\n`;
  const t = (name: string, sources: string[], dependsOnTargets: string[] = [], project = "App.xcodeproj") => ({ id: `target:${project}#${name}`, name, project, origin: "xcode", moduleName: name, productType: "application", xcconfigs: [], sources, resources: [], syncedFolders: [], packageProducts: [], dependsOnTargets, dependsOnProducts: [], urlSchemes: [] });
  const fixture = () => {
    const root = tmp();
    const dir = join(root, "App.xcodeproj", "xcshareddata", "xcschemes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "App.xcscheme"), scheme(["App"]));
    writeFileSync(join(dir, "Kit.xcscheme"), scheme(["Kit"], [], "Kit.xctestplan"));
    writeFileSync(join(dir, "Kit-macOS.xcscheme"), scheme(["KitMac"]));
    writeFileSync(join(dir, "Kit-tvOS.xcscheme"), scheme(["KitTV"]));
    writeFileSync(join(dir, "Widget.xcscheme"), scheme(["Widget"]));
    writeFileSync(join(root, "Kit.xctestplan"), JSON.stringify({ testTargets: [{ target: { containerPath: "container:App.xcodeproj", name: "KitTests" } }, { enabled: false, target: { name: "SlowTests" } }] }));
    const facts = {
      xcodeprojs: ["App.xcodeproj"], swiftPackages: [], files: [],
      targets: [t("App", ["App/A.swift", "App/B.swift"], ["Kit"]), t("Kit", ["Kit/K.swift", "Kit/L.m"]), t("KitTests", ["Tests/T1.swift", "Tests/T2.swift", "Tests/T3.m", "Tests/T4.swift"]), t("SlowTests", ["Slow/S.swift"]),
        t("KitMac", ["Mac/M1.swift", "Mac/M2.swift", "Mac/M3.swift"]), t("KitTV", ["TV/1.swift", "TV/2.swift", "TV/3.swift", "TV/4.swift"]), t("Widget", ["W/1.swift", "W/2.swift"])],
    } as unknown as Parameters<typeof schemeFiles>[1];
    return { root, facts };
  };
  it("a scheme testing through a test plan compiles the plan's enabled test targets", () => {
    const { root, facts } = fixture();
    const kit = schemeFiles(root, facts).find((s) => s.scheme === "Kit")!;
    expect(kit.targets).toEqual(["Kit", "KitTests"]);
    expect([...kit.sources].sort()).toEqual(["Kit/K.swift", "Kit/L.m", "Tests/T1.swift", "Tests/T2.swift", "Tests/T3.m", "Tests/T4.swift"]);
    expect(kit.swift.size).toBe(4);
    expect(schemeDetails(root, facts).get("Kit")?.files).toBe(4);
  });
  it("the index store is forced on for every compile (test-plan variants too)", () => {
    expect(indexSettings("/d")).toEqual(["COMPILER_INDEX_STORE_ENABLE=YES", "SWIFT_INDEX_STORE_ENABLE=YES", "CLANG_INDEX_STORE_ENABLE=YES", "SWIFT_INDEX_STORE_PATH=/d/Index.noindex/DataStore", "CLANG_INDEX_STORE_PATH=/d/Index.noindex/DataStore"]);
  });
});
