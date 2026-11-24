// Swift helpers: built once per source hash into ~/.portage-graph/tools, then run with file lists on stdin (no
// argument-length limit: Telegram has 7,000+ files). Output is NDJSON, one line per file, streamed.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** Path of the built helper; builds it when missing (1–3 minutes, once). */
export function ensureTool(tool: Tool, log: (m: string) => void = () => {}): string {
  const pkg = join(SWIFT_DIR, tool);
  const src = join(pkg, "Sources", tool, "main.swift");
  const hash = createHash("sha256").update(readFileSync(join(pkg, "Package.swift"))).update(readFileSync(src)).digest("hex").slice(0, 12);
  // one scratch folder per tool (incremental rebuilds), a stamp with the source hash decides when to rebuild
  const scratch = join(toolsHome(), "tools", tool);
  const bin = join(scratch, "release", tool);
  const stamp = join(scratch, ".portage-source-hash");
  if (existsSync(bin) && existsSync(stamp) && readFileSync(stamp, "utf8") === hash) return bin;
  mkdirSync(scratch, { recursive: true });
  log(`building ${tool} (first time 1–3 min)…`);
  execFileSync("swift", ["build", "-c", "release", "--package-path", pkg, "--scratch-path", scratch], { stdio: ["ignore", "ignore", "inherit"] });
  if (!existsSync(bin)) throw new Error(`${tool} did not build`);
  writeFileSync(stamp, hash);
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
