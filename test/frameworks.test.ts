import { describe, expect, it } from "vitest";
import { externalType } from "../src/ios/frameworks.js";
import { concept, emissionsOf } from "../src/ontology/index.js";

const NAMES = ["View", "ViewModifier", "ButtonStyle", "Shape", "App", "Scene", "EnvironmentKey", "PreferenceKey", "UIViewRepresentable", "UIViewControllerRepresentable",
  "PreviewProvider", "UIHostingController", "UIViewController", "UITableViewController", "UINavigationController", "UITabBarController", "UISplitViewController",
  "UIPageViewController", "UIAlertController", "UIView", "UITableViewCell", "UICollectionViewCell", "UIButton", "UIScrollView", "UILabel", "UIApplicationDelegate",
  "UIWindowSceneDelegate", "ObservableObject", "Observable", "NSManagedObject", "Widget", "WidgetBundle", "TimelineProvider", "TimelineEntry", "ActivityAttributes",
  "AppIntent", "AppEntity", "AppShortcutsProvider", "NSExtensionRequestHandling", "XCTestCase", "ASDisplayNode", "Codable", "Decodable", "Encodable", "Error",
  "LocalizedError", "Identifiable", "Sendable", "NSObject", "UITableViewDelegate", "UICollectionViewDataSource", "UNUserNotificationCenterDelegate", "DropDelegate", "URLSessionTaskDelegate"];

describe("framework table", () => {
  it("every concept the table implies may be emitted by the closure classifiers", () => {
    const l1 = new Set(emissionsOf("swift.rule.conformance").labels), l2 = new Set(emissionsOf("ios.rule.framework-supertypes").labels);
    const bad: string[] = [];
    for (const n of NAMES) for (const c of externalType(n, new Set(["SwiftUI", "GRDB", "RealmSwift", "ComposableArchitecture"]))?.concepts ?? []) {
      const layer = concept(c)?.layer;
      if (!layer) bad.push(`${n}: unknown concept ${c}`);
      else if (layer === "L1.language" && !l1.has(c)) bad.push(`${n}: ${c} not emitted by swift.rule.conformance`);
      else if (layer === "L2.framework" && !l2.has(c)) bad.push(`${n}: ${c} not emitted by ios.rule.framework-supertypes`);
    }
    expect(bad).toEqual([]);
  });

  it("delegates split into the UIKit/Foundation reading and the broad Apple reading", () => {
    expect(externalType("UITableViewDelegate")?.concepts).toEqual(["ios.uikit.delegate"]);
    expect(externalType("NSFetchedResultsControllerDelegate")?.concepts).toEqual(["ios.uikit.delegate"]);
    expect(externalType("URLSessionTaskDelegate")?.concepts).toEqual(["ios.uikit.delegate"]);
    expect(externalType("UNUserNotificationCenterDelegate")?.concepts).toEqual(["ios.framework.delegate"]);
    expect(externalType("SFSafariViewControllerDelegate")?.concepts).toEqual(["ios.framework.delegate"]);
    expect(externalType("DropDelegate")?.concepts).toEqual(["ios.framework.delegate"]);
    expect(externalType("STPPaymentSheetDelegate")).toBeUndefined(); // third-party: neither reading
    expect(concept("ios.uikit.delegate")?.parents).toContain("ios.framework.delegate");
  });
});

describe("Objective-C runtime names of Swift framework classes (PG-087)", () => {
  it("<Module><Name> resolves to the table's Swift class; table names and non-matches do not", async () => {
    const { objcRuntimeAlias } = await import("../src/ios/frameworks.js");
    expect(objcRuntimeAlias("RealmSwiftObject")).toMatchObject({ name: "Object", type: { module: "RealmSwift" } });
    expect(objcRuntimeAlias("UIViewController")).toBeUndefined();
    expect(objcRuntimeAlias("MyAppObject")).toBeUndefined();
  });
});
