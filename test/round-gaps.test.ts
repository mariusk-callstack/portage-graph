// Gaps found in the 2026-12-03 completeness round (PG-097 …), each case taken from a corpus project.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";
import { ROLE, type IOcc } from "../src/ios/index/indexstore.js";
import { readProject } from "../src/ios/project/project.js";
import { SymbolTable } from "../src/ios/symbols.js";
import { parseSwift } from "../src/ios/syntax/run.js";
import { PBX } from "./pbx.js";

async function buildFiles(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "pg-gaps-"));
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
  try { return await build(root, { out: false, cache: false, useRecordedIndex: false }); } finally { rmSync(root, { recursive: true, force: true }); }
}
const PKG = `// swift-tools-version:5.9
import PackageDescription
let package = Package(name: "Kit", targets: [.target(name: "Kit", path: "Sources/Kit")])
`;

describe("PG-097 a supertype written through a project typealias is the aliased type", () => {
  it("Bitwarden's `typealias Error = Swift.Error`, Realm's `typealias Object = Base`, and a composition", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Error.swift": "public typealias Error = Swift.Error\n",
      "Sources/Kit/Base.swift": "import Foundation\nopen class Base: NSObject {}\npublic typealias Object = Base\npublic protocol A {}\npublic protocol B {}\npublic typealias AB = A & B\n",
      "Sources/Kit/Ext.swift": "import Combine\nextension Object: ObservableObject { public func className() -> String { \"x\" } }\n",
      "Sources/Kit/Use.swift": "enum CameraError: Error { case denied }\nfinal class Dog: Object { func f() -> String { className() } }\nstruct Both: AB {}\n",
    });
    const sup = (from: string) => r.graph.edges().filter((e) => e.source === `t:Kit/${from}` && (e.type === "lang.inherits" || e.type === "lang.conforms") && e.status !== "denied").map((e) => `${e.type} ${e.target}`);
    expect(sup("CameraError")).toEqual(["lang.conforms x:Swift/Error"]);
    expect(r.graph.node("t:Kit/CameraError")!.labels.map((l) => l.label)).toContain("swift.error");
    expect(sup("Dog")).toEqual(["lang.inherits t:Kit/Base"]);
    // `extension Object: ObservableObject` conforms Base; Dog reaches it and calls a member of that extension
    expect(sup("Base")).toContain("lang.conforms x:Combine/ObservableObject");
    expect(r.graph.node("t:Kit/Dog")!.labels.map((l) => l.label)).toContain("ios.combine.observable-object");
    expect(r.graph.edges().some((e) => e.type === "lang.calls" && e.source === "f:Kit/Dog#f()" && e.target === "f:Kit/Object#className()")).toBe(true);
    expect(sup("Both").sort()).toEqual(["lang.conforms t:Kit/A", "lang.conforms t:Kit/B"]);
  }, 300_000);
});

describe("PG-098 a file several targets compile is declared in each of their modules", () => {
  it("Bitwarden's test base class, listed by every test target, is the superclass of each target's tests", async () => {
    const r = await buildFiles({
      "App.xcodeproj/project.pbxproj": PBX([
        { id: "TA", name: "App", type: "application", settings: "PRODUCT_NAME = App;", files: ["App/AppMain.swift"] },
        { id: "TU", name: "AppTests", type: "bundle.unit-test", settings: "PRODUCT_NAME = AppTests;", files: ["Helpers/BaseTestCase.swift", "Tests/UnitTests.swift"] },
        { id: "TV", name: "AppViewTests", type: "bundle.unit-test", settings: "PRODUCT_NAME = AppViewTests;", files: ["Helpers/BaseTestCase.swift", "Tests/ViewTests.swift"] },
        { id: "TK", name: "KitTests", type: "bundle.unit-test", settings: "PRODUCT_NAME = KitTests;", files: ["KitHelpers/BaseTestCase.swift"] },
      ]),
      "KitHelpers/BaseTestCase.swift": "import XCTest\nopen class BaseTestCase: XCTestCase {}\n",
      "App/AppMain.swift": "import SwiftUI\n@main struct AppMain: App { var body: some Scene { WindowGroup { Text(\"x\") } } }\n",
      "Helpers/BaseTestCase.swift": "import XCTest\nopen class BaseTestCase: XCTestCase { func waitFor() {} }\n",
      "Tests/UnitTests.swift": "import XCTest\nfinal class UnitTests: BaseTestCase { func testA() { waitFor() } }\n",
      "Tests/ViewTests.swift": "import XCTest\nfinal class ViewTests: BaseTestCase { func testB() { waitFor() } }\n",
    });
    const tests = r.graph.nodes().filter((n) => n.kind === "type" && /Tests$/.test(n.name));
    expect(tests.map((n) => n.name).sort()).toEqual(["UnitTests", "ViewTests"]);
    for (const n of tests) {
      expect(n.labels.map((l) => l.label)).toContain("ios.xctest.case");
      expect(r.graph.edges().some((e) => e.source === n.id && e.type === "lang.inherits" && e.target === "t:AppTests/BaseTestCase")).toBe(true);
    }
    expect(r.graph.nodes().some((n) => n.id === "x:ext/BaseTestCase")).toBe(false);
  }, 300_000);
});

describe("PG-099 a USR under another target's module spelling resolves when same-named declarations exist elsewhere", () => {
  it("RxSwift: c:@M@AllTests_iOS@objc(cs)RxTest is the RxTest that AllTests_iOS compiles, not RxExample's", async () => {
    const root = mkdtempSync(join(tmpdir(), "pg-usr2-"));
    try {
      const files: Record<string, string> = {
        "App.xcodeproj/project.pbxproj": PBX([
          { id: "TI", name: "AllTests_iOS", type: "bundle.unit-test", settings: "PRODUCT_NAME = AllTests_iOS;", files: ["Tests/RxTest.swift"] },
          { id: "TM", name: "AllTests_macOS", type: "bundle.unit-test", settings: "PRODUCT_NAME = AllTests_macOS;", files: ["Tests/RxTest.swift"] },
          { id: "TE", name: "ExampleTests", type: "bundle.unit-test", settings: "PRODUCT_NAME = ExampleTests;", files: ["Example/RxTest.swift"] },
        ]),
        "Tests/RxTest.swift": "import XCTest\nclass RxTest: XCTestCase {}\n",
        "Example/RxTest.swift": "import XCTest\nclass RxTest: XCTestCase {}\n",
      };
      for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
      const project = readProject(root);
      const parsed = await parseSwift(root, ["Tests/RxTest.swift", "Example/RxTest.swift"]);
      // the index returns one unit per file: the macOS one for the shared file
      const def = (usr: string, module: string): IOcc => ({ usr, name: "RxTest", kind: "class", roles: ROLE.definition, line: 2, col: 7, module, system: false, rels: [] });
      const index = new Map([["Tests/RxTest.swift", [def("c:@M@AllTests_macOS@objc(cs)RxTest", "AllTests_macOS")]], ["Example/RxTest.swift", [def("c:@M@ExampleTests@objc(cs)RxTest", "ExampleTests")]]]);
      const sym = new SymbolTable(project, parsed, [], index);
      sym.attachIndex(index);
      const shared = sym.types.find((t) => t.file === "Tests/RxTest.swift")!.id;
      const example = sym.types.find((t) => t.file === "Example/RxTest.swift")!.id;
      expect(sym.nodeOfUsr("c:@M@AllTests_iOS@objc(cs)RxTest")).toBe(shared);
      expect(sym.nodeOfUsr("c:@M@ExampleTests@objc(cs)RxTest")).toBe(example);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("PG-100 C-family imports: C++ headers and sources, and a module named like the root folder", () => {
  it("Realm: `#import <realm/…>` in .mm and .hpp files, in a workspace whose root folder is `realm`", async () => {
    const parent = mkdtempSync(join(tmpdir(), "pg-imp-"));
    const root = join(parent, "realm");
    try {
      const files: Record<string, string> = {
        "Realm.xcodeproj/project.pbxproj": PBX([{ id: "TR", name: "Realm", type: "framework", settings: "PRODUCT_NAME = Realm;", files: ["Realm/RLMAccessor.mm"] }]),
        "Realm/RLMAccessor.mm": "#import \"RLMAccessor.hpp\"\n#import <realm/object-store/object.hpp>\n",
        "Realm/RLMAccessor.hpp": "#import <Foundation/Foundation.h>\n#import <realm/table.hpp>\n",
      };
      for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
      const r = await build(root, { out: false, cache: false, useRecordedIndex: false });
      const imports = r.graph.edges().filter((e) => e.type === "lang.imports").map((e) => `${e.source} → ${e.target}`).sort();
      expect(imports).toEqual(expect.arrayContaining(["file:Realm/RLMAccessor.hpp → xm:Foundation", "file:Realm/RLMAccessor.hpp → xm:realm", "file:Realm/RLMAccessor.mm → xm:realm"]));
    } finally { rmSync(parent, { recursive: true, force: true }); }
  }, 300_000);
});

describe("PG-101 the iOS SDK's own type hierarchy (generated from the compiler's symbol graphs)", () => {
  it("knows module, kind and supertypes of SDK types the hand table lacks", async () => {
    const { sdkType, knownExternal, externalType } = await import("../src/ios/frameworks.js");
    expect(externalType("ASCredentialProviderViewController")).toBeUndefined();
    expect(sdkType("ASCredentialProviderViewController")).toMatchObject({ module: "AuthenticationServices", kind: "class", supers: ["UIViewController"] });
    expect(sdkType("URLProtocol")).toMatchObject({ module: "Foundation", kind: "class" });
    expect(sdkType("CodingKey")?.supers).toContain("Sendable");
    expect(knownExternal("UIResponder")?.supers).toEqual(["NSObject"]);
    expect(sdkType("Transaction")).toBeUndefined(); // FinanceKit, StoreKit and SwiftUI each declare one
    expect(sdkType("Transaction", new Set(["StoreKit"]))?.module).toBe("StoreKit");
  });
  it("a credential provider is a view controller; a URLProtocol subclass inherits it; an error is Sendable", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/A.swift": "import AuthenticationServices\nfinal class CredentialProviderViewController: ASCredentialProviderViewController {}\nfinal class MockURLProtocol: URLProtocol {}\nenum Failure: Error { case x }\n",
    });
    const labels = (n: string) => r.graph.node(`t:Kit/${n}`)!.labels.filter((l) => l.status !== "denied").map((l) => l.label);
    expect(labels("CredentialProviderViewController")).toEqual(expect.arrayContaining(["ios.uikit.view-controller", "swift.objc-exposed"]));
    expect(r.graph.edges().some((e) => e.source === "t:Kit/MockURLProtocol" && e.type === "lang.inherits" && e.target === "x:Foundation/URLProtocol")).toBe(true);
    expect(labels("Failure")).toContain("swift.sendable");
  }, 300_000);
});

describe("PG-102 a C struct or enum defined in a source file belongs to that translation unit", () => {
  it("two .c files each defining `struct tal_hdr` give two types; a header struct used by a .m stays one", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/a/tal.c": "struct tal_hdr { int n; };\nenum prop_type { CHILDREN, NAME };\n",
      "Sources/Kit/b/tal.c": "struct tal_hdr { long n; };\nenum prop_type { CHILDREN, NAME };\n",
      "Sources/Kit/include/Point.h": "typedef struct { double x; } KitPoint;\n",
      "Sources/Kit/Point.m": "#import \"Point.h\"\n",
      "Sources/Kit/K.swift": "struct K {}\n",
    });
    // (SwiftPM targets are single-language: the C files are the workspace's unclaimed module)
    const types = r.graph.nodes().filter((n) => n.kind === "type" && n.language === "objc").map((n) => n.id.replace(/^t:[^/]+\//, "")).sort();
    expect(types).toEqual(["KitPoint", "prop_type@Sources/Kit/a/tal.c", "prop_type@Sources/Kit/b/tal.c", "tal_hdr@Sources/Kit/a/tal.c", "tal_hdr@Sources/Kit/b/tal.c"]);
  }, 300_000);
});

describe("PG-103 an Interface Builder class is looked up where the nib loader finds it", () => {
  const SB = (cls: string, mod?: string) => `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" initialViewController="A1">
<scenes><scene sceneID="S1"><objects><viewController id="A1" customClass="${cls}"${mod ? ` customModule="${mod}"` : ""} sceneMemberID="viewController"/></objects></scene></scenes></document>`;
  it("customModule first, then the module of the target that bundles the storyboard", async () => {
    const r = await buildFiles({
      "App.xcodeproj/project.pbxproj": PBX([
        { id: "TA", name: "AppA", type: "application", settings: "PRODUCT_NAME = AppA;", files: ["A/ViewController.swift"] },
        { id: "TB", name: "AppB", type: "application", settings: "PRODUCT_NAME = AppB;", files: ["B/ViewController.swift", "B/LoginViewController.swift"] },
        { id: "TC", name: "Auth", type: "framework", settings: "PRODUCT_NAME = Auth;", files: ["Auth/LoginViewController.swift"] },
      ]),
      "A/ViewController.swift": "import UIKit\nclass ViewController: UIViewController {}\n",
      "B/ViewController.swift": "import UIKit\nclass ViewController: UIViewController {}\n",
      "Auth/LoginViewController.swift": "import UIKit\nclass LoginViewController: UIViewController {}\n",
      "B/LoginViewController.swift": "import UIKit\nclass LoginViewController: UIViewController {}\n",
      "B/Main.storyboard": SB("ViewController"),
      "B/Login.storyboard": SB("LoginViewController", "Auth"),
    });
    const cls = (sb: string) => r.graph.edges().find((e) => e.type === "ios.ib.custom-class" && e.source.startsWith(`r:B/${sb}.storyboard#`))?.target;
    // nothing bundles B/Main.storyboard in this fixture: the nearest folder decides
    expect(cls("Main")).toBe("t:AppB/ViewController");
    // the nearest folder would say AppB's; the storyboard names the Auth module
    expect(cls("Login")).toBe("t:Auth/LoginViewController");
  }, 300_000);
});

describe("PG-104 I/O in a computed property of an extension on an SDK type", () => {
  it("Element X's `extension URL { static var sessionsBaseDirectory … FileManager … }` performs file I/O from its file", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/URL+Dirs.swift": "import Foundation\nextension URL {\n  static var sessions: URL {\n    let u = URL.applicationSupportDirectory\n    try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)\n    return u\n  }\n}\n",
    });
    expect(r.graph.edges().some((e) => e.type === "ios.io.file" && e.source === "file:Sources/Kit/URL+Dirs.swift" && e.target === "x:Foundation/FileManager")).toBe(true);
  }, 300_000);
});

describe("PG-105 a parenthesised type is the type it encloses", () => {
  it("`(any WatchSession)?` types a property: Bitwarden's `session?.delegate = self` wires the delegate", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/W.swift": `import Foundation
import WatchConnectivity
protocol WatchSession: AnyObject { var delegate: WCSessionDelegate? { get set } }
protocol WatchSessionFactory { func makeSession() -> any WatchSession }
final class WatchService: NSObject, WCSessionDelegate {
  private var session: (any WatchSession)?
  private var handler: ((Int) -> Void)?
  let factory: WatchSessionFactory
  init(factory: WatchSessionFactory) { self.factory = factory }
  private func start() { session = factory.makeSession(); session?.delegate = self }
  func session(_ s: WCSession, activationDidCompleteWith a: WCSessionActivationState, error: Error?) {}
  func sessionDidBecomeInactive(_ s: WCSession) {}
  func sessionDidDeactivate(_ s: WCSession) {}
}
`,
    });
    const e = (type: string) => r.graph.edges().filter((x) => x.type === type).map((x) => `${x.source} ${x.target}`);
    expect(e("ios.uikit.delegate-wired")).toContain("t:Kit/WatchService t:Kit/WatchSession");
    expect(e("lang.has-type")).toContain("p:Kit/WatchService#session t:Kit/WatchSession");
    expect(e("lang.has-type").filter((x) => x.startsWith("p:Kit/WatchService#handler "))).toEqual([]);
  }, 300_000);
});

describe("PG-106 a private or fileprivate type is visible only in its own file", () => {
  it("Sentry's `private enum Error` is not the `Error` of another file; a private nested type neither", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Factory.swift": "private enum Error: Swift.Error { case bad }\nstruct Factory { func f() throws { throw Error.bad }\n  private enum Section { case a }\n  func g() -> Any { Section.a } }\n",
      "Sources/Kit/Client.swift": "struct Client { func capture(error: Error) {} }\nenum Section { case b }\nstruct Booking { func s() -> Any { Section.b } }\n",
    });
    const refs = r.graph.edges().filter((e) => e.type === "lang.references" || e.type === "lang.has-type" || e.type === "lang.instantiates").map((e) => `${e.source} ${e.target}`);
    expect(refs.filter((x) => x.startsWith("f:Kit/Client#") && x.includes("t:Kit/Error"))).toEqual([]);
    expect(refs.filter((x) => x.startsWith("f:Kit/Booking#") && x.includes("Factory.Section"))).toEqual([]);
    expect(refs.some((x) => x.startsWith("f:Kit/Factory#f()") && x.endsWith("t:Kit/Error"))).toBe(true);
  }, 300_000);
});

describe("PG-107 a private member is the calling file's own", () => {
  it("two extensions each with a private `setup()`; a fileprivate helper is not called from another file", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/T.swift": "final class T { func a() { setup() } }\nextension T { private func setup() {} }\n",
      "Sources/Kit/T+B.swift": "extension T { private func setup() {}\n  func b() { setup() } }\n",
      "Sources/Kit/Enc.swift": "private func pow(_ b: Int, _ e: Int) -> Int { b }\nfunc enc() -> Int { pow(2, 3) }\n",
      "Sources/Kit/Dec.swift": "import Foundation\nfunc dec() -> Float { Foundation.powf(2, 3) + Float(pow(2.0, 3.0)) }\n",
    });
    const calls = r.graph.edges().filter((e) => e.type === "lang.calls").map((e) => `${e.source} ${e.target}`);
    expect(calls).toContain("f:Kit/T#a() f:Kit/T#setup()@Sources/Kit/T.swift");
    expect(calls).toContain("f:Kit/T#b() f:Kit/T#setup()");
    expect(calls).toContain("f:Kit/enc() f:Kit/pow(_:_:)");
    expect(calls.filter((x) => x.startsWith("f:Kit/dec() f:Kit/"))).toEqual([]);
  }, 300_000);
});

describe("PG-108 a local made by a static factory has the factory's return type", () => {
  it("`let vc = FancyAlert.alertForError(e, tag: t)`; `vc.transitioningDelegate = self` wires the presenter", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Fancy.swift": "import UIKit\nfinal class FancyAlert: UIViewController {\n  static func alertForError(_ e: Error, tag: String) -> FancyAlert { FancyAlert() }\n  static func make() -> Self { fatalError() }\n}\n",
      "Sources/Kit/Picker.swift": `import UIKit
final class Picker: UIViewController, UIViewControllerTransitioningDelegate {
  func show(_ e: Error) {
    let controller = FancyAlert.alertForError(e, tag: "x")
    controller.transitioningDelegate = self
    present(controller, animated: true)
  }
  func other() { let c = FancyAlert.make(); c.transitioningDelegate = self }
}
`,
    });
    const wired = r.graph.edges().filter((e) => e.type === "ios.uikit.delegate-wired").map((e) => `${e.source} ${e.target}`);
    expect(wired).toContain("t:Kit/Picker t:Kit/FancyAlert");
    expect(r.graph.edges().filter((e) => e.type === "ios.uikit.delegate-wired" && e.source === "t:Kit/Picker")[0]!.evidence.length).toBe(2);
  }, 300_000);
});

describe("PG-109 a route enum that builds its own views", () => {
  it("Damus: `navigationDestination(for: Route.self) { $0.view() }` in two stacks; links and pushes by `Route.Case`", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Route.swift": `import SwiftUI
enum Route: Hashable {
  case ProfileByKey(pubkey: String)
  case Thread(id: Int)
  case settings
  @ViewBuilder func view(nav: Nav) -> some View {
    switch self {
    case .ProfileByKey(let pubkey):
      ProfileView(pubkey: pubkey)
    case .Thread(let id):
      ThreadView(id: id)
    case .settings:
      SettingsView()
    }
  }
}
@Observable final class Nav {
  var path: [Route] = []
  func push(route: Route) { path.append(route) }
}
struct ProfileView: View { let pubkey: String; var body: some View { Text(pubkey) } }
struct ThreadView: View { let id: Int; var body: some View { Text("t") } }
struct SettingsView: View { var body: some View { Text("s") } }
`,
      "Sources/Kit/Root.swift": `import SwiftUI
struct RootView: View {
  @State var nav = Nav()
  var body: some View {
    NavigationStack(path: $nav.path) {
      HomeView(nav: nav).navigationDestination(for: Route.self) { route in route.view(nav: nav) }
    }
  }
}
struct SetupView: View {
  @State var nav = Nav()
  var body: some View {
    NavigationStack { Text("x").navigationDestination(for: Route.self) { route in route.view(nav: nav) } }
  }
}
struct HomeView: View {
  let nav: Nav
  var body: some View {
    VStack {
      NavigationLink(value: Route.ProfileByKey(pubkey: "k")) { Text("p") }
      Button("t") { nav.push(route: Route.Thread(id: 1)) }
      Button("s") { nav.push(route: .settings) }
    }
  }
}
`,
    });
    const nav = r.graph.edges().filter((e) => e.source === "t:Kit/HomeView" && /navigation-link|route-push/.test(e.type)).map((e) => `${e.type} ${e.target}`).sort();
    expect(nav).toEqual(["ios.swiftui.navigation-link t:Kit/ProfileView", "ios.swiftui.route-push t:Kit/SettingsView", "ios.swiftui.route-push t:Kit/ThreadView"]);
  }, 300_000);
});

describe("PG-110 a project NavigationLink initializer taking a route that builds its own views", () => {
  it("Mlem: `NavigationLink(\"About\", destination: .settings(.about))` through NavigationPage.view() and SettingsPage.view()", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Page.swift": `import SwiftUI
struct Frame: Hashable { let page: Page }
enum Page: Hashable {
  case settings(SettingsPage)
  case profile
  case feed(kind: Int)
  @ViewBuilder func view() -> some View {
    switch self {
    case let .settings(page):
      page.view()
    case .profile:
      ProfileView()
    case let .feed(kind):
      FeedView(kind: kind)
    }
  }
}
enum SettingsPage: Hashable {
  case about, theme
  @ViewBuilder func view() -> some View {
    switch self {
    case .about: AboutView()
    case .theme: ThemeView()
    }
  }
}
extension NavigationLink where Destination == Never {
  init(_ title: String, destination: Page) where Label == Text { self.init(value: Frame(page: destination)) { Text(title) } }
  init(_ value: Page, @ViewBuilder label: () -> Label) { self.init(value: Frame(page: value), label: label) }
}
struct ProfileView: View { var body: some View { Text("p") } }
struct FeedView: View { let kind: Int; var body: some View { Text("f") } }
struct AboutView: View { var body: some View { Text("a") } }
struct ThemeView: View { var body: some View { Text("t") } }
`,
      "Sources/Kit/Settings.swift": `import SwiftUI
struct SettingsView: View {
  var body: some View {
    List {
      NavigationLink("About", destination: .settings(.about))
      NavigationLink(.feed(kind: 2)) { Text("feed") }
      NavigationLink(.profile) { Text("me") }
    }
  }
}
`,
    });
    const nav = r.graph.edges().filter((e) => e.source === "t:Kit/SettingsView" && e.type === "ios.swiftui.navigation-link").map((e) => e.target).sort();
    expect(nav).toEqual(["t:Kit/AboutView", "t:Kit/FeedView", "t:Kit/ProfileView"]);
  }, 300_000);
});

describe("PG-111 an unlabelled parameter is matched by an unlabelled argument", () => {
  it("UIKit: `func showScreen(animated:, _ vc:)` pushing its parameter; callers `router.showScreen(animated: a, DetailViewController())` push that controller", async () => {
    const r = await buildFiles({
      "Package.swift": PKG,
      "Sources/Kit/Screens.swift": `import UIKit
class DetailViewController: UIViewController {}
class OtherViewController: UIViewController {}
final class Router {
  let nav = UINavigationController()
  func showScreen(animated: Bool, _ vc: UIViewController) { nav.pushViewController(vc, animated: animated) }
}
class HomeViewController: UIViewController {
  let router = Router()
  let flag = true
  func open() { router.showScreen(animated: flag, DetailViewController()) }
}
class ListViewController: UIViewController {
  let router = Router()
  let flag = false
  func open() { let other = OtherViewController(); router.showScreen(animated: flag, other) }
}
`,
    });
    const push = (src: string) => r.graph.edges().filter((e) => e.source === src && e.type === "ios.uikit.push").map((e) => e.target).sort();
    expect(push("t:Kit/HomeViewController")).toEqual(["t:Kit/DetailViewController"]);
    expect(push("t:Kit/ListViewController")).toEqual(["t:Kit/OtherViewController"]);
  }, 300_000);
});
