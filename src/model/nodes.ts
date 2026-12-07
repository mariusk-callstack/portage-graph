// Graph nodes: identity only. Labels are findings, not node fields.
//
// Identity (measured in discovery 2 over 600 emitron commits: path-based ids churn on every file move, positions churn
// on every edit): SCIP-style module-qualified names plus a kind descriptor. Positions are evidence, never identity.
// Disambiguators only where two declarations would otherwise collide: parameter types for overloads that share name
// and argument labels (`[Int]`), then a file suffix (private types or members with one name in one module). With a
// compiler index, its USR decides what is one symbol: one USR is one member whatever the spelling, and symbols in one
// file the spelling cannot tell apart get `{static}`, `{extension}`, `{->Ret}` or their generic / where clauses (Objective-C: `+name` for a class
// method beside an instance method with the same selector). The USR is kept as a secondary key (`usr`).
//   type        t:Module/Outer.Inner
//   function    f:Module/Outer.Inner#name(label:label:)      free function: f:Module/name(label:)
//               f:Module/Outer.Inner#name(_:)[Int]           overload told apart by parameter types
//   property    p:Module/Outer.Inner#name
//   enum case   e:Module/Outer.Inner#name
//   file        file:relative/path      directory  dir:relative/path
//   target      target:<project path>#Name     module  module:Name     project project:<path>
//   external    x:Module/Name (framework type)  xm:Module (external module)
//   resource    r:<file>#<id>  (storyboard scene, xib object, asset, localized key, Core Data entity)
//   foreign     xw:<workspace>:<id>   node <id> of another workspace, as this one refers to it (cross-platform edges)
// Ids are workspace-local; `<workspace>:<id>` (graph/snapshot.ts globalId, header.workspace) is unique across
// workspaces. A foreign node is `xw:` + the global id it stands for, so merging graphs by global id joins it to the
// real node; workspace names that contain ":" cannot be referred to. A platform that routes by file (Expo) may anchor its own ids on paths in its pack.
// Node attributes are namespaced enrichment (`build.productType`, `fs.table`, `ib.customClass`, `swift.macro`).
// Classifications are labels (graph/workspace-graph.ts): each with confidence, status, basis, provenance and the ids of
// the claims behind it in claims.ndjson (analyzer, sites, confidence).
import type { ArtifactKind } from "../ontology/types.js";
import { GraphNodeSchema } from "../graph/schema.js";

export interface GraphNode {
  id: string;
  kind: ArtifactKind;
  name: string;
  /** Qualified name within its module (Outer.Inner). */
  qname?: string;
  module?: string;
  file?: string;
  line?: number;
  endLine?: number;
  /** Source language, one a platform pack declares (`PlatformPack.languages`: swift, objc; kotlin, typescript). */
  language?: string;
  /** Declaration kind for types/functions (class, struct, enum, protocol, actor, typealias, method, init, ...). */
  declKind?: string;
  /**
   * The compiler's USR, when the index resolved the declaration: a secondary key (the readable id stays primary, as in
   * SCIP). Module-free where the USR starts with its module (`s:13OptionsPickerC`, `c:@objc(cs)Foo`), so one
   * declaration compiled into two targets, or moved to another target, keeps it; Objective-C and C USRs as clang gives
   * them. Unique together with `module`. Deltas use it to tell a rename or move from a removal plus an addition.
   */
  usr?: string;
  attrs?: Record<string, unknown>;
}

export class NodeRegistry {
  private map = new Map<string, GraphNode>();
  /**
   * Malformed nodes left out (strict off): one bad declaration loses itself, not the graph (a 2,400-file app once lost
   * its whole graph to three). Claims about them are then dropped as claims about unknown nodes, and counted.
   */
  readonly invalid: { id: string; reason: string }[] = [];
  /**
   * `languages`: the ones a node may be written in (a build passes its active packs'); any well-formed one when omitted.
   * `strict`: a malformed node throws instead of being left out (tests).
   */
  constructor(private readonly opts: { languages?: ReadonlySet<string>; strict?: boolean } = {}) {}
  add(n: GraphNode): GraphNode {
    const existing = this.map.get(n.id);
    if (!existing) {
      const v = GraphNodeSchema.safeParse(n);
      if (!v.success) {
        const reason = v.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        if (this.opts.strict) throw new Error(`invalid node ${n.id}: ${reason}`);
        this.invalid.push({ id: String(n.id), reason });
        return n;
      }
      if (n.language && this.opts.languages && !this.opts.languages.has(n.language)) throw new Error(`invalid node ${n.id}: language ${n.language} is not declared by an active platform pack (${[...this.opts.languages].join(", ") || "none"})`);
    }
    if (existing) {
      // first declaration wins identity fields; attributes merge
      if (n.attrs) existing.attrs = { ...n.attrs, ...existing.attrs };
      return existing;
    }
    this.map.set(n.id, n);
    return n;
  }
  get(id: string): GraphNode | undefined { return this.map.get(id); }
  has(id: string): boolean { return this.map.has(id); }
  all(): GraphNode[] { return [...this.map.values()]; }
  ofKind(kind: ArtifactKind): GraphNode[] { return this.all().filter((n) => n.kind === kind); }
  get size(): number { return this.map.size; }
}

export const ids = {
  type: (module: string, qname: string) => `t:${module}/${qname}`,
  func: (module: string, owner: string | undefined, sig: string) => (owner ? `f:${module}/${owner}#${sig}` : `f:${module}/${sig}`),
  prop: (module: string, owner: string | undefined, name: string) => (owner ? `p:${module}/${owner}#${name}` : `p:${module}/${name}`),
  enumCase: (module: string, owner: string, name: string) => `e:${module}/${owner}#${name}`,
  file: (path: string) => `file:${path}`,
  dir: (path: string) => `dir:${path || "."}`,
  target: (project: string, name: string) => `target:${project}#${name}`,
  module: (name: string) => `module:${name}`,
  project: (path: string) => `project:${path}`,
  external: (module: string, name: string) => `x:${module}/${name}`,
  externalModule: (name: string) => `xm:${name}`,
  resource: (file: string, id: string) => `r:${file}#${id}`,
  workspace: () => "workspace:.",
  foreign: (workspace: string, id: string) => `xw:${workspace}:${id}`,
};
