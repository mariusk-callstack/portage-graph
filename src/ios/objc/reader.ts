// Objective-C declarations, read lexically from .h / .m / .mm (no preprocessor, no compiler): enough to place
// Objective-C classes in the type hierarchy so their Swift subclasses and their own framework labels are right.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface ObjcDecl { kind: "class" | "category" | "protocol" | "enum" | "struct"; name: string; superclass?: string; protocols: string[]; category?: string; file: string; line: number }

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
  // C / Objective-C enums and structs: NS_ENUM / NS_OPTIONS, `typedef enum {…} Name;`, `enum Name {`, and the struct forms
  const seen = new Set(out.map((d) => d.name));
  const add = (kind: "enum" | "struct", name: string | undefined, at: number) => {
    if (!name || seen.has(name) || !/^[A-Za-z_]\w*$/.test(name)) return;
    seen.add(name);
    out.push({ kind, name, protocols: [], file, line: lineAt(at) });
  };
  for (const m of src.matchAll(/\bNS_(?:ENUM|OPTIONS|CLOSED_ENUM|ERROR_ENUM)\s*\(\s*[^,()]+,\s*([A-Za-z_]\w*)\s*\)/g)) add("enum", m[1], m.index!);
  for (const m of src.matchAll(/\btypedef\s+(enum|struct)\s*(?:[A-Za-z_]\w*)?\s*(?::\s*\w+\s*)?\{[^{}]*\}\s*([A-Za-z_]\w*)\s*;/g)) add(m[1] as "enum" | "struct", m[2], m.index!);
  for (const m of src.matchAll(/(?<!typedef\s+)\b(enum|struct)\s+([A-Za-z_]\w*)\s*(?::\s*\w+\s*)?\{/g)) add(m[1] as "enum" | "struct", m[2], m.index!);
  // C++ (and Objective-C++): `class X : public Base {`, `struct X final : Base {`, `enum class X : int {` — a C++ class is a struct here
  if (/\.(hh|hpp|hxx|cc|cpp|cxx|mm|h)$/.test(file)) {
    for (const m of src.matchAll(/(?<![@\w])(?<!typedef\s+)(class|struct)\s+(?:[A-Z_]+_EXPORT\s+)?([A-Za-z_]\w*)\s*(?:final\s*)?(?::(?!:)[^{;()]*)?\{/g)) add("struct", m[2], m.index!);
    for (const m of src.matchAll(/\benum\s+(?:class|struct)\s+([A-Za-z_]\w*)\s*(?::\s*[\w:]+\s*)?\{/g)) add("enum", m[1], m.index!);
  }
  return out;
}

/** C header directories of the SDK: `#import <sys/types.h>` names a header folder, not a module. */
const C_HEADER_DIRS = new Set(["sys", "netinet", "netinet6", "arpa", "mach", "mach-o", "objc", "net", "dispatch", "xpc", "malloc", "machine",
  "libxml", "libxml2", "uuid", "pthread", "secure", "i386", "arm", "arm64", "architecture", "bsm", "copyfile", "hfs", "kern", "libDER", "nfs", "protocols", "rpc", "rpcsvc", "servers", "simd", "unicode", "uuid", "_types", "ifaddrs", "corecrypto"]);

export interface ObjcImport { m: string; l: number }

/** Module imports of an Objective-C file: `@import X;`, and `#import <X/Header.h>` / `#include <X/…>` (framework style). Quoted imports are files, not modules. */
export function readObjcImports(root: string, file: string): ObjcImport[] {
  let src: string;
  try { src = strip(readFileSync(join(root, file), "utf8")); } catch { return []; }
  const out: ObjcImport[] = [];
  const seen = new Set<string>();
  const lines = src.split("\n");
  lines.forEach((line, i) => {
    const m = /^\s*@import\s+([A-Za-z_]\w*)/.exec(line) ?? /^\s*#\s*(?:import|include)\s*<([A-Za-z_][\w+-]*)\//.exec(line);
    if (!m || C_HEADER_DIRS.has(m[1]!) || seen.has(m[1]!)) return;
    seen.add(m[1]!);
    out.push({ m: m[1]!, l: i + 1 });
  });
  return out;
}
