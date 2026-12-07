// Objective-C navigation sites, read lexically from .m / .mm: `[nav pushViewController:x animated:YES]`,
// `[self presentViewController:x animated:YES completion:nil]`, `showViewController:sender:`, `showDetailViewController:sender:`.
// The shown controller is resolved within the method: an inline `[[X alloc] init…]` / `[X new]`, a cast, a local
// variable (its latest declaration and every assignment after it, so branches give alternatives), a typed parameter, an
// instance variable or property (what the class assigns to it, else its declared class), what a method of the class
// returns (`[self makeController…]`: its declared class, else its return statements), `[[[self class] alloc] init…]`
// (the implementing class), a convenience constructor named after its class (`[UIAlertController alertControllerWith…]`),
// or a storyboard identifier (`instantiateViewControllerWithIdentifier:@"id"`). A cast to UIViewController is looked
// through. A navigation controller built around a root (`initWithRootViewController:`) shows that root.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ObjcNavKind = "push" | "present" | "show-detail" | "segue" | "dismiss" | "pop" | "pop-to-root" | "root";
export interface ObjcNavTarget {
  type?: string; storyboardId?: string;
  how: "construction" | "cast" | "local" | "storyboard-id" | "metatype" | "parameter" | "returned" | "ivar";
  /** classes a `Class` variable can hold (how = metatype) */ pool?: string[];
  /** alternatives: a local assigned in branches, a method with several returns (how = local / returned / ivar) */ types?: string[];
  /** the local holds a new instance of the implementing class (a recursive drill-down) */ built?: boolean;
}
export interface ObjcNavSite { owner: string; file: string; line: number; kind: ObjcNavKind; selector: string; arg: string; target?: ObjcNavTarget; /** performSegueWithIdentifier:@"id" */ segueId?: string; /** in a category (`@implementation X (Extras)`) */ category?: boolean; /** root of a window the method raises above the normal level (toast, HUD) */ overlay?: boolean; /** dismiss / pop on a controller other than self: its name, declared class and the container named after it */ receiver?: { name: string; type: string; container?: string } }

const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
const SEND = /\b(pushViewController|presentViewController|presentModalViewController|showViewController|showDetailViewController|performSegueWithIdentifier|dismissViewControllerAnimated|dismissModalViewControllerAnimated|popViewControllerAnimated|popToRootViewControllerAnimated)\s*:\s*/g;
const KIND: Record<string, ObjcNavKind> = { pushViewController: "push", showViewController: "push", presentViewController: "present", presentModalViewController: "present", showDetailViewController: "show-detail", performSegueWithIdentifier: "segue", dismissViewControllerAnimated: "dismiss", dismissModalViewControllerAnimated: "dismiss", popViewControllerAnimated: "pop", popToRootViewControllerAnimated: "pop-to-root" };

/** The expression starting at `i`: a balanced [message], a cast followed by an expression, or a dotted identifier. */
function expressionAt(s: string, i: number): string {
  while (s[i] === " " || s[i] === "\n" || s[i] === "\t") i++;
  if (s[i] === "(") { // cast
    const close = s.indexOf(")", i);
    if (close > i) return s.slice(i, close + 1) + expressionAt(s, close + 1);
  }
  if (s[i] === "[") {
    let depth = 0, j = i;
    for (; j < s.length; j++) {
      if (s[j] === "[") depth++;
      else if (s[j] === "]" && --depth === 0) break;
    }
    return s.slice(i, j + 1);
  }
  return /^[A-Za-z_][\w.]*(?:->\w+)?/.exec(s.slice(i))?.[0] ?? "";
}

const GENERIC = /^(UIViewController|id|NSObject|instancetype|void|BOOL)$/;
const NOT_VALUE = /^(nil|NULL|Nil|YES|NO|self|super)$/;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const METHOD_HEAD = /^[ \t]*[-+]\s*\(/gm;

/** Several resolutions of one value (a local assigned in branches, a method with several returns): one target, or alternatives. */
function merge(rs: ObjcNavTarget[], how: ObjcNavTarget["how"], owner: string): ObjcNavTarget | undefined {
  if (!rs.length) return undefined;
  if (rs.length === 1) {
    const r = rs[0]!;
    if (r.storyboardId || r.how === "metatype" || r.types) return r;
    return { ...r, how: r.how === "construction" ? how : r.how, ...(r.how === "construction" && r.type === owner ? { built: true } : {}) };
  }
  const types = [...new Set(rs.flatMap((r) => r.types ?? (r.type ? [r.type] : [])))];
  if (types.length === 1) return merge([rs.find((r) => r.type === types[0]) ?? { type: types[0]!, how }], how, owner);
  return types.length && types.length <= 8 ? { how, types } : undefined;
}

/** The method of the implementing class named by a selector's first part: its declared return type, else what its return statements give. */
function methodReturns(file: string, sel: string, depth: number, owner: string): ObjcNavTarget | undefined {
  const head = new RegExp(`^[ \\t]*-\\s*\\(([^)]*)\\)\\s*${esc(sel)}\\b(?!\\s*\\()`, "m").exec(file);
  if (!head) return undefined;
  const rt = /^\s*([A-Z]\w*)\s*\*?\s*$/.exec(head[1]!)?.[1];
  if (rt && !GENERIC.test(rt)) return { type: rt, how: "returned" };
  const start = head.index + head[0].length;
  METHOD_HEAD.lastIndex = start;
  const next = METHOD_HEAD.exec(file)?.index ?? file.length;
  const end = Math.min(next, file.indexOf("@end", start) >= 0 ? file.indexOf("@end", start) : file.length);
  const body = file.slice(head.index, end);
  const found: ObjcNavTarget[] = [];
  for (const m of body.matchAll(/\breturn\s+/g)) {
    const r = resolve(expressionAt(body, m.index! + m[0].length), body.slice(0, m.index), depth + 1, file, owner);
    if (r) found.push(r);
  }
  return merge(found, "returned", owner);
}

/** What an expression constructs, casts to or instantiates; locals are followed through `body` (the method text before the site). */
function resolve(expr: string, body: string, depth = 0, file = "", owner = ""): ObjcNavTarget | undefined {
  if (depth > 4 || !expr) return undefined;
  const e = expr.trim();
  // `[[cls alloc] init]` with `Class cls = def[@"class"]`: the classes stored under that key in the file
  const meta = /^\[\s*\[\s*([a-z_]\w*)\s+alloc\s*\]/.exec(e);
  if (meta) {
    const key = new RegExp(`\\bClass\\s+${meta[1]}\\s*=\\s*[\\w.]+\\s*\\[\\s*@"([^"]+)"\\s*\\]`).exec(body)?.[1];
    if (key) {
      const pool = new Set<string>();
      for (const m of file.matchAll(new RegExp(`@"${esc(key)}"\\s*:\\s*(?:\\[\\s*([A-Z]\\w*)\\s+class\\s*\\]|([A-Z]\\w*)\\.class\\b)`, "g"))) pool.add((m[1] ?? m[2])!);
      if (pool.size && pool.size <= 40) return { how: "metatype", pool: [...pool] };
    }
  }
  const cast = /^\(\s*([A-Z]\w*)\s*\*\s*\)/.exec(e);
  if (cast) {
    // a cast to the generic base (`(UIViewController *)[self makeController]`) says nothing: look at what is cast
    if (GENERIC.test(cast[1]!)) { const r = resolve(e.slice(cast[0].length), body, depth + 1, file, owner); if (r) return r; }
    return { type: cast[1]!, how: "cast" };
  }
  const sb = /instantiateViewControllerWithIdentifier\s*:\s*@"([^"]+)"/.exec(e);
  if (sb) return { storyboardId: sb[1]!, how: "storyboard-id" };
  // `[[[self class] alloc] init…]`: a new instance of the implementing class
  if (owner && /^\[\s*\[\s*(?:\[\s*self\s+class\s*\]|self\.class)\s+alloc\s*\]/.test(e)) return { type: owner, how: "construction" };
  const ctor = /^\[\s*\[\s*([A-Z]\w*)\s+alloc\s*\]/.exec(e) ?? /^\[\s*([A-Z]\w*)\s+(?:new|alloc)\s*\]/.exec(e);
  if (ctor) {
    const root = /initWithRootViewController\s*:\s*/.exec(e);
    // a container built around a root (UINavigationController or a project subclass): it shows that root (as in Swift)
    if (root) {
      const inner = resolve(expressionAt(e, root.index + root[0].length), body, depth + 1, file, owner);
      if (inner) return inner;
    }
    return { type: ctor[1]!, how: "construction" };
  }
  // a class's convenience constructor named after it: `[UIAlertController alertControllerWithTitle:…]`
  const fac = /^\[\s*([A-Z]\w*)\s+([a-z]\w*)/.exec(e);
  if (fac) {
    const noun = fac[2]!.replace(/(With|For|From|Named|Using|Of)[A-Z].*$/, "");
    if (noun.length >= 4 && /Controller$/.test(noun) && fac[1]!.toLowerCase().endsWith(noun.toLowerCase())) return { type: fac[1]!, how: "construction" };
  }
  // `[self makeDetailController:…]`: what that method of the implementing class returns
  const own = /^\[\s*self\s+([A-Za-z_]\w*)\s*[:\]]/.exec(e);
  if (own && file) return methodReturns(file, own[1]!, depth, owner);
  const ident = /^[A-Za-z_]\w*$/.exec(e)?.[0];
  if (ident && !NOT_VALUE.test(ident)) {
    // the latest declaration of the local before the site, and every assignment after it
    const assigns = [...body.matchAll(new RegExp(`(?:\\b([A-Z]\\w*)\\s*\\*\\s*)?(?<![.>])\\b${esc(ident)}\\s*=(?!=)\\s*`, "g"))];
    const decl = [...body.matchAll(new RegExp(`\\b([A-Z]\\w*)\\s*\\*\\s*${esc(ident)}\\s*[;=]`, "g"))].at(-1);
    const from = decl ? assigns.filter((a) => a.index! < decl.index!).length : 0;
    if (assigns.length || decl) {
      const found: ObjcNavTarget[] = [];
      for (const a of assigns.slice(from)) { const r = resolve(expressionAt(body, a.index! + a[0].length), body.slice(0, a.index), depth + 1, file, owner); if (r) found.push(r); }
      const r = merge(found, "local", owner);
      if (r) return r;
      if (decl && !GENERIC.test(decl[1]!)) return { type: decl[1]!, how: "local" };
      return undefined;
    }
    // a parameter of the method (`- (void)show:(UIAlertController *)alert`): its declared class
    const param = new RegExp(`:\\s*\\(\\s*([A-Z]\\w*)\\s*\\*\\s*\\)\\s*${esc(ident)}\\b`).exec(body.slice(0, body.search(/\{/) >= 0 ? body.search(/\{/) : body.length));
    if (param) return GENERIC.test(param[1]!) ? undefined : { type: param[1]!, how: "parameter" };
    // an instance variable or property: what the class's methods assign to it, else its declared class
    // (only a name declared as one: `X *_name;` / `@property … X *name;`, or assigned as `self.name =`; a local of the
    // same name in another method is another variable)
    const declared = file ? new RegExp(`\\b([A-Z]\\w*)\\s*\\*\\s*_?${esc(ident)}\\s*;`).exec(file) : null;
    if (file && depth < 3 && (declared || new RegExp(`\\bself\\.${esc(ident)}\\s*=(?!=)`).test(file))) {
      const found: ObjcNavTarget[] = [];
      for (const a of file.matchAll(new RegExp(`(?:\\bself\\.|(?<![\\w.>*]\\s*)_?)${esc(ident)}\\s*=(?!=)\\s*`, "g"))) {
        if (/\*\s*$/.test(file.slice(Math.max(0, a.index! - 3), a.index))) continue; // `X *name = …`: a local declaration
        METHOD_HEAD.lastIndex = 0;
        const heads = [...file.slice(0, a.index).matchAll(METHOD_HEAD)];
        const start = heads.at(-1)?.index ?? 0;
        const r = resolve(expressionAt(file, a.index! + a[0].length), file.slice(start, a.index), depth + 1, file, owner);
        if (r) found.push(r);
      }
      const r = merge(found, "ivar", owner);
      if (r) return r;
      if (declared && !GENERIC.test(declared[1]!)) return { type: declared[1]!, how: "ivar" };
    }
  }
  return undefined;
}

/** The class a name is declared with: a parameter of the method (`(UIImagePickerController *)picker`), a local before
 *  the site, or a property / instance variable of the file or its header. */
function declaredType(name: string, method: string, src: string, header: string): string | undefined {
  const n = name.replace(/^_/, "");
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const T = "([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*";
  const param = new RegExp(`\\(\\s*(?:__\\w+\\s+)?${T}\\s*\\)\\s*${esc(name)}\\b`).exec(method.split("{")[0] ?? "")?.[1];
  if (param) return param;
  const local = [...method.matchAll(new RegExp(`\\b${T}\\s*${esc(name)}\\s*[=;]`, "g"))].at(-1)?.[1];
  if (local) return local;
  for (const text of [src, header]) {
    const prop = new RegExp(`@property\\s*(?:\\([^)]*\\))?\\s*(?:IBOutlet\\s+)?(?:__\\w+\\s+)?${T}\\s*(?:const\\s+)?_?${esc(n)}\\s*;`).exec(text)?.[1];
    if (prop) return prop;
    const ivar = new RegExp(`\\b${T}\\s*_?${esc(n)}\\s*;`).exec(text)?.[1];
    if (ivar) return ivar;
  }
  return undefined;
}

export function readObjcNavigation(root: string, file: string): ObjcNavSite[] {
  if (!/\.(m|mm)$/.test(file)) return [];
  let src: string;
  try { src = stripComments(readFileSync(join(root, file), "utf8")); } catch { return []; }
  let header = "";
  try { header = stripComments(readFileSync(join(root, file.replace(/\.mm?$/, ".h")), "utf8")); } catch { /* none */ }
  const out: ObjcNavSite[] = [];
  const impls = [...src.matchAll(/@implementation\s+([A-Za-z_]\w*)(\s*\()?/g)].map((m) => ({ name: m[1]!, category: !!m[2], start: m.index! }));
  const ends = [...src.matchAll(/@end\b/g)].map((m) => m.index!);
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  for (const m of src.matchAll(SEND)) {
    const at = m.index!;
    // a method declaration or override (`- (void)pushViewController:(UIViewController *)vc animated:…`) is not a send
    const lineStart = src.lastIndexOf("\n", at) + 1;
    if (/^\s*[-+]\s*\([^)]*\)\s*$/.test(src.slice(lineStart, at))) continue;
    const impl = impls.filter((x) => x.start < at && !ends.some((e) => e > x.start && e < at)).at(-1);
    if (!impl) continue;
    // method body: from the last `- (…)` / `+ (…)` header before the site
    const head = [...src.slice(impl.start, at).matchAll(/^[ \t]*[-+]\s*\(/gm)].at(-1);
    const body = head ? src.slice(impl.start + head.index!, at) : src.slice(impl.start, at);
    const arg = expressionAt(src, at + m[0].length);
    if (KIND[m[1]!] === "dismiss" || KIND[m[1]!] === "pop" || KIND[m[1]!] === "pop-to-root") {
      // `[self dismissViewControllerAnimated:…]`, `[self.navigationController popViewControllerAnimated:…]`: back navigation
      // of the implementing class (a receiver other than self / its containers dismisses something else)
      const recv = src.slice(src.lastIndexOf("[", at) + 1, at).trim();
      if (/^(self|super)(\.(navigationController|presentingViewController|parentViewController))?$|^\[self\s+navigationController\]$/.test(recv)) out.push({ owner: impl.name, file, line: lineAt(at), kind: KIND[m[1]!]!, selector: m[1]!, arg, ...(impl.category ? { category: true } : {}) });
      else {
        // a controller the method holds or was handed: `[picker dismissViewControllerAnimated:…]`,
        // `[controller.navigationController popViewControllerAnimated:…]`, typed by its declaration
        const r = /^(?:self\.|self->)?(_?[A-Za-z]\w*)(?:\.(navigationController|presentingViewController|parentViewController))?$/.exec(recv);
        const type = r && r[1] !== "self" && r[1] !== "super" ? declaredType(r[1]!, src.slice(impl.start + (head?.index ?? 0), at), src, header) : undefined;
        if (r && type) out.push({ owner: impl.name, file, line: lineAt(at), kind: KIND[m[1]!]!, selector: m[1]!, arg, receiver: { name: r[1]!, type, ...(r[2] ? { container: r[2] === "parentViewController" ? "parent" : r[2] } : {}) }, ...(impl.category ? { category: true } : {}) });
      }
      continue;
    }
    if (m[1] === "performSegueWithIdentifier") {
      const id = /^\s*@"([^"\\]+)"/.exec(src.slice(at + m[0].length));
      if (id) out.push({ owner: impl.name, file, line: lineAt(at), kind: "segue", selector: m[1]!, arg, segueId: id[1]!, ...(impl.category ? { category: true } : {}) });
      continue;
    }
    // presented or pushed on a controller the method holds (`[mainViewController presentViewController:…]`): its class
    const pr = /^(?:self\.|self->)?(_?[A-Za-z]\w*)$/.exec(src.slice(src.lastIndexOf("[", at) + 1, at).trim());
    const prType = pr && pr[1] !== "self" && pr[1] !== "super" ? declaredType(pr[1]!, src.slice(impl.start + (head?.index ?? 0), at), src, header) : undefined;
    out.push({ owner: impl.name, file, line: lineAt(at), kind: KIND[m[1]!]!, selector: m[1]!, arg, ...(resolve(arg, body, 0, src, impl.name) ? { target: resolve(arg, body, 0, src, impl.name)! } : {}), ...(prType ? { receiver: { name: pr![1]!, type: prType } } : {}), ...(impl.category ? { category: true } : {}) });
  }
  // root assignments: `self.window.rootViewController = x;`, `[window setRootViewController:x]`
  for (const m of src.matchAll(/(?:\b([A-Za-z_][\w.]*)\.rootViewController\s*=(?!=)\s*|\[\s*([A-Za-z_][\w.]*)\s+setRootViewController\s*:\s*)/g)) {
    const at = m.index!;
    const impl = impls.filter((x) => x.start < at && !ends.some((e) => e > x.start && e < at)).at(-1);
    if (!impl) continue;
    const heads = [...src.slice(impl.start).matchAll(/^[ \t]*[-+]\s*\(/gm)].map((h) => impl.start + h.index!);
    const start = heads.filter((h) => h < at).at(-1) ?? impl.start;
    const end = Math.min(heads.find((h) => h > at) ?? src.length, ends.find((e) => e > at) ?? src.length);
    const recv = (m[1] ?? m[2])!;
    const arg = expressionAt(src, at + m[0].length);
    const esc = recv.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const level = new RegExp(`(?:\\b${esc}\\.windowLevel\\s*=(?!=)\\s*|\\[\\s*${esc}\\s+setWindowLevel\\s*:\\s*)([^;\\]]+)`).exec(src.slice(start, end));
    const overlay = !!level && !/^\s*UIWindowLevelNormal\s*$/.test(level[1]!);
    const target = resolve(arg, src.slice(start, at), 0, src, impl.name);
    out.push({ owner: impl.name, file, line: lineAt(at), kind: "root", selector: m[1] ? "rootViewController=" : "setRootViewController", arg, ...(target ? { target } : {}), ...(impl.category ? { category: true } : {}), ...(overlay ? { overlay: true } : {}) });
  }
  return out;
}
