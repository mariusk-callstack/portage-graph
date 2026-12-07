// PG-020: whose delegate a wiring site sets, from the compiler index. The fixtures have no index store, so the
// occurrences are synthetic, as indexstore-extract reports them for `x.delegate = self` (Swift) and
// `[x setDelegate:self]` (Objective-C).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { indexWiring } from "../src/ios/classifiers/wiring.js";
import { ROLE, type IOcc } from "../src/ios/index/indexstore.js";
import { readProject } from "../src/ios/project/project.js";
import { SymbolTable } from "../src/ios/symbols.js";

const occ = (line: number, col: number, kind: string, name: string, usr: string, roles: number, rels: IOcc["rels"] = []): IOcc => ({ usr, name, kind, roles, line, col, module: "", system: false, rels });

describe("delegate wiring from the index", () => {
  const root = mkdtempSync(join(tmpdir(), "pg-wire-"));
  mkdirSync(join(root, "Sources/Kit"), { recursive: true });
  writeFileSync(join(root, "Package.swift"), '// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Kit", targets: [.target(name: "Kit")])\n');
  const sym = new SymbolTable(readProject(root), new Map(), []);
  const ref = ROLE.reference | ROLE.write;
  it("takes the receiver the index records, else the class declaring the property; skips implicit occurrences", () => {
    const occs = [
      // Swift `locationManager.delegate = self`: the implicit setter carries the receiver, the property occurrence too
      occ(3, 9, "instanceMethod", "setter:delegate", "c:objc(cs)CLLocationManager(im)setDelegate:", ref | ROLE.implicit, [{ kind: "class", name: "Other", roles: ROLE.receivedBy, usr: "c:objc(cs)Other" }]),
      occ(3, 25, "instanceProperty", "delegate", "c:objc(cs)CLLocationManager(py)delegate", ref, [{ kind: "class", name: "CLLocationManager", roles: ROLE.receivedBy, usr: "c:objc(cs)CLLocationManager" }]),
      // Objective-C `[_label setLinkDelegate:self]`
      occ(5, 12, "instanceMethod", "setLinkDelegate:", "c:objc(cs)LinkLabel(im)setLinkDelegate:", ref | ROLE.call, [{ kind: "class", name: "LinkLabel", roles: ROLE.receivedBy, usr: "c:objc(cs)LinkLabel" }]),
      // `self.dataSource = self` with no receiver recorded: the declaring class
      occ(7, 14, "instanceProperty", "dataSource", "c:objc(cs)UICollectionView(py)dataSource", ref),
    ];
    expect(indexWiring(sym, occs, 3, "delegate", 0, new Map())?.receiver?.id).toMatch(/\/CLLocationManager$/);
    expect(indexWiring(sym, occs, 5, "linkDelegate", 0, new Map())?.receiver?.id).toMatch(/\/LinkLabel$/);
    const ds = indexWiring(sym, occs, 7, "dataSource", 0, new Map());
    expect(ds?.receiver).toBeUndefined();
    expect(ds?.declarer?.id).toMatch(/\/UICollectionView$/);
    expect(indexWiring(sym, occs, 7, "delegate", 0, new Map())).toBeUndefined();
  });
});
