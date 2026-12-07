// The iOS platform pack: Xcode projects and Swift packages, Swift and Objective-C, SwiftUI, UIKit and the frameworks
// around them. Frameworks of one toolchain (SwiftUI and UIKit) live in one pack; a layer that builds on another
// platform's graph (Expo on React Native) would be its own pack that extends that one.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { OccurrenceIndex } from "../classifiers/occurrence.js";
import type { PlatformPack } from "../platform/pack.js";
import { IOS_CALIBRATION, IOS_CROSS_CHECKS } from "./calibration.js";
import { IOS_CLASSIFIERS } from "./classifiers/index.js";
import { CACHE_VERSION, emptyCache, extractIos, type ExtractCache, type IosFacts, type IosOptions } from "./extract.js";
import { prepareIndex, type PrepareOptions } from "./prepare.js";
import { iosUnifyHooks } from "./unify-hooks.js";

// iOS build options (`build(root, { indexStore })`, CLI --index), added to the shared BuildOptions from here so that
// shared code never imports them.
type IosBuildOptions = Pick<IosOptions, "indexStore" | "useRecordedIndex" | "exclude">;
declare module "../platform/pack.js" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface PackOptions extends IosBuildOptions {}
}

const SKIP = new Set(["node_modules", ".build", "Pods", "Carthage", "DerivedData", ".git", ".portage", "build"]);

/** Xcode projects / workspaces / Swift packages near the root, else Swift sources (an RN app keeps them under ios/). */
function detect(root: string) {
  const found: string[] = [];
  let swift = 0;
  const walk = (dir: string, depth: number) => {
    let entries: string[];
    try { entries = readdirSync(join(root, dir)); } catch { return; }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e}` : e;
      if (e.endsWith(".xcodeproj") || e.endsWith(".xcworkspace")) { if (depth <= 2 && !e.endsWith("project.xcworkspace")) found.push(rel); continue; }
      if (e === "Package.swift" && depth <= 2) found.push(rel);
      if (e.endsWith(".swift")) swift++;
      if (depth < 4 && !SKIP.has(e) && !e.startsWith(".") && !e.includes(".")) walk(rel, depth + 1);
    }
  };
  walk("", 0);
  if (!found.length && !swift) return undefined;
  const rank = (f: string) => (f.endsWith(".xcworkspace") ? 0 : f.endsWith(".xcodeproj") ? 1 : 2) * 10 + f.split("/").length;
  found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { pack: "ios" as const, evidence: [...found.slice(0, 5), ...(found.length > 5 ? [`+${found.length - 5} more projects`] : []), ...(swift ? [`${swift}+ Swift files near the root`] : [])] };
}

export const iosPack: PlatformPack<IosFacts, ExtractCache> = {
  id: "ios",
  name: "iOS (Swift, Objective-C, SwiftUI, UIKit)",
  languages: ["swift", "objc"],
  structure: ["swift", "objc"],
  watches: /\.(swift|m|mm|h|storyboard|xib|plist|pbxproj|xcassets|json|strings|stringsdict|xcstrings|xcdatamodel|contents|entitlements|xcconfig)$|Package\.swift$/,
  agentVocabulary: { examples: ["swift:Method", "swiftui:View", "uikit:LifecycleMethod", "ios:Service"], namespaces: ["swift", "objc", "swiftui", "uikit", "combine", "ios"], dynamic: ["swift.dynamic-reference"], unresolved: ["swift.unresolved"] },
  calibration: IOS_CALIBRATION,
  crossChecks: IOS_CROSS_CHECKS,
  detect,
  async extract(root, { nodes, cache, log, options }) {
    const o = options as IosBuildOptions;
    const { facts } = await extractIos(root, { ...(o.indexStore ? { indexStore: o.indexStore } : {}), ...(o.useRecordedIndex === false ? { useRecordedIndex: false } : {}), ...(o.exclude ? { exclude: o.exclude } : {}), log, nodes, ...(cache ? { cache } : {}) });
    return facts;
  },
  classifiers: IOS_CLASSIFIERS,
  occurrence(facts) { const idx = new OccurrenceIndex(facts.files.values()); return (file, line, col) => idx.at(file, line, col); },
  completeness(facts) {
    // the compiler index saw the file (Swift units, or Objective-C units read from the same store)
    const indexed = (file: string) => (/\.swift$/.test(file) ? facts.sym.indexedFiles.has(file) : /\.(m|mm|h)$/.test(file) ? !!facts.index?.objcByFile.has(file) || (/\.h$/.test(file) && !!facts.index) : undefined);
    let ifLines: Set<string> | undefined;
    const inIf = (file: string, line: number) => {
      if (!ifLines) { ifLines = new Set(); for (const [f, sf] of facts.files) for (const r of sf.refs) if (r.pp) ifLines.add(`${f}:${r.l}`); }
      return ifLines.has(`${file}:${line}`);
    };
    return {
      "indexed-file": (file) => indexed(file),
      "parsed-file": (file) => (/\.swift$/.test(file) ? !!facts.files.get(file) && !facts.files.get(file)!.failed : undefined),
      // a site inside an #if clause proves nothing about absence: the indexed configuration may have compiled it out
      "outside-inactive-if": (file, line) => (line === undefined || !/\.swift$/.test(file) ? undefined : !inIf(file, line)),
    };
  },
  unify: iosUnifyHooks,
  important: ["ios.arch.screen"],
  stats: (facts) => ({ projectKind: facts.kind.primary,
    // what the build could not read: Swift files with syntax errors, and project / manifest problems
    ...(() => { const bad = [...facts.files].filter(([, f]) => f.errors).map(([p]) => p).sort(); return bad.length ? { parseErrors: { files: bad.length, first: bad.slice(0, 10) } } : {}; })(),
    ...(facts.project.issues.length ? { projectIssues: facts.project.issues.slice(0, 20) } : {}), index: facts.index ? { source: facts.index.source, files: facts.index.files, occurrences: facts.index.occurrences, staleFiles: facts.index.staleFiles.length, mangledNamesDemangled: facts.index.demangled.size } : null, extractTimingsMs: facts.timings }),
  status: (facts) => ({ index: facts.index ? { files: facts.index.files, staleFiles: facts.index.staleFiles.length } : "none (syntax only)" }),
  async prepare(root, options) {
    const r = await prepareIndex(root, options as PrepareOptions);
    const rec = r.record;
    return {
      ok: rec.status === "ok", partial: !!rec.store, result: r,
      lines: [
        `${rec.status === "ok" ? "index built" : "build failed"}: ${rec.scheme} (${rec.container}, ${rec.action}), ${rec.durationSeconds} s`,
        rec.store ? `store: ${rec.store}${rec.status === "ok" ? "" : " (partial: files the build compiled before failing)"}` : "no index store",
        ...rec.errors.map((e) => `  ${e}`), ...rec.notes.map((n) => `note: ${n}`),
        ...(rec.projectChanged.length ? [`warning: the build changed ${rec.projectChanged.length} file(s) in the project: ${rec.projectChanged.slice(0, 3).join(", ")}`] : []),
        `record: ${r.recordPath}`, `log: ${r.log}`,
      ],
    };
  },
  cache: { version: CACHE_VERSION, empty: emptyCache },
};
