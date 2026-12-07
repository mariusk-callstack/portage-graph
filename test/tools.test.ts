// Swift helpers are rebuilt when their sources or the Swift toolchain change, a toolchain change from a clean scratch
// folder, and a hung build ends. A fake `swift` on PATH stands in for the toolchain.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dir: string;
const saved = { PATH: process.env.PATH, HOME: process.env.PORTAGE_GRAPH_HOME, T: process.env.PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS };
function fakeSwift(version: string, opts: { hang?: boolean } = {}) {
  // `swift --version` prints the version; `swift build ... --scratch-path S` writes S/release/<tool> and counts builds
  writeFileSync(join(dir, "bin/swift"), `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${version}"; echo "Target: arm64-apple-macosx"; exit 0; fi
${opts.hang ? "sleep 30" : ""}
while [ $# -gt 0 ]; do case "$1" in --scratch-path) S="$2"; shift;; --package-path) P="$2"; shift;; esac; shift; done
mkdir -p "$S/release"; echo bin > "$S/release/$(basename "$P")"; echo x >> "${dir}/builds"
`);
  chmodSync(join(dir, "bin/swift"), 0o755);
}
async function load() { vi.resetModules(); return import("../src/ios/tools.js"); }
const builds = () => (existsSync(join(dir, "builds")) ? readFileSync(join(dir, "builds"), "utf8").trim().split("\n").length : 0);

describe("helper builds", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pg-tools-"));
    mkdirSync(join(dir, "bin"));
    process.env.PATH = `${join(dir, "bin")}:${saved.PATH}`;
    process.env.PORTAGE_GRAPH_HOME = join(dir, "home");
  });
  afterEach(() => {
    process.env.PATH = saved.PATH;
    if (saved.HOME === undefined) delete process.env.PORTAGE_GRAPH_HOME; else process.env.PORTAGE_GRAPH_HOME = saved.HOME;
    if (saved.T === undefined) delete process.env.PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS; else process.env.PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS = saved.T;
    rmSync(dir, { recursive: true, force: true });
  });

  it("builds once per toolchain; a new toolchain rebuilds from a clean scratch folder", async () => {
    fakeSwift("Apple Swift version 6.4");
    let t = await load();
    t.ensureTool("indexstore-extract");
    t.ensureTool("indexstore-extract");
    expect(builds()).toBe(1);
    const scratch = join(dir, "home/tools/indexstore-extract");
    writeFileSync(join(scratch, "leftover"), "old module cache");
    fakeSwift("Apple Swift version 6.5");
    t = await load();
    t.ensureTool("indexstore-extract");
    expect(builds()).toBe(2);
    expect(existsSync(join(scratch, "leftover"))).toBe(false);
    expect(readFileSync(join(scratch, ".portage-source-hash"), "utf8")).toMatch(/ Apple Swift version 6\.5$/);
  });

  it("a stamp from before toolchains were recorded gets an incremental build, not a wipe", async () => {
    fakeSwift("Apple Swift version 6.4");
    const scratch = join(dir, "home/tools/indexstore-extract");
    mkdirSync(join(scratch, "release"), { recursive: true });
    writeFileSync(join(scratch, "release/indexstore-extract"), "bin");
    writeFileSync(join(scratch, ".portage-source-hash"), "21cd895aa305");
    writeFileSync(join(scratch, "kept"), "incremental state");
    (await load()).ensureTool("indexstore-extract");
    expect(builds()).toBe(1);
    expect(existsSync(join(scratch, "kept"))).toBe(true);
  });

  it("a hung build times out with a clear error", async () => {
    fakeSwift("Apple Swift version 6.4", { hang: true });
    process.env.PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS = "500";
    const t = await load();
    expect(() => t.ensureTool("swiftsyntax-extract")).toThrow(/timed out/);
  });
});
