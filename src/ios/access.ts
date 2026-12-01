// A module's public interface (the contract an SDK port goes by): which declarations other modules can use.
//
// Swift: a declaration is exported when its effective access is `public` or `open` and everything enclosing it is
// exported too. A member without an access modifier takes its extension's (`public extension X { func f() }`); enum
// cases and protocol requirements take their type's. `package` (Swift 5.9) is visible inside the package only, so it
// is not exported; neither is `@usableFromInline internal`. `@_spi(Name)` declarations (or declarations in an SPI
// extension or type) are exported only to clients that `@_spi(Name) import` the module: they are marked with the group.
// Objective-C visibility is `@objc` (and the attributes implying it), an `@objc` extension, or an `@objcMembers` class.
//
// Objective-C: a declaration is exported when a framework or library target installs a header declaring it as Public
// (Xcode header attribute, or SwiftPM's `publicHeadersPath`, default `include/`). Declarations only in `.m` files or in
// project / private headers are not.
import type { IosFacts } from "./extract.js";
import type { HeaderVisibility } from "./project/project.js";
import type { MemberSym, SymbolTable, TypeSym } from "./symbols.js";
import type { SAttr, SDecl, SFile } from "./syntax/types.js";

const LEVELS = new Set(["open", "public", "package", "internal", "fileprivate", "private"]);
/** The access modifier written on a declaration (`private(set)` is a setter's and does not count). */
export const explicitAccess = (mods: string[] | undefined): string | undefined => mods?.find((m) => LEVELS.has(m));
const spiOf = (attrs: SAttr[] | undefined): string | undefined => { const a = attrs?.find((x) => x.n === "_spi"); return a ? (a.a ?? "").replace(/[()\s]/g, "") || "_" : undefined; };
const OBJC_IMPLYING = new Set(["objc", "IBAction", "IBOutlet", "IBOutletCollection", "IBInspectable", "IBSegueAction", "NSManaged", "GKInspectable"]);
const attrSet = (attrs: SAttr[] | undefined) => new Set((attrs ?? []).map((a) => a.n.replace(/\(.*$/, "")));

export interface Export {
  access: "public" | "open";
  /** the `@_spi` group: exported to SPI clients only, not the public contract */
  spi?: string;
  /** usable from Objective-C */
  objc?: boolean;
  /** Objective-C: the public header that declares it */
  header?: string;
  /** Objective-C: the module whose target installs that header (the exporting module) */
  module?: string;
  line: number;
  file: string;
}

const declOf = (files: Map<string, SFile>, file: string, i: number): SDecl | undefined => files.get(file)?.decls[i];

export class AccessModel {
  private typeCache = new Map<string, Export | null>();
  private publicObjc?: Map<string, string>; // Objective-C type name → public header declaring it
  constructor(private readonly sym: SymbolTable, private readonly files: Map<string, SFile>, private readonly facts: Pick<IosFacts, "objc" | "project">) {}

  /** A Swift type's own declaration and the extension or type that encloses it. */
  private typeDecl(t: TypeSym): { d?: SDecl; enclosing?: SDecl } {
    const p = t.parts[0];
    const d = p ? declOf(this.files, p.file, p.decl) : undefined;
    return { d, enclosing: d && d.p >= 0 ? declOf(this.files, p!.file, d.p) : undefined };
  }

  /** Whether a project type is part of its module's interface, and how. */
  typeExport(id: string): Export | undefined {
    if (this.typeCache.has(id)) return this.typeCache.get(id) ?? undefined;
    this.typeCache.set(id, null); // cycles (never in valid code) end here
    const t = this.sym.typeById.get(id);
    const r = !t || t.generatedBy ? undefined : t.language === "objc" ? this.objcTypeExport(t) : this.swiftTypeExport(t);
    this.typeCache.set(id, r ?? null);
    return r;
  }

  private swiftTypeExport(t: TypeSym): Export | undefined {
    const { enclosing } = this.typeDecl(t);
    const own = explicitAccess(t.mods) ?? (enclosing?.k === "extension" ? explicitAccess(enclosing.mods) : undefined);
    if (own !== "public" && own !== "open") return undefined;
    const parent = t.parent ? this.typeExport(t.parent) : undefined;
    if (t.parent && !parent) return undefined;
    const spi = spiOf(t.attrs) ?? (enclosing?.k === "extension" ? spiOf(enclosing.attrs) : undefined) ?? parent?.spi;
    const a = attrSet(t.attrs);
    const objc = (a.has("objc") || a.has("objcMembers")) && !a.has("nonobjc");
    return { access: own, ...(spi ? { spi } : {}), ...(objc ? { objc } : {}), file: t.file, line: t.line };
  }

  /** Whether a Swift member is visible to Objective-C (@objc and what implies it, an @objc extension, an @objcMembers class, an @objc protocol). */
  swiftMemberObjc(m: MemberSym): boolean {
    const d = m.decl;
    const a = attrSet(d.attrs);
    if (a.has("nonobjc")) return false;
    if ([...a].some((x) => OBJC_IMPLYING.has(x))) return true;
    const parent = d.p >= 0 ? declOf(this.files, m.file, d.p) : undefined;
    if (parent?.k === "extension" && attrSet(parent.attrs).has("objc")) return true;
    const owner = m.owner ? this.sym.typeById.get(m.owner) : undefined;
    if (!owner || owner.language !== "swift") return false;
    const oa = attrSet(owner.attrs);
    if (oa.has("objcMembers") && d.k !== "case") return true;
    return owner.declKind === "protocol" && oa.has("objc");
  }

  /** Whether a Swift member is part of its module's interface, and how. */
  swiftMemberExport(m: MemberSym): Export | undefined {
    const d = m.decl;
    if (d.k === "deinit") return undefined;
    const parent = d.p >= 0 ? declOf(this.files, m.file, d.p) : undefined;
    const owner = m.owner ? this.sym.typeById.get(m.owner) : undefined;
    let own = explicitAccess(d.mods);
    if (!own && parent?.k === "extension") own = explicitAccess(parent.mods);
    // enum cases and protocol requirements have the access of their type
    if (!own && owner && parent && parent.k !== "extension" && (d.k === "case" || owner.declKind === "protocol")) own = this.typeExport(owner.id)?.access === "open" ? "public" : this.typeExport(owner.id)?.access;
    if (own !== "public" && own !== "open") return undefined;
    // what encloses it must be exported: its project type (an extension of an SDK type adds to that type's interface)
    const ownerExport = owner ? this.typeExport(owner.id) : undefined;
    if (owner && !ownerExport) return undefined;
    const spi = spiOf(d.attrs) ?? (parent?.k === "extension" ? spiOf(parent.attrs) : undefined) ?? ownerExport?.spi;
    const objc = this.swiftMemberObjc(m);
    return { access: own, ...(spi ? { spi } : {}), ...(objc ? { objc } : {}), file: m.file, line: d.l };
  }

  // ------------------------------------------------------------------ Objective-C
  visibility(file: string): HeaderVisibility | undefined { return this.facts.project.headerVisibility?.get(file); }
  private headerModules?: Map<string, string>;
  /** The module whose framework or library target installs a header as public (headers belong to no target's sources, so their declarations' nodes keep the module they were given). */
  headerModule(file: string): { module?: string } {
    if (!this.headerModules) {
      this.headerModules = new Map();
      const ts = this.facts.project.targets.filter((t) => /^(framework|library|package\.library)/.test(t.productType)).sort((a, b) => a.moduleName.length - b.moduleName.length || a.moduleName.localeCompare(b.moduleName));
      for (const t of ts) for (const h of t.headers ?? []) if (h.visibility === "public" && !this.headerModules.has(h.file)) this.headerModules.set(h.file, t.moduleName);
    }
    const m = this.headerModules.get(file);
    return m ? { module: m } : {};
  }

  private objcTypeExport(t: TypeSym): Export | undefined {
    if (!this.publicObjc) {
      this.publicObjc = new Map();
      for (const o of this.facts.objc) if (o.kind !== "category" && this.visibility(o.file) === "public" && !this.publicObjc.has(o.name)) this.publicObjc.set(o.name, `${o.file}:${o.line}`);
    }
    const at = this.publicObjc.get(t.name);
    if (!at) return undefined;
    const [file, line] = [at.slice(0, at.lastIndexOf(":")), Number(at.slice(at.lastIndexOf(":") + 1))];
    return { access: "public", objc: true, header: file, ...this.headerModule(file), file, line };
  }

  /** An Objective-C member (from the index) is exported when a public header declares it and its class is exported (or it is in a category on an SDK class, or a C function). */
  objcMemberExport(m: { id: string; owner?: string; file: string; line: number }, declaredIn: { file: string; line: number }[]): Export | undefined {
    const pub = declaredIn.find((x) => this.visibility(x.file) === "public");
    if (!pub) return undefined;
    if (m.owner && !this.typeExport(m.owner)) return undefined;
    return { access: "public", objc: true, header: pub.file, ...this.headerModule(pub.file), file: pub.file, line: pub.line };
  }
}

const models = new WeakMap<object, AccessModel>();
/** The access model of a build (one per facts object). */
export function accessModel(facts: Pick<IosFacts, "sym" | "files" | "objc" | "project">): AccessModel {
  let m = models.get(facts);
  if (!m) models.set(facts, (m = new AccessModel(facts.sym, facts.files, facts)));
  return m;
}

/** The export edge's attributes (`access`, `spi`, `objc`) and its evidence construct. */
export const exportAttrs = (x: Export): Record<string, string | boolean> => ({ access: x.access, ...(x.spi ? { spi: x.spi } : {}), ...(x.objc ? { objc: true } : {}) });
export const exportConstruct = (x: Export): string => (x.header ? "declared in a public header" : `${x.spi ? `@_spi(${x.spi}) ` : ""}${x.access}${x.objc ? " @objc" : ""}`);
