import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readObjcImports } from "../src/ios/objc/reader.js";

describe("Objective-C module imports", () => {
  it("reads @import and framework-style #import, skips quoted files, C header folders and comments", () => {
    const dir = mkdtempSync(join(tmpdir(), "objc-"));
    writeFileSync(join(dir, "A.m"), [
      "@import UIKit;",
      "#import <AFNetworking/AFNetworking.h>",
      "#include <sys/types.h>",
      "#import <objc/runtime.h>",
      '#import "Local.h"',
      "// #import <Commented/Out.h>",
      "#import <UIKit/UIKit.h>",
    ].join("\n"));
    expect(readObjcImports(dir, "A.m")).toEqual([{ m: "UIKit", l: 1 }, { m: "AFNetworking", l: 2 }]);
  });
});

import { readObjcNavigation } from "../src/ios/objc/navigation.js";

describe("Objective-C navigation sites", () => {
  it("resolves the shown controller from construction, locals, casts, storyboard ids and Class values; skips declarations; keeps categories and back navigation", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcnav-"));
    writeFileSync(join(dir, "A.m"), [
      "@implementation ListViewController",
      "- (void)pushViewController:(UIViewController *)vc animated:(BOOL)a { [super pushViewController:vc animated:a]; }",
      "- (void)open {",
      "  [self.navigationController pushViewController:[[DetailViewController alloc] initWithItem:x] animated:YES];",
      "  SettingsViewController *s = [SettingsViewController new];",
      "  UINavigationController *nc = [[UINavigationController alloc] initWithRootViewController:s];",
      "  [self presentViewController:nc animated:YES completion:nil];",
      "  UIViewController *p = [self.storyboard instantiateViewControllerWithIdentifier:@\"Profile\"];",
      "  [self showViewController:p sender:self];",
      "}",
      "- (void)demos { self.defs = @[@{@\"class\": LineViewController.class}, @{@\"class\": [PieViewController class]}]; }",
      "- (void)pick:(NSDictionary *)def {",
      "  Class vcClass = def[@\"class\"];",
      "  UIViewController *vc = [[vcClass alloc] init];",
      "  [self.navigationController pushViewController:vc animated:YES];",
      "}",
      "- (void)close { [self dismissViewControllerAnimated:YES completion:nil]; [self.navigationController popViewControllerAnimated:YES]; [alert dismissViewControllerAnimated:YES completion:nil]; }",
      "@end",
      "@implementation UIViewController (Helpers)",
      "- (void)show:(UIViewController *)vc { [self presentViewController:vc animated:YES completion:nil]; }",
      "@end",
    ].join("\n"));
    const sites = readObjcNavigation(dir, "A.m").map((s) => ({ owner: s.owner, kind: s.kind, target: s.target, ...(s.category ? { category: true } : {}) }));
    expect(sites).toEqual([
      { owner: "ListViewController", kind: "push", target: undefined },
      { owner: "ListViewController", kind: "push", target: { type: "DetailViewController", how: "construction" } },
      { owner: "ListViewController", kind: "present", target: { type: "SettingsViewController", how: "local" } },
      { owner: "ListViewController", kind: "push", target: { storyboardId: "Profile", how: "storyboard-id" } },
      { owner: "ListViewController", kind: "push", target: { how: "metatype", pool: ["LineViewController", "PieViewController"] } },
      { owner: "ListViewController", kind: "dismiss", target: undefined },
      { owner: "ListViewController", kind: "pop", target: undefined },
      { owner: "UIViewController", kind: "present", target: undefined, category: true },
    ]);
  });
  it("PG-022: dismiss / pop on another controller records it with its declared class (parameter, local, property, instance variable)", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcback-"));
    writeFileSync(join(dir, "B.h"), "@interface Router : NSObject {\n  DetailViewController *_detail;\n}\n@property (nonatomic, weak) ListViewController *list;\n@end\n");
    writeFileSync(join(dir, "B.m"), [
      "@implementation Router",
      "- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker { [picker dismissViewControllerAnimated:YES completion:nil]; }",
      "- (void)close { [self.list.navigationController popViewControllerAnimated:YES]; [_detail dismissViewControllerAnimated:YES completion:nil]; }",
      "- (void)other { ComposeViewController *c = [ComposeViewController new]; [c dismissViewControllerAnimated:YES completion:nil]; [unknown dismissViewControllerAnimated:YES completion:nil]; }",
      "@end",
    ].join("\n"));
    expect(readObjcNavigation(dir, "B.m").map((s) => ({ kind: s.kind, receiver: s.receiver }))).toEqual([
      { kind: "dismiss", receiver: { name: "picker", type: "UIImagePickerController" } },
      { kind: "pop", receiver: { name: "list", type: "ListViewController", container: "navigationController" } },
      { kind: "dismiss", receiver: { name: "_detail", type: "DetailViewController" } },
      { kind: "dismiss", receiver: { name: "c", type: "ComposeViewController" } },
    ]);
  });
});

describe("PG-031 Objective-C def-use (parity with Swift value flow)", () => {
  it("follows branch assignments, typed parameters, ivars, the class's own makers, [[self class] alloc] and class convenience constructors", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcflow-"));
    writeFileSync(join(dir, "B.m"), [
      "@interface BrowserViewController () { ReaderViewController *_reader; }",
      "@property (nonatomic, strong) UIViewController *pending;",
      "@end",
      "@implementation BrowserViewController",
      "- (void)setUp { _reader = [[ReaderViewController alloc] init]; }",
      "- (UIViewController *)controllerForRow:(NSInteger)row {",
      "  switch (row) { case 0: return [[HistoryViewController alloc] init]; default: return [BookmarksViewController new]; }",
      "}",
      "- (void)a:(NSInteger)row { UIViewController *vc = [self controllerForRow:row]; [self.navigationController pushViewController:vc animated:YES]; }",
      "- (void)b:(BOOL)x { UIViewController *vc = nil; if (x) vc = [[HistoryViewController alloc] init]; else vc = [[ReaderViewController alloc] init]; [self presentViewController:vc animated:YES completion:nil]; }",
      "- (void)c:(UIAlertController *)alert { [self presentViewController:alert animated:YES completion:nil]; }",
      "- (void)d { [self presentViewController:_reader animated:YES completion:nil]; }",
      "- (void)e { BrowserViewController *next = [[[self class] alloc] init]; [self.navigationController pushViewController:next animated:YES]; }",
      "- (void)f { UIAlertController *ac = [UIAlertController alertControllerWithTitle:@\"t\" message:nil preferredStyle:UIAlertControllerStyleAlert]; [self presentViewController:ac animated:YES completion:nil]; }",
      "- (void)g { [self presentViewController:(UIViewController *)[self controllerForRow:0] animated:YES completion:nil]; }",
      "- (void)h:(UIViewController *)shown { [self presentViewController:shown animated:YES completion:nil]; }",
      "@end",
    ].join("\n"));
    const t = readObjcNavigation(dir, "B.m").map((s) => s.target);
    expect(t).toEqual([
      { how: "returned", types: ["HistoryViewController", "BookmarksViewController"] },
      { how: "local", types: ["HistoryViewController", "ReaderViewController"] },
      { type: "UIAlertController", how: "parameter" },
      { type: "ReaderViewController", how: "ivar" },
      { type: "BrowserViewController", how: "local", built: true },
      { type: "UIAlertController", how: "local" },
      { how: "returned", types: ["HistoryViewController", "BookmarksViewController"] },
      undefined, // a parameter typed UIViewController: a presenting helper, followed at its callers
    ]);
  });
});

describe("Objective-C window roots", () => {
  it("reads root assignments (property and setter); a window raised above the normal level is an overlay", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcroot-"));
    writeFileSync(join(dir, "AppDelegate.m"), [
      "@implementation AppDelegate",
      "- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)o {",
      "  self.window.rootViewController = [[MainTabBarController alloc] init];",
      "  if (self.window.rootViewController == nil) { }",
      "  return YES;",
      "}",
      "- (void)showLogin { LoginViewController *l = [LoginViewController new]; [self.window setRootViewController:l]; }",
      "@end",
      "@implementation HUDWindowManager",
      "- (void)show {",
      "  _hud.rootViewController = [[HUDViewController alloc] init];",
      "  _hud.windowLevel = UIWindowLevelAlert + 1;",
      "}",
      "- (void)plain { [_main setWindowLevel:UIWindowLevelNormal]; _main.rootViewController = [MainViewController new]; }",
      "@end",
    ].join("\n"));
    const sites = readObjcNavigation(dir, "AppDelegate.m").filter((s) => s.kind === "root").map((s) => ({ owner: s.owner, target: s.target?.type, ...(s.overlay ? { overlay: true } : {}) }));
    expect(sites).toEqual([
      { owner: "AppDelegate", target: "MainTabBarController" },
      { owner: "AppDelegate", target: "LoginViewController" },
      { owner: "HUDWindowManager", target: "HUDViewController", overlay: true },
      { owner: "HUDWindowManager", target: "MainViewController" },
    ]);
  });
});

import { readObjc } from "../src/ios/objc/reader.js";
import { readObjcReferences } from "../src/ios/objc/references.js";

describe("Objective-C enums, structs and lexical references", () => {
  it("reads NS_ENUM / NS_OPTIONS / typedef enum / struct declarations by their usable names", () => {
    const dir = mkdtempSync(join(tmpdir(), "objc-"));
    writeFileSync(join(dir, "T.h"), [
      "typedef NS_ENUM(NSInteger, SeafMode) { SeafModeA, SeafModeB };",
      "typedef NS_OPTIONS(NSUInteger, SeafFlags) { SeafFlagX = 1 };",
      "typedef enum { Red, Green } Color;",
      "typedef struct _Point3 { float x, y, z; } Point3;",
      "struct Plain { int a; };",
      "enum Legacy { LegacyA };",
    ].join("\n"));
    const got = readObjc(dir, "T.h").map((d) => `${d.kind}:${d.name}`);
    expect(got).toEqual(["enum:SeafMode", "enum:SeafFlags", "enum:Color", "struct:Point3", "struct:Plain", "enum:Legacy"]);
  });
  it("attributes names and [X alloc] to the method that writes them; strings and comments do not count", () => {
    const dir = mkdtempSync(join(tmpdir(), "objc-"));
    writeFileSync(join(dir, "A.m"), [
      "@implementation Shop",
      "- (void)open:(NSString *)name with:(Cart *)cart {",
      "  Store *s = [[Store alloc] init]; // Ignored",
      '  NSLog(@"Fake %@", name);',
      "  sqlite3_open(path, &db);",
      "}",
      "@end",
    ].join("\n"));
    const r = readObjcReferences(dir, "A.m").map((x) => `${x.selector}|${x.name}|${x.alloc ? "alloc" : x.call ? "call" : "ref"}`);
    expect(r).toContain("open:with:|Cart|ref");
    expect(r).toContain("open:with:|Store|alloc");
    expect(r).toContain("open:with:|sqlite3_open|call");
    expect(r.some((x) => x.includes("Ignored") || x.includes("Fake"))).toBe(false);
  });
});

import { readEntitlements, readIntentDefinition } from "../src/ios/resources/contents.js";

describe("entitlements and intent definitions", () => {
  it("reads entitlement keys with identifiers (build-setting prefixes removed) and the types an intent definition generates", () => {
    const dir = mkdtempSync(join(tmpdir(), "res-"));
    const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${body}</dict></plist>`;
    writeFileSync(join(dir, "App.entitlements"), plist("<key>com.apple.security.application-groups</key><array><string>$(TeamIdentifierPrefix)group.net.example</string></array><key>aps-environment</key><string>development</string><key>com.apple.security.app-sandbox</key><true/>"));
    const e = readEntitlements(dir, "App.entitlements");
    expect(e.find((x) => x.key === "com.apple.security.application-groups")?.values).toEqual(["group.net.example"]);
    expect(e.find((x) => x.key === "com.apple.security.app-sandbox")?.on).toBe(true);
    writeFileSync(join(dir, "I.intentdefinition"), plist("<key>INIntents</key><array><dict><key>INIntentName</key><string>OrderSoup</string><key>INIntentType</key><string>Custom</string></dict><dict><key>INIntentName</key><string>SendMessage</string><key>INIntentType</key><string>System</string></dict></array><key>INTypes</key><array><dict><key>INTypeName</key><string>Soup</string></dict></array><key>INEnums</key><array><dict><key>INEnumName</key><string>Size</string></dict></array>"));
    const names = readIntentDefinition(dir, "I.intentdefinition").flatMap((d) => d.generated.map((g) => g.name));
    expect(names).toEqual(["OrderSoupIntent", "OrderSoupIntentHandling", "OrderSoupIntentResponse", "OrderSoupIntentResponseCode", "Soup", "Size"]);
  });
});

import { macOnlyFile, type ProjectFacts } from "../src/ios/project/project.js";
describe("PG-034 a project navigation controller built around a root shows that root", () => {
  it("[[AppNavigationController alloc] initWithRootViewController:x] resolves to x (as Swift unwraps any rootViewController: container)", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcroot2-"));
    writeFileSync(join(dir, "C.m"), [
      "@implementation CellEditor",
      "- (void)edit { EditorViewController *e = [EditorViewController new]; UINavigationController *n = [[AppNavigationController alloc] initWithRootViewController:e]; [self.host presentViewController:n animated:YES completion:nil]; }",
      "@end",
    ].join("\n"));
    expect(readObjcNavigation(dir, "C.m").map((s) => s.target)).toEqual([{ type: "EditorViewController", how: "local" }]);
  });
});

describe("PG-033 files only macOS targets compile", () => {
  it("a file (or a header through its implementation) compiled only by SDKROOT=macosx targets is macOS-only; shared or iOS files are not", () => {
    const p = {
      targets: [{ id: "t:mac", sdk: "macosx" }, { id: "t:ios", sdk: "iphoneos" }],
      fileTargets: new Map([["OSX/Main.m", ["t:mac"]], ["Shared/Base.m", ["t:mac", "t:ios"]], ["Main.swift", ["t:mac"]], ["iOS/Login.m", ["t:ios"]]]),
    } as unknown as ProjectFacts;
    expect(macOnlyFile(p, "OSX/Main.h")).toBe(true);
    expect(macOnlyFile(p, "Main.swift")).toBe(true);
    expect(macOnlyFile(p, "Shared/Base.h")).toBe(false);
    expect(macOnlyFile(p, "iOS/Login.h")).toBe(false);
    expect(macOnlyFile(p, "Unclaimed.h")).toBe(false);
  });
});

import { readObjcRuntime, readObjcStringConstants } from "../src/ios/objc/runtime.js";

describe("Objective-C runtime sites", () => {
  it("reads notifications, key-value observing, performed selectors and swizzling with their names, receivers and selectors", () => {
    const dir = mkdtempSync(join(tmpdir(), "objcrt-"));
    writeFileSync(join(dir, "A.h"), "@interface Player : NSObject\n@property (nonatomic, strong) AVPlayer *player;\n@end\n");
    writeFileSync(join(dir, "A.m"), [
      "static NSString * _Nonnull const kDone = @\"player.done\";",
      "@implementation Player",
      "- (void)start {",
      "  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(done:) name:kDone object:nil];",
      "  [[NSNotificationCenter defaultCenter] postNotificationName:@\"player.started\" object:self];",
      "  [self.player addObserver:self forKeyPath:@\"status\" options:0 context:nil];",
      "  [self performSelector:@selector(tick:) withObject:nil afterDelay:1];",
      "  [NSTimer scheduledTimerWithTimeInterval:1 target:self selector:@selector(poll) userInfo:nil repeats:YES];",
      "}",
      "- (void)forward:(NSString *)n { [[NSNotificationCenter defaultCenter] postNotificationName:n object:nil]; }",
      "@end",
      "@implementation UIViewController (Track)",
      "+ (void)load {",
      "  SEL a = @selector(viewWillAppear:);",
      "  Method o = class_getInstanceMethod(self, a);",
      "  Method s = class_getInstanceMethod(self, @selector(track_viewWillAppear:));",
      "  method_exchangeImplementations(o, s);",
      "}",
      "- (void)other { method_setImplementation(class_getInstanceMethod([self class], @selector(reloadData)), imp); }",
      "@end",
    ].join("\n"));
    expect(readObjcStringConstants(dir, "A.m").get("kDone")).toBe("player.done");
    const got = readObjcRuntime(dir, "A.m").map((s) => [s.kind, s.selector, s.name?.literal ?? s.name?.ident ?? s.name?.text, s.sel, s.receiverType, s.original && `${s.original.cls ?? "?"}|${s.original.sel}`, s.replacement?.sel].filter((x) => x !== undefined).join(" "));
    expect(got).toEqual([
      "post start player.started",
      "post forward: n",
      "observe start kDone done:",
      "kvo start status AVPlayer",
      "perform start @selector(tick:) tick: Player",
      "perform start @selector(poll) poll Player",
      "swizzle load UIViewController|viewWillAppear: track_viewWillAppear:",
      "swizzle other ?|reloadData", // an instance method's [self class] may be any subclass
    ]);
  });
});
