// Objective-C delegate wiring, read lexically from .m / .mm: `self.tableView.delegate = self;`,
// `[self.searchBar setDelegate:self];`. The object's class comes from the property, instance variable or local that
// names it (`@property (weak) IBOutlet UITableView *tableView;`).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface ObjcDelegateSite { owner: string; file: string; line: number; property: string; object: string; objectType?: string }

const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
const WIRE = "delegate|dataSource|\\w+Delegate|\\w+DataSource";

export function readObjcDelegates(root: string, file: string): ObjcDelegateSite[] {
  if (!/\.(m|mm)$/.test(file)) return [];
  let src: string;
  try { src = strip(readFileSync(join(root, file), "utf8")); } catch { return []; }
  // declarations visible to the implementation: this file and its header
  let header = "";
  try { header = strip(readFileSync(join(root, file.replace(/\.mm?$/, ".h")), "utf8")); } catch { /* none */ }
  void dirname;
  const decls = header + "\n" + src;
  const typeOf = (name: string, before: string): string | undefined => {
    const n = name.replace(/^_/, "");
    const prop = new RegExp(`@property\\s*(?:\\([^)]*\\))?\\s*(?:IBOutlet\\s+)?(?:__\\w+\\s+)?([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*(?:const\\s+)?_?${n}\\s*;`).exec(decls)?.[1];
    if (prop) return prop;
    const local = [...before.matchAll(new RegExp(`\\b([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*_?${n}\\s*[=;]`, "g"))].at(-1)?.[1];
    if (local) return local;
    // an instance variable declared in the header's `@interface X : Y { UITextField *_name; }` block
    return new RegExp(`\\b([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*${name.startsWith("_") ? name : `_?${n}`}\\s*;`).exec(header)?.[1];
  };
  const impls = [...src.matchAll(/@implementation\s+([A-Za-z_]\w*)/g)].map((m) => ({ name: m[1]!, start: m.index! }));
  const ends = [...src.matchAll(/@end\b/g)].map((m) => m.index!);
  const ownerAt = (at: number) => impls.filter((x) => x.start < at && !ends.some((e) => e > x.start && e < at)).at(-1)?.name;
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  const out: ObjcDelegateSite[] = [];
  const push = (at: number, object: string, property: string) => {
    const owner = ownerAt(at);
    if (!owner) return;
    const last = object.replace(/^self\./, "").split(".").pop()!;
    const t = object === "self" ? owner : typeOf(last, src.slice(0, at));
    out.push({ owner, file, line: lineAt(at), property, object, ...(t ? { objectType: t } : {}) });
  };
  for (const m of src.matchAll(new RegExp(`(?<![\\w.])((?:self\\.)?_?\\w+(?:\\.\\w+)*)\\.(${WIRE})\\s*=\\s*self\\s*;`, "g"))) push(m.index!, m[1]!, m[2]!);
  for (const m of src.matchAll(/\[\s*((?:self\.)?_?\w+(?:\.\w+)*)\s+set(Delegate|DataSource)\s*:\s*self\s*\]/g)) push(m.index!, m[1]!, m[2] === "Delegate" ? "delegate" : "dataSource");
  return out;
}
