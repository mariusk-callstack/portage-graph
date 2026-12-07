// Which pinned package a third-party module comes from: SwiftPM (Package.resolved) and CocoaPods (Podfile.lock) pins.
// First by the project's own record of where a linked product comes from (an Xcode XCSwiftPackageProductDependency's
// package reference URL, a manifest's `.product(name:package:)`): FirebaseAuth → firebase-ios-sdk. Else by name: a
// package's identity is rarely its module's name (`grdb.swift` ships GRDB, `swift-composable-architecture` ships
// ComposableArchitecture), so names are compared without case, punctuation and the usual `swift` prefix / suffix. A
// module neither settles gets nothing: no guess.
import type { ProjectFacts } from "./project.js";

type Pins = Pick<ProjectFacts, "resolvedPins" | "podPins"> & Partial<Pick<ProjectFacts, "productPackages">>;
const urlKey = (u: string) => u.toLowerCase().replace(/^(https?:\/\/|git@)/, "").replace(":", "/").replace(/\.git$/, "").replace(/\/$/, "");

export interface PackagePin { manager: "swiftpm" | "cocoapods"; name: string; version?: string; revision?: string; location?: string; purl?: string; lockfile: string }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** The names a SwiftPM package may go by: its identity, its repository's name, each without a `swift` prefix / suffix. */
function names(identity: string, location?: string): Set<string> {
  const repo = location?.replace(/\.git$/, "").split("/").pop();
  const out = new Set<string>();
  for (const x of [identity, repo]) {
    if (!x) continue;
    const l = x.toLowerCase();
    for (const v of [l, l.replace(/^swift[-_.]?/, ""), l.replace(/[-_.]?swift$/, ""), l.replace(/^swift[-_.]?/, "").replace(/[-_.]?swift$/, "")]) if (norm(v)) out.add(norm(v));
  }
  return out;
}
/** purl (package URL) for a SwiftPM pin hosted at a URL: pkg:swift/<host>/<owner>/<repo>@<version>. */
function swiftPurl(location: string | undefined, version: string | undefined): string | undefined {
  const m = location ? /^(?:https?:\/\/|git@)([^/:]+)[/:](.+?)(?:\.git)?\/?$/.exec(location) : null;
  return m && version ? `pkg:swift/${m[1]}/${m[2]}@${version}` : undefined;
}

/** Pins indexed by normalised module name (a product a project links resolves to its package's pins). */
export function packagePins(project: Pins): Map<string, PackagePin[]> {
  const out = new Map<string, PackagePin[]>();
  const byUrl = new Map<string, PackagePin[]>(), byName = new Map<string, PackagePin[]>();
  const put = (k: string, p: PackagePin) => { const xs = out.get(k) ?? out.set(k, []).get(k)!; if (!xs.some((x) => x.manager === p.manager && x.name === p.name && x.version === p.version)) xs.push(p); };
  for (const p of project.resolvedPins) {
    const pin: PackagePin = { manager: "swiftpm", name: p.identity, ...(p.version ? { version: p.version } : {}), ...(p.revision ? { revision: p.revision } : {}), ...(p.location ? { location: p.location } : {}), ...(swiftPurl(p.location, p.version) ? { purl: swiftPurl(p.location, p.version)! } : {}), lockfile: p.file };
    for (const n of names(p.identity, p.location)) { put(n, pin); (byName.get(n) ?? byName.set(n, []).get(n)!).push(pin); }
    if (p.location) (byUrl.get(urlKey(p.location)) ?? byUrl.set(urlKey(p.location), []).get(urlKey(p.location))!).push(pin);
  }
  for (const p of project.podPins) put(norm(p.name), { manager: "cocoapods", name: p.name, version: p.version, purl: `pkg:cocoapods/${p.name}@${p.version}`, lockfile: p.file });
  // the project's record wins over a name match: the product's package, by URL or by the manifest's package name
  const linked = new Map<string, PackagePin[]>();
  for (const pp of project.productPackages ?? []) {
    const hit = pp.url ? byUrl.get(urlKey(pp.url)) : pp.package ? byName.get(norm(pp.package)) ?? [...names(pp.package)].flatMap((n) => byName.get(n) ?? []) : undefined;
    if (hit?.length) for (const pin of hit) { const k = norm(pp.product); const xs = linked.get(k) ?? linked.set(k, []).get(k)!; if (!xs.includes(pin)) xs.push(pin); }
  }
  for (const [k, xs] of linked) out.set(k, xs);
  return out;
}

/** The node attributes for a module's pin(s): one version, or every version the lockfiles disagree on. */
export function pinAttrs(module: string, pins: Map<string, PackagePin[]>): { attrs: Record<string, unknown>; lockfile: string } | undefined {
  const ps = pins.get(norm(module));
  if (!ps?.length) return undefined;
  const p = ps[0]!;
  const versions = [...new Set(ps.map((x) => x.version).filter(Boolean))].sort();
  return {
    lockfile: p.lockfile,
    attrs: {
      "build.package": p.name, "build.package-manager": p.manager,
      ...(versions.length === 1 ? { "build.version": versions[0] } : versions.length > 1 ? { "build.versions": versions } : {}),
      ...(versions.length <= 1 && p.revision && !p.version ? { "build.revision": p.revision } : {}),
      ...(p.location ? { "build.source": p.location } : {}),
      ...(versions.length === 1 && p.purl ? { "build.purl": p.purl } : {}),
    },
  };
}
