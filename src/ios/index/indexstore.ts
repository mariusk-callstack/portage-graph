// Compiler index (index store) reading and role decoding. The index is the type-checked view: resolved references,
// supertypes, calls. A file with no occurrences was not compiled by the indexed scheme: the index says nothing about it
// (it never denies there).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ensureTool, runTool } from "../tools.js";

export interface IRel { usr: string; name: string; kind: string; roles: number }
export interface IOcc { usr: string; name: string; kind: string; roles: number; line: number; col: number; module: string; system: boolean; rels: IRel[] }
export interface IFile { file: string; occurrences: IOcc[] }

// IndexStoreDB SymbolRole raw values
export const ROLE = {
  declaration: 1, definition: 2, reference: 4, read: 8, write: 16, call: 32, dynamic: 64, addressOf: 128, implicit: 256,
  childOf: 512, baseOf: 1024, overrideOf: 2048, receivedBy: 4096, calledBy: 8192, extendedBy: 16384, accessorOf: 32768, containedBy: 65536, ibTypeOf: 131072,
} as const;
export const has = (roles: number, r: number) => (roles & r) !== 0;

/** The property accesses one occurrence makes: a compound assignment (`x += 1`) both reads and writes. */
export const accessTypes = (roles: number): ("lang.reads" | "lang.writes")[] =>
  has(roles, ROLE.write) ? (has(roles, ROLE.read) ? ["lang.reads", "lang.writes"] : ["lang.writes"]) : ["lang.reads"];

export const TYPE_SYMBOL_KINDS = new Set(["class", "struct", "enum", "protocol", "typealias", "extension"]);

/** Module of a Swift USR (`s:7SwiftUI4ViewP` → SwiftUI); undefined for Clang USRs. */
/**
 * A Swift USR without its module (`s:8podcasts13OptionsPickerC` → `s:13OptionsPickerC`). A file compiled into two
 * targets (an app and its App Clip) gives each declaration one USR per module, and the index returns one unit's
 * occurrences per file: the same declaration can be referenced under either spelling.
 */
export function usrWithoutModule(usr: string): string | undefined {
  const c = /^c:@M@[^@]+@/.exec(usr); // an @objc declaration: c:@M@<module>@objc(cs)Name
  if (c) return "c:@" + usr.slice(c[0].length);
  const m = /^(s:(?:e:s:)?)(\d+)/.exec(usr);
  if (!m) return undefined;
  const len = Number(m[2]);
  return m[1] + usr.slice(m[0].length + len);
}

/**
 * The form of a USR a node keeps as its secondary key: without its module where the USR starts with one (Swift `s:`,
 * `@objc` `c:@M@…`), as the cross-target join above uses it, so a declaration compiled into two targets, or moved to
 * another target, keeps one key; other USRs (Objective-C `c:objc(cs)…`, C, members of extensions of SDK types) as
 * they are. The readable id carries the module, so (module, key) stays unique where the key alone may not be.
 */
export const usrKey = (usr: string): string => usrWithoutModule(usr) ?? usr;

export function usrModule(usr: string): string | undefined {
  const c = /^c:@M@([^@]+)@/.exec(usr);
  if (c) return c[1];
  const m = /^s:(?:e:s:)?(\d+)/.exec(usr);
  if (!m) return undefined;
  const len = Number(m[1]);
  const start = m.index + m[0].length;
  return usr.slice(start, start + len);
}

/** Find an index DataStore: explicit path, a DerivedData folder, or a build folder containing Index.noindex/DataStore. */
export function findDataStore(p: string): string | undefined {
  const cands = [p, join(p, "DataStore"), join(p, "Index.noindex", "DataStore"), join(p, "Index", "DataStore")];
  for (const c of cands) if (existsSync(join(c, "v5")) || existsSync(join(c, "records"))) return c;
  // DerivedData/<Project-hash>/Index.noindex/DataStore
  try {
    for (const e of readdirSync(p)) {
      const d = join(p, e, "Index.noindex", "DataStore");
      if (existsSync(d) && statSync(d).isDirectory()) return d;
    }
  } catch { /* not a dir */ }
  return undefined;
}

export async function readIndex(store: string, root: string, absFiles: string[], log: (m: string) => void = () => {}): Promise<Map<string, IOcc[]>> {
  const bin = ensureTool("indexstore-extract", log);
  const out = new Map<string, IOcc[]>();
  // JSON.parse makes a new string for every USR, name, kind and module: the same few hundred thousand strings arrive
  // millions of times (Kickstarter: 610k occurrences and their relations). One copy each keeps the index ~half the size.
  const pool = new Map<string, string>();
  const one = (s: string) => { const hit = pool.get(s); if (hit !== undefined) return hit; pool.set(s, s); return s; };
  await runTool<IFile>(bin, [store, root], absFiles, (f) => {
    if (!f.occurrences.length) return;
    for (const o of f.occurrences) {
      o.usr = one(o.usr); o.name = one(o.name); o.kind = one(o.kind); o.module = one(o.module);
      for (const r of o.rels) { r.usr = one(r.usr); r.name = one(r.name); r.kind = one(r.kind); }
    }
    out.set(f.file, f.occurrences);
  });
  return out;
}

/** The files (relative to the root) the store has occurrences for: what an index covers, without reading it. */
export async function coveredFiles(store: string, root: string, files: string[], log: (m: string) => void = () => {}): Promise<Set<string>> {
  const bin = ensureTool("indexstore-extract", log);
  const out = new Set<string>();
  await runTool<{ file: string; count: number }>(bin, [store, root, "--count"], files.map((f) => `${root}/${f}`), (f) => { if (f.count) out.add(f.file); });
  return out;
}
