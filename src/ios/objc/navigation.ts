// Objective-C navigation sites, read lexically from .m / .mm: `[nav pushViewController:x animated:YES]`,
// `[self presentViewController:x animated:YES completion:nil]`, `showViewController:sender:`, `showDetailViewController:sender:`.
// The shown controller is resolved within the method: an inline `[[X alloc] init…]` / `[X new]`, a cast, a local
// variable assigned earlier in the method, or a storyboard identifier (`instantiateViewControllerWithIdentifier:@"id"`).
// A navigation controller built around a root (`initWithRootViewController:`) shows that root.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ObjcNavKind = "push" | "present" | "show-detail" | "segue" | "dismiss" | "pop" | "pop-to-root" | "root";
export interface ObjcNavTarget { type?: string; storyboardId?: string; how: "construction" | "cast" | "local" | "storyboard-id" | "metatype"; /** classes a `Class` variable can hold (how = metatype) */ pool?: string[] }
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

/** What an expression constructs, casts to or instantiates; locals are followed through `body` (the method text before the site). */
function resolve(expr: string, body: string, depth = 0, file = ""): ObjcNavTarget | undefined {
  if (depth > 3 || !expr) return undefined;
  const e = expr.trim();
  // `[[cls alloc] init]` with `Class cls = def[@"class"]`: the classes stored under that key in the file
  const meta = /^\[\s*\[\s*([a-z_]\w*)\s+alloc\s*\]/.exec(e);
  if (meta) {
    const key = new RegExp(`\\bClass\\s+${meta[1]}\\s*=\\s*[\\w.]+\\s*\\[\\s*@"([^"]+)"\\s*\\]`).exec(body)?.[1];
    if (key) {
      const pool = new Set<string>();
      for (const m of file.matchAll(new RegExp(`@"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*(?:\\[\\s*([A-Z]\\w*)\\s+class\\s*\\]|([A-Z]\\w*)\\.class\\b)`, "g"))) pool.add((m[1] ?? m[2])!);
      if (pool.size && pool.size <= 40) return { how: "metatype", pool: [...pool] };
    }
  }
  const cast = /^\(\s*([A-Z]\w*)\s*\*\s*\)/.exec(e);
  if (cast) return { type: cast[1]!, how: "cast" };
  const sb = /instantiateViewControllerWithIdentifier\s*:\s*@"([^"]+)"/.exec(e);
  if (sb) return { storyboardId: sb[1]!, how: "storyboard-id" };
  const ctor = /^\[\s*\[\s*([A-Z]\w*)\s+alloc\s*\]/.exec(e) ?? /^\[\s*([A-Z]\w*)\s+(?:new|alloc)\s*\]/.exec(e);
  if (ctor) {
    const root = /initWithRootViewController\s*:\s*/.exec(e);
    if (/^UINavigationController$/.test(ctor[1]!) && root) {
      const inner = resolve(expressionAt(e, root.index + root[0].length), body, depth + 1);
      if (inner) return inner;
    }
    return { type: ctor[1]!, how: "construction" };
  }
  const ident = /^[A-Za-z_]\w*$/.exec(e)?.[0];
  if (ident && ident !== "self") {
    // the last declaration or assignment of the local before the site
    const assign = [...body.matchAll(new RegExp(`(?:\\b([A-Z]\\w*)\\s*\\*\\s*)?\\b${ident}\\s*=\\s*`, "g"))].at(-1);
    if (assign) {
      const r = resolve(expressionAt(body, assign.index! + assign[0].length), body.slice(0, assign.index), depth + 1, file);
      if (r) return { ...r, how: r.how === "construction" || r.how === "storyboard-id" ? "local" : r.how, ...(r.storyboardId ? { how: "storyboard-id" as const } : {}) };
      if (assign[1] && !/^(UIViewController|id|NSObject)$/.test(assign[1])) return { type: assign[1], how: "local" };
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
    out.push({ owner: impl.name, file, line: lineAt(at), kind: KIND[m[1]!]!, selector: m[1]!, arg, ...(resolve(arg, body, 0, src) ? { target: resolve(arg, body, 0, src)! } : {}), ...(prType ? { receiver: { name: pr![1]!, type: prType } } : {}), ...(impl.category ? { category: true } : {}) });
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
    const target = resolve(arg, src.slice(start, at), 0, src);
    out.push({ owner: impl.name, file, line: lineAt(at), kind: "root", selector: m[1] ? "rootViewController=" : "setRootViewController", arg, ...(target ? { target } : {}), ...(impl.category ? { category: true } : {}), ...(overlay ? { overlay: true } : {}) });
  }
  return out;
}
