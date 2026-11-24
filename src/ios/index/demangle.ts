// Swift demangling: the compiler names macro expansions (and other synthesised symbols) with mangled names that
// compress repeated words (`storeCountries` in `CountriesDBRepositoryTests` is written `05storeC0`). One batched call
// to Xcode's demangler per build turns them into readable names. Failure (no Xcode) yields an empty map.
import { spawnSync } from "node:child_process";

export function demangle(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!names.length) return out;
  const r = spawnSync("xcrun", ["swift-demangle", "--compact"], { input: names.join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0 || !r.stdout) return out;
  const lines = r.stdout.split("\n");
  names.forEach((n, i) => { const d = lines[i]; if (d && d !== n) out.set(n, d); });
  return out;
}
