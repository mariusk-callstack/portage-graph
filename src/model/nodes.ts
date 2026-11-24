// Graph nodes: identity only. Labels are findings, not node fields.
//
// Identity (measured in discovery 2 over 600 emitron commits: path-based ids churn on every file move, positions churn
// on every edit): SCIP-style module-qualified names plus a kind descriptor; a file suffix only when two declarations
// would collide (private types with the same name in one module); argument labels for functions (overloads).
//   type        t:Module/Outer.Inner
//   function    f:Module/Outer.Inner#name(label:label:)      free function: f:Module/name(label:)
//   property    p:Module/Outer.Inner#name
//   enum case   e:Module/Outer.Inner#name
//   file        file:relative/path      directory  dir:relative/path
//   target      target:<project path>#Name     module  module:Name     project project:<path>
//   external    x:Module/Name (framework type)  xm:Module (external module)
//   resource    r:<file>#<id>  (storyboard scene, xib object)
import type { ArtifactKind } from "../ontology/types.js";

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
  language?: "swift" | "objc";
  /** Declaration kind for types/functions (class, struct, enum, protocol, actor, typealias, method, init, ...). */
  declKind?: string;
  attrs?: Record<string, unknown>;
}

export class NodeRegistry {
  private map = new Map<string, GraphNode>();
  add(n: GraphNode): GraphNode {
    const existing = this.map.get(n.id);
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
};
