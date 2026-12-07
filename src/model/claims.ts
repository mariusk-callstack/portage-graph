// Claims, evidence and findings: the epistemic core.
//
// A CLAIM is one classifier's statement about one fact: "node N has label L" or "N --type--> M". It has a polarity
// (affirm, deny, or unknown = looked and could not decide), the classifier's own confidence (uncalibrated unless the
// calibration table says otherwise), evidence sites, and provenance (derivedFrom: the findings it consumed).
// Claims are immutable and never overwrite each other.
//
// A FINDING is the reconciled view of all claims about one fact, with a status and an aggregated confidence. The
// graph shows findings; the claims behind every finding stay inspectable.

export type Polarity = "affirm" | "deny" | "unknown";

export interface Evidence {
  file?: string;
  line?: number;
  col?: number;
  endLine?: number;
  /** What was seen: "inheritance clause", "NavigationLink destination", "index baseOf relation", ... */
  construct: string;
  note?: string;
  /** Stamped at emission: the emitting claim's confidence and basis for this one site. */
  confidence?: number;
  basis?: "fact" | "inference" | "derived";
  /**
   * Runtime relationships only: does this site run every time its enclosing code runs? true = only sometimes (inside an
   * if / case / loop / event handler / after a guard ...: `under` names it), false = whenever the enclosing code runs,
   * absent = cannot tell (a closure of unknown behaviour, a partially covered line, a file without control-flow facts).
   */
  cond?: boolean;
  under?: string;
}

export interface LabelFact { kind: "label"; subject: string; label: string }
/** `variant` distinguishes instances whose identity attributes differ (a push and a sheet from A to B are two edges). */
export interface EdgeFact { kind: "edge"; subject: string; type: string; object: string; variant?: string }
export type Fact = LabelFact | EdgeFact;

export interface Claim {
  id: string;
  fact: Fact;
  classifier: string;
  /** Correlation group (from the classifier catalog). */
  group: string;
  polarity: Polarity;
  /** The classifier's stated confidence in [0, 1]. Not a probability unless calibrated. */
  confidence: number;
  /** True when the classifier is complete for this fact: its silence or denial is a "no" (e.g. the index for a type it compiled). */
  complete?: boolean;
  evidence: Evidence[];
  /** Ids of findings (fact keys) this claim was derived from: alternatives, one trusted source is enough. */
  derivedFrom?: string[];
  /**
   * Preconditions the classifier checked on the fact's own nodes (Doyle's in-list), as label queries `L|node|label`
   * answered like hasLabel (the label or a refinement) or edge queries `E|type|from|to` answered like edges() (an edge
   * of the type or a refinement; `*` an open endpoint): all must stay trusted for this claim to hold.
   */
  requires?: string[];
  /** Queries that were false when the claim was made (the out-list): if one becomes trusted the claim no longer holds. */
  unless?: string[];
  /** This claim's basis when it differs from its classifier's (a navigation target reached through a variable is an inference). */
  basis?: "fact" | "inference";
  /** Attributes the classifier attaches (presentation, conditional, via, sourceSemantics, ...). */
  attrs?: Record<string, string | number | boolean>;
  /** Runtime relationships: which kinds of site were seen (also beyond the evidence kept): unconditional, conditional, undecidable. */
  occ?: Occ;
}
export interface Occ { always?: true; may?: true; unknown?: true }
/** How a static relationship can occur at run time: at least one site runs whenever its code runs, every site is conditional, or cannot tell. */
export type Occurs = "always" | "may" | "unknown";

export type FindingStatus =
  | "agreed" //    two or more independent correlation groups affirm; nobody credible denies
  | "single" //    one group affirms; nobody denies
  | "resolved" //  sources contradict but one side wins by policy (human, complete classifier, clear margin); losers listed
  | "disputed" //  sources contradict and nobody wins: shown, not trusted, escalated
  | "denied" //    the credible sources deny it
  | "conditional" // derived from an input that is itself not trusted
  | "unknown"; //  someone looked and could not decide

export const TRUSTED: ReadonlySet<FindingStatus> = new Set(["agreed", "single", "resolved"]);

export interface Finding {
  key: string;
  fact: Fact;
  status: FindingStatus;
  /** Aggregated confidence for the fact being true (calibrated per-classifier inputs, correlated evidence collapsed). */
  confidence: number;
  /** Claims supporting the outcome / opposing it. */
  support: string[];
  against: string[];
  /** Independent groups that affirm. */
  groups: string[];
  /** The classifier whose claim decided the outcome. */
  decidedBy?: string;
  /** Merged attributes from supporting claims. */
  attrs?: Record<string, string | number | boolean>;
  /** Why the policy reached this status. */
  reason: string;
}

export const factKey = (f: Fact): string => (f.kind === "label" ? `L|${f.subject}|${f.label}` : `E|${f.subject}|${f.type}|${f.object}${f.variant ? `|${f.variant}` : ""}`);
export const isTrusted = (f: Finding | undefined): boolean => !!f && TRUSTED.has(f.status);

/**
 * Conditions are queries a classifier made, with the answer it got:
 * - `L|node|label`: does the node carry the label (or a descendant), trusted?
 * - `E|type|from|to`: is there a trusted edge of the type (or a refinement) between the endpoints? `*` is an endpoint
 *   the read left open (`edges(type, { from: x })` asks whether x has any such edge).
 */
export type Condition = { kind: "label"; node: string; label: string } | { kind: "edge"; type: string; from: string; to: string };
export function parseCondition(q: string): Condition | undefined {
  if (q.startsWith("L|")) { const i = q.lastIndexOf("|"); return { kind: "label", node: q.slice(2, i), label: q.slice(i + 1) }; }
  if (q.startsWith("E|")) {
    // node ids never contain "|" (factKey uses it as its separator)
    const [, type, from, to] = q.split("|");
    if (type && from && to) return { kind: "edge", type, from, to };
  }
  return undefined;
}
