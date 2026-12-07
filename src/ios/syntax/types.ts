// Output of swiftsyntax-extract v2 (see swift/swiftsyntax-extract/Sources/swiftsyntax-extract/main.swift).

export interface SAttr { n: string; a?: string }
export interface SParam { l?: string; n: string; t?: string }
export interface SDecl {
  i: number;
  k: "class" | "struct" | "enum" | "actor" | "protocol" | "extension" | "typealias" | "func" | "init" | "deinit" | "subscript" | "var" | "case";
  n: string;
  q: string;
  p: number;
  l: number;
  el: number;
  inh?: string[];
  attrs?: SAttr[];
  mods?: string[];
  t?: string;
  init?: { k: string; n?: string; q?: string };
  /** initializer text of an event name (a Notification.Name) */
  iv?: string;
  computed?: boolean;
  /** The variable has an initial-value expression (`= …`). */
  hasInit?: boolean;
  params?: SParam[];
  sig?: string;
  ret?: string;
  gen?: string;
  whereClause?: string;
  bodyRoot?: string;
  /** The function or initializer is declared `async`. */
  async?: boolean;
}
export interface SRef {
  d: number;
  n: string;
  k: "type" | "construct" | "call" | "mcall" | "static" | "expr" | "member" | "prop";
  l: number;
  c: number;
  q?: string;
  r?: string;
  path?: string[];
  cond?: boolean;
  lbl?: string;
  /** Inside an #if clause: the index may be silent because the compiler did not build it. */
  pp?: boolean;
  /** Inside a parenthesized argument of the innermost call in `path`, not its trailing closures. */
  arg?: boolean;
  /** A call inside an `await` expression of the same statement (not of a nested closure). */
  aw?: boolean;
  /** An awaited call written inside a closure (which may run on another actor than its declaration). */
  cl?: boolean;
}
export interface SArg { label?: string; text: string; ctors?: string[]; ident?: string; call?: string; callBase?: string; cast?: string; typeSelf?: string; closure?: boolean; /** alternatives (a ternary, `??`) as a value chain */ ch?: SStep[] }
export interface SSite { d: number; callee: string; base?: string; l: number; c: number; args: SArg[]; r?: string }
/** A local binding, visible from line `l` to line `e`. */
export interface SBinding { d: number; n: string; l: number; e: number; ctor?: string; ctorQ?: string; call?: string; callBase?: string; t?: string; cast?: string; /** what a single-expression trailing closure of the call returns */ inner?: SBinding[]; /** initializer text of an event name */ v?: string; /** the initializer as a value chain (def-use) */ ch?: SStep[] }
/** Where a value goes: returned (`ret`), assigned to a name (`set`), or put in an array with a name (`add`). */
export interface SFlow { d: number; k: "ret" | "set" | "add"; n?: string; l: number; v: SArg; /** the value as a chain */ ch?: SStep[] }
/**
 * One step of a value chain (the def-use form of an expression; see the extractor's `Step`): a root (`id`, `self`,
 * `type`, `ctor`, free / implicit-self `call`, closure `clo`, immediately run closure `run`), then `prop`, `call`,
 * `fnref` (an unapplied function), `cast`, `alt` (alternatives in `a`). Calls keep arguments (`a`, labels `lb`) and a
 * trailing closure (`cl`, an index into `clos`).
 */
export interface SStep { k: "id" | "self" | "type" | "ctor" | "call" | "clo" | "run" | "prop" | "fnref" | "cast" | "alt"; n?: string; a?: SStep[][]; lb?: string[]; cl?: number; t?: string }
/** A closure: lines, parameter names (`$0`… when anonymous), the call it is handed to and that call's receiver chain, returned values. */
export interface SClosure { d: number; l: number; el: number; ps?: string[]; call?: string; on?: SStep[]; rets?: SStep[][] }
/** A function value handed to a construction `n(...)` at argument `i` (label `lb`). */
export interface SFArg { d: number; l: number; n: string; i: number; lb?: string; ch: SStep[] }
export interface SFile {
  file: string;
  loc: number;
  errors: boolean;
  failed?: boolean;
  head: string;
  imports: { m: string; l: number; testable?: boolean }[];
  decls: SDecl[];
  refs: SRef[];
  sites: SSite[];
  flows?: SFlow[];
  clos?: SClosure[];
  fargs?: SFArg[];
  bindings: SBinding[];
  macros: { n: string; l: number; d: number }[];
  /** Conditionally executed code by kind: [startLine, startCol, endLine, endCol, flags] (see OccurrenceIndex). */
  cs?: Record<string, number[][]>;
}

export const TYPE_KINDS = new Set(["class", "struct", "enum", "actor", "protocol", "typealias"]);
export const isTypeDecl = (d: SDecl) => TYPE_KINDS.has(d.k);
