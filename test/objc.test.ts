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
});
