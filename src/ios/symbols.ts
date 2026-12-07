// Symbol table and name resolution for iOS projects.
//
// Identity: SCIP-style module-qualified names (see model/nodes.ts). Extensions are merged into the type they extend:
// members declared in an extension (any file, any module) belong to the extended type; conformances an extension adds
// are the type's conformances. Types with the same qualified name in the same module get a file suffix (private
// duplicates); overloads are told apart by argument labels.
//
// Resolution follows Swift's lookup order: enclosing types (innermost first), the file's module, project modules the
// file imports (or its target depends on), then the framework table for SDK / third-party names. A name that matches
// nothing stays external. When a compiler index is present, a reference is resolved by the index occurrence at the
// same line:col first; syntax resolution answers only where the index has nothing (it never denies).
import { ids } from "../model/nodes.js";
import { externalType, guessModule, knownExternal, objcRuntimeAlias } from "./frameworks.js";
import { has, ROLE, TYPE_SYMBOL_KINDS, usrKey, usrModule, usrWithoutModule, type IOcc } from "./index/indexstore.js";
import type { GeneratedDecl, MacroExpansion } from "./macros.js";
import type { ObjcDecl } from "./objc/reader.js";
import { fileTargetIds, otherPlatformOnlyFile, type ProjectFacts } from "./project/project.js";
import { isTypeDecl, type SAttr, type SDecl, type SFile } from "./syntax/types.js";

export type DeclKind = "class" | "struct" | "enum" | "protocol" | "actor" | "typealias";

/** `superclass`: the `Base` of an Objective-C `@interface X : Base` (its protocol list follows). */
export interface Supertype { text: string; file: string; line: number; viaExtension: boolean; decl?: number; superclass?: boolean }

export interface TypeSym {
  id: string;
  name: string;
  q: string;
  module: string;
  file: string;
  line: number;
  endLine: number;
  declKind: DeclKind;
  language: "swift" | "objc";
  attrs: SAttr[];
  mods: string[];
  gen?: string;
  aliasOf?: string;
  inherits: Supertype[];
  members: MemberSym[];
  /** Syntax declarations that make up the type: its own and its extensions'. */
  parts: { file: string; decl: number }[];
  /** Enclosing type (nesting). */
  parent?: string;
  bodyRoot?: string;
  /** Set on types a macro generates (not in source). */
  generatedBy?: string;
}

export interface MemberSym {
  id: string;
  kind: "func" | "init" | "var" | "case" | "subscript" | "deinit";
  name: string;
  sig?: string;
  /** Owning project type id; undefined for top-level and for members of extensions on external types. */
  owner?: string;
  ownerQ?: string;
  module: string;
  file: string;
  decl: SDecl;
}

export interface Resolution { id: string; external: boolean; confidence: number; via: "index" | "syntax" | "table" }

interface Ctx { file: string; module: string; typeChain: string[]; visible: Set<string>; imports: Set<string>; claimed: boolean }

const EMPTY_SET: ReadonlySet<string> = new Set();
const MODULE_QUALIFIERS = new Set(["Swift", "SwiftUI", "UIKit", "Foundation", "Combine", "SwiftData", "CoreData", "MapKit", "WidgetKit", "AppIntents", "Observation"]);

/** `UIHostingController<SettingsView>` → base + generic args; `[Foo]` → Foo; strips ?, !, some, any, attributes. */
export function parseTypeText(text: string): { base: string; qualifier?: string; args: string[] } | undefined {
  let t = text.trim().replace(/^@\w+(\([^)]*\))?\s+/, "").replace(/^(some|any|inout|borrowing|consuming)\s+/, "").replace(/[?!]+$/, "").trim();
  if (t.startsWith("~")) return undefined;
  if (t.startsWith("[") && t.endsWith("]")) { const inner = t.slice(1, -1); if (inner.includes(":")) return undefined; return parseTypeText(inner); }
  if (t.startsWith("(")) {
    // `(any WatchSession)?`, `(some View)`: one parenthesised type is that type; a tuple or a function type is none (PG-105)
    let depth = 0, end = -1, comma = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i]!;
      if ("<[(".includes(ch)) depth++;
      else if (">])".includes(ch)) { depth--; if (depth === 0) { end = i; break; } }
      else if (ch === "," && depth === 1) comma = true;
    }
    if (end !== t.length - 1 || comma) return undefined;
    return parseTypeText(t.slice(1, -1));
  }
  let args: string[] = [];
  const lt = t.indexOf("<");
  if (lt > 0 && t.endsWith(">")) {
    const inner = t.slice(lt + 1, -1);
    let depth = 0, cur = "";
    for (const ch of inner) { if (ch === "<" || ch === "[" || ch === "(") depth++; if (ch === ">" || ch === "]" || ch === ")") depth--; if (ch === "," && depth === 0) { args.push(cur.trim()); cur = ""; } else cur += ch; }
    if (cur.trim()) args.push(cur.trim());
    t = t.slice(0, lt);
  }
  if (!/^[A-Za-z_][\w.]*$/.test(t)) return undefined;
  const parts = t.split(".");
  const base = parts.pop()!;
  const qualifier = parts.length ? parts.join(".") : undefined;
  return { base, ...(qualifier ? { qualifier } : {}), args };
}

/** `A & B & C` → its sides, split at the top level only (generic arguments keep their own `&`). */
export function splitComposition(text: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of text) { if ("<[(".includes(ch)) depth++; if (">])".includes(ch)) depth--; if (ch === "&" && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** An Objective-C method or property, from the compiler index (clang records .m / .mm / .h in the same store). */
export interface ObjcMemberSym { id: string; kind: "func" | "var" | "case"; name: string; static: boolean; /** a C function (no class) */ c?: boolean; owner?: string; ownerQ: string; module: string; file: string; line: number; endLine: number; usr: string }
const OBJC_MEMBER_USR = /^c:(?:@M@[^@]+@)?objc\((cs|pl)\)([A-Za-z_]\w*)\((im|cm|py|cpy)\)(.+)$/;
const OBJC_MEMBER_KINDS = new Set(["instanceMethod", "classMethod", "instanceProperty", "classProperty"]);
const CPP_MEMBER_KINDS = new Set(["instanceMethod", "staticMethod", "constructor", "destructor", "conversionFunction"]);
const CPP_MEMBER_USR = /^c:(?:@N@\w+)*@S@(\w+)(?:>#[^@]*)?@F@/;

/** A member-level syntax declaration before its id is decided: `base` is its id without disambiguators. */
interface PendingMember { file: string; d: SDecl; parent: SDecl | undefined; owner: string | undefined; ownerQ: string | undefined; module: string; base: string; types: string }

/**
 * Member ids by spelling alone: parameter types when one base has several (`[Int]`), then a file suffix when the id is
 * taken in another file; the same id twice in one file is one member (#if branches).
 */
function memberIdsBySpelling(pm: PendingMember[], classOf?: (i: number) => string): string[] {
  const variants = new Map<string, Set<string>>();
  pm.forEach((c, i) => (variants.get(c.base) ?? variants.set(c.base, new Set()).get(c.base)!).add(classOf ? classOf(i) : c.types));
  const typesOfClass = new Map<string, string>();
  if (classOf) pm.forEach((c, i) => { if (!typesOfClass.has(classOf(i))) typesOfClass.set(classOf(i), c.types); });
  const spelled = pm.map((c, i) => {
    const v = variants.get(c.base)!;
    if (v.size <= 1) return c.base;
    if (!classOf) return `${c.base}[${c.types}]`;
    // several symbols: parameter types tell them apart only when they differ
    const types = new Set([...v].map((k) => typesOfClass.get(k)));
    return types.size > 1 ? `${c.base}[${typesOfClass.get(classOf(i))}]` : c.base;
  });
  const firstFile = new Map<string, string>();
  return spelled.map((id, i) => {
    const f = firstFile.get(id);
    if (f === undefined) { firstFile.set(id, pm[i]!.file); return id; }
    return f !== pm[i]!.file ? `${id}@${pm[i]!.file}` : id;
  });
}

/** A short, stable hash (the last-resort disambiguator of two symbols nothing readable tells apart). */
function hash6(s: string): string { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, "0").slice(0, 6); }

export class SymbolTable {
  /** Objective-C members the index defines in project files (attachObjcIndex). */
  objcMembers: ObjcMemberSym[] = [];
  /** Objective-C member node → where the index saw it declared or defined (a header declaring it public makes it exported). */
  objcDeclSites = new Map<string, { file: string; line: number }[]>();
  types: TypeSym[] = [];
  members: MemberSym[] = [];
  typeById = new Map<string, TypeSym>();
  memberById = new Map<string, MemberSym>();
  /** "file#declIndex" → node id (type, member, or the extended type for an extension decl). */
  declNode = new Map<string, string>();
  /** module → q → types */
  private byModuleQ = new Map<string, Map<string, TypeSym[]>>();
  private byQ = new Map<string, TypeSym[]>();
  /** owner type id → member name → members */
  membersByOwner = new Map<string, Map<string, MemberSym[]>>();
  /** module → top-level functions by name */
  private topFuncs = new Map<string, MemberSym[]>();
  /** Index join: usr → node, position → occurrences. */
  usrNode = new Map<string, string>();
  private pos = new Map<string, IOcc[]>();
  indexedFiles = new Set<string>();
  externals = new Map<string, { module: string; name: string; kind?: string }>();
  /** Declarations that known macros generate (not in source); generated types are also in typeById. */
  generated: GeneratedDecl[] = [];
  generatedTypes: TypeSym[] = [];
  private generatedInFile = new Map<string, GeneratedDecl[]>();
  macroExpansion?: MacroExpansion;
  /** Table predictions the compiler index confirmed (matched to an index definition). */
  indexConfirmed = new Set<string>();
  /** Macro expansions discovered in the index that the table did not predict (any macro). */
  indexGenerated: GeneratedDecl[] = [];

  /** Types Xcode generates from .intentdefinition files (code refers to them; their source is in DerivedData). */
  intentTypes = new Map<string, string>(); // name → type id
  addIntentTypes(defs: { file: string; generated: { name: string; kind: "class" | "protocol" | "enum"; base?: string }[] }[], languageOf: (file: string) => "swift" | "objc") {
    for (const d of defs) for (const g of d.generated) {
      const module = this.moduleOf(d.file);
      const id = ids.type(module, g.name);
      if (this.typeById.has(id) || this.intentTypes.has(g.name)) continue;
      const t: TypeSym = { id, name: g.name, q: g.name, module, file: d.file, line: 1, endLine: 1, declKind: g.kind, language: languageOf(d.file), attrs: [], mods: [],
        inherits: g.base ? [{ text: g.base, file: d.file, line: 1, viaExtension: false }] : [], members: [], parts: [], generatedBy: "intentdefinition" };
      this.types.push(t);
      this.typeById.set(id, t);
      const mq = this.byModuleQ.get(module) ?? this.byModuleQ.set(module, new Map()).get(module)!;
      (mq.get(t.q) ?? mq.set(t.q, []).get(t.q)!).push(t);
      (this.byQ.get(t.q) ?? this.byQ.set(t.q, []).get(t.q)!).push(t);
      this.intentTypes.set(g.name, id);
    }
  }
  /** Index symbols of generated intent types (defined outside the workspace): matched by name. */
  private mapIntentUsrs(byFile: Map<string, IOcc[]>) {
    if (!this.intentTypes.size) return;
    for (const occs of byFile.values()) for (const o of occs) {
      if (!TYPE_SYMBOL_KINDS.has(o.kind) || this.usrNode.has(o.usr)) continue;
      const id = this.intentTypes.get(o.name);
      if (id) { this.usrNode.set(o.usr, id); if (!this.nodeUsr.has(id)) this.nodeUsr.set(id, usrKey(o.usr)); }
    }
  }

  addGenerated(exp: MacroExpansion) {
    this.macroExpansion = exp;
    for (const g of exp.generated) {
      this.generated.push(g);
      (this.generatedInFile.get(g.file) ?? this.generatedInFile.set(g.file, []).get(g.file)!).push(g);
      if (g.kind !== "type") continue;
      const t: TypeSym = { id: g.id, name: g.name, q: g.qname, module: g.module, file: g.file, line: g.line, endLine: g.line, declKind: g.declKind as DeclKind, language: "swift", attrs: [], mods: [], inherits: [], members: [], parts: [], generatedBy: g.macro };
      this.generatedTypes.push(t);
      this.typeById.set(t.id, t);
    }
  }
  projectModules = new Set<string>();

  /**
   * The compiler's USR of each node the index resolved (types, functions, properties, enum cases; Swift and
   * Objective-C), in its module-free form (`usrKey`): a secondary key beside the readable id (as in SCIP). It tells
   * overloads apart by the compiler's identity rather than by spelling, and matches a node across commits when its
   * readable id changed (a rename or move: graph/delta.ts).
   */
  nodeUsr = new Map<string, string>();
  /** "file#declIndex" → the USR key of the index definition that syntax declaration is (Swift; from the constructor's index). */
  private declUsr = new Map<string, string>();
  /** How member identity was decided (logged by the build): suffixes, and what the spelling alone would have given. */
  identityStats = { members: 0, typeSuffixed: 0, fileSuffixed: 0, splitByUsr: 0, mergedByUsr: 0, objcClassSide: 0, bySpelling: { typeSuffixed: 0, fileSuffixed: 0, mergedDistinct: 0 } };

  /** `swiftIndex`: the Swift files' index occurrences, when there is an index: member identity then follows the compiler's USRs. */
  constructor(readonly project: ProjectFacts, readonly files: Map<string, SFile>, objc: ObjcDecl[], swiftIndex?: Map<string, IOcc[]>) {
    for (const t of project.targets) this.projectModules.add(t.moduleName);
    this.projectModules.add(project.unclaimedModule);
    if (swiftIndex) this.matchDeclUsrs(swiftIndex);
    this.build(objc);
  }

  /** Index definitions matched to the syntax declarations they are (the innermost declaration of that name containing the line). */
  private matchDeclUsrs(byFile: Map<string, IOcc[]>) {
    for (const [file, occs] of byFile) {
      const f = this.files.get(file);
      if (!f) continue;
      for (const o of occs) {
        if (!has(o.roles, ROLE.definition) || has(o.roles, ROLE.implicit) || o.kind === "extension") continue;
        if (o.rels.some((r) => has(r.roles, ROLE.accessorOf)) || /^(getter|setter|_modify|_read|modify|read|willSet|didSet|init):/.test(o.name)) continue;
        const d = this.matchDecl(f, o);
        if (d && !this.declUsr.has(`${file}#${d.i}`)) this.declUsr.set(`${file}#${d.i}`, usrKey(o.usr));
      }
    }
  }

  /**
   * Member ids where the compiler's USR says what is one symbol. A declaration the index has no definition for (an
   * inactive #if branch, a file the indexed scheme did not compile) is the indexed declaration with its base and
   * parameter types, else it is known by its spelling only.
   */
  private memberIdsByUsr(pm: PendingMember[], usrOf: (c: PendingMember) => string | undefined): string[] {
    const keyed = new Map<string, string>();
    for (const c of pm) { const u = usrOf(c); if (u && !keyed.has(`${c.base}|${c.types}`)) keyed.set(`${c.base}|${c.types}`, u); }
    const cls = pm.map((c) => usrOf(c) ?? keyed.get(`${c.base}|${c.types}`) ?? `t:${c.types}`);
    const ids = memberIdsBySpelling(pm, (i) => cls[i]!);
    // one id, several symbols (one file): told apart by what the parameters' spelling does not show
    const byId = new Map<string, number[]>();
    ids.forEach((id, i) => (byId.get(id) ?? byId.set(id, []).get(id)!).push(i));
    const isStatic = (d: SDecl) => (d.mods ?? []).some((m) => m === "static" || m === "class");
    // static or not; declared in an extension (a protocol's default implementation beside its requirement); return type; generic clause
    // (an initializer has no return type to tell; generic constraints include the where clauses of the declaration and its extension)
    const dims: ((c: PendingMember) => string)[] = [(c) => (isStatic(c.d) ? "static" : ""), (c) => (c.parent?.k === "extension" ? "extension" : ""),
      (c) => (c.d.k === "init" ? "" : `->${(c.d.ret ?? c.d.t ?? "Void").replace(/\s+/g, "")}`),
      (c) => [c.d.gen, c.d.whereClause, c.parent?.k === "extension" ? c.parent.whereClause : undefined].filter(Boolean).join(" ")];
    for (const [id, idx] of byId) {
      const classes = [...new Set(idx.map((i) => cls[i]!))];
      if (classes.length < 2) continue;
      const rep = new Map(classes.map((k) => [k, pm[idx.find((i) => cls[i] === k)!]!]));
      let used = 1;
      const tag = (k: string) => dims.slice(0, used).map((f) => f(rep.get(k)!)).filter(Boolean).join(" ");
      while (used < dims.length && new Set(classes.map(tag)).size < classes.length) used++;
      const tags = classes.map(tag);
      const final = classes.map((k, j) => (tags.indexOf(tags[j]!) !== tags.lastIndexOf(tags[j]!) ? `${tags[j] ? `${tags[j]} ` : ""}~${hash6(k)}` : tags[j]!));
      for (const i of idx) {
        const t = final[classes.indexOf(cls[i]!)]!;
        if (!t) continue;
        const fileSuffix = `@${pm[i]!.file}`;
        ids[i] = id.endsWith(fileSuffix) ? `${id.slice(0, -fileSuffix.length)}{${t}}${fileSuffix}` : `${id}{${t}}`;
      }
      this.identityStats.splitByUsr += classes.length - 1;
    }
    return ids;
  }

  moduleOf(file: string): string { return this.project.fileModule.get(file) ?? this.project.unclaimedModule; }

  private build(objc: ObjcDecl[]) {
    // pass 1: type declarations
    const pending: TypeSym[] = [];
    for (const [file, f] of this.files) {
      const module = this.moduleOf(file);
      for (const d of f.decls) {
        if (!isTypeDecl(d)) continue;
        const parentDecl = d.p >= 0 ? f.decls[d.p] : undefined;
        pending.push({
          id: "", name: d.n, q: d.q, module, file, line: d.l, endLine: d.el, declKind: d.k as DeclKind, language: "swift",
          attrs: d.attrs ?? [], mods: d.mods ?? [], ...(d.gen ? { gen: d.gen } : {}), ...(d.k === "typealias" && d.t ? { aliasOf: d.t } : {}),
          inherits: (d.inh ?? []).map((text) => ({ text, file, line: d.l, viaExtension: false, decl: d.i })), members: [], parts: [{ file, decl: d.i }],
          ...(parentDecl && (isTypeDecl(parentDecl) || parentDecl.k === "extension") ? { parent: `${file}#${parentDecl.i}` } : {}),
          // (bodyRoot comes from the body member, set after pass 2)
        });
      }
    }
    for (const o of objc) {
      if (o.kind === "category") continue;
      const module = this.moduleOf(o.file);
      pending.push({
        id: "", name: o.name, q: o.name, module, file: o.file, line: o.line, endLine: o.line, declKind: o.kind, language: "objc",
        attrs: [], mods: [], inherits: [...(o.superclass ? [{ text: o.superclass, file: o.file, line: o.line, viaExtension: false, superclass: true }] : []), ...o.protocols.map((text) => ({ text, file: o.file, line: o.line, viaExtension: false }))], members: [], parts: [],
      });
    }
    // identity with collision suffixes. Objective-C: a class is declared in .h and again in .m (@interface X () is a
    // category); keep one node per name, preferring the header.
    const key = (t: TypeSym) => `${t.module}|${t.q}`;
    const groups = new Map<string, TypeSym[]>();
    for (const t of pending) (groups.get(key(t)) ?? groups.set(key(t), []).get(key(t))!).push(t);
    for (const [, g] of groups) {
      const swift = g.filter((t) => t.language === "swift");
      // a C struct or enum defined in a source file (.c, .m, .cpp) belongs to that translation unit: two such definitions
      // in different files are two types (Damus vendors ccan's tal.c twice), not one declared twice (PG-102)
      const unit = (t: TypeSym) => (t.declKind === "struct" || t.declKind === "enum") && !/\.(h|hh|hpp|hxx)$/.test(t.file);
      const local = g.filter((t) => t.language === "objc" && unit(t));
      const objcs = g.filter((t) => t.language === "objc" && !unit(t));
      if (objcs.length > 1) {
        // the header, preferring one a target compiles for a platform other than macOS (a macOS-only declaration of the
        // same name is AppKit code), then one outside test folders
        const rank = (t: TypeSym) => (t.file.endsWith(".h") ? 0 : 8) + (otherPlatformOnlyFile(this.project, t.file) ? 4 : 0) + (fileTargetIds(this.project, t.file).length ? 0 : 2) + (/(^|\/)Tests?\//.test(t.file) ? 1 : 0);
        const keep = objcs.reduce((a, b) => (rank(b) < rank(a) ? b : a));
        for (const o of objcs) if (o !== keep) { keep.inherits.push(...o.inherits.filter((i) => !keep.inherits.some((k) => k.text === i.text))); }
        objcs.splice(0, objcs.length, keep);
      }
      const all = [...swift, ...objcs, ...local.filter((t, i) => local.findIndex((x) => x.file === t.file) === i)];
      const files = new Set(all.map((t) => t.file));
      for (const t of all) {
        t.id = ids.type(t.module, t.q) + (files.size > 1 && all.length > 1 ? `@${t.file}` : "");
        if (this.typeById.has(t.id)) continue; // same file, same name (#if branches): first wins
        this.typeById.set(t.id, t);
        this.types.push(t);
        const mq = this.byModuleQ.get(t.module) ?? this.byModuleQ.set(t.module, new Map()).get(t.module)!;
        (mq.get(t.q) ?? mq.set(t.q, []).get(t.q)!).push(t);
        (this.byQ.get(t.q) ?? this.byQ.set(t.q, []).get(t.q)!).push(t);
        for (const p of t.parts) this.declNode.set(`${p.file}#${p.decl}`, t.id);
      }
    }
    for (const t of this.types) if (t.parent) t.parent = this.declNode.get(t.parent);
    // Objective-C categories add protocols to their class
    for (const o of objc) if (o.kind === "category" && o.protocols.length) {
      const t = this.findType(o.name, this.ctx(o.file, -1));
      if (t) for (const p of o.protocols) t.inherits.push({ text: p, file: o.file, line: o.line, viaExtension: true });
    }
    // pass 2: extensions → extended type; members
    const pendingMembers: PendingMember[] = [];
    for (const [file, f] of this.files) {
      const module = this.moduleOf(file);
      for (const d of f.decls) {
        if (d.k !== "extension") continue;
        const t = this.resolveExtended(d.n, file);
        if (t) {
          this.declNode.set(`${file}#${d.i}`, t.id);
          t.parts.push({ file, decl: d.i });
          for (const text of d.inh ?? []) t.inherits.push({ text, file, line: d.l, viaExtension: true, decl: d.i });
        }
      }
      for (const d of f.decls) {
        if (!["func", "init", "var", "case", "subscript"].includes(d.k)) continue;
        const parent = d.p >= 0 ? f.decls[d.p] : undefined;
        let owner: string | undefined;
        let ownerQ: string | undefined;
        if (parent) {
          if (isTypeDecl(parent)) { owner = this.declNode.get(`${file}#${parent.i}`); ownerQ = parent.q; }
          else if (parent.k === "extension") { owner = this.declNode.get(`${file}#${parent.i}`); ownerQ = owner ? this.typeById.get(owner)!.q : parent.n; }
          else continue; // members of members (accessors are not decls; nested funcs are not member-level)
        }
        const base = d.k === "var" ? ids.prop(module, ownerQ, d.n) : d.k === "case" ? ids.enumCase(module, ownerQ ?? "_", d.n) : ids.func(module, ownerQ, d.sig ?? `${d.n}()`);
        const types = d.k === "func" || d.k === "init" || d.k === "subscript" ? (d.params ?? []).map((x) => (x.t ?? "_").replace(/\s+/g, "")).join(",") : "";
        pendingMembers.push({ file, d, parent, owner, ownerQ, module, base, types });
      }
    }
    // overloads: declarations with one name and argument labels but different parameter types are different members,
    // told apart by their parameter types (`f:M/T#f(_:)[Int]`); the same declaration twice (#if branches) stays one.
    // With an index, the compiler's USR decides what is one symbol: declarations it gives one USR are one member
    // whatever their spelling (`[Int]` / `Array<Int>`), and declarations in one file the spelling cannot tell apart (a
    // static and an instance `make()`, overloads by return type or generic constraint) are separate members, told apart
    // by `{static}`, `{->Int}`, `{<T: A>}` (a hash of the USR as the last resort). Without an index, the spelling decides.
    const usrOf = (c: PendingMember) => this.declUsr.get(`${c.file}#${c.d.i}`);
    const bySpelling = memberIdsBySpelling(pendingMembers);
    const finalIds = this.declUsr.size ? this.memberIdsByUsr(pendingMembers, usrOf) : bySpelling;
    const st = this.identityStats;
    const suffixes = (xs: string[]) => {
      const seen = new Set<string>();
      let typeSuffixed = 0, fileSuffixed = 0;
      xs.forEach((id, i) => {
        if (seen.has(id)) return;
        seen.add(id);
        const f = `@${pendingMembers[i]!.file}`;
        const bare = (id.endsWith(f) ? id.slice(0, -f.length) : id).replace(/\{[^}]*\}$/, "");
        if (id.endsWith(f)) fileSuffixed++;
        if (bare.endsWith("]")) typeSuffixed++;
      });
      return { distinct: seen.size, typeSuffixed, fileSuffixed };
    };
    { // what the spelling alone gives, against the index's answer
      const usrsOf = new Map<string, Set<string>>();
      bySpelling.forEach((id, i) => { const u = usrOf(pendingMembers[i]!); if (u) (usrsOf.get(id) ?? usrsOf.set(id, new Set()).get(id)!).add(u); });
      const a = suffixes(bySpelling), b = suffixes(finalIds);
      st.bySpelling = { typeSuffixed: a.typeSuffixed, fileSuffixed: a.fileSuffixed, mergedDistinct: [...usrsOf.values()].reduce((n, s) => n + s.size - 1, 0) };
      st.typeSuffixed = b.typeSuffixed; st.fileSuffixed = b.fileSuffixed;
      st.mergedByUsr = a.distinct + st.splitByUsr - b.distinct;
    }
    pendingMembers.forEach(({ file, d, parent, owner, ownerQ, module }, i) => {
      const finalId = finalIds[i]!;
      if (this.memberById.has(finalId)) { this.declNode.set(`${file}#${d.i}`, finalId); return; }
      const m: MemberSym = { id: finalId, kind: d.k as MemberSym["kind"], name: d.n, ...(d.sig ? { sig: d.sig } : {}), ...(owner ? { owner } : {}), ...(ownerQ ? { ownerQ } : {}), module, file, decl: d };
      this.members.push(m);
      this.memberById.set(finalId, m);
      this.declNode.set(`${file}#${d.i}`, finalId);
      if (owner) {
        // what the type itself declares: a member another module's extension adds resolves through its owner (below)
        // but does not describe the type (its role, its state, its behaviour): PG-138
        if (!this.isForeignMember(m)) this.typeById.get(owner)!.members.push(m);
        const byName = this.membersByOwner.get(owner) ?? this.membersByOwner.set(owner, new Map()).get(owner)!;
        (byName.get(d.n) ?? byName.set(d.n, []).get(d.n)!).push(m);
      } else if (!parent && (d.k === "func")) {
        (this.topFuncs.get(module) ?? this.topFuncs.set(module, []).get(module)!).push(m);
      }
    });
    st.members = this.members.length;
    // the USR of each node the index resolved: a member's, and a type's own declaration's (not an extension's)
    for (const [k, u] of this.declUsr) {
      const n = this.declNode.get(k);
      if (!n || this.nodeUsr.has(n)) continue;
      const t = this.typeById.get(n);
      if (this.memberById.has(n) || (t && t.parts[0] && `${t.parts[0].file}#${t.parts[0].decl}` === k)) this.nodeUsr.set(n, u);
    }
    // the root call of a view's body: the extractor records it on the `body` property, the type carries it
    for (const t of this.types) {
      const root = t.members.find((m) => m.kind === "var" && m.name === "body" && m.decl.bodyRoot)?.decl.bodyRoot;
      if (root) t.bodyRoot = root;
    }
  }

  private resolveExtended(text: string, file: string): TypeSym | undefined {
    const p = parseTypeText(text);
    if (!p) return undefined;
    return this.findType(p.qualifier ? `${p.qualifier}.${p.base}` : p.base, this.ctx(file, -1));
  }

  private ctxCache = new Map<string, Ctx>();
  /** Resolution context for a declaration in a file. */
  ctx(file: string, decl: number): Ctx {
    const ck = `${file}#${decl}`;
    const hit = this.ctxCache.get(ck);
    if (hit) return hit;
    const c = this.ctxUncached(file, decl);
    this.ctxCache.set(ck, c);
    return c;
  }
  private ctxUncached(file: string, decl: number): Ctx {
    const module = this.moduleOf(file);
    const f = this.files.get(file);
    const imports = new Set((f?.imports ?? []).map((i) => i.m.split(".")[0]!));
    const visible = new Set<string>([module, ...(this.project.moduleDeps.get(module) ?? []), ...[...imports].filter((m) => this.projectModules.has(m))]);
    const chain: string[] = [];
    if (f && decl >= 0) {
      let d: SDecl | undefined = f.decls[decl];
      while (d) {
        if (isTypeDecl(d)) chain.unshift(d.q);
        else if (d.k === "extension") { const t = this.declNode.get(`${file}#${d.i}`); chain.unshift(t ? this.typeById.get(t)!.q : d.n); break; }
        d = d.p >= 0 ? f.decls[d.p] : undefined;
      }
    }
    return { file, module, typeChain: chain, visible, imports, claimed: (this.project.fileTargets.get(file)?.length ?? 0) > 0 };
  }

  /** Find a project type by (possibly dotted) name in a context. */
  findType(name: string, ctx: Ctx): TypeSym | undefined {
    const parts = name.split(".");
    if (parts.length > 1 && (this.projectModules.has(parts[0]!) || MODULE_QUALIFIERS.has(parts[0]!))) {
      const m = parts.shift()!;
      if (!this.projectModules.has(m)) return undefined;
      return this.uniq(this.seen(this.byModuleQ.get(m)?.get(parts.join(".")), ctx));
    }
    if (parts.length > 1) {
      // Outer.Inner: resolve the outermost, then descend by qualified name
      const outer = this.findType(parts[0]!, ctx);
      if (!outer) return undefined;
      const q = [outer.q, ...parts.slice(1)].join(".");
      return this.uniq(this.seen(this.byModuleQ.get(outer.module)?.get(q), ctx)) ?? this.uniq(this.seen(this.byQ.get(q), ctx));
    }
    // enclosing types, innermost first (nested types of the type and of its extensions in any module)
    for (let i = ctx.typeChain.length - 1; i >= 0; i--) {
      const q = `${ctx.typeChain[i]}.${name}`;
      const hit = this.uniq(this.seen(this.byModuleQ.get(ctx.module)?.get(q), ctx)) ?? this.uniqVisible(this.byQ.get(q), ctx);
      if (hit) return hit;
    }
    const same = this.uniq(this.inScope(this.byModuleQ.get(ctx.module)?.get(name), ctx));
    if (same) return same;
    // a type whose file the current module also compiles (a test helper several test targets list) is the module's own (PG-098)
    const shared = this.uniq(this.inScope(this.byQ.get(name)?.filter((x) => x.module !== ctx.module && this.compiledInto(x.file).has(ctx.module)), ctx));
    if (shared) return shared;
    const vis = this.uniqVisible(this.byQ.get(name), ctx);
    if (vis) return vis;
    // unclaimed files (no target) see every module
    if (!ctx.claimed) return this.uniq(this.seen(this.byQ.get(name), ctx));
    return undefined;
  }
  /**
   * Same-named types of one module, as the compiler scopes them: a `private` / `fileprivate` type is visible only in its
   * own file, and one declared in the current file wins (two files each with a private `ChildView`).
   */
  private inScope(xs: TypeSym[] | undefined, ctx: Ctx): TypeSym[] | undefined {
    xs = this.seen(xs, ctx);
    if (!xs || xs.length < 2) return xs;
    const local = xs.filter((x) => x.file === ctx.file);
    return local.length ? local : xs;
  }
  /** A `private` / `fileprivate` type (or one nested in such a type) is visible only in its own file: Sentry's
   *  `private enum Error` in one file is not the `Error` of every signature in the module (PG-105). */
  private seen(xs: TypeSym[] | undefined, ctx: Ctx): TypeSym[] | undefined {
    if (!xs || !ctx.file) return xs;
    const v = xs.filter((x) => x.file === ctx.file || !this.filePrivate(x));
    return v.length ? v : undefined;
  }
  private filePrivate(t: TypeSym): boolean {
    for (let cur: TypeSym | undefined = t, i = 0; cur && i < 8; i++) {
      if ((cur.mods ?? []).some((m) => m === "private" || m === "fileprivate")) return true;
      const dot = cur.q.lastIndexOf(".");
      cur = dot > 0 ? this.uniq(this.byModuleQ.get(cur.module)?.get(cur.q.slice(0, dot))?.filter((x) => x.file === cur!.file)) : undefined;
    }
    return false;
  }
  private uniq(xs: TypeSym[] | undefined): TypeSym | undefined { return xs && xs.length >= 1 ? (xs.length === 1 ? xs[0] : xs.find((x) => !x.id.includes("@")) ?? xs[0]) : undefined; }
  private uniqVisible(xs: TypeSym[] | undefined, ctx: Ctx): TypeSym | undefined {
    xs = this.seen(xs, ctx);
    if (!xs) return undefined;
    const v = xs.filter((x) => ctx.visible.has(x.module));
    if (v.length) return this.uniq(v);
    // a file several targets compile is declared in each of their modules: visible through any of them (PG-098)
    const w = xs.filter((x) => [...this.compiledInto(x.file)].some((m) => ctx.visible.has(m)));
    if (w.length) return this.uniq(w);
    return undefined;
  }
  private compiledIntoCache?: Map<string, ReadonlySet<string>>;
  /** The modules of every target that compiles a file (its node's module is one of them). */
  compiledInto(file: string): ReadonlySet<string> {
    if (!this.compiledIntoCache) {
      this.compiledIntoCache = new Map();
      const mod = new Map(this.project.targets.map((t) => [t.id, t.moduleName]));
      for (const [f, ts] of this.project.fileTargets) if (ts.length > 1) this.compiledIntoCache.set(f, new Set(ts.map((t) => mod.get(t)!).filter(Boolean)));
    }
    return this.compiledIntoCache.get(file) ?? EMPTY_SET;
  }

  /** A project type's global fallback when the import graph is incomplete: unique name across project modules, and not a framework name. */
  globalUnique(name: string, ctx: Ctx): TypeSym | undefined {
    const xs = this.byQ.get(name);
    if (!xs || xs.length !== 1) return undefined;
    if (externalType(name, ctx.imports)) return undefined;
    return xs[0];
  }

  /**
   * External symbols are identified by name under the framework table's module (or `ext`): syntax and index then name
   * the same SDK type identically (the index reports SwiftUI.View as SwiftUICore.View). The real module is an attribute.
   */
  externalId(name: string, module?: string, kind?: string): string {
    // the Clang importer names an Objective-C protocol that shares its name with a class <Name>Protocol (NSObject →
    // NSObjectProtocol): one node for the class and the protocol made `: NSObject <NSObject>` both inherit from and
    // conform to it, and the disjointness axiom disputed the superclass (PG-092)
    if (kind === "protocol" && externalType(name)?.kind === "class") name = `${name}Protocol`;
    const tableMod = knownExternal(name)?.module;
    const id = ids.external(tableMod ?? "ext", name);
    if (!this.externals.has(id)) this.externals.set(id, { module: tableMod ?? module ?? guessModule(name), name, ...(kind ? { kind } : {}) });
    return id;
  }

  /** Resolve type text (as written) from a declaration context. */
  resolveTypeText(text: string, file: string, decl: number): Resolution | undefined {
    const p = parseTypeText(text);
    if (!p) return undefined;
    return this.resolveName(p.base, p.qualifier, file, decl);
  }

  resolveName(name: string, qualifier: string | undefined, file: string, decl: number): Resolution | undefined {
    if (!/^[A-Z_]/.test(name) && !qualifier) return undefined;
    const ctx = this.ctx(file, decl);
    if (qualifier && MODULE_QUALIFIERS.has(qualifier)) return { id: this.externalId(name, qualifier), external: true, confidence: 0.99, via: "table" };
    const t = this.findType(qualifier ? `${qualifier}.${name}` : name, ctx);
    if (t) return { id: t.id, external: false, confidence: 0.95, via: "syntax" }; // a typealias stays itself here: see throughAlias
    if (!qualifier) {
      const ext = externalType(name, ctx.imports);
      if (ext) return { id: this.externalId(name, ext.module, ext.kind), external: true, confidence: 0.95, via: "table" };
      const g = this.globalUnique(name, ctx);
      if (g) return { id: g.id, external: false, confidence: 0.75, via: "syntax" };
      return { id: this.externalId(name), external: true, confidence: 0.6, via: "syntax" };
    }
    return undefined;
  }

  /**
   * What a resolved name stands for when it is a project typealias: the aliased types, each side of a composition
   * (`A & B`), resolved from the alias's own declaration, through up to four aliases. A supertype written through an
   * alias (`typealias Error = Swift.Error`, Realm's `typealias Object = RealmSwiftObject`) is the aliased type, as the
   * compiler records it (PG-097). Anything else, or an alias whose target does not resolve, comes back as itself.
   */
  throughAlias(r: Resolution, text: string, depth = 0): { r: Resolution; text: string }[] {
    const t = r.external ? undefined : this.typeById.get(r.id);
    if (!t || t.declKind !== "typealias" || !t.aliasOf || depth > 3) return [{ r, text }];
    const at = t.parts[0];
    const out: { r: Resolution; text: string }[] = [];
    for (const side of splitComposition(t.aliasOf)) {
      const p = parseTypeText(side);
      const r2 = p && at ? this.resolveName(p.base, p.qualifier, at.file, at.decl) : undefined;
      if (!r2 || r2.id === t.id) return [{ r, text }];
      for (const x of this.throughAlias(r2, side, depth + 1)) out.push({ r: { ...x.r, confidence: Math.min(r.confidence, x.r.confidence) }, text: x.text });
    }
    return out.length ? out : [{ r, text }];
  }

  private bundledBy?: Map<string, Set<string>>;
  /**
   * The project class an Interface Builder document names (`customClass`), as the nib loader finds it: in the module the
   * document records (`customModule`), else in the modules of the targets that bundle the document, else the nearest by
   * folder; a class before another kind. Several test apps each with a `ViewController` (Sentry) each get their own (PG-103).
   */
  ibClass(name: string, docFile: string, customModule?: string): TypeSym | undefined {
    let xs = this.types.filter((t) => t.name === name);
    if (xs.length > 1) { const cls = xs.filter((t) => t.declKind === "class"); if (cls.length) xs = cls; }
    if (xs.length <= 1) return xs[0];
    const inMods = (mods: ReadonlySet<string>) => xs.filter((t) => mods.has(t.module) || [...this.compiledInto(t.file)].some((m) => mods.has(m)));
    if (customModule) { const m = inMods(new Set([customModule])); if (m.length) xs = m; }
    if (xs.length > 1) {
      if (!this.bundledBy) {
        this.bundledBy = new Map();
        for (const tg of this.project.targets) for (const r of tg.resources) (this.bundledBy.get(r) ?? this.bundledBy.set(r, new Set()).get(r)!).add(tg.moduleName);
      }
      // a storyboard inside a .lproj folder is listed by its variant group: the target bundles the folder's parent path
      const mods = this.bundledBy.get(docFile) ?? [...this.bundledBy].find(([r]) => docFile.startsWith(`${r}/`) || r === docFile.replace(/\/[^/]+\.lproj\//, "/"))?.[1];
      if (mods) { const m = inMods(mods); if (m.length) xs = m; }
    }
    if (xs.length > 1) {
      const common = (a: string, b: string) => { const x = a.split("/"), y = b.split("/"); let i = 0; while (i < x.length - 1 && i < y.length - 1 && x[i] === y[i]) i++; return i; };
      const best = Math.max(...xs.map((t) => common(t.file, docFile)));
      xs = xs.filter((t) => common(t.file, docFile) === best);
    }
    return xs[0];
  }

  private aliasIndex?: Map<string, TypeSym[]>;
  /** Project typealiases that stand for a project type (directly or through other aliases): their extensions extend it. */
  aliasesOf(id: string): TypeSym[] {
    if (!this.aliasIndex) {
      this.aliasIndex = new Map();
      for (const a of this.types) {
        if (a.declKind !== "typealias" || !a.aliasOf) continue;
        for (const { r } of this.throughAlias({ id: a.id, external: false, confidence: 1, via: "syntax" }, a.name)) {
          if (r.external || r.id === a.id) continue;
          (this.aliasIndex.get(r.id) ?? this.aliasIndex.set(r.id, []).get(r.id)!).push(a);
        }
      }
    }
    return this.aliasIndex.get(id) ?? [];
  }

  // ---------------------------------------------------------------- index join
  attachIndex(byFile: Map<string, IOcc[]>) {
    const accessorOf = new Map<string, string>();
    const extOf = new Map<string, string>(); // extension USR → extended type USR
    for (const [file, occs] of byFile) {
      // a file no indexed unit covers comes back empty: it is not indexed (its silence denies nothing)
      if (occs.length) this.indexedFiles.add(file);
      const f = this.files.get(file);
      for (const o of occs) {
        const k = `${file}:${o.line}:${o.col}`;
        (this.pos.get(k) ?? this.pos.set(k, []).get(k)!).push(o);
        if (has(o.roles, ROLE.definition) && f) {
          // a definition no source declaration accounts for may be a macro expansion at the same position
          const src = this.matchDefinition(file, f, o);
          const gen = src ? undefined : this.matchGenerated(file, o);
          if (gen) this.indexConfirmed.add(gen);
          const node = src ?? gen;
          if (node) this.usrNode.set(o.usr, node);
          // the node's own USR (an index given to the constructor has set it already; an accessor or extension is not the node)
          if (node && !this.nodeUsr.has(node) && o.kind !== "extension" && !o.rels.some((r) => has(r.roles, ROLE.accessorOf)) && !has(o.roles, ROLE.implicit)) this.nodeUsr.set(node, usrKey(o.usr));
          else if (gen && !this.nodeUsr.has(gen)) this.nodeUsr.set(gen, usrKey(o.usr));
        }
        for (const r of o.rels) {
          if (has(r.roles, ROLE.accessorOf) && has(o.roles, ROLE.definition)) accessorOf.set(o.usr, r.usr);
          if (has(r.roles, ROLE.extendedBy)) extOf.set(r.usr, o.usr);
        }
      }
    }
    for (const [acc, prop] of accessorOf) { const n = this.usrNode.get(prop); if (n && !this.usrNode.has(acc)) this.usrNode.set(acc, n); }
    for (const [ext, ty] of extOf) { const n = this.usrNode.get(ty); if (n && !this.usrNode.has(ext)) this.usrNode.set(ext, n); }
    this.extendedTypeUsr = extOf;
    this.mapIntentUsrs(byFile);
  }
  extendedTypeUsr = new Map<string, string>();

  /**
   * Objective-C members from the index: one node per method / property the project defines (an implementation in a .m
   * preferred over its header declaration), owned by its project class or protocol, or, for a category on an SDK class,
   * by that class's name (like a Swift extension member of an SDK type). Accessor methods map to their property.
   */
  attachObjcIndex(byFile: Map<string, IOcc[]>) {
    const declSites = new Map<string, { file: string; line: number }[]>(); // usr → where it is declared or defined (headers decide what a framework exports)
    const found = new Map<string, { o: IOcc; file: string; impl: boolean }>();
    const extent = new Map<string, number>(); // member usr → last line of code it contains, per file of its definition
    for (const [file, occs] of byFile) {
      if (occs.length) this.indexedFiles.add(file);
      for (const o of occs) {
        const k = `${file}:${o.line}:${o.col}`;
        (this.pos.get(k) ?? this.pos.set(k, []).get(k)!).push(o);
        if (OBJC_MEMBER_KINDS.has(o.kind) && (o.roles & (ROLE.definition | ROLE.declaration)) && !has(o.roles, ROLE.implicit) && OBJC_MEMBER_USR.test(o.usr)) {
          const impl = has(o.roles, ROLE.definition) && !file.endsWith(".h");
          const cur = found.get(o.usr);
          if (!cur || (impl && !cur.impl)) found.set(o.usr, { o, file, impl });
        }
        if ((o.roles & (ROLE.definition | ROLE.declaration)) && !has(o.roles, ROLE.implicit)) (declSites.get(o.usr) ?? declSites.set(o.usr, []).get(o.usr)!).push({ file, line: o.line });
        for (const r of o.rels) if (has(r.roles, ROLE.containedBy) || has(r.roles, ROLE.calledBy)) { const k2 = `${file}|${r.usr}`; extent.set(k2, Math.max(extent.get(k2) ?? 0, o.line)); }
      }
    }
    // enum constants (`c:@E@Mode@ModeFast`) and C functions (`c:@F@name`, static `c:file.m@F@name`) the project defines
    const cDefs = new Map<string, { o: IOcc; file: string }>();
    for (const [file, occs] of byFile) for (const o of occs) {
      if (!has(o.roles, ROLE.definition) || has(o.roles, ROLE.implicit)) continue;
      const ok = (o.kind === "enumConstant" && /^c:(?:@N@\w+)*@EA?@\w+@\w+$/.test(o.usr)) || (o.kind === "function" && /^c:(?:[^@]*)(?:@N@\w+)*@F@\w+(?:#.*)?$/.test(o.usr))
        || (CPP_MEMBER_KINDS.has(o.kind) && CPP_MEMBER_USR.test(o.usr));
      const k = o.kind === "enumConstant" ? `${o.usr}\u0000${file}` : o.usr;
      if (ok && !cDefs.has(k)) cDefs.set(k, { o, file });
    }
    for (const [, { o, file }] of cDefs) {
      const usr = o.usr;
      let id: string, sym: ObjcMemberSym;
      if (CPP_MEMBER_KINDS.has(o.kind)) {
        // C++ member function: c:@N@ns@S@Owner@F@name#…
        const m = CPP_MEMBER_USR.exec(usr)!;
        const owner = this.cTypeOfUsr(`c:@S@${m[1]}`, file);
        const ot = owner ? this.typeById.get(owner) : undefined;
        if (!ot) continue;
        id = ids.func(ot.module, ot.q, o.name);
        if (this.memberById.has(id) && this.memberById.get(id)!.file !== file) id = `${id}@${file}`;
        sym = { id, kind: "func", name: o.name, static: o.kind === "staticMethod", owner: ot.id, ownerQ: ot.q, module: ot.module, file, line: o.line, endLine: Math.max(o.line, extent.get(`${file}|${usr}`) ?? o.line), usr };
      } else if (o.kind === "enumConstant") {
        const m = /^c:(?:@N@\w+)*@(EA?)@(\w+)@\w+$/.exec(usr)!;
        const owner = this.cTypeOfUsr(`c:@${m[1]}@${m[2]}`, file);
        const ot = owner ? this.typeById.get(owner) : undefined;
        if (!ot) continue;
        id = ids.enumCase(ot.module, ot.q, o.name) + (ot.id.includes("@") ? `@${ot.file}` : "");
        sym = { id, kind: "case", name: o.name, static: true, owner: ot.id, ownerQ: ot.q, module: ot.module, file, line: o.line, endLine: o.line, usr };
      } else {
        const module = this.moduleOf(file);
        id = ids.func(module, undefined, o.name);
        if (this.memberById.has(id) && this.memberById.get(id)!.file !== file) id = `${id}@${file}`;
        sym = { id, kind: "func", name: o.name, static: true, c: true, ownerQ: "", module, file, line: o.line, endLine: Math.max(o.line, extent.get(`${file}|${usr}`) ?? o.line), usr };
      }
      if (!this.memberById.has(id)) {
        this.objcMembers.push(sym);
        this.memberById.set(id, { id, kind: sym.kind, name: sym.name, ...(sym.owner ? { owner: sym.owner } : {}), ...(sym.ownerQ ? { ownerQ: sym.ownerQ } : {}), module: sym.module, file, decl: { i: -1, k: sym.kind, n: sym.name, q: sym.ownerQ ? `${sym.ownerQ}.${sym.name}` : sym.name, p: -1, l: sym.line, el: sym.endLine } });
        this.nodeUsr.set(id, usrKey(usr));
      }
      if (!this.usrNode.has(usr)) this.usrNode.set(usr, id);
      this.usrNodeInFile.set(`${usr}\u0000${file}`, id);
    }
    // Objective-C / C types: the class, protocol, enum or struct of that name (@interface, @protocol, typedef)
    for (const [, occs] of byFile) for (const o of occs) {
      if (!(o.roles & (ROLE.definition | ROLE.declaration)) || has(o.roles, ROLE.implicit) || !/^(class|protocol|enum|struct|typealias)$/.test(o.kind)) continue;
      const node = this.objcRuntimeType(o.usr);
      // a typedef's USR names its header: the enum's or struct's own is preferred (it survives a move)
      const cur = this.nodeUsr.get(node ?? "");
      if (node && this.typeById.get(node)?.language === "objc" && (!cur || (/@T@/.test(cur) && !/@T@/.test(o.usr)))) this.nodeUsr.set(node, usrKey(o.usr));
    }
    this.mapIntentUsrs(byFile);
    const byOwnerName = new Map<string, string>(); // "ownerUsrPart|property" → property node
    for (const [usr, { o, file }] of found) {
      const m = OBJC_MEMBER_USR.exec(usr)!;
      const ownerName = m[2]!, flavor = m[3]!;
      const owner = this.objcRuntimeType(`c:objc(${m[1]})${ownerName}`);
      const ot = owner ? this.typeById.get(owner) : undefined;
      const module = ot?.module ?? this.moduleOf(file);
      const kind = flavor === "py" || flavor === "cpy" ? "var" : "func";
      const name = o.name;
      // a class method and an instance method with one selector (`+sharedInstance` / `-sharedInstance`) are two
      // symbols (two USRs): the class-side one is `+name`
      const classSide = (flavor === "cm" || flavor === "cpy") && found.has(usr.replace(/\(c(m|py)\)([^()]*)$/, "(i$1)$2").replace("(ipy)", "(py)"));
      if (classSide) this.identityStats.objcClassSide++;
      const idName = classSide ? `+${name}` : name;
      let id = kind === "var" ? ids.prop(module, ownerName, idName) : ids.func(module, ownerName, idName);
      if (this.memberById.has(id) && this.memberById.get(id)!.file !== file) id = `${id}@${file}`;
      if (!this.memberById.has(id)) {
        const endLine = Math.max(o.line, extent.get(`${file}|${usr}`) ?? o.line);
        const sym: ObjcMemberSym = { id, kind, name, static: flavor === "cm" || flavor === "cpy", ...(owner ? { owner } : {}), ownerQ: ownerName, module, file, line: o.line, endLine, usr };
        this.objcMembers.push(sym);
        this.memberById.set(id, { id, kind, name, ...(owner ? { owner } : {}), ownerQ: ownerName, module, file, decl: { i: -1, k: kind, n: name, q: `${ownerName}.${name}`, p: -1, l: o.line, el: endLine } });
        this.nodeUsr.set(id, usrKey(usr));
      }
      if (!this.usrNode.has(usr)) this.usrNode.set(usr, id);
      if (kind === "var") byOwnerName.set(`${m[1]}|${ownerName}|${name}`, id);
    }
    for (const m of this.objcMembers) { const s = declSites.get(m.usr); if (s) this.objcDeclSites.set(m.id, s); }
    // accessors: -name and -setName: (and +name for class properties) are the property
    for (const [, occs] of byFile) for (const o of occs) {
      if (this.usrNode.has(o.usr)) continue;
      const m = OBJC_MEMBER_USR.exec(o.usr);
      if (!m || (m[3] !== "im" && m[3] !== "cm")) continue;
      const sel = m[4]!;
      const prop = /^set([A-Z]\w*):$/.exec(sel) ? sel.slice(3, 4).toLowerCase() + sel.slice(4, -1) : sel;
      const node = byOwnerName.get(`${m[1]}|${m[2]}|${prop}`);
      if (node) this.usrNode.set(o.usr, node);
    }
  }

  private byUsrWithoutModule?: Map<string, Set<string>>;
  private byUsrWithoutModuleSize = -1;
  /** The workspace node of a USR, also under another target's module spelling. */
  /** `file`: where the USR occurs. Clang gives same-named C types of two translation units one USR (`c:@S@tal_hdr`):
   *  the file's own declaration is the one meant (PG-102). */
  nodeOfUsr(usr: string, file?: string): string | undefined {
    return (file ? this.usrNodeInFile.get(`${usr}\u0000${file}`) : undefined) ?? this.usrNode.get(usr) ?? this.usrInOtherModule(usr) ?? this.objcRuntimeType(usr, file);
  }
  /** C members (enum constants, functions) by USR and the file defining them. */
  private usrNodeInFile = new Map<string, string>();

  private objcByName?: Map<string, string[]>;
  /**
   * `c:objc(cs)TSGroupModel` / `c:objc(pl)OWSContactField`: an Objective-C class or protocol is named once in the
   * runtime, so its USR is the project type of that name (declared in a header the index of Swift files does not
   * cover), when exactly one project type has it.
   */
  objcRuntimeType(usr: string, file?: string): string | undefined {
    const m = /^c:(?:@M@[^@]+@)?objc\((cs|pl)\)([A-Za-z_]\w*)$/.exec(usr);
    if (!m) return this.cTypeOfUsr(usr, file);
    if (!this.objcByName) {
      this.objcByName = new Map();
      for (const t of this.types) if ((t.language === "objc" || t.generatedBy === "intentdefinition") && (t.declKind === "class" || t.declKind === "protocol")) (this.objcByName.get(t.name) ?? this.objcByName.set(t.name, []).get(t.name)!).push(t.id);
    }
    const ids = this.objcByName.get(m[2]!) ?? [];
    return ids.length === 1 ? ids[0] : undefined;
  }
  private cByName?: Map<string, string[]>;
  /** `c:@E@Name` / `c:@EA@Name` (enum), `c:@S@Name` / `c:@SA@Name` (struct), `c:Foo.h@T@Name` (typedef): the project
   *  Objective-C / C enum or struct of that name, when exactly one has it. */
  cTypeOfUsr(usr: string, file?: string): string | undefined {
    const m = /^c:.*?@(E|EA|S|SA|T)@([A-Za-z_]\w*)$/.exec(usr);
    if (!m) return undefined;
    if (!this.cByName) {
      this.cByName = new Map();
      for (const t of this.types) if (t.language === "objc" && (t.declKind === "enum" || t.declKind === "struct")) (this.cByName.get(t.name) ?? this.cByName.set(t.name, []).get(t.name)!).push(t.id);
    }
    const xs = (this.cByName.get(m[2]!) ?? []).filter((id) => m[1] === "T" || this.typeById.get(id)!.declKind === (m[1]!.startsWith("E") ? "enum" : "struct"));
    if (xs.length === 1) return xs[0];
    // same-named C types defined in two source files: the one of the file where the USR occurs (PG-102)
    const own = file ? xs.filter((id) => this.typeById.get(id)!.file === file) : [];
    return own.length === 1 ? own[0] : undefined;
  }
  /** The node of a project declaration referenced under another target's module spelling of its USR, when unique. */
  usrInOtherModule(usr: string): string | undefined {
    const mod = usrModule(usr);
    if (!mod || !this.projectModules.has(mod)) return undefined;
    if (!this.byUsrWithoutModule || this.byUsrWithoutModuleSize !== this.usrNode.size) {
      this.byUsrWithoutModule = new Map();
      this.byUsrWithoutModuleSize = this.usrNode.size;
      for (const [u, node] of this.usrNode) { const m = usrModule(u), k = usrWithoutModule(u); if (m && k && this.projectModules.has(m)) (this.byUsrWithoutModule.get(k) ?? this.byUsrWithoutModule.set(k, new Set()).get(k)!).add(node); }
    }
    const k = usrWithoutModule(usr);
    const nodes = k ? this.byUsrWithoutModule.get(k) : undefined;
    if (!nodes) return undefined;
    if (nodes.size === 1) return [...nodes][0];
    // same-named declarations of different targets (RxSwift's two test `RxTest` classes): the USR's module compiles one of them (PG-099)
    const inMod = [...nodes].filter((n) => { const f = this.typeById.get(n)?.file ?? this.memberById.get(n)?.file; return !!f && (this.moduleOf(f) === mod || this.compiledInto(f).has(mod)); });
    return inMod.length === 1 ? inMod[0] : undefined;
  }

  /**
   * Index-first macro discovery, for any macro (the table is not consulted): implicit definitions no source declaration
   * or table prediction accounts for, attributed to a macro by (a) their demangled name ("peer macro @State expansion of
   * x", "freestanding macro expansion of Preview") or (b) being reported on a type's macro attribute line (member macros
   * with readable names, e.g. an unknown macro's `_$registrar`). Compiler synthesis that is not a macro (Codable,
   * Equatable, raw values, memberwise initializers, accessors) is excluded.
   */
  discoverExpansions(byFile: Map<string, IOcc[]>, demangled: Map<string, string>) {
    const SYNTH = /^(CodingKeys|init\(from:\)|encode\(to:\)|hash\(into:\)|hashValue|==\(_:_:\)|rawValue|init\(rawValue:\)|allCases|AllCases|RawValue|init\(|stringValue|intValue|init\(stringValue:\)|init\(intValue:\)|description|debugDescription|\$__lazy_storage_)/;
    const LANG_ATTRS = new Set(["MainActor", "available", "objc", "objcMembers", "propertyWrapper", "resultBuilder", "dynamicMemberLookup", "dynamicCallable", "frozen", "globalActor",
      "preconcurrency", "unchecked", "Sendable", "retroactive", "main", "UIApplicationMain", "NSApplicationMain", "usableFromInline", "testable", "_spi", "nonisolated", "IBDesignable", "GKInspectable", "discardableResult", "inlinable"]);
    const kindOf = (k: string): GeneratedDecl["kind"] | undefined => (["struct", "class", "enum", "protocol", "typealias"].includes(k) ? "type" : /Property$|^variable$|^field$/.test(k) ? "property" : /Method$|^function$|^constructor$/.test(k) ? "function" : undefined);
    const declKindOf = (k: string, kind: string, owned: boolean) => (kind === "type" ? k : kind === "property" ? "var" : k === "constructor" ? "init" : owned ? "func" : "free-func");
    const seen = new Set<string>();
    for (const [file, occs] of byFile) {
      const f = this.files.get(file);
      if (!f) continue;
      const module = this.moduleOf(file);
      const typesHere = [...this.types.filter((t) => t.file === file), ...this.types.filter((t) => t.parts.some((p) => p.file === file) && t.file !== file)];
      const innermostType = (line: number) => typesHere.filter((t) => t.file === file && line >= t.line && line <= t.endLine).sort((a, b) => (a.endLine - a.line) - (b.endLine - b.line))[0];
      const innermostDecl = (line: number): string | undefined => {
        let best: SDecl | undefined;
        for (const d of f.decls) if (line >= d.l && line <= d.el && d.k !== "extension" && (!best || d.el - d.l <= best.el - best.l)) best = d;
        return best ? this.declNode.get(`${file}#${best.i}`) : undefined;
      };
      for (const o of occs) {
        if (!has(o.roles, ROLE.definition) || !has(o.roles, ROLE.implicit) || seen.has(o.usr) || this.usrNode.has(o.usr)) continue;
        if (o.rels.some((r) => has(r.roles, ROLE.accessorOf)) || /^(getter|setter|_modify|_read|willSet|didSet|init|modify|read):/.test(o.name)) continue;
        if (!o.name.trim()) continue; // anonymous compiler symbols carry nothing to name
        const kind = kindOf(o.kind);
        if (!kind) continue;
        const raw = o.name.replace(/\(\)$/, "");
        const d = demangled.get(raw) ?? "";
        let macro: string | undefined, readable = o.name, how = "";
        const attached = /(peer|member|accessor|extension|conformance|member attribute|body|preamble) macro @(\w+) expansion #\d+ of /.exec(d);
        const free = /freestanding macro expansion #\d+ of (\w+)/.exec(d);
        if (attached || free) {
          macro = attached ? `@${attached[2]}` : `#${free![1]}`;
          const inner = /^unique name #\d+ of (.+?) in /.exec(d)?.[1];
          // the compiler suffixes unique names with a hash; a hash-only name is an unnamed helper
          readable = inner ? (inner.replace(/[0-9a-f]{12,}$/, "").replace(/^\$/, "") || "unnamed") : o.name;
          how = `demangled: ${d.slice(0, 160)}`;
        } else if (raw.startsWith("$s")) {
          continue; // mangled, but not a macro expansion (or not demangled): do not guess
        } else {
          // (b) a readable implicit member reported on a type's macro attribute line
          const t = innermostType(o.line);
          if (!t || SYNTH.test(o.name)) continue;
          const macros = t.attrs.map((a) => a.n.replace(/^\w+\./, "")).filter((n) => !LANG_ATTRS.has(n) && /^[A-Z_]/.test(n));
          const offset = o.line - t.line;
          if (!macros.length || offset < 0 || offset > t.attrs.length) continue;
          const atLine = t.attrs[offset]?.n.replace(/^\w+\./, "");
          macro = `@${atLine && macros.includes(atLine) ? atLine : macros.length === 1 ? macros[0] : macros[Math.min(offset, macros.length - 1)]}`;
          how = `implicit member on ${t.name}'s ${macro} attribute line`;
        }
        if (!macro) continue;
        // the owner is where the USR nests the symbol, not the innermost type around the reported line: a member macro on
        // an outer type (@Reducer on NavigateAndLoad) reports what it generates inside a nested type (Action.AllCasePaths)
        // on the outer type's attribute line. A USR nesting no project type of this file matches is not guessed.
        const nest = usrNesting(o.usr);
        let owner = innermostType(o.line);
        if (nest && nest.length > 1) {
          const parent = nest.slice(0, -1).join(".");
          if (!owner || !(owner.q === parent || owner.q.endsWith(`.${parent}`))) {
            const fits = (t: TypeSym) => t.module === module && (t.q === parent || t.q.endsWith(`.${parent}`));
            owner = typesHere.find((t) => t.q === parent || t.q.endsWith(`.${parent}`)) ?? this.types.find(fits) ?? this.generatedTypes.find(fits);
            if (!owner) continue;
          }
        }
        seen.add(o.usr);
        const source = innermostDecl(o.line) ?? `file:${file}`;
        const qBase = owner ? `${owner.q}.` : "";
        const name = attached || free ? `$${macro.slice(1)}.${readable}(${source.split(/[#/]/).pop()})` : readable;
        const ownedMember = kind !== "type" && !!owner;
        const id = kind === "type" ? ids.type(module, `${qBase}${name}`) : kind === "property" ? (owner ? ids.prop(owner.module, owner.q, name) : ids.prop(module, undefined, `${name}@${file}`)) : (owner ? ids.func(owner.module, owner.q, name) : ids.func(module, undefined, `${name}@${file}`));
        if (this.typeById.has(id) || this.memberById.has(id) || this.generated.some((g) => g.id === id) || this.indexGenerated.some((g) => g.id === id)) { this.usrNode.set(o.usr, id); continue; }
        const g: GeneratedDecl = { id, kind, declKind: declKindOf(o.kind, kind, ownedMember), name, qname: `${qBase}${name}`, module, file, line: o.line, range: [o.line, o.line], macro, source, ...(owner && kind !== "type" ? { owner: owner.id } : owner ? { owner: owner.id } : {}), conformsTo: [], indexName: /.^/, origin: "index", how } as GeneratedDecl;
        this.indexGenerated.push(g);
        this.usrNode.set(o.usr, id);
        this.nodeUsr.set(id, usrKey(o.usr));
        if (kind === "type") {
          const t: TypeSym = { id, name, q: g.qname, module, file, line: o.line, endLine: o.line, declKind: g.declKind as DeclKind, language: "swift", attrs: [], mods: [], inherits: [], members: [], parts: [], generatedBy: macro };
          this.generatedTypes.push(t);
          this.typeById.set(id, t);
        }
      }
    }
  }

  /** An index definition inside an annotated declaration's lines, named like one of its macro expansions. */
  private matchGenerated(file: string, o: IOcc): string | undefined {
    const cands = (this.generatedInFile.get(file) ?? []).filter((g) => o.line >= g.range[0] && o.line <= g.range[1] && g.indexName.test(o.name));
    if (!cands.length) return undefined;
    return cands.sort((a, b) => (a.range[1] - a.range[0]) - (b.range[1] - b.range[0]))[0]!.id; // innermost declaration
  }

  private matchDefinition(file: string, f: SFile, o: IOcc): string | undefined {
    const best = this.matchDecl(f, o);
    return best ? this.declNode.get(`${file}#${best.i}`) : undefined;
  }

  /** The syntax declaration an index definition is: the innermost one with its name whose range contains its line. */
  private matchDecl(f: SFile, o: IOcc): SDecl | undefined {
    const isType = TYPE_SYMBOL_KINDS.has(o.kind) && o.kind !== "extension";
    const name = o.name.replace(/\(.*$/, "");
    // innermost syntax declaration with this name whose range contains the line
    let best: SDecl | undefined;
    for (const d of f.decls) {
      if (o.line < d.l || o.line > d.el) continue;
      const dn = d.k === "init" ? "init" : d.n;
      if (dn !== name) continue;
      if (isType !== isTypeDecl(d)) continue;
      if (!best || d.l >= best.l) best = d;
    }
    return best;
  }

  /** Index occurrences at an exact position. */
  occAt(file: string, line: number, col: number): IOcc[] { return this.pos.get(`${file}:${line}:${col}`) ?? []; }

  /** Node for an index symbol (project node, or an external with its module from the USR). */
  nodeForUsr(usr: string, name: string, kind: string): Resolution | undefined {
    const n = this.nodeOfUsr(usr);
    if (n) return { id: n, external: false, confidence: 1, via: "index" };
    if (!TYPE_SYMBOL_KINDS.has(kind)) return undefined;
    const mod = usrModule(usr);
    if (mod && this.projectModules.has(mod)) return undefined; // a project symbol we failed to match: do not invent an external
    // an Objective-C runtime name of a Swift framework class (c:objc(cs)RealmSwiftObject) is that class
    const alias = usr.startsWith("c:objc(") ? objcRuntimeAlias(name) : undefined;
    if (alias) return { id: this.externalId(alias.name, alias.type.module, kind === "protocol" ? "protocol" : "class"), external: true, confidence: 1, via: "index" };
    const ext = externalType(name);
    return { id: this.externalId(name, mod ?? ext?.module, kind === "protocol" ? "protocol" : kind === "class" ? "class" : kind), external: true, confidence: 1, via: "index" };
  }

  /** What the index says about a type named at a position: a workspace node, an SDK / package symbol, a symbol of a
   *  workspace module declared in no workspace file (generated at build time, outside the root), or nothing. */
  indexVerdict(file: string, line: number, col: number): "node" | "external" | "outside-workspace" | "none" {
    for (const o of this.occAt(file, line, col)) {
      if (has(o.roles, ROLE.implicit)) continue;
      if (this.nodeOfUsr(o.usr) || !TYPE_SYMBOL_KINDS.has(o.kind)) return this.nodeOfUsr(o.usr) ? "node" : "external"; // a function or macro the compiler resolved
      if (o.kind === "extension") continue;
      if (o.kind === "typealias" && !this.nodeOfUsr(o.usr)) return "external"; // generic parameters and associated types are recorded as typealiases
      const mod = usrModule(o.usr);
      return mod && this.projectModules.has(mod) ? "outside-workspace" : "external";
    }
    return "none";
  }

  /** Resolve the type named at (file, line, col): index first, then syntax. */
  resolveAt(file: string, line: number, col: number, name: string, qualifier: string | undefined, decl: number): Resolution | undefined {
    for (const o of this.occAt(file, line, col)) {
      if (has(o.roles, ROLE.implicit)) continue;
      if (TYPE_SYMBOL_KINDS.has(o.kind) && o.kind !== "extension") {
        const r = this.nodeForUsr(o.usr, o.name, o.kind);
        if (r) return r;
      }
    }
    return this.resolveName(name, qualifier, file, decl);
  }

  // ---------------------------------------------------------------- members
  /** Is the member a requirement of a protocol (an Objective-C USR says (pl); otherwise its owner is a protocol)? */
  isRequirement(member: string, usr?: string): boolean {
    // an Objective-C USR names its container's kind; a class and a protocol may share a name (Mantle's MTLModel)
    if (usr?.startsWith("c:objc(")) return usr.startsWith("c:objc(pl)");
    const owner = this.memberById.get(member)?.owner;
    const t = owner ? this.typeById.get(owner) : undefined;
    if (t) return t.declKind === "protocol";
    return !!usr && /^c:objc\(pl\)/.test(usr);
  }
  membersNamed(owner: string, name: string): MemberSym[] { return this.membersByOwner.get(owner)?.get(name) ?? []; }
  topLevelFunc(module: string, name: string): MemberSym[] { return (this.topFuncs.get(module) ?? []).filter((m) => m.name === name); }

  /** The type of a stored / computed property (resolved), if declared or initialised with a construction. */
  propertyType(m: MemberSym): Resolution | undefined {
    if (m.decl.t) return this.resolveTypeText(m.decl.t, m.file, m.decl.i);
    // @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate, @Environment(Router.self) var router
    for (const a of m.decl.attrs ?? []) { const x = /^\(?\s*([A-Z][\w.]*)\.self\s*\)?$/.exec(a.a ?? ""); if (x) { const r = this.resolveTypeText(x[1]!, m.file, m.decl.i); if (r) return r; } }
    const ini = m.decl.init;
    if (ini?.k === "construct" && ini.n) return this.resolveName(ini.n, ini.q, m.file, m.decl.i);
    // `X.shared`, `X.bootstrap()`, `X.make(...)`: the static member's declared type, `Self`, else X itself
    if (ini?.k === "static" && ini.q && ini.n) {
      const base = this.resolveName(ini.q, undefined, m.file, m.decl.i);
      if (!base || base.external) return base;
      const sm = this.membersNamed(base.id, ini.n)[0];
      const text = sm?.decl.ret ?? sm?.decl.t;
      if (text && !/^Self\b/.test(text)) { const r = this.resolveTypeText(text, sm!.file, sm!.decl.i); if (r) return r; }
      return base;
    }
    return undefined;
  }

  /** Walk project supertypes (resolved by syntax) of a type, transitively. Used where the index is absent. */
  isProjectType(id: string): boolean { return this.typeById.has(id); }
  /**
   * A member (or nested type) an extension or category in another module adds to a project type: a test target's
   * `extension Feed { static func mock() }`, an app's `extension Article { var displayTitle }` on a package type. The
   * compiler makes it a member (calls resolve through its owner), but it is not part of the type's own module: its
   * file declares it, the type does not have it, so the type's closure and seams do not reach into the other module.
   */
  /**
   * The module that added a supertype to project type `typeId` at `file`, when it is not the type's own (a retroactive
   * conformance: `extension Feed: SmallIconProvider` in the app on a package's Feed; an Objective-C category in
   * another target). Edges carry it as `addedIn`: the conformance is that module's dependency on the type, not the
   * type's on the protocol.
   */
  addedIn(typeId: string, file: string): string | undefined {
    const t = this.typeById.get(typeId);
    return t && this.otherModule(t.file, file) ? this.moduleOf(file) : undefined;
  }
  /** Every module compiling a file (a header: its implementation file's targets), and the module its nodes take. */
  private fileModulesCache = new Map<string, Set<string>>();
  private modulesOfFile(file: string): Set<string> {
    let r = this.fileModulesCache.get(file);
    if (!r) {
      const mod = new Map(this.project.targets.map((t) => [t.id, t.moduleName]));
      r = new Set([this.moduleOf(file), ...fileTargetIds(this.project, file).map((id) => mod.get(id)).filter((m): m is string => !!m)]);
      this.fileModulesCache.set(file, r);
    }
    return r;
  }
  /** No module compiles both files: code in `file` is another module's than code in `home`. */
  private otherModule(home: string, file: string): boolean {
    if (home === file) return false;
    const a = this.modulesOfFile(home);
    return ![...this.modulesOfFile(file)].some((m) => a.has(m));
  }
  isForeignMember(m: { owner?: string; parent?: string; module: string; file: string }): boolean {
    const o = m.owner ?? m.parent;
    const t = o ? this.typeById.get(o) : undefined;
    return !!t && t.module !== m.module && this.otherModule(t.file, m.file);
  }
}

/**
 * The nesting names of a Swift USR for a declaration in a type (`s:15NavigateAndLoadV6ActionO12AllCasePathsV` →
 * NavigateAndLoad, Action, AllCasePaths): identifiers each followed by an entity kind (V struct, C class, O enum, P
 * protocol, a typealias, v var, F / f function). A leading identifier followed by another identifier is the module and
 * is left out. Undefined when the USR is not of that simple shape (operators, generics, local or private contexts).
 */
export function usrNesting(usr: string): string[] | undefined {
  if (!usr.startsWith("s:")) return undefined;
  const out: string[] = [];
  let i = 2;
  while (i < usr.length) {
    const m = /^(\d+)/.exec(usr.slice(i));
    if (!m) break;
    const n = Number(m[1]); i += m[1]!.length;
    const name = usr.slice(i, i + n); i += n;
    if (name.length !== n) return undefined;
    // a private (file-scoped) entity: its name is followed by the file's discriminator, `33_<32 hex>LL`
    const priv = /^(\d+)(_[0-9A-F]+)LL/.exec(usr.slice(i));
    if (priv && priv[2]!.length === Number(priv[1])) i += priv[0].length;
    const k = usr[i];
    if (k && /[VCOPa]/.test(k)) { out.push(name); i++; continue; }
    if (k && /\d/.test(k)) { if (out.length) return undefined; continue; } // the module name
    out.push(name);
    break;
  }
  return out.length ? out : undefined;
}
