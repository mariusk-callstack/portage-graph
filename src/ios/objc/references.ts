// Objective-C references, read lexically from .m / .mm (no preprocessor, no compiler): the capitalised names each
// method of an @implementation (class or category) mentions, and `[X alloc]` / `[X new]` constructions. Names are
// matched to declarations by the classifier; this reader only finds where they are written.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface ObjcRefSite { owner: string; category: boolean; selector?: string; name: string; alloc: boolean; file: string; line: number; /** a C function call (`sqlite3_open(…)`) */ call?: boolean }

/** Comments and string literals blanked (newlines kept). */
function strip(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/@?"(?:[^"\\\n]|\\.)*"/g, (m) => '""' + " ".repeat(Math.max(0, m.length - 2)))
    .replace(/'(?:[^'\\\n]|\\.)*'/g, (m) => " ".repeat(m.length));
}

const KEYWORDS = new Set(["YES", "NO", "NULL", "Nil", "TRUE", "FALSE", "BOOL", "SEL", "IMP", "Class", "NSInteger", "NSUInteger", "CGFloat", "CGRect", "CGPoint", "CGSize", "NSTimeInterval", "NSRange", "UIEdgeInsets", "IBAction", "IBOutlet", "NS_ASSUME_NONNULL_BEGIN", "NS_ASSUME_NONNULL_END"]);

export function readObjcReferences(root: string, file: string): ObjcRefSite[] {
  if (!/\.(m|mm)$/.test(file)) return [];
  let src: string;
  try { src = strip(readFileSync(join(root, file), "utf8")); } catch { return []; }
  const out: ObjcRefSite[] = [];
  const lineStarts: number[] = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineAt = (i: number) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid]! <= i) lo = mid; else hi = mid - 1; } return lo + 1; };
  for (const im of src.matchAll(/@implementation\s+([A-Za-z_]\w*)\s*(\(\s*\w*\s*\))?/g)) {
    const start = im.index! + im[0].length;
    const endM = /@end\b/.exec(src.slice(start));
    const end = endM ? start + endM.index : src.length;
    const body = src.slice(start, end);
    const owner = im[1]!, category = !!im[2];
    // method headers: `- (Type *)name:(A *)a with:(B)b {`
    const methods: { at: number; sel: string }[] = [];
    for (const m of body.matchAll(/^[ \t]*[-+]\s*\([^)]*\)\s*([^{;]*?)\s*\{/gm)) {
      const head = m[1]!.replace(/\([^)]*\)/g, " ");
      const parts = [...head.matchAll(/(\w+)\s*:/g)].map((x) => x[1] + ":");
      const sel = parts.length ? parts.join("") : (/^\s*(\w+)/.exec(head)?.[1] ?? "");
      if (sel) methods.push({ at: m.index!, sel });
    }
    const selectorAt = (i: number) => methods.filter((m) => m.at <= i).at(-1)?.sel;
    for (const m of body.matchAll(/(?<![\w.@])([A-Z][A-Za-z0-9_]*)\b/g)) {
      const name = m[1]!;
      if (KEYWORDS.has(name) || /^[A-Z0-9_]+$/.test(name)) continue; // macros and constants are upper case
      const after = body.slice(m.index! + name.length, m.index! + name.length + 24);
      const before = body.slice(Math.max(0, m.index! - 2), m.index!);
      if (/^\s*:/.test(after) && !/^\s*::/.test(after)) continue; // a selector keyword `Foo:` (rare capitalised keyword)
      if (/^\s*\(/.test(after) && !/\[\s*$/.test(before)) continue; // a C function / macro call `Foo(…)`
      const alloc = /\[\s*$/.test(before) && /^\s+(alloc|new)\s*\]/.test(after);
      const at = start + m.index!;
      out.push({ owner, category, ...(selectorAt(m.index!) ? { selector: selectorAt(m.index!)! } : {}), name, alloc, file, line: lineAt(at) });
    }
    // C I/O functions: SQLite and the keychain
    for (const m of body.matchAll(/(?<![\w.])(sqlite3_\w+|SecItem(?:Add|CopyMatching|Update|Delete))\s*\(/g)) {
      out.push({ owner, category, ...(selectorAt(m.index!) ? { selector: selectorAt(m.index!)! } : {}), name: m[1]!, alloc: false, call: true, file, line: lineAt(start + m.index!) });
    }
  }
  return out;
}
