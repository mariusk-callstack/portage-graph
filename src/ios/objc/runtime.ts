// Objective-C runtime sites, read lexically from .m / .mm: what reaches code through the runtime instead of a direct
// message, so that a closure over calls misses it. NSNotificationCenter posts and observers (by name), key-value
// observing (by key path), selectors performed later (performSelector:, timers, threads) and method swizzling
// (method_exchangeImplementations, class_replaceMethod, method_setImplementation). Each site keeps the method that
// contains it; names and selectors are kept as written (a string literal, a constant, @selector) and resolved by the
// classifiers. The receiver's class comes from the property, instance variable or local that names it.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A name as written: a string literal, an identifier (a constant), or something only known at run time. */
export interface ObjcName { literal?: string; ident?: string; text: string }
export interface ObjcRuntimeSite {
  kind: "post" | "observe" | "kvo" | "perform" | "swizzle";
  owner: string; category: boolean; selector?: string; file: string; line: number;
  /** post / observe: the notification name; kvo: the key path. */
  name?: ObjcName;
  /** The message's receiver (kvo: the observed object; perform: the object performing the selector) and its class when declared. */
  receiver?: string; receiverType?: string;
  /** perform: the selector performed; observe: the handler selector. */
  sel?: string;
  /** swizzle: the method whose implementation is replaced, and the one that replaces it (`Class|selector`, `+` for class methods). */
  original?: { cls?: string; sel: string; classSide: boolean }; replacement?: { cls?: string; sel: string; classSide: boolean };
  how?: "exchange" | "replace" | "set";
  /** The construct, for evidence. */
  construct: string;
}

const blankComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
const blankStrings = (src: string) => src.replace(/@?"(?:[^"\\\n]|\\.)*"/g, (m) => '"' + " ".repeat(Math.max(0, m.length - 2)) + '"').replace(/'(?:[^'\\\n]|\\.)*'/g, (m) => " ".repeat(m.length));

/** `@"x"` → literal, `kFoo` / `Foo.bar` → identifier, else unknown. */
export function objcName(text: string): ObjcName {
  const t = text.trim().replace(/^\(\s*(?:NSString|NSNotificationName)\s*\*?\s*\)\s*/, "");
  const lit = /^@"((?:[^"\\]|\\.)*)"$/.exec(t);
  if (lit) return { literal: lit[1]!, text: t };
  const sel = /^NSStringFromSelector\(\s*@selector\(\s*([\w:]+)\s*\)\s*\)$/.exec(t);
  if (sel) return { literal: sel[1]!, text: t };
  if (/^[A-Za-z_]\w*$/.test(t)) return { ident: t, text: t };
  return { text: t.slice(0, 80) };
}
const selectorOf = (text: string | undefined): string | undefined => {
  const t = text?.trim() ?? "";
  return /^@selector\(\s*([\w:]+)\s*\)$/.exec(t)?.[1] ?? /^NSSelectorFromString\(\s*@"([\w:]+)"\s*\)$/.exec(t)?.[1];
};

/** Index of the `[` that opens the message containing position `at` (scanning back over balanced brackets). */
function openBracket(code: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = code[i]!;
    if (ch === "]" || ch === ")" || ch === "}") depth++;
    else if (ch === "[" || ch === "(" || ch === "{") { if (depth === 0) return ch === "[" ? i : -1; depth--; }
    else if (ch === ";" && depth === 0) return -1;
  }
  return -1;
}
/** The argument expression after a keyword ending at `from`: up to the next top-level keyword `name:` or the closing `]`. */
function argAt(code: string, from: number): { start: number; end: number } {
  let depth = 0, i = from;
  for (; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === "[" || ch === "(" || ch === "{") depth++;
    else if (ch === "]" || ch === ")" || ch === "}") { if (depth === 0) break; depth--; }
    else if (ch === ";" && depth === 0) break;
    else if (depth === 0 && /\s/.test(ch) && /^\s+[A-Za-z_]\w*\s*:(?!:)/.test(code.slice(i, i + 64))) break;
  }
  return { start: from, end: i };
}
/** The keywords of a message from its first one (`after` is just past `first:`): each keyword's argument range. */
function msgArgs(code: string, first: string, after: number): Map<string, { start: number; end: number }> {
  const out = new Map<string, { start: number; end: number }>();
  let kw = first, p = after;
  for (let n = 0; n < 12; n++) {
    const a = argAt(code, p);
    if (!out.has(kw)) out.set(kw, a);
    const next = /^\s+([A-Za-z_]\w*)\s*:/.exec(code.slice(a.end, a.end + 64));
    if (!next) break;
    kw = next[1]!; p = a.end + next[0].length;
  }
  return out;
}
/** The receiver of the message whose keyword starts at `kw`: the text between its `[` and the keyword. */
function receiverAt(code: string, kw: number): string | undefined {
  const open = openBracket(code, kw);
  if (open < 0) return undefined;
  const r = code.slice(open + 1, kw).trim();
  // the receiver is everything before the first keyword of this message: `[a b:c d:e]` with kw at d → strip `b:c`
  const firstKw = /^(\S+?|\[[^\]]*\])\s+[A-Za-z_]\w*\s*:/.exec(r);
  return (firstKw ? firstKw[1]! : r).trim() || undefined;
}

/**
 * NSString constants a file defines (`NSString *const kX = @"…"`, `NSNotificationName const X = @"…"`, `#define X @"…"`):
 * name → value; constants it only declares (`extern NSString *const kX;`) map to undefined.
 */
export function readObjcStringConstants(root: string, file: string): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  let src: string;
  try { src = blankComments(readFileSync(join(root, file), "utf8")); } catch { return out; }
  for (const m of src.matchAll(/\b(?:extern|FOUNDATION_EXPORT|UIKIT_EXTERN|FOUNDATION_EXTERN|ORK_EXTERN|extern\s+const)\s+(?:NSString|[A-Z]\w*(?:Name|Key|Notification|Identifier))\s*(?:\*\s*)?(?:const\s+)?(?:_Nonnull\s+)?([A-Za-z_]\w*)\s*;/g)) out.set(m[1]!, undefined);
  // `NSString *const kX = @"…"`, `static NSString * _Nonnull const kX = @"…"`, `ORKNotificationName const kX = @"…"` (a typedef of NSString): a const string
  for (const m of src.matchAll(/\b(?:NSString|[A-Z]\w*(?:Name|Key|Notification|Identifier))\s*(?:\*\s*)?(?:(?:_Nonnull|_Nullable|__strong)\s+)*const\s+(?:(?:_Nonnull|_Nullable)\s+)?([A-Za-z_]\w*)\s*=\s*@"((?:[^"\\\n]|\\.)*)"\s*;/g)) out.set(m[1]!, m[2]!);
  for (const m of src.matchAll(/^(?:static\s+)?NSString\s*\*\s*([A-Za-z_]\w*)\s*=\s*@"((?:[^"\\\n]|\\.)*)"\s*;/gm)) if (!out.has(m[1]!)) out.set(m[1]!, m[2]!); // a file-level variable
  for (const m of src.matchAll(/^\s*#\s*define\s+([A-Za-z_]\w*)\s+@"((?:[^"\\\n]|\\.)*)"\s*$/gm)) out.set(m[1]!, m[2]!);
  return out;
}

const TYPE_NAME = /^[A-Z]\w*$/;
export function readObjcRuntime(root: string, file: string): ObjcRuntimeSite[] {
  if (!/\.(m|mm)$/.test(file)) return [];
  let raw: string;
  try { raw = readFileSync(join(root, file), "utf8"); } catch { return []; }
  if (!/NotificationCenter|postNotification|addObserver|performSelector|selector:|Selector|method_|class_replaceMethod/.test(raw)) return [];
  const src = blankComments(raw);
  const code = blankStrings(src);
  let header = "";
  try { header = blankComments(readFileSync(join(root, file.replace(/\.mm?$/, ".h")), "utf8")); } catch { /* none */ }
  const decls = header + "\n" + src;
  const lineStarts: number[] = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineAt = (i: number) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid]! <= i) lo = mid; else hi = mid - 1; } return lo + 1; };
  const out: ObjcRuntimeSite[] = [];
  for (const im of code.matchAll(/@implementation\s+([A-Za-z_]\w*)\s*(\(\s*\w*\s*\))?/g)) {
    const start = im.index! + im[0].length;
    const endM = /@end\b/.exec(code.slice(start));
    const end = endM ? start + endM.index : code.length;
    const owner = im[1]!, category = !!im[2];
    const methods: { at: number; sel: string; classSide: boolean }[] = [];
    for (const m of code.slice(start, end).matchAll(/^[ \t]*([-+])\s*\([^)]*\)\s*([^{;]*?)\s*\{/gm)) {
      const head = m[2]!.replace(/\([^)]*\)/g, " ");
      const parts = [...head.matchAll(/(\w+)\s*:/g)].map((x) => x[1] + ":");
      const sel = parts.length ? parts.join("") : (/^\s*(\w+)/.exec(head)?.[1] ?? "");
      if (sel) methods.push({ at: start + m.index!, sel, classSide: m[1] === "+" });
    }
    // C functions written inside the @implementation (`static void swizzle(Class c, SEL a, SEL b) {`) end the method
    // before them: a site in one belongs to no method (precision audit: a swizzle helper after -setEmptyView: was
    // credited to that method)
    const cfuncs: number[] = [];
    for (const m of code.slice(start, end).matchAll(/^[ \t]*(?:static\s+|inline\s+|extern\s+)*(?:const\s+)?[A-Za-z_]\w*(?:\s*\*+\s*|\s+)[A-Za-z_]\w*\s*\([^;{}]*\)\s*\{/gm)) {
      if (!/^\s*(?:if|for|while|switch|return|else)\b/.test(m[0])) cfuncs.push(start + m.index!);
    }
    const methodAt = (i: number) => {
      const m = methods.filter((x) => x.at <= i).at(-1);
      const c = cfuncs.filter((x) => x <= i).at(-1);
      return m && (c === undefined || m.at > c) ? m : undefined;
    };
    const bodyEnd = (i: number) => methods.find((m) => m.at > i)?.at ?? end;
    const text = (r: { start: number; end: number }) => src.slice(r.start, r.end).trim();
    // the class of a receiver expression: self / super, a class name, `[X class]`, a property / ivar / local declaration
    const typeOf = (expr: string, at: number): string | undefined => {
      const e = expr.trim().replace(/^\((.*)\)$/, "$1");
      if (e === "self" || e === "super") return owner;
      // the shared-application globals are instances, not classes
      if (e === "NSApp") return "NSApplication";
      if (TYPE_NAME.test(e)) return e;
      const cls = /^\[\s*([A-Z]\w*)\s+class\s*\]$/.exec(e)?.[1] ?? /^([A-Z]\w*)\.class$/.exec(e)?.[1];
      if (cls) return cls;
      const last = /^(?:self\s*(?:\.|->)\s*)?_?([A-Za-z_]\w*)$/.exec(e)?.[1];
      if (!last) return undefined;
      const prop = new RegExp(`@property\\s*(?:\\([^)]*\\))?\\s*(?:IBOutlet\\s+)?(?:__\\w+\\s+)?([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*(?:_Nullable\\s+|_Nonnull\\s+|const\\s+)?_?${last}\\s*;`).exec(decls)?.[1];
      if (prop) return prop;
      const m = methodAt(at);
      const scope = code.slice(m?.at ?? start, at);
      return [...scope.matchAll(new RegExp(`\\b([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*(?:_Nullable\\s+|_Nonnull\\s+)?_?${last}\\s*[=;]`, "g"))].at(-1)?.[1]
        ?? new RegExp(`\\b([A-Z]\\w*)\\s*(?:<[^>]*>)?\\s*\\*\\s*_${last}\\s*;`).exec(decls)?.[1]; // an instance variable
    };
    const push = (s: Omit<ObjcRuntimeSite, "owner" | "category" | "selector" | "file" | "line">, at: number) => {
      const m = methodAt(at);
      out.push({ ...s, owner, category, ...(m ? { selector: m.sel } : {}), file, line: lineAt(at) });
    };
    const body = code.slice(start, end);
    const kw = (re: RegExp) => [...body.matchAll(re)].map((m) => ({ at: start + m.index!, after: start + m.index! + m[0].length, m }));
    // notifications: post by name, observe with a selector or a block
    for (const k of kw(/\bpostNotificationName\s*:/g)) push({ kind: "post", name: objcName(text(argAt(code, k.after))), construct: "postNotificationName:object:" }, k.at);
    for (const k of kw(/\b(?:postNotification|enqueueNotification)\s*:\s*\[\s*NSNotification\s+notificationWithName\s*:/g)) push({ kind: "post", name: objcName(text(argAt(code, k.after))), construct: "postNotification: [NSNotification notificationWithName:]" }, k.at);
    for (const k of kw(/\baddObserver\s*:/g)) {
      const a = msgArgs(code, "addObserver", k.after);
      const target = text(a.get("addObserver")!);
      if (a.has("selector") && a.has("name")) {
        const sel = selectorOf(text(a.get("selector")!));
        push({ kind: "observe", name: objcName(text(a.get("name")!)), ...(sel ? { sel } : {}), receiver: target, construct: "addObserver:selector:name:object:" }, k.at);
      } else if (a.has("forKeyPath")) {
        const recv = receiverAt(code, k.at);
        const rt = recv ? typeOf(recv, k.at) : undefined;
        push({ kind: "kvo", name: objcName(text(a.get("forKeyPath")!)), ...(recv ? { receiver: recv } : {}), ...(rt ? { receiverType: rt } : {}), construct: "addObserver:forKeyPath:options:context:" }, k.at);
      }
    }
    for (const k of kw(/\baddObserverForName\s*:/g)) push({ kind: "observe", name: objcName(text(argAt(code, k.after))), construct: "addObserverForName:object:queue:usingBlock:" }, k.at);
    // selectors performed by the runtime: performSelector… on a receiver, timers and threads on a target
    for (const k of kw(/\bperformSelector(?:OnMainThread|InBackground)?\s*:/g)) {
      const sel = selectorOf(text(argAt(code, k.after)));
      const recv = receiverAt(code, k.at);
      const rt = recv ? typeOf(recv, k.at) : undefined;
      push({ kind: "perform", ...(sel ? { sel } : {}), name: objcName(text(argAt(code, k.after))), ...(recv ? { receiver: recv } : {}), ...(rt ? { receiverType: rt } : {}), construct: k.m[0].replace(/\s+/g, "") }, k.at);
    }
    // NSTimer / NSThread / NSInvocationOperation: `target:` (or `toTarget:`) receives `selector:` later
    for (const k of kw(/\b(scheduledTimerWithTimeInterval|timerWithTimeInterval|initWithFireDate|initWithTarget|detachNewThreadSelector)\s*:/g)) {
      const first = k.m[1]!;
      if (first === "initWithTarget" && !/NSThread|NSInvocationOperation/.test(code.slice(Math.max(0, k.at - 60), k.at))) continue; // other target initializers are not selector calls
      const a = msgArgs(code, first, k.after);
      const selR = first === "detachNewThreadSelector" ? a.get(first) : a.get("selector");
      const tgtR = first === "initWithTarget" ? a.get(first) : a.get("target") ?? a.get("toTarget");
      if (!selR || !tgtR) continue;
      const sel = selectorOf(text(selR));
      const recv = text(tgtR);
      const rt = typeOf(recv, k.at);
      push({ kind: "perform", ...(sel ? { sel } : {}), name: objcName(text(selR)), receiver: recv, ...(rt ? { receiverType: rt } : {}), construct: `${first}:` }, k.at);
    }
    // swizzling: method_exchangeImplementations(a, b), class_replaceMethod(cls, sel, imp, types), method_setImplementation(m, imp)
    for (const k of kw(/\b(method_exchangeImplementations|class_replaceMethod|method_setImplementation)\s*\(/g)) {
      const close = argAt(code, k.after);
      const args = splitArgs(src.slice(k.after, close.end));
      const scopeStart = methodAt(k.at)?.at ?? start, scopeEnd = bodyEnd(k.at);
      // `self` names the class only in a class method (`+load`); in an instance method (or a C function inside the
      // @implementation) `[self class]` is the receiver's run-time class, which may be any subclass
      const selfIsClass = !!methodAt(k.at)?.classSide && !/^[ \t]*(?:static\s+)?[A-Za-z_][\w\s*]*\([^;{)]*\)\s*\{/m.test(code.slice(scopeStart + 1, k.at));
      const local = (name: string) => {
        const re = new RegExp(`\\b${name}\\s*=\\s*([^;]+);`, "g");
        return [...src.slice(scopeStart, k.at).matchAll(re)].at(-1)?.[1]?.trim();
      };
      const clsOf = (e: string | undefined, depth = 0): string | undefined => {
        if (!e) return undefined;
        const t = e.trim();
        if (/^\[\s*self\s+class\s*\]$|^self\.class$|^self$/.test(t)) return selfIsClass ? owner : undefined;
        if (/^object_getClass\(\s*self\s*\)$/.test(t)) return undefined; // a metaclass or an instance's run-time class
        const lit = /^\[\s*([A-Z]\w*)\s+class\s*\]$/.exec(t)?.[1] ?? /^([A-Z]\w*)\.class$/.exec(t)?.[1] ?? /^NSClassFromString\(\s*@"(\w+)"\s*\)$/.exec(t)?.[1] ?? /^objc_getClass\(\s*"(\w+)"\s*\)$/.exec(t)?.[1];
        if (lit) return lit;
        if (/^[a-z_]\w*$/i.test(t) && depth < 3) return clsOf(local(t), depth + 1);
        return undefined;
      };
      const selOf = (e: string | undefined, depth = 0): string | undefined => {
        if (!e) return undefined;
        const s = selectorOf(e);
        if (s) return s;
        if (/^[a-z_]\w*$/i.test(e.trim()) && depth < 3) return selOf(local(e.trim()), depth + 1);
        return undefined;
      };
      // `Method m = class_getInstanceMethod(cls, sel)` (or a class method): its class and selector
      const methodOf = (e: string | undefined, depth = 0): { cls?: string; sel: string; classSide: boolean } | undefined => {
        if (!e) return undefined;
        const t = e.trim();
        const g = /^class_get(Instance|Class)Method\s*\(([\s\S]*)\)$/.exec(t);
        if (g) { const [c, s] = splitArgs(g[2]!); const sel = selOf(s); const cls = clsOf(c); return sel ? { ...(cls ? { cls } : {}), sel, classSide: g[1] === "Class" } : undefined; }
        if (/^[a-z_]\w*$/i.test(t) && depth < 3) return methodOf(local(t), depth + 1);
        return undefined;
      };
      const fn = k.m[1]!;
      // the class_addMethod idiom: `class_replaceMethod(cls, swizzledSel, IMP(original))` is the other half of an exchange in the same method
      if (fn === "class_replaceMethod" && /\bmethod_exchangeImplementations\s*\(/.test(code.slice(scopeStart, scopeEnd))) continue;
      if (fn === "method_exchangeImplementations") {
        const a = methodOf(args[0]), b = methodOf(args[1]);
        push({ kind: "swizzle", how: "exchange", ...(a ? { original: a } : {}), ...(b ? { replacement: b } : {}), construct: "method_exchangeImplementations" }, k.at);
      } else if (fn === "class_replaceMethod") {
        const cls = clsOf(args[0]), sel = selOf(args[1]);
        const imp = /^(?:method_getImplementation|class_getMethodImplementation)\s*\(([\s\S]*)\)$/.exec(args[2]?.trim() ?? "");
        const rep = imp ? methodOf(splitArgs(imp[1]!)[0]) ?? (() => { const [c, s] = splitArgs(imp[1]!); const ss = selOf(s); return ss ? { ...(clsOf(c) ? { cls: clsOf(c)! } : {}), sel: ss, classSide: false } : undefined; })() : undefined;
        push({ kind: "swizzle", how: "replace", ...(sel ? { original: { ...(cls ? { cls } : {}), sel, classSide: false } } : {}), ...(rep ? { replacement: rep } : {}), construct: "class_replaceMethod" }, k.at);
      } else {
        const a = methodOf(args[0]);
        const imp = /^method_getImplementation\s*\(([\s\S]*)\)$/.exec(args[1]?.trim() ?? "");
        const rep = imp ? methodOf(imp[1]) : undefined;
        push({ kind: "swizzle", how: "set", ...(a ? { original: a } : {}), ...(rep ? { replacement: rep } : {}), construct: "method_setImplementation" }, k.at);
      }
    }
  }
  return out;
}

/** Top-level comma-separated arguments of a C call's argument text. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
