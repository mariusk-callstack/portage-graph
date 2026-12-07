// Swift helpers: built once per source hash into ~/.portage-graph/tools, then run with file lists on stdin (no
// argument-length limit: Telegram has 7,000+ files). Output is NDJSON, one line per file, streamed.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
/** swift/ next to src/ (source checkout) or dist/ (built). */
const SWIFT_DIR = [resolve(HERE, "../../swift"), resolve(HERE, "../../../swift")].find((d) => existsSync(d)) ?? resolve(HERE, "../../swift");

export type Tool = "swiftsyntax-extract" | "indexstore-extract";

export function toolsHome(): string {
  return process.env.PORTAGE_GRAPH_HOME ?? join(homedir(), ".portage-graph");
}

let toolchain: string | undefined;
/** The Swift toolchain, as its `swift --version` first line: a helper built by another one is rebuilt (a new Xcode
 * can no longer load the old binary's libIndexStore / SwiftSyntax ABI, or silently reads a newer store format). */
export function toolchainVersion(): string {
  if (toolchain !== undefined) return toolchain;
  try { toolchain = (execFileSync("swift", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }).split("\n")[0] ?? "").trim(); }
  catch { throw new Error("Swift is not available: install Xcode (or a Swift toolchain) to read iOS projects"); }
  return toolchain;
}

/** Hash of a helper's sources: Package.swift, Package.resolved and every Swift file under Sources/. */
function sourceHash(pkg: string): string {
  const files: string[] = [];
  const visit = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) e.isDirectory() ? visit(join(d, e.name)) : e.name.endsWith(".swift") && files.push(join(d, e.name)); };
  if (existsSync(join(pkg, "Sources"))) visit(join(pkg, "Sources"));
  const h = createHash("sha256");
  for (const f of [join(pkg, "Package.swift"), join(pkg, "Package.resolved"), ...files]) if (existsSync(f)) h.update(f.slice(pkg.length)).update(readFileSync(f));
  return h.digest("hex").slice(0, 12);
}

/** A first build fetches swift-syntax / indexstore-db: generous, but a hung build (a stuck fetch) ends. */
export const BUILD_TIMEOUT_MS = Number(process.env.PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS) || 20 * 60_000;

/** Path of the built helper; builds it when missing, when its sources changed or when the Swift toolchain did (1–3
 * minutes, once). The stamp records both; a toolchain change starts from a clean scratch folder. */
export function ensureTool(tool: Tool, log: (m: string) => void = () => {}): string {
  const pkg = join(SWIFT_DIR, tool);
  const swift = toolchainVersion();
  const stampValue = `${sourceHash(pkg)} ${swift}`;
  // one scratch folder per tool (incremental rebuilds); the stamp decides when to rebuild
  const scratch = join(toolsHome(), "tools", tool);
  const bin = join(scratch, "release", tool);
  const stamp = join(scratch, ".portage-source-hash");
  const current = existsSync(stamp) ? readFileSync(stamp, "utf8") : undefined;
  if (existsSync(bin) && current === stampValue) return bin;
  // built by another toolchain: its module caches do not carry over (a stamp without one gets an incremental build)
  const builtWith = current?.includes(" ") ? current.slice(current.indexOf(" ") + 1) : undefined;
  if (builtWith !== undefined && builtWith !== swift) { log(`${tool}: Swift toolchain changed, rebuilding from scratch`); rmSync(scratch, { recursive: true, force: true }); }
  mkdirSync(scratch, { recursive: true });
  log(`building ${tool} (first time 1–3 min)…`);
  try {
    execFileSync("swift", ["build", "-c", "release", "--package-path", pkg, "--scratch-path", scratch], { stdio: ["ignore", "ignore", "pipe"], timeout: BUILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const err = e as { signal?: string; stderr?: Buffer };
    const why = err.signal === "SIGTERM" ? `timed out after ${Math.round(BUILD_TIMEOUT_MS / 60_000)} min (PORTAGE_GRAPH_TOOL_BUILD_TIMEOUT_MS)` : (err.stderr?.toString() ?? "").split("\n").filter((l) => /error:/.test(l)).slice(0, 3).join(" | ") || String(e);
    throw new Error(`building the ${tool} helper with ${swift} failed: ${why}`);
  }
  if (!existsSync(bin)) throw new Error(`${tool} did not build`);
  writeFileSync(stamp, stampValue);
  return bin;
}

/** Run a helper with files on stdin; call `onLine` for each parsed NDJSON line. */
export function runTool<T>(bin: string, args: string[], stdinLines: string[], onLine: (v: T) => void, env: Record<string, string> = {}): Promise<{ stderr: string }> {
  return new Promise((resolveP, reject) => {
    const p = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    let stderr = "";
    p.stderr.on("data", (d) => { stderr += d.toString(); });
    const rl = createInterface({ input: p.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => { if (line) onLine(JSON.parse(line) as T); });
    p.on("error", reject);
    p.on("close", (code) => { rl.close(); code === 0 ? resolveP({ stderr }) : reject(new Error(`${bin} exited ${code}: ${stderr.slice(-500)}`)); });
    p.stdin.end(stdinLines.join("\n") + "\n");
  });
}
