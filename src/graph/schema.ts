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
  format: z.literal("portage-graph/1"), ontologyVersion: z.string(), ontologyDigest: z.string().optional(), createdAt: z.string(), root: z.string(), workspace: z.string(), revision: z.number().int().positive(), digest: z.string().optional(),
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
  z.object({ delta: z.object({ format: z.literal("portage-graph-delta/1"), fromRevision: z.number().int(), toRevision: z.number().int(), fromDigest: z.string().optional(), toDigest: z.string().optional(), ontologyChanged: z.boolean().optional(), counts: Attrs }) }),
  /** a claim added (its provenance, as claims.ndjson holds it) or removed (by id) */
  z.object({ op: z.literal("add"), c: ClaimSchema }), z.object({ op: z.literal("remove"), claim: z.string() }),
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
    "provenance.context.jsonld": PROVENANCE_CONTEXT,
  };
}

/**
 * The snapshot's provenance in W3C PROV-O terms, as a JSON-LD context over the field names the snapshot already uses
 * (renaming them would break every reader for no gain in meaning): a claim (`c` line) is a prov:Entity attributed to
 * its classifier (a prov:SoftwareAgent) and derived from the findings it read; a node label or edge (a finding) is
 * derived from its claims; evidence records are what a claim used; the header's createdAt is when the snapshot was
 * generated. Applied to a `c`, `n` or `e` line's object, a JSON-LD processor yields PROV-O triples. docs/ontology.ttl
 * declares pg:Claim, pg:Finding and pg:Classifier with the same mapping. Checked with rdflib: claim, node and edge lines
 * expand to prov:wasAttributedTo (classifier IRIs), prov:wasDerivedFrom (claim IRIs) and prov:used (evidence).
 */
export const PROVENANCE_CONTEXT = {
  "@context": {
    "@version": 1.1,
    pg: "https://portage.dev/ontology#",
    prov: "http://www.w3.org/ns/prov#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
    // claim ids (in claims / derivedFrom) resolve against this base; node and edge ids are plain values (an edge id is
    // not an IRI), so a reader gives each line's object its own @id
    "@base": "https://portage.dev/claim/",
    id: "pg:id",
    c: { "@id": "pg:claim", "@context": { "@vocab": "https://portage.dev/classifier#", classifier: { "@id": "prov:wasAttributedTo", "@type": "@vocab" }, derivedFrom: { "@id": "prov:wasDerivedFrom", "@type": "@id" }, evidence: { "@id": "prov:used", "@container": "@set" }, confidence: { "@id": "pg:confidence", "@type": "xsd:decimal" }, polarity: "pg:polarity", fact: "pg:fact" } },
    n: { "@id": "pg:node", "@context": { labels: { "@id": "pg:finding", "@container": "@set", "@context": { "@vocab": "https://portage.dev/classifier#", claims: { "@id": "prov:wasDerivedFrom", "@type": "@id", "@container": "@set" }, classifiers: { "@id": "prov:wasAttributedTo", "@type": "@vocab", "@container": "@set" }, status: "pg:status", confidence: { "@id": "pg:confidence", "@type": "xsd:decimal" } } } } },
    e: { "@id": "pg:edge", "@context": { "@vocab": "https://portage.dev/classifier#", claims: { "@id": "prov:wasDerivedFrom", "@type": "@id", "@container": "@set" }, classifiers: { "@id": "prov:wasAttributedTo", "@type": "@vocab", "@container": "@set" }, evidence: { "@id": "prov:used", "@container": "@set" }, status: "pg:status", confidence: { "@id": "pg:confidence", "@type": "xsd:decimal" }, source: { "@id": "pg:subject", "@type": "@id" }, target: { "@id": "pg:object", "@type": "@id" } } },
    h: { "@id": "pg:snapshot", "@context": { createdAt: { "@id": "prov:generatedAtTime", "@type": "xsd:dateTime" } } },
  },
} as const;
