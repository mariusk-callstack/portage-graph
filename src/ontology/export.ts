// The ontology in a standard form (critique: ontology 8; graph 6): OWL 2 in Turtle, with SKOS labels and definitions
// and the claim model named in PROV-O terms, so Protégé, a reasoner or any RDF tool can read it, check its consistency
// and align a future platform pack's vocabulary with it. The export is generated from the same data the library runs
// on; it adds no semantics of its own.
//
// Mapping:
// - concept → owl:Class; IS-A parent → rdfs:subClassOf; excludes → owl:disjointWith; name → skos:prefLabel;
//   definition → skos:definition; notes → skos:scopeNote; rigidity → pg:rigidity (OntoClean annotation).
// - relationship → owl:ObjectProperty; parent → rdfs:subPropertyOf; disjointWith → owl:propertyDisjointWith;
//   functional / inverseFunctional / transitive / irreflexive → the OWL property characteristics; inverse → a second
//   property `<id>~inverse` with owl:inverseOf; acyclic → pg:acyclic (OWL 2 cannot state acyclicity directly).
//   Endpoint labels are soft expectations, not domains: no rdfs:domain / rdfs:range is asserted, because a reasoner
//   would read them as entailments (every source of navigates-to IS a screen), which the data does not mean.
// - claims, findings and classifiers → PROV-O: a claim is a prov:Entity attributed (prov:wasAttributedTo) to a
//   classifier (a prov:SoftwareAgent); derivedFrom is prov:wasDerivedFrom; a finding is a prov:Entity derived from its claims.
// SKOS `broader` is not transitive, so hierarchy is OWL subClassOf; skos:broaderTransitive is not emitted.
import { CONCEPTS, ONTOLOGY_VERSION, RELATIONSHIPS, rigidityOf } from "./index.js";

const PG = "https://portage.dev/ontology#";
const iri = (id: string) => `pg:${id.replace(/[^A-Za-z0-9_.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`).replace(/\./g, "_")}`;
const lit = (s: string) => JSON.stringify(s); // a Turtle string literal is a JSON string (escapes agree for this text)

export function ontologyTurtle(): string {
  const L: string[] = [
    `@prefix pg: <${PG}> .`,
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .",
    "@prefix prov: <http://www.w3.org/ns/prov#> .",
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .",
    "",
    `<${PG.slice(0, -1)}> a owl:Ontology ; owl:versionInfo ${lit(ONTOLOGY_VERSION)} ; rdfs:label "portage-graph ontology" .`,
    "",
    "pg:rigidity a owl:AnnotationProperty ; rdfs:comment \"OntoClean rigidity: rigid kind, anti-rigid role, or a derived graph-query answer.\" .",
    "pg:acyclic a owl:AnnotationProperty ; rdfs:comment \"No cycle through instances of the property (not expressible as an OWL 2 axiom).\" .",
    "pg:layer a owl:AnnotationProperty .",
    "pg:scope a owl:AnnotationProperty .",
    "pg:id a owl:AnnotationProperty .",
    "",
    "# the claim model in PROV-O terms",
    "pg:Classifier a owl:Class ; rdfs:subClassOf prov:SoftwareAgent ; skos:definition \"A source of claims: an extractor rule, the compiler index, a model or an engineer.\" .",
    "pg:Claim a owl:Class ; rdfs:subClassOf prov:Entity ; skos:definition \"One source's statement that a label or relationship holds (or not), with confidence and evidence.\" .",
    "pg:Finding a owl:Class ; rdfs:subClassOf prov:Entity ; skos:definition \"The reconciled status of one fact, derived from its claims.\" .",
    "pg:Artifact a owl:Class ; skos:definition \"A node of the workspace graph: file, type, function, property, target, module, resource.\" .",
    "pg:classifier a owl:ObjectProperty ; rdfs:subPropertyOf prov:wasAttributedTo ; rdfs:domain pg:Claim ; rdfs:range pg:Classifier .",
    "pg:derivedFrom a owl:ObjectProperty ; rdfs:subPropertyOf prov:wasDerivedFrom ; rdfs:domain pg:Claim ; rdfs:range pg:Finding .",
    "pg:support a owl:ObjectProperty ; rdfs:subPropertyOf prov:wasDerivedFrom ; rdfs:domain pg:Finding ; rdfs:range pg:Claim .",
    "pg:subject a owl:ObjectProperty ; rdfs:range pg:Artifact .",
    "pg:object a owl:ObjectProperty ; rdfs:range pg:Artifact .",
    "pg:confidence a owl:DatatypeProperty ; rdfs:range xsd:decimal .",
    "pg:status a owl:DatatypeProperty ; rdfs:range xsd:string .",
    "",
  ];
  for (const c of CONCEPTS) {
    const t = [`${iri(c.id)} a owl:Class`, `pg:id ${lit(c.id)}`, `rdfs:subClassOf ${c.parents.length ? c.parents.map(iri).join(", ") : "pg:Artifact"}`,
      `skos:prefLabel ${lit(c.name)}@en`, `skos:definition ${lit(c.definition)}@en`, `pg:layer ${lit(c.layer)}`, `pg:scope ${lit(c.scope)}`, `pg:rigidity ${lit(rigidityOf(c.id)!)}`];
    if (c.notes) t.push(`skos:scopeNote ${lit(c.notes)}@en`);
    if (c.excludes?.length) t.push(`owl:disjointWith ${c.excludes.map(iri).join(", ")}`);
    L.push(t.join(" ;\n  ") + " .");
  }
  L.push("");
  for (const r of RELATIONSHIPS) {
    const types = ["owl:ObjectProperty", r.functional && "owl:FunctionalProperty", r.inverseFunctional && "owl:InverseFunctionalProperty", r.transitive && "owl:TransitiveProperty", r.irreflexive && "owl:IrreflexiveProperty"].filter(Boolean);
    const t = [`${iri(r.id)} a ${types.join(", ")}`, `pg:id ${lit(r.id)}`, `skos:prefLabel ${lit(r.name)}@en`, `skos:definition ${lit(r.definition)}@en`, `pg:layer ${lit(r.layer)}`, `pg:scope ${lit(r.scope)}`];
    if (r.parent) t.push(`rdfs:subPropertyOf ${iri(r.parent)}`);
    if (r.disjointWith?.length) t.push(`owl:propertyDisjointWith ${r.disjointWith.map(iri).join(", ")}`);
    if (r.acyclic) t.push("pg:acyclic true");
    if (r.notes) t.push(`skos:scopeNote ${lit(r.notes)}@en`);
    L.push(t.join(" ;\n  ") + " .");
    if (r.inverse) L.push(`${iri(r.id + "~inverse")} a owl:ObjectProperty ; owl:inverseOf ${iri(r.id)} ; skos:prefLabel ${lit(r.inverse)}@en .`);
  }
  return L.join("\n") + "\n";
}
