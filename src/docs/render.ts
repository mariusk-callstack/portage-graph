// Generates docs/ONTOLOGY.md and docs/CLASSIFIERS.md from the ontology data, so the catalogs cannot drift from the
// code. Emission status comes from a measured run (eval/emission.json), never from a hand-written claim.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLASSIFIERS } from "../classifiers/catalog.js";
import { ontologyTurtle } from "../ontology/export.js";
import { ARTIFACT_KINDS, axiomsOf, CONCEPTS, rigidityOf, type Concept, LAYERS, type Layer, ONTOLOGY_VERSION, RELATIONSHIPS, RELATIONSHIP_MAPPINGS, type RelationshipType, UNIFICATION_RULES, conceptDescendants, emissionsOf, familyOf, relationshipAncestors, relationshipDescendants, relationshipDisplay, unifiedRelationship } from "../ontology/index.js";

interface Emission { apps: string[]; labels: Record<string, Record<string, number>>; relationships: Record<string, Record<string, number>> }

const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const code = (s: string) => `\`${s}\``;
const LAYER_TITLE: Record<Layer, string> = {
  "L0.filesystem": "L0 — Filesystem and build structure", "L1.language": "L1 — Language (Swift, Objective-C)", "L2.framework": "L2 — Framework (iOS SDK and third-party)",
  "L3.architecture": "L3 — iOS architecture", "L4.application": "L4 — Unified application semantics",
};

function conceptStatus(c: Concept, em?: Emission): string {
  if (c.proposed) return "proposed";
  if (!em) return "—";
  const own = em.labels[c.id];
  if (own) return `emitted (${em.apps.filter((a) => own[a]).map((a) => `${a} ${own[a]}`).join(", ")})`;
  const kids = conceptDescendants(c.id).filter((d) => d !== c.id && em.labels[d]);
  if (kids.length) return "emitted via refinements";
  return "defined (not present in the evaluation apps)";
}
function relStatus(r: RelationshipType, em?: Emission): string {
  if (r.proposed) return "proposed";
  if (!em) return "—";
  const own = em.relationships[r.id];
  if (own) return `emitted (${em.apps.filter((a) => own[a]).map((a) => `${a} ${own[a]}`).join(", ")})`;
  if (relationshipDescendants(r.id).some((d) => d !== r.id && em.relationships[d])) return "emitted via refinements";
  return "defined (not present in the evaluation apps)";
}

function tree(ids: string[], parentsOf: (id: string) => string[], label: (id: string) => string): string[] {
  const set = new Set(ids);
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const id of ids) {
    const ps = parentsOf(id).filter((p) => set.has(p));
    if (!ps.length) roots.push(id);
    for (const p of ps) (children.get(p) ?? children.set(p, []).get(p)!).push(id);
  }
  const out: string[] = [];
  const walk = (id: string, depth: number) => { out.push(`${"  ".repeat(depth)}- ${label(id)}`); for (const c of (children.get(id) ?? []).sort()) walk(c, depth + 1); };
  for (const r of roots.sort()) walk(r, 0);
  return out;
}

function ontologyDoc(em?: Emission): string {
  const L: string[] = [];
  const nC = (l: Layer) => CONCEPTS.filter((c) => c.layer === l).length, nR = (l: Layer) => RELATIONSHIPS.filter((r) => r.layer === l).length;
  L.push(`# Portage Graph — iOS Ontology Catalog`, "");
  L.push(`Ontology version ${ONTOLOGY_VERSION}. **Generated** from \`src/ontology/\` by \`portage-graph docs\`: edit the data, not this file.`);
  L.push(`Emission status is measured on the evaluation apps (${em ? em.apps.join(", ") : "no emission report given"}), from trusted findings only.`, "");
  L.push("This is the complete vocabulary of node classifications (concepts) and relationship types the library can emit, for iOS only. It is a living document: add a concept or relationship as data, give it a definition, detection routes, valid endpoints and the classifiers that emit it; `validateOntology()` and the test suite enforce the rules below.", "");
  L.push("## Contents", "", "1. [Model](#model) — layers, scopes, artifact kinds, rules", "2. [Summary](#summary)", "3. [Node concepts by layer](#node-concepts)", "4. [Relationship types by layer](#relationship-types)", "5. [Hierarchies](#hierarchies)", "6. [Unified ontology and unification](#unification)", "");
  L.push("## Model", "");
  L.push("**Nodes have one structural kind and many labels.** A kind says what an artifact *is* (a file, a type, a target); labels say what it means, on several semantic layers at once. `CountryDetails` is a Swift struct (L1), a SwiftUI view (L2), a SwiftUI destination view (L3) and a screen (L4). Each label is a reconciled finding with a status, a confidence and the classifiers that produced it.", "");
  L.push("| Layer | Meaning | Concepts | Relationship types |", "|---|---|---|---|");
  const LDESC: Record<Layer, string> = {
    "L0.filesystem": "Files, folders, resources, projects, targets, modules, deliverable kind. Decided from paths and manifests.",
    "L1.language": "Swift / Objective-C declarations and language facts: kinds, attributes, inheritance, conformance, references, calls.",
    "L2.framework": "What a declaration is to a framework: SwiftUI view, UIKit controller, @Observable, SwiftData model, TCA reducer; framework relationships (NavigationLink, push, @StateObject).",
    "L3.architecture": "iOS-specific architectural interpretation: how a screen is shown, which kind of view model, and the iOS evidence for every role the unified layer names (twins `ios.arch.<role>`). With L2 it forms the platform semantic graph.",
    "L4.application": "Unified, platform-independent application semantics (screen, navigator, view model, service, navigates-to), only ever derived (`unify.*`) from platform findings or graph structure, with provenance; cross-platform correspondences between workspaces (`x.*`) are asserted, never derived. The unified application graph.",
  };
  for (const l of LAYERS) L.push(`| ${code(l)} | ${LDESC[l]} | ${nC(l)} | ${nR(l)} |`);
  L.push("", "**Scopes.** `ios` concepts are meaningful only for iOS code (Swift and Objective-C language concepts included: this library meets them only in iOS projects). `unified` concepts live in the `app.*` namespace and are platform-independent; another platform's analyzer may emit them from its own evidence without changing their meaning.", "");
  L.push(`**Artifact kinds:** ${ARTIFACT_KINDS.map(code).join(", ")}. Identity is SCIP-style (module-qualified names plus a kind descriptor, a file suffix only on collision, argument labels for functions), measured in research round 2 to be ~1,000× more stable than position- or path-based ids.`, "");
  L.push("**Rules (enforced):**", "");
  L.push("- Every label and relationship type the library emits is declared here; an undeclared id is a build error, and a classifier may only emit what the ontology lists it as a classifier for.");
  L.push("- IS-A is a DAG with multiple inheritance; a label implies its ancestors. A parent is never on a higher layer than its child.");
  L.push("- `excludes` are hard constraints used by reconciliation between alternatives of one kind (a screen is not a navigator); roles that co-occur, such as screen and component, do not exclude each other.");
  L.push("- Relationship characteristics are data (OWL 2 property axioms): `disjointWith` and `functional` are enforced during reconciliation, `acyclic` after the last classifier (a cycle disputes its weakest edge), `inverseFunctional`, cardinalities, `irreflexive`, every relationship's endpoint kinds (domain and range) and every concept's `appliesTo` are checked as shapes on each built graph (src/ontology/shapes.ts; counts in the snapshot header). Concepts carry OntoClean rigidity: L0–L2 kinds are rigid, L3–L4 roles anti-rigid, graph-query answers `derived-query`; a kind never refines a role.");
  L.push("- Relationship refinements (`parent`) are declared only when the platform relationship entails the unified one in every case. A platform relationship without a unified ancestor must say why (`noUnifiedEquivalent`).");
  L.push("- Endpoint labels (`expect`) are consistency checks, never gates: research round 3 measured 6,141 false disputes when derived labels gated relationships.");
  L.push("- Status is measured, never claimed.", "");
  L.push("## Summary", "");
  if (em) {
    const emitted = CONCEPTS.filter((c) => em.labels[c.id]).length, via = CONCEPTS.filter((c) => !em.labels[c.id] && conceptStatus(c, em) === "emitted via refinements").length;
    const remitted = RELATIONSHIPS.filter((r) => em.relationships[r.id]).length, rvia = RELATIONSHIPS.filter((r) => !em.relationships[r.id] && relStatus(r, em) === "emitted via refinements").length;
    L.push(`- ${CONCEPTS.length} concepts: ${emitted} emitted directly, ${via} through their refinements, ${CONCEPTS.filter((c) => c.proposed).length} proposed, the rest defined but absent from the evaluation apps (TCA, Realm, Objective-C, Texture, ...).`);
    L.push(`- ${RELATIONSHIPS.length} relationship types: ${remitted} emitted directly, ${rvia} through refinements.`);
    L.push(`- ${UNIFICATION_RULES.length} unification rules, ${RELATIONSHIP_MAPPINGS.length} relationship mappings, ${CLASSIFIERS.length} classifiers (see CLASSIFIERS.md).`, "");
  }
  L.push("## Node concepts", "");
  for (const l of LAYERS) {
    L.push(`### ${LAYER_TITLE[l]}`, "");
    L.push("| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |", "|---|---|---|---|---|---|---|---|");
    for (const c of CONCEPTS.filter((x) => x.layer === l)) {
      const det = c.detection.map((d) => `${d.method}/${d.reliability}: ${d.how}`).join("<br>");
      const def = esc(c.definition) + (c.notes ? `<br>*${esc(c.notes)}*` : "") + (c.examples.length ? `<br>e.g. ${c.examples.map((x) => code(esc(x))).join(", ")}` : "") + (c.excludes?.length ? `<br>excludes ${c.excludes.map(code).join(", ")}` : "") + (rigidityOf(c.id) !== "rigid" ? `<br>rigidity: ${rigidityOf(c.id)}` : "");
      L.push(`| ${code(c.id)} | ${esc(c.name)} | ${def} | ${c.appliesTo.join(", ")} | ${c.parents.map(code).join(", ") || "—"} | ${esc(det)} | ${c.classifiers.map(code).join(", ")} | ${conceptStatus(c, em)} |`);
    }
    L.push("");
  }
  L.push("## Relationship types", "");
  for (const l of LAYERS) {
    const rs = RELATIONSHIPS.filter((x) => x.layer === l);
    if (!rs.length) continue;
    L.push(`### ${LAYER_TITLE[l]}`, "");
    L.push("| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |", "|---|---|---|---|---|---|---|---|---|---|");
    for (const r of rs) {
      const end = (e: RelationshipType["source"]) => `${e.kinds.join("/")}${e.expectLabels?.length ? ` (${e.expectLabels.join(", ")})` : ""}`;
      const uni = r.scope === "unified" ? "(unified)" : unifiedRelationship(r.id) ? code(unifiedRelationship(r.id)!) : `none — ${esc(r.noUnifiedEquivalent ?? "")}`;
      const def = esc(r.definition) + (r.attrs ? `<br>attrs: ${Object.entries(r.attrs).map(([k, v]) => `${k} = ${esc(v)}`).join("; ")}` : "") + (r.notes ? `<br>*${esc(r.notes)}*` : "") + (r.examples.length ? `<br>e.g. ${r.examples.map((x) => code(esc(x))).join(", ")}` : "") + axiomText(r.id);
      L.push(`| ${code(r.id)} | ${code(relationshipDisplay(r.id))} | ${familyOf(r.id) ?? "—"} | ${esc(r.name)} | ${def} | ${r.parent ? code(r.parent) : "—"} | ${esc(end(r.source))} → ${esc(end(r.target))} | ${uni} | ${r.classifiers.map(code).join(", ")} | ${relStatus(r, em)} |`);
    }
    L.push("");
  }
  L.push("## Hierarchies", "", "### Concept IS-A hierarchy", "");
  for (const l of LAYERS) {
    L.push(`**${LAYER_TITLE[l]}**`, "", ...tree(CONCEPTS.map((c) => c.id), (id) => CONCEPTS.find((c) => c.id === id)!.parents, (id) => code(id)).filter((line) => CONCEPTS.find((c) => c.id === line.replace(/^\s*- `|`$/g, ""))?.layer === l), "");
  }
  L.push("Cross-layer IS-A edges (a child on a higher layer than its parent):", "");
  for (const c of CONCEPTS) for (const p of c.parents) { const pl = CONCEPTS.find((x) => x.id === p)!.layer; if (pl !== c.layer) L.push(`- ${code(c.id)} (${c.layer}) IS-A ${code(p)} (${pl})`); }
  L.push("", "### Relationship refinement hierarchy", "", "A query for a parent type matches every refinement below it.", "");
  L.push(...tree(RELATIONSHIPS.map((r) => r.id), (id) => { const p = RELATIONSHIPS.find((r) => r.id === id)!.parent; return p ? [p] : []; }, (id) => `${code(id)} — ${RELATIONSHIPS.find((r) => r.id === id)!.name}`), "");
  L.push("## Unification", "");
  L.push(UNIFY_PROSE, "");
  L.push("### Node unification rules", "", "| Rule | Unified concept | From (any of) | Condition | Preserved as provenance | Lossy | Ceiling |", "|---|---|---|---|---|---|---|");
  for (const u of UNIFICATION_RULES) L.push(`| ${code(u.id)} | ${code(u.target)} | ${u.from.map(code).join(", ")} | ${esc(u.condition)} | ${esc(u.preserved.join("; ") || "—")} | ${esc(u.lossy ?? "—")} | ${u.ceiling} |`);
  L.push("", "### Relationship mappings (subsumption + normalised attributes)", "", "| Platform relationship | Unified | Normalised attributes | Compatibility |", "|---|---|---|---|");
  for (const m of RELATIONSHIP_MAPPINGS) L.push(`| ${code(m.platform)} | ${code(m.unified)} | ${m.attrs ? Object.entries(m.attrs).map(([k, v]) => `${k}=${v}`).join(", ") : "—"} | ${esc(m.compatibility)} |`);
  L.push("", "### Platform relationships with no unified equivalent", "", "| Relationship | Why not |", "|---|---|");
  for (const r of RELATIONSHIPS.filter((x) => x.noUnifiedEquivalent)) L.push(`| ${code(r.id)} | ${esc(r.noUnifiedEquivalent!)} |`);
  L.push("", "### The same relationship at several levels of abstraction", "");
  L.push("| Unified type | Refinements (level) |", "|---|---|");
  for (const u of RELATIONSHIPS.filter((r) => r.scope === "unified")) {
    const kids = relationshipDescendants(u.id).filter((d) => d !== u.id && RELATIONSHIPS.find((r) => r.id === d)!.scope !== "unified");
    if (kids.length) L.push(`| ${code(u.id)} | ${kids.map((k) => `${code(k)} (${RELATIONSHIPS.find((r) => r.id === k)!.layer.split(".")[0]})`).join(", ")} |`);
  }
  void relationshipAncestors;
  L.push("");
  return L.join("\n");
}

const UNIFY_PROSE = `Unification follows the knowledge-graph design: **annotate first** (approach A). Platform findings stay on their nodes as the authoritative record; unified findings are added to the same nodes, each with \`derivedFrom\` (the platform finding keys), \`sourceSemantics\` (the platform concept) and \`platform\`. A wrong mapping can be traced back and undone without re-extracting anything. Canonical concept nodes (approach B, kind \`concept\`) are reserved for concepts that genuinely span several artifacts.

- **Nodes** are unified by a classifier (\`unify.labels\`), because the mapping needs conditions: a SwiftUI \`View\` is not a screen unless navigation, presentation or a scene makes it one. Each rule below states its condition, what survives only as provenance, and what the unified label loses.
- **Relationships** are unified by subsumption: \`ios.uikit.push\` IS-A \`app.navigates-to\`, so no second edge is written. A query for the unified type matches the platform edge, which carries normalised attributes (\`presentation=push\`) and keeps its own type.
- **Multi-hop unified relationships** are derived edges with provenance. Example: a view controller calls a coordinator method that pushes a screen. The classifier \`ios.arch.flow\` writes \`app.navigates-to\` with \`via=flow\` and \`derivedFrom\` the push.
- **No equivalent.** A platform relationship that has no compatible unified meaning keeps \`noUnifiedEquivalent\` with the reason. A unified concept is never introduced because names are similar.
- **Confidence.** A unified claim's confidence is min(rule ceiling, best platform finding). A derived claim never exceeds its inputs, and classifiers read trusted findings only, so uncertainty propagates instead of being laundered.
- **Contradictions.** Unified labels carry \`excludes\` (screen vs navigator vs dialog; component vs navigator vs dialog). Reconciliation resolves them by a clear margin or keeps both as \`disputed\`.
- **New platforms and layers** add their own L2/L3 concepts and map them to the same \`app.*\` concepts with their own rules. Nothing in the unified layer is iOS-specific.`;

function classifierDoc(em?: Emission): string {
  const L: string[] = [];
  L.push("# Portage Graph — iOS Classifier Catalog", "");
  L.push("**Generated** from `src/classifiers/catalog.ts` and the ontology by `portage-graph docs`. What a classifier *emits* is computed from the ontology (each concept and relationship lists its classifiers), so the two catalogs cannot drift. Measured accuracy is in `eval/RESULTS.md`.", "");
  L.push("A **classifier** assigns labels or identifies typed relationships and states them as claims with confidence and evidence. An **analyzer** (extractor) discovers facts: the project reader, the swift-syntax helper, the index reader, the Objective-C and Interface Builder readers. Classifiers read analyzer facts and earlier classifiers' trusted findings. They never write the graph.", "");
  L.push("| Classifier | Layers | Target | Method | Group | Status | Emits |", "|---|---|---|---|---|---|---|");
  for (const k of CLASSIFIERS) { const e = emissionsOf(k.id); L.push(`| [${code(k.id)}](#${k.id.replace(/\./g, "")}) | ${k.layers.map((l) => l.split(".")[0]).join(", ")} | ${k.target} | ${k.method} | ${k.group} | ${k.status} | ${e.labels.length} labels, ${e.relationships.length} relationships |`); }
  L.push("", "**Correlation groups.** Claims from one group count once in reconciliation: all syntax rules read one parse, and samples of one model are one opinion. Independent agreement needs two groups, for example `syntax` and `compiler`.", "");
  for (const k of CLASSIFIERS) {
    const e = emissionsOf(k.id);
    L.push(`## ${k.id}`, "", `**${k.name}** — ${k.purpose}`, "");
    L.push(`- Layers: ${k.layers.join(", ")}; scope ${k.scope}; target ${k.target}; status **${k.status}**`);
    L.push(`- Method: ${k.method}; correlation group: ${code(k.group)}; expected reliability: ${k.reliability}${k.complete ? `; complete for: ${k.complete}` : ""}${k.completeFor ? ` (checked: ${k.completeFor.facts.map(code).join(", ")}; affirm when ${(k.completeFor.affirm ?? []).join(" and ") || "always"}${k.completeFor.deny ? `; deny when ${k.completeFor.deny.join(" and ")}` : ""})` : ""}`);
    L.push(`- Inputs — facts: ${k.inputs.facts.join(", ") || "—"}; labels: ${k.inputs.labels.map(code).join(", ") || "—"}; relationships: ${k.inputs.relationships.map(code).join(", ") || "—"}`);
    L.push(`- Strategy: ${k.strategy}. Alternatives: ${k.alternatives.map((a) => `${a.strategy} (${a.note})`).join("; ") || "—"}`);
    L.push(`- Limitations: ${k.limitations.join(" ") || "—"}`);
    if (e.labels.length) L.push(`- Emits labels: ${e.labels.map((x) => code(x) + (em && em.labels[x] ? "" : em ? "°" : "")).join(", ")}`);
    if (e.relationships.length) L.push(`- Emits relationships: ${e.relationships.map((x) => code(x) + (em && em.relationships[x] ? "" : em ? "°" : "")).join(", ")}`);
    L.push("");
  }
  if (em) L.push("° not emitted on the evaluation apps (construct absent there, or emitted only through refinements).", "");
  return L.join("\n");
}

export function renderDocs(dir: string, emissionPath?: string): string[] {
  const path = emissionPath ?? join(process.cwd(), "eval", "emission.json");
  const em = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Emission) : undefined;
  mkdirSync(dir, { recursive: true });
  const files = [join(dir, "ONTOLOGY.md"), join(dir, "CLASSIFIERS.md"), join(dir, "ontology.ttl")];
  writeFileSync(files[0]!, ontologyDoc(em));
  writeFileSync(files[1]!, classifierDoc(em));
  // the same ontology in OWL 2 / SKOS / PROV-O (Turtle), for Protégé, reasoners and other RDF tools
  writeFileSync(files[2]!, ontologyTurtle());
  return files;
}

function axiomText(id: string): string {
  const a = axiomsOf(id);
  if (!a) return "";
  const parts = [a.functional && "functional", a.inverseFunctional && "inverse functional", a.acyclic && "acyclic", a.transitive && "transitive", a.irreflexive && "irreflexive",
    a.disjointWith && `disjoint with ${a.disjointWith.map((d) => "`" + d + "`").join(", ")}`, a.inverse && `inverse: ${a.inverse}`].filter(Boolean);
  return parts.length ? `<br>axioms: ${parts.join("; ")}` : "";
}
