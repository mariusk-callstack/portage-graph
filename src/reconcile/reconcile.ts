// Reconciliation: claims → findings, deterministically. The policy (named `contested` in discovery 4):
//
//   1. An engineer's claim wins. Everyone else's is listed as overridden. Engineers who contradict each other leave
//      the fact disputed (escalated), whatever order their decisions were read in.
//   2. Claims are collapsed per correlation group first: agreement inside one group counts once (all syntax rules read
//      one parse; three samples of one model are one opinion). Within a group the strongest claim speaks; a group whose
//      members contradict each other speaks with its strongest side only if it leads by the margin, else abstains.
//   3. A classifier COMPLETE for the fact (the index for supertypes of a type it compiled) settles it, affirm or deny.
//   4. Independent groups that agree combine in log-odds (calibrated inputs, cap 0.99): two weak sources make a
//      stronger one, but correlated ones were already collapsed in step 2.
//   5. Independent groups that disagree: the side with the higher combined confidence wins only by a clear margin
//      (`resolved`, losers named); otherwise the finding is `disputed` — kept, shown, not trusted, escalated.
//   6. Only `unknown` claims → `unknown`. No claim at all → no finding (absence is not denial unless step 3).
//   7. Ontology constraints run after per-fact fusion (constraints.ts): exclusive labels and exclusive edge types.
//
// Confidence aggregation is NOT probability arithmetic on raw scores: uncalibrated inputs are rankings. A finding does
// not record whether its inputs were calibrated: calibrate() says so per (classifier, fact) cell, and only the cells in
// calibration.ts (and each pack's) are; every other confidence is the classifier's stated one.
import { factKey, type Claim, type Fact, type Finding } from "../model/claims.js";
import { calibrate } from "./calibration.js";

export const MARGIN = 0.25;
const CAP = 0.99;
const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (p: number) => Math.min(CAP, Math.max(0.01, p));

/** Combine independent calibrated probabilities that a fact is true (log-odds sum around a 0.5 prior). */
export function combineIndependent(ps: number[]): number {
  if (!ps.length) return 0;
  if (ps.length === 1) return clamp(ps[0]!);
  return clamp(sigmoid(ps.reduce((s, p) => s + logit(clamp(p)), 0)));
}

const factName = (f: Fact) => (f.kind === "label" ? f.label : f.type);

interface GroupVote { group: string; polarity: "affirm" | "deny"; p: number; claim: Claim; members: Claim[] }

function groupVotes(claims: Claim[]): { votes: GroupVote[]; abstained: string[] } {
  const byGroup = new Map<string, Claim[]>();
  for (const c of claims) if (c.polarity !== "unknown") (byGroup.get(c.group) ?? byGroup.set(c.group, []).get(c.group)!).push(c);
  const votes: GroupVote[] = [];
  const abstained: string[] = [];
  for (const [group, cs] of [...byGroup].sort((a, b) => a[0].localeCompare(b[0]))) {
    const p = (c: Claim) => calibrate(c.classifier, factName(c.fact), c.confidence).p;
    const aff = cs.filter((c) => c.polarity === "affirm").sort((a, b) => p(b) - p(a) || a.id.localeCompare(b.id));
    const den = cs.filter((c) => c.polarity === "deny").sort((a, b) => p(b) - p(a) || a.id.localeCompare(b.id));
    const top = (xs: Claim[]) => (xs.length ? p(xs[0]!) : 0);
    if (aff.length && den.length) {
      // a complete member settles its own group
      const compA = aff.find((c) => c.complete), compD = den.find((c) => c.complete);
      if (compA && !compD) votes.push({ group, polarity: "affirm", p: p(compA), claim: compA, members: cs });
      else if (compD && !compA) votes.push({ group, polarity: "deny", p: p(compD), claim: compD, members: cs });
      else if (top(aff) - top(den) >= MARGIN) votes.push({ group, polarity: "affirm", p: top(aff), claim: aff[0]!, members: cs });
      else if (top(den) - top(aff) >= MARGIN) votes.push({ group, polarity: "deny", p: top(den), claim: den[0]!, members: cs });
      else abstained.push(group);
    } else if (aff.length) votes.push({ group, polarity: "affirm", p: top(aff), claim: aff[0]!, members: cs });
    else if (den.length) votes.push({ group, polarity: "deny", p: top(den), claim: den[0]!, members: cs });
  }
  return { votes, abstained };
}

function mergeAttrs(claims: Claim[]): Record<string, string | number | boolean> | undefined {
  const out: Record<string, string | number | boolean> = {};
  for (const c of [...claims].sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id))) {
    for (const [k, v] of Object.entries(c.attrs ?? {})) if (!(k in out)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Reconcile all claims about one fact. */
export function reconcileFact(claims: Claim[]): Finding | undefined {
  if (!claims.length) return undefined;
  const fact = claims[0]!.fact;
  const key = factKey(fact);
  const ids = (cs: Claim[]) => cs.map((c) => c.id).sort();
  const aff = claims.filter((c) => c.polarity === "affirm");
  const den = claims.filter((c) => c.polarity === "deny");

  // 1. engineer
  const human = claims.filter((c) => c.group === "human" && c.polarity !== "unknown");
  // engineers who contradict each other settle nothing: which decision was read last is not a reason (PG-091)
  if (new Set(human.map((c) => c.polarity)).size > 1) {
    return {
      key, fact, status: "disputed", confidence: 0.5, support: ids(aff), against: ids(den), groups: ["human"], attrs: mergeAttrs(aff),
      reason: `engineers disagree: ${human.map((c) => `${c.polarity}${c.evidence[0]?.note ? ` (${c.evidence[0].note})` : ""}`).join(" vs ")}`,
    };
  }
  if (human.length) {
    const h = human[human.length - 1]!;
    const side = claims.filter((c) => c.polarity === h.polarity), other = claims.filter((c) => c.polarity !== h.polarity && c.polarity !== "unknown");
    return {
      key, fact, status: h.polarity === "deny" ? "denied" : other.length ? "resolved" : "agreed", confidence: h.polarity === "deny" ? 0.01 : CAP,
      support: ids(side), against: ids(other), groups: [...new Set(side.map((c) => c.group))].sort(), decidedBy: h.classifier,
      attrs: mergeAttrs(side), reason: "engineer assertion",
    };
  }

  // 6. only unknowns
  if (!aff.length && !den.length) {
    return { key, fact, status: "unknown", confidence: 0, support: [], against: [], groups: [], reason: `inconclusive: ${[...new Set(claims.map((c) => c.classifier))].join(", ")}`, attrs: mergeAttrs(claims) };
  }

  const { votes, abstained } = groupVotes(claims);
  const affV = votes.filter((v) => v.polarity === "affirm"), denV = votes.filter((v) => v.polarity === "deny");

  // 3. completeness (across groups)
  const completeAff = affV.find((v) => v.claim.complete), completeDen = denV.find((v) => v.claim.complete);
  if (completeAff && !completeDen) {
    return {
      key, fact, status: denV.length ? "resolved" : affV.length > 1 ? "agreed" : "single", confidence: combineIndependent(affV.map((v) => v.p)),
      support: ids(aff), against: ids(den), groups: affV.map((v) => v.group), decidedBy: completeAff.claim.classifier, attrs: mergeAttrs(aff),
      reason: denV.length ? `${completeAff.claim.classifier} is complete for this fact and affirms it` : affV.length > 1 ? "independent groups agree" : "one group",
    };
  }
  if (completeDen && !completeAff) {
    return {
      key, fact, status: "denied", confidence: 0.01, support: ids(den), against: ids(aff), groups: denV.map((v) => v.group), decidedBy: completeDen.claim.classifier,
      reason: `${completeDen.claim.classifier} is complete for this fact and does not see it`,
    };
  }

  if (!denV.length && affV.length) {
    const p = combineIndependent(affV.map((v) => v.p));
    return {
      key, fact, status: affV.length > 1 ? "agreed" : "single", confidence: p, support: ids(aff), against: ids(den), groups: affV.map((v) => v.group),
      decidedBy: affV.sort((a, b) => b.p - a.p)[0]!.claim.classifier, attrs: mergeAttrs(aff),
      reason: affV.length > 1 ? `independent groups agree: ${affV.map((v) => v.group).join(", ")}` : abstained.length ? `one group; ${abstained.join(", ")} abstained (self-contradictory)` : "one group",
    };
  }
  if (!affV.length && denV.length) {
    return { key, fact, status: "denied", confidence: 0.01, support: ids(den), against: ids(aff), groups: denV.map((v) => v.group), decidedBy: denV[0]!.claim.classifier, reason: "denied" };
  }
  if (!affV.length && !denV.length) {
    return { key, fact, status: "disputed", confidence: 0.5, support: ids(aff), against: ids(den), groups: [], reason: `every group contradicts itself (${abstained.join(", ")})`, attrs: mergeAttrs(aff) };
  }

  // 5. contradiction between independent groups
  const pa = combineIndependent(affV.map((v) => v.p)), pd = combineIndependent(denV.map((v) => v.p));
  if (pa - pd >= MARGIN) {
    return {
      key, fact, status: "resolved", confidence: clamp(pa * (1 - pd) / Math.max(1e-6, pa * (1 - pd) + pd * (1 - pa))), support: ids(aff), against: ids(den),
      groups: affV.map((v) => v.group), decidedBy: affV[0]!.claim.classifier, attrs: mergeAttrs(aff), reason: `affirmed ${pa.toFixed(2)} vs denied ${pd.toFixed(2)} (margin ${MARGIN})`,
    };
  }
  if (pd - pa >= MARGIN) {
    return { key, fact, status: "denied", confidence: 0.01, support: ids(den), against: ids(aff), groups: denV.map((v) => v.group), decidedBy: denV[0]!.claim.classifier, reason: `denied ${pd.toFixed(2)} vs affirmed ${pa.toFixed(2)}` };
  }
  return {
    key, fact, status: "disputed", confidence: pa, support: ids(aff), against: ids(den), groups: affV.map((v) => v.group), attrs: mergeAttrs(aff),
    reason: `affirmed ${pa.toFixed(2)} (${affV.map((v) => v.claim.classifier).join(", ")}) vs denied ${pd.toFixed(2)} (${denV.map((v) => v.claim.classifier).join(", ")}): within the margin`,
  };
}
