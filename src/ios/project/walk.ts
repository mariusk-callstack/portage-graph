import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Never descended into: VCS, build output, dependencies, Portage's own workspace. */
export const SKIP = new Set([".git", ".build", "DerivedData", "node_modules", ".swiftpm", ".portage", "Pods", "Carthage"]);

const BUNDLES = /\.(xcassets|xcdatamodeld|xcmappingmodel|bundle|xcframework|framework|playground|docc)$/;

/** Files under `dir` matching `pred`, sorted. Symlinks are not followed (some SDK repos contain loops). */
export function walk(dir: string, pred: (p: string) => boolean, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP.has(e)) continue;
    const p = join(dir, e);
    const s = lstatSync(p);
    // resource bundles are one artifact: an asset catalog or a Core Data model is recorded as itself, not its contents
    if (s.isDirectory() && BUNDLES.test(e)) { if (pred(p)) out.push(p); }
    else if (s.isDirectory() && !e.endsWith(".xcodeproj") && !e.endsWith(".xcworkspace")) walk(p, pred, out);
    else if (s.isFile() && pred(p)) out.push(p);
  }
  return out;
}
