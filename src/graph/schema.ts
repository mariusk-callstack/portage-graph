// The runtime truth of the graph contract. TypeScript types are compile-time only, so data analyzers hand in (nodes,
// claims) is validated here, and the portable formats (snapshot, claims, delta) have a JSON Schema generated from the
// same definitions (`portage-graph schema`).
import { z } from "zod";
import { ARTIFACT_KINDS, LAYERS } from "../ontology/types.js";

const Kind = z.enum(ARTIFACT_KINDS as unknown as [string, ...string[]]);
const Layer = z.enum(LAYERS as unknown as [string, ...string[]]);
const Status = z.enum(["agreed", "single", "resolved", "disputed", "denied", "conditional", "unknown"]);
const Basis = z.enum(["fact", "inference", "derived"]);
const Attrs = z.record(z.string(), z.unknown());

/** A node as an extractor creates it: identity and namespaced enrichment; classifications come as claims. */
export const GraphNodeSchema = z.object({
  id: z.string().min(1), kind: Kind, name: z.string(), qname: z.string().optional(), module: z.string().optional(),
  file: z.string().optional(), line: z.number().int().nonnegative().optional(), endLine: z.number().int().nonnegative().optional(),
  // the languages are the platform packs' (`PlatformPack.languages`); a build checks a node's against its active packs
  language: z.string().regex(/^[a-z][a-z0-9+#-]*$/).optional(), declKind: z.string().optional(), attrs: Attrs.optional(),
  /** The compiler's USR (module-free form) when the index resolved the declaration: a secondary key; optional, so older snapshots stay valid. */
  usr: z.string().optional(),
});

export const EvidenceSchema = z.object({
  file: z.string().optional(), line: z.number().int().optional(), col: z.number().int().optional(), endLine: z.number().int().optional(),
  construct: z.string(), note: z.string().optional(), confidence: z.number().min(0).max(1).optional(), basis: Basis.optional(),
  cond: z.boolean().optional(), under: z.string().optional(),
});

export const FactSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("label"), subject: z.string().min(1), label: z.string().min(1) }),
  z.object({ kind: z.literal("edge"), subject: z.string().min(1), type: z.string().min(1), object: z.string().min(1), variant: z.string().optional() }),
]);

/** A claim as a classifier hands it in (before the store gives it an id). */
export const ClaimInputSchema = z.object({
  fact: FactSchema, classifier: z.string(), group: z.string(), polarity: z.enum(["affirm", "deny", "unknown"]), confidence: z.number().min(0).max(1),
  complete: z.boolean().optional(), evidence: z.array(EvidenceSchema), derivedFrom: z.array(z.string()).optional(), basis: z.enum(["fact", "inference"]).optional(),
  requires: z.array(z.string()).optional(), unless: z.array(z.string()).optional(),
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), occ: z.object({ always: z.literal(true).optional(), may: z.literal(true).optional(), unknown: z.literal(true).optional() }).optional(),
});
export const ClaimSchema = ClaimInputSchema.extend({ id: z.string() });

export const NodeLabelSchema = z.object({
  label: z.string(), term: z.string().optional(), layer: Layer, basis: Basis.optional(), from: z.array(z.string()).optional(), status: Status,
  confidence: z.number().min(0).max(1), classifiers: z.array(z.string()), claims: z.array(z.string()).optional(), reason: z.string().optional(), attrs: Attrs.optional(),
});
export const MaterialNodeSchema = GraphNodeSchema.extend({ labels: z.array(NodeLabelSchema) });

export const EdgeRecordSchema = z.object({
  file: z.string().optional(), line: z.number().int().optional(), col: z.number().int().optional(), construct: z.string(), classifier: z.string(),
  confidence: z.number().min(0).max(1), basis: Basis, cond: z.boolean().optional(), under: z.string().optional(),
});
export const MaterialEdgeSchema = z.object({
  id: z.string(), type: z.string(), source: z.string(), target: z.string(), variant: z.string().optional(), basis: Basis.optional(), from: z.array(z.string()).optional(),
  status: Status, confidence: z.number().min(0).max(1), classifiers: z.array(z.string()), unified: z.string().optional(), occurs: z.enum(["always", "may", "unknown"]).optional(),
  attrs: Attrs.optional(), evidence: z.array(EdgeRecordSchema).optional(), claims: z.array(z.string()).optional(),
});

export const SnapshotHeaderSchema = z.object({
  format: z.literal("portage-graph/1"), ontologyVersion: z.string(), createdAt: z.string(), root: z.string(), workspace: z.string(), revision: z.number().int().positive(),
  platforms: z.array(z.string()), unsupported: z.array(z.object({ id: z.string(), name: z.string(), evidence: z.string() })).optional(), stats: Attrs,
});
/**
 * The meaning of one label or relationship type the snapshot uses (and of each of its ancestors), so that a reader of
 * the snapshot alone has every label's definition for reference and context. Written after the header.
 */
export const VocabularyEntrySchema = z.object({
  id: z.string(), kind: z.enum(["label", "relationship"]), term: z.string(), name: z.string(), definition: z.string(), layer: Layer.optional(),
  graph: z.string().optional(), dimension: z.string().optional(), parents: z.array(z.string()), excludes: z.array(z.string()).optional(),
  unified: z.string().optional(), family: z.string().optional(), notes: z.string().optional(),
  rigidity: z.enum(["rigid", "anti-rigid", "derived-query"]).optional(),
  axioms: z.object({ disjointWith: z.array(z.string()).optional(), functional: z.boolean().optional(), inverseFunctional: z.boolean().optional(), acyclic: z.boolean().optional(), transitive: z.boolean().optional(), irreflexive: z.boolean().optional(), inverse: z.string().optional() }).optional(),
});
/** One line of graph.ndjson. */
export const SnapshotLineSchema = z.union([z.object({ h: SnapshotHeaderSchema }), z.object({ v: VocabularyEntrySchema }), z.object({ n: MaterialNodeSchema }), z.object({ e: MaterialEdgeSchema })]);
/** One line of claims.ndjson. */
export const ClaimLineSchema = z.object({ c: ClaimSchema });
/** One line of delta.ndjson. */
export const DeltaLineSchema = z.union([
  z.object({ delta: z.object({ format: z.literal("portage-graph-delta/1"), fromRevision: z.number().int(), toRevision: z.number().int(), counts: Attrs }) }),
  z.object({ op: z.enum(["add", "update"]), n: MaterialNodeSchema }), z.object({ op: z.enum(["add", "update"]), e: MaterialEdgeSchema }),
  /** a node renamed or moved: same USR, new id (`from` is the old one) */
  z.object({ op: z.literal("rename"), from: z.string(), n: MaterialNodeSchema }),
  z.object({ op: z.literal("remove"), node: z.string() }), z.object({ op: z.literal("remove"), edge: z.string() }),
]);

/** JSON Schemas of the portable formats (one object per line). */
export function jsonSchemas(): Record<string, unknown> {
  return {
    "graph-line.schema.json": z.toJSONSchema(SnapshotLineSchema),
    "claims-line.schema.json": z.toJSONSchema(ClaimLineSchema),
    "delta-line.schema.json": z.toJSONSchema(DeltaLineSchema),
  };
}
