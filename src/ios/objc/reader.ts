// Objective-C declarations, read lexically from .h / .m / .mm (no preprocessor, no compiler): enough to place
// Objective-C classes in the type hierarchy so their Swift subclasses and their own framework labels are right.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface ObjcDecl { kind: "class" | "category" | "protocol"; name: string; superclass?: string; protocols: string[]; category?: string; file: string; line: number }

const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");

export function readObjc(root: string, file: string): ObjcDecl[] {
  let src: string;
  try { src = strip(readFileSync(join(root, file), "utf8")); } catch { return []; }
  const out: ObjcDecl[] = [];
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  const protos = (s: string | undefined) => (s ? s.split(",").map((x) => x.trim().replace(/\s.*$/, "")).filter((x) => /^[A-Za-z_]\w*$/.test(x)) : []);
  // @interface Name<Generics> : Super <P, Q>   |   @interface Name (Category) <P>
  const iface = /@interface\s+([A-Za-z_]\w*)\s*(?:<[^>{]*>)?\s*(?:\(\s*([A-Za-z_]\w*)?\s*\))?\s*(?::\s*([A-Za-z_]\w*)\s*(?:<([^>]*)>)?)?\s*(?:<([^>]*)>)?/g;
  for (let m; (m = iface.exec(src)); ) {
    const [, name, cat, sup, supGenericsOrProtos, ps] = m;
    const isCategory = m[0].includes("(");
    // `@interface X : NSObject <A, B>` — the <...> right after the superclass is the protocol list (generic superclasses are rare in ObjC app code)
    const list = protos(ps ?? supGenericsOrProtos);
    if (isCategory) out.push({ kind: "category", name: name!, protocols: list, category: cat ?? "", file, line: lineAt(m.index) });
    else out.push({ kind: "class", name: name!, ...(sup ? { superclass: sup } : {}), protocols: list, file, line: lineAt(m.index) });
  }
  const proto = /@protocol\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?\s*(?!;)/g;
  for (let m; (m = proto.exec(src)); ) {
    const rest = src.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (rest.startsWith(";") || /^\s*,/.test(src.slice(m.index + m[0].length - 1, m.index + m[0].length + 1))) continue; // forward declaration
    if (/@protocol\s+\w+\s*;/.test(src.slice(m.index, m.index + m[0].length + 2))) continue;
    out.push({ kind: "protocol", name: m[1]!, protocols: protos(m[2]), file, line: lineAt(m.index) });
  }
  return out;
}
