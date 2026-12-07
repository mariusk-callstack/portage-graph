// What syntax reads as a supertype (PG-148), Swift and Objective-C: an enum's raw-value type, a protocol's class-only
// constraint and a protocol's superclass requirement are not conformances; `<NSObject>` in a protocol list is the
// NSObject protocol; each `@interface X : Base` of a type declared in several files names a superclass.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../src/build.js";

describe("supertypes from syntax", () => {
  it("keeps only real supertypes", async () => {
    const root = mkdtempSync(join(tmpdir(), "pg-supertypes-"));
    try {
      cpSync(resolve(__dirname, "fixtures/MiniApp"), root, { recursive: true });
      writeFileSync(join(root, "Sources/MiniApp/Kinds.swift"), [
        "import UIKit",
        "enum Mode: String, CaseIterable { case a, b }",
        "protocol Coordinating: AnyObject { func start() }",
        "protocol Presenting: UIViewController {}",
        "final class Host: UIViewController, Coordinating { func start() {} }",
      ].join("\n"));
      mkdirSync(join(root, "ObjC/Mac"), { recursive: true });
      mkdirSync(join(root, "ObjC/iOS"), { recursive: true });
      writeFileSync(join(root, "ObjC/Task.h"), "#import <Foundation/Foundation.h>\n@protocol Task <NSObject>\n- (void)run;\n@end\n");
      writeFileSync(join(root, "ObjC/Mac/Demo.h"), "#import <Cocoa/Cocoa.h>\n@interface Demo : NSViewController\n@end\n");
      writeFileSync(join(root, "ObjC/iOS/Demo.h"), "#import <UIKit/UIKit.h>\n@interface Demo : UIViewController\n@end\n");
      const r = await build(root, { out: false, cache: false });
      const trusted = (e: { status?: string }) => e.status !== "denied" && e.status !== "disputed";
      const out = (id: string, type: string) => r.graph.outEdges(id).filter((e) => e.type === type && trusted(e)).map((e) => e.target).sort();
      expect(out("t:MiniApp/Mode", "lang.conforms")).toEqual(["x:Swift/CaseIterable"]);
      expect(out("t:MiniApp/Coordinating", "lang.conforms")).toEqual([]);
      expect(out("t:MiniApp/Presenting", "lang.conforms")).toEqual([]);
      expect(out("t:MiniApp/Host", "lang.inherits")).toEqual(["x:UIKit/UIViewController"]);
      const task = r.graph.ofKind("type").find((t) => t.name === "Task")!;
      expect(out(task.id, "lang.conforms")).toEqual(["x:ObjectiveC/NSObjectProtocol"]);
      const demo = r.graph.ofKind("type").find((t) => t.name === "Demo")!;
      // both declarations name a superclass (one per platform; the functional rule weighs them), neither a conformance
      expect(r.graph.outEdges(demo.id).filter((e) => e.type === "lang.conforms")).toEqual([]);
      expect(r.graph.outEdges(demo.id).filter((e) => e.type === "lang.inherits").map((e) => e.target).sort()).toEqual(["x:UIKit/UIViewController", "x:ext/NSViewController"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 300_000);
});
