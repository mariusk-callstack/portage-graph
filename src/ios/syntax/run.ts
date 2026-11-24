import { join } from "node:path";
import { ensureTool, runTool } from "../tools.js";
import type { SFile } from "./types.js";

export async function parseSwift(root: string, files: string[], log: (m: string) => void = () => {}): Promise<Map<string, SFile>> {
  const bin = ensureTool("swiftsyntax-extract", log);
  const out = new Map<string, SFile>();
  const { stderr } = await runTool<SFile>(bin, [root], files.map((f) => join(root, f)), (f) => out.set(f.file, f));
  log(stderr.trim());
  return out;
}
