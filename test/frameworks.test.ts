import { describe, expect, it } from "vitest";
import { externalType } from "../src/ios/frameworks.js";
import { concept, emissionsOf } from "../src/ontology/index.js";

const NAMES = ["View", "ViewModifier", "ButtonStyle", "Shape", "App", "Scene", "EnvironmentKey", "PreferenceKey", "UIViewRepresentable", "UIViewControllerRepresentable",
  "PreviewProvider", "UIHostingController", "UIViewController", "UITableViewController", "UINavigationController", "UITabBarController", "UISplitViewController",
  "UIPageViewController", "UIAlertController", "UIView", "UITableViewCell", "UICollectionViewCell", "UIButton", "UIScrollView", "UILabel", "UIApplicationDelegate",
  "UIWindowSceneDelegate", "ObservableObject", "Observable", "NSManagedObject", "Widget", "WidgetBundle", "TimelineProvider", "TimelineEntry", "ActivityAttributes",
  "AppIntent", "AppEntity", "AppShortcutsProvider", "NSExtensionRequestHandling", "XCTestCase", "ASDisplayNode", "Codable", "Decodable", "Encodable", "Error",
  "LocalizedError", "Identifiable", "Sendable", "NSObject", "UITableViewDelegate", "UICollectionViewDataSource"];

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
});
