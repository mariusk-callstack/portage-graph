// Static reading of a `Package.swift`. Discovery never runs fetched code, and `swift package dump-package`
// compiles and executes the manifest (SwiftPM sandboxes it on macOS, but it is still project code), so the
// manifest is read as text: a small Swift expression lexer + parser, enough for the declarative shape of a
// manifest (`Package(name:, products:, dependencies:, targets:)` with literals, enum-like members, calls,
// arrays, top-level `let` constants). Whatever it cannot read becomes an issue, never a guess and never a run.

export interface ManifestTarget { name: string; type: string; path?: string; /** paths relative to the target folder that are not its sources (`exclude:`) */ exclude?: string[]; dependencies: string[]; /** C-family targets: the folder of public headers, relative to the target (SwiftPM default `include`) */ publicHeadersPath?: string }
export interface ManifestProduct { name: string; type: string; targets: string[] }
export interface ManifestDependency { url?: string; path?: string; requirement?: string }
export interface ManifestFacts {
  name: string;
  targets: ManifestTarget[];
  products: ManifestProduct[];
  dependencies: ManifestDependency[];
  /** `.product(name: "X", package: "y")` target dependencies: which package each product comes from */
  productPackages: { product: string; package: string }[];
  /** What was not understood. Empty when the whole manifest was read. */
  issues: string[];
}

// ---- lexer -----------------------------------------------------------------------------------

type Tok =
  | { t: "str"; v: string; interpolated: boolean }
  | { t: "id"; v: string }
  | { t: "num"; v: string }
  | { t: "op"; v: string }
  | { t: "dir"; v: string }; // `#if`, `#else`, `#endif`, `#elseif`

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === "/" && src[i + 1] === "*") { depth++; i += 2; } else if (src[i] === "*" && src[i + 1] === "/") { depth--; i += 2; } else i++;
      }
      continue;
    }
    if (c === "#" && /[A-Za-z]/.test(src[i + 1] ?? "")) {
      let j = i + 1;
      while (j < n && /[A-Za-z]/.test(src[j]!)) j++;
      out.push({ t: "dir", v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '"' || (c === "#" && /^#+"/.test(src.slice(i, i + 8)))) {
      const hashes = c === "#" ? /^#+/.exec(src.slice(i))![0].length : 0;
      let j = i + hashes;
      const triple = src.startsWith('"""', j);
      j += triple ? 3 : 1;
      let v = "";
      let interpolated = false;
      const closer = `${triple ? '"""' : '"'}${"#".repeat(hashes)}`;
      while (j < n && !src.startsWith(closer, j)) {
        if (src[j] === "\\" && src.startsWith("#".repeat(hashes), j + 1)) {
          const k = j + 1 + hashes;
          if (src[k] === "(") {
            interpolated = true;
            let depth = 1;
            j = k + 1;
            while (j < n && depth > 0) { if (src[j] === "(") depth++; else if (src[j] === ")") depth--; j++; }
            continue;
          }
          const esc = src[k] ?? "";
          v += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
          j = k + 1;
          continue;
        }
        v += src[j];
        j++;
      }
      out.push({ t: "str", v, interpolated });
      i = j + closer.length;
      continue;
    }
    if (/[A-Za-z_$]/.test(c) || c === "`") {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$`]/.test(src[j]!)) j++;
      out.push({ t: "id", v: src.slice(i, j).replace(/`/g, "") });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && (/[0-9_]/.test(src[j]!) || (src[j] === "." && /[0-9]/.test(src[j + 1] ?? "")))) j++;
      out.push({ t: "num", v: src.slice(i, j) });
      i = j;
      continue;
    }
    // multi-character operators that matter here
    const three = src.slice(i, i + 3);
    if (three === "..<" || three === "...") { out.push({ t: "op", v: three }); i += 3; continue; }
    const two = src.slice(i, i + 2);
    if (two === "+=" || two === "->" || two === "==" || two === "!=" || two === "&&" || two === "||") { out.push({ t: "op", v: two }); i += 2; continue; }
    out.push({ t: "op", v: c });
    i++;
  }
  return out;
}

// ---- expressions -----------------------------------------------------------------------------

type Val =
  | { k: "str"; v: string; interpolated: boolean }
  | { k: "num"; v: string }
  | { k: "ref"; v: string } // bare identifier
  | { k: "member"; name: string; base?: Val; args?: Arg[] } // `.library(...)`, `.upToNextMajor(from:)`, `Foo.bar`, `Target.target(...)`
  | { k: "call"; name: string; args: Arg[] }
  | { k: "array"; items: Val[] }
  | { k: "range"; lo: Val; hi: Val; op: string }
  /** Arrays joined: `a + [..]`, both branches of `c ? [..] : [..]`, and a variable's later `+=` / `.append` (a static
   *  reading lists everything the manifest can declare, whatever its conditions). */
  | { k: "concat"; parts: Val[] }
  | { k: "unknown"; text: string };
interface Arg { label?: string; value: Val }

const STATEMENT_START = new Set(["let", "var", "func", "import", "struct", "class", "enum", "extension", "public", "private", "internal", "fileprivate", "if", "for", "while", "return"]);

class Parser {
  i = 0;
  readonly problems: string[] = [];
  constructor(readonly toks: Tok[]) {}
  peek(o = 0): Tok | undefined { return this.toks[this.i + o]; }
  isOp(v: string, o = 0): boolean { const t = this.peek(o); return t?.t === "op" && t.v === v; }
  eatOp(v: string): boolean { if (this.isOp(v)) { this.i++; return true; } return false; }

  /** Skip one balanced group, `(…)` `[…]` or `{…}`, starting at its opener. */
  skipGroup(): string {
    const start = this.i;
    let depth = 0;
    while (this.i < this.toks.length) {
      const t = this.toks[this.i++]!;
      if (t.t === "op" && "([{".includes(t.v)) depth++;
      else if (t.t === "op" && ")]}".includes(t.v) && --depth === 0) break;
    }
    return this.toks.slice(start, this.i).map((t) => (t.t === "str" ? JSON.stringify(t.v) : t.v)).join(" ").slice(0, 80);
  }

  /** Skip a balanced group starting at an opening bracket the parser did not understand. */
  skipUntilBalanced(): string {
    const start = this.i;
    let depth = 0;
    while (this.i < this.toks.length) {
      const t = this.toks[this.i]!;
      if (t.t === "op" && "([{".includes(t.v)) depth++;
      else if (t.t === "op" && ")]}".includes(t.v)) { if (depth === 0) break; depth--; }
      else if (t.t === "op" && t.v === "," && depth === 0) break;
      else if (depth === 0 && (t.t === "dir" || (t.t === "id" && STATEMENT_START.has(t.v)))) break; // the next statement
      this.i++;
    }
    return this.toks.slice(start, this.i).map((t) => (t.t === "str" ? JSON.stringify(t.v) : t.v)).join(" ").slice(0, 80);
  }

  args(close: string): Arg[] {
    const out: Arg[] = [];
    while (this.i < this.toks.length && !this.isOp(close)) {
      let label: string | undefined;
      const a = this.peek();
      if (a?.t === "id" && this.isOp(":", 1)) { label = a.v; this.i += 2; }
      out.push({ ...(label ? { label } : {}), value: this.expr() });
      if (!this.eatOp(",")) break;
    }
    this.eatOp(close);
    return out;
  }

  expr(): Val {
    let left = this.postfix();
    // ranges (`"1.0.0"..<"2.0.0"`); other binary operators are not part of a manifest's data
    if (this.peek()?.t === "op" && (this.isOp("..<") || this.isOp("..."))) {
      const op = (this.peek() as { v: string }).v;
      this.i++;
      left = { k: "range", lo: left, hi: this.postfix(), op };
    } else if (this.isOp("+")) {
      // array concatenation: both sides are read; a side that is not data (`XcodeSupport.targets`) is reported when used
      this.i++;
      left = { k: "concat", parts: [left, this.expr()] };
    } else if (this.isOp("+=")) {
      const text = this.skipUntilBalanced();
      this.problems.push(`an expression with an operator (${text}) was not evaluated`);
    } else if (this.isOp("?")) {
      // `condition ? [] : [...]`: the condition is not evaluated; both branches are what the manifest can declare
      this.i++;
      const then = this.expr();
      if (this.eatOp(":")) left = { k: "concat", parts: [then, this.expr()] };
    }
    return left;
  }

  postfix(): Val {
    let v = this.primary();
    for (;;) {
      if (this.isOp(".")) {
        this.i++;
        const id = this.peek();
        if (id?.t !== "id") break;
        this.i++;
        if (this.isOp("(")) { this.i++; v = { k: "member", name: id.v, base: v, args: this.args(")") }; }
        else v = { k: "member", name: id.v, base: v };
        continue;
      }
      if (this.isOp("(") && v.k === "ref") { this.i++; v = { k: "call", name: v.v, args: this.args(")") }; continue; }
      if (this.isOp("[")) { // subscript or trailing array: not data
        const text = this.skipGroup();
        this.problems.push(`an unsupported subscript (${text})`);
        v = { k: "unknown", text };
        continue;
      }
      if (this.isOp("{")) { // trailing closure
        this.skipClosure();
        this.problems.push("a closure inside the manifest was not evaluated");
        continue;
      }
      break;
    }
    return v;
  }

  skipClosure(): void {
    let depth = 0;
    while (this.i < this.toks.length) {
      const t = this.toks[this.i++]!;
      if (t.t === "op" && t.v === "{") depth++;
      else if (t.t === "op" && t.v === "}" && --depth === 0) return;
    }
  }

  primary(): Val {
    const t = this.peek();
    if (!t) return { k: "unknown", text: "end of file" };
    if (t.t === "str") { this.i++; return { k: "str", v: t.v, interpolated: t.interpolated }; }
    if (t.t === "num") { this.i++; return { k: "num", v: t.v }; }
    if (t.t === "id") { this.i++; return { k: "ref", v: t.v }; }
    if (t.t === "op" && t.v === ".") {
      this.i++;
      const id = this.peek();
      if (id?.t !== "id") return { k: "unknown", text: "." };
      this.i++;
      if (this.isOp("(")) { this.i++; return { k: "member", name: id.v, args: this.args(")") }; }
      return { k: "member", name: id.v };
    }
    if (t.t === "op" && t.v === "[") {
      this.i++;
      const items: Val[] = [];
      while (this.i < this.toks.length && !this.isOp("]")) {
        const dir = this.peek();
        if (dir?.t === "dir") { this.skipDirective(); continue; }
        if (this.isOp(":")) { this.i++; continue; } // empty dictionary `[:]`
        items.push(this.expr());
        if (!this.eatOp(",")) break;
      }
      // a dictionary literal (`["a": 1]`) is not data we use
      if (this.isOp(":")) { this.skipUntilBalanced(); this.problems.push("a dictionary literal was not read"); }
      this.eatOp("]");
      return { k: "array", items };
    }
    if (t.t === "op" && t.v === "(") { // parenthesised expression or tuple
      this.i++;
      const inner = this.expr();
      this.eatOp(")");
      return inner;
    }
    if (t.t === "dir") { this.skipDirective(); return { k: "unknown", text: t.v }; }
    const text = this.skipUntilBalanced();
    if (this.i === this.toks.length || text === "") this.i++;
    return { k: "unknown", text };
  }

  /** `#if … #endif` inside an array: conditional content is not evaluated. */
  skipDirective(): void {
    const first = this.toks[this.i] as { v: string };
    this.problems.push(`conditional compilation (${first.v}) in the manifest was not evaluated`);
    this.i++;
    if (first.v !== "#if") return;
    let depth = 1;
    while (this.i < this.toks.length && depth > 0) {
      const t = this.toks[this.i++]!;
      if (t.t === "dir") { if (t.v === "#if") depth++; else if (t.v === "#endif") depth--; }
    }
  }
}

// ---- reading the Package(...) value ----------------------------------------------------------

const TARGET_TYPE = new Map<string, string>([
  ["target", "regular"], ["executableTarget", "executable"], ["testTarget", "test"], ["systemLibrary", "system"],
  ["binaryTarget", "binary"], ["plugin", "plugin"], ["macro", "macro"],
]);

export function parsePackageManifest(source: string, fallbackName: string): ManifestFacts {
  const issues: string[] = [];
  const parser = new Parser(lex(source));
  const env = new Map<string, Val>();
  let packageCall: Val | undefined;
  const toks = parser.toks;

  // Top level: `let x = <expr>` constants and the `Package(...)` initialiser.
  while (parser.i < toks.length) {
    const t = parser.peek()!;
    if (t.t === "dir") {
      issues.push(`conditional compilation (${t.v}) at the top of the manifest was not evaluated`);
      parser.i++;
      continue;
    }
    if (t.t === "id" && (t.v === "let" || t.v === "var") && parser.peek(1)?.t === "id") {
      const name = (parser.peek(1) as { v: string }).v;
      parser.i += 2;
      if (parser.isOp(":")) { parser.i++; parser.postfix(); while (parser.eatOp("?") || parser.eatOp("]")) { /* type suffixes */ } }
      if (parser.eatOp("=")) {
        const value = parser.expr();
        if (value.k === "call" && value.name === "Package") packageCall = value;
        else env.set(name, value);
      }
      continue;
    }
    if (t.t === "id" && t.v === "Package" && parser.isOp("(", 1)) {
      parser.i += 2;
      packageCall = { k: "call", name: "Package", args: parser.args(")") };
      continue;
    }
    // `targets += [...]` / `targets.append(...)` on a manifest variable (also inside `if` blocks: not evaluated, read)
    if (t.t === "id" && env.has(t.v) && (parser.isOp("+=", 1) || (parser.isOp(".", 1) && (parser.peek(2) as { v?: string })?.v === "append" && parser.isOp("(", 3)))) {
      const appendCall = !parser.isOp("+=", 1);
      parser.i += appendCall ? 4 : 2;
      const added: Val = appendCall ? { k: "array", items: parser.args(")").map((a) => a.value) } : parser.expr();
      env.set(t.v, { k: "concat", parts: [env.get(t.v)!, added] });
      continue;
    }
    // `package.targets.append(...)`, `package.dependencies += [...]`, functions, imports, …
    if (t.t === "id" && (t.v === "package" || t.v === "Package") && parser.isOp(".", 1)) {
      issues.push("the manifest changes the package after creating it (e.g. `package.targets.append`); that is not evaluated");
    }
    parser.i++;
  }
  issues.push(...parser.problems);

  const resolve = (v: Val | undefined, depth = 0): Val | undefined => {
    if (v?.k === "ref" && depth < 8) { const bound = env.get(v.v); if (bound) return resolve(bound, depth + 1); }
    return v;
  };
  const str = (v: Val | undefined, what: string): string | undefined => {
    const r = resolve(v);
    if (r?.k === "str" && !r.interpolated) return r.v;
    if (r?.k === "str") { issues.push(`${what}: a string with an interpolation was not evaluated`); return undefined; }
    if (r) issues.push(`${what}: not a string literal`);
    return undefined;
  };
  const arg = (call: { args?: Arg[] }, label: string): Val | undefined => call.args?.find((a) => a.label === label)?.value;
  const list = (v: Val | undefined, what: string): Val[] => {
    const r = resolve(v);
    if (!r) return [];
    if (r.k === "array") return r.items.map((x) => resolve(x)!).filter(Boolean);
    if (r.k === "concat") return r.parts.flatMap((x) => list(x, what));
    issues.push(`${what}: not an array literal`);
    return [];
  };
  // `.target(...)` and `Target.target(...)` read alike
  const asCall = (v: Val): { name: string; args: Arg[] } | undefined => (v.k === "member" ? { name: v.name, args: v.args ?? [] } : v.k === "call" ? { name: v.name, args: v.args } : undefined);

  if (!packageCall || packageCall.k !== "call") {
    return { name: fallbackName, targets: [], products: [], dependencies: [], productPackages: [], issues: [...new Set([...issues, "no `Package(...)` initialiser was found at the top level of the manifest"])] };
  }
  const pkg = packageCall;
  const name = str(arg(pkg, "name"), "package name") ?? fallbackName;

  const productPackages: ManifestFacts["productPackages"] = [];
  const targetRefName = (v: Val): string | undefined => {
    const r = resolve(v);
    if (!r) return undefined;
    if (r.k === "str") return r.interpolated ? undefined : r.v;
    const c = asCall(r);
    if (c?.name === "product") {
      const product = str(arg(c, "name") ?? c.args.find((a) => !a.label)?.value, "dependency .product"), pk = arg(c, "package") ? str(arg(c, "package"), "dependency .product package") : undefined;
      if (product && pk && !productPackages.some((x) => x.product === product && x.package === pk)) productPackages.push({ product, package: pk });
    }
    if (c && (c.name === "target" || c.name === "byName" || c.name === "product")) return str(arg(c, "name") ?? c.args.find((a) => !a.label)?.value, `dependency .${c.name}`);
    issues.push("a target dependency has a form that was not read");
    return undefined;
  };

  const targets: ManifestTarget[] = [];
  for (const item of list(arg(pkg, "targets"), "targets")) {
    const c = asCall(item);
    const type = c ? TARGET_TYPE.get(c.name) : undefined;
    if (!c || !type) { issues.push("a target is not a literal `.target(...)`-style call"); continue; }
    const tName = str(arg(c, "name"), "target name");
    if (!tName) continue;
    const path = arg(c, "path") ? str(arg(c, "path"), `target ${tName} path`) : undefined;
    const deps = list(arg(c, "dependencies"), `target ${tName} dependencies`).map(targetRefName).filter((d): d is string => !!d);
    const publicHeadersPath = arg(c, "publicHeadersPath") ? str(arg(c, "publicHeadersPath"), `target ${tName} publicHeadersPath`) : undefined;
    const exclude = arg(c, "exclude") ? list(arg(c, "exclude"), `target ${tName} exclude`).map((x) => (x.k === "str" && !x.interpolated ? x.v : undefined)).filter((x): x is string => !!x) : [];
    targets.push({ name: tName, type, ...(path ? { path } : {}), ...(exclude.length ? { exclude } : {}), dependencies: deps, ...(publicHeadersPath ? { publicHeadersPath } : {}) });
  }

  const products: ManifestProduct[] = [];
  for (const item of list(arg(pkg, "products"), "products")) {
    const c = asCall(item);
    if (!c || !["library", "executable", "plugin", "snippet"].includes(c.name)) { issues.push("a product is not a literal `.library(...)`-style call"); continue; }
    const pName = str(arg(c, "name"), "product name");
    if (!pName) continue;
    const ts = list(arg(c, "targets"), `product ${pName} targets`).map((x) => (x.k === "str" && !x.interpolated ? x.v : undefined)).filter((x): x is string => !!x);
    products.push({ name: pName, type: c.name, targets: ts });
  }

  const requirementText = (c: { args: Arg[] }): string | undefined => {
    const lits = (v: Val | undefined): string | undefined => { const r = resolve(v); return r?.k === "str" ? r.v : undefined; };
    for (const a of c.args) {
      const label = a.label;
      if (label === "from") return `from ${lits(a.value) ?? "?"}`;
      if (label === "exact") return `exact ${lits(a.value) ?? "?"}`;
      if (label === "branch") return `branch ${lits(a.value) ?? "?"}`;
      if (label === "revision") return `revision ${lits(a.value) ?? "?"}`;
      if (label === "name" || label === "url" || label === "path") continue;
      const r = resolve(a.value);
      if (r?.k === "range") return `${lits(r.lo) ?? "?"}${r.op}${lits(r.hi) ?? "?"}`;
      if (r) {
        const rc = asCall(r);
        if (rc && ["upToNextMajor", "upToNextMinor"].includes(rc.name)) return `${rc.name} ${lits(arg(rc, "from")) ?? "?"}`;
        if (rc && ["exact", "branch", "revision"].includes(rc.name)) return `${rc.name} ${lits(rc.args[0]?.value) ?? "?"}`;
        if (rc) return rc.name;
      }
    }
    return undefined;
  };
  const dependencies: ManifestDependency[] = [];
  for (const item of list(arg(pkg, "dependencies"), "dependencies")) {
    const c = asCall(item);
    if (!c || c.name !== "package") { issues.push("a package dependency is not a literal `.package(...)` call"); continue; }
    const url = arg(c, "url") ? str(arg(c, "url"), "dependency url") : undefined;
    const path = arg(c, "path") ? str(arg(c, "path"), "dependency path") : undefined;
    if (!url && !path) continue;
    const requirement = requirementText(c);
    dependencies.push({ ...(url ? { url } : {}), ...(path ? { path } : {}), ...(requirement ? { requirement } : {}) });
  }

  return { name, targets, products, dependencies, productPackages, issues: [...new Set(issues)] };
}
