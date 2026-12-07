// Agreement between a heuristic classifier and the one that checks it (Swift syntax against the compiler index,
// Objective-C text against clang's index): per (classifier, fact type), how many of its affirmed facts the checker
// confirmed, denied, left silent although it covers every file the evidence cites, or could not see (a file outside
// the index). Recorded per build (stats.agreement) so calibration cells (calibration.ts) are re-measured from corpus
// runs instead of fixed once: confirmed / (confirmed + denied + silent) is the precision a cell estimates, measured
// where the checker can answer and applied where it cannot.
import { factKey, type Claim } from "../model/claims.js";
import type { ClaimStore } from "./store.js";

/** A stated confidence as a band key (3 places): calibration cells name bands the same way. */
export const statedBand = (p: number): string => (Math.round(p * 1000) / 1000).toString();

/** A heuristic classifier and the classifiers that check its facts (complete where they cover a file). */
/** `facts`: only these fact types (default: every type a checker emits in the build). */
export interface CrossCheck { classifier: string; checkers: string[]; facts?: string[] }
export interface AgreementCell { confirmed: number; denied: number; silent: number; unindexed: number }
/** Keyed `classifier|fact|stated` (a label or relationship type, and the classifier's stated confidence to 3 places),
 * like banded calibration cells: one classifier states different confidences for different resolutions, and they are
 * not equally right (PG-148: Swift `inherits` stated 0.95 is right 99%, stated 0.7 40%). */
export type Agreement = Record<string, AgreementCell>;

/**
 * Count agreement over the store. `covered(file)` answers whether the checker saw the file (true), did not (false) or
 * the workspace has no checker at all (undefined: nothing is counted for that file's facts).
 */
export function agreement(store: ClaimStore, checks: readonly CrossCheck[], covered: (file: string) => boolean | undefined): Agreement {
  const checkersOf = new Map(checks.map((c) => [c.classifier, new Set(c.checkers)]));
  const factsOf = new Map(checks.filter((c) => c.facts).map((c) => [c.classifier, new Set(c.facts)]));
  const byFact = new Map<string, Claim[]>();
  // a checker answers only the fact types it emits (the index says nothing about declarations or imports): others are
  // not counted, or every one would look `silent`
  const answers = new Set<string>();
  const typeOf = (c: Claim) => (c.fact.kind === "label" ? c.fact.label : c.fact.type);
  for (const c of store.allClaims()) { const k = factKey(c.fact); (byFact.get(k) ?? byFact.set(k, []).get(k)!).push(c); answers.add(`${c.classifier}|${typeOf(c)}`); }
  const out: Agreement = {};
  for (const claims of byFact.values()) {
    for (const c of claims) {
      const checkers = checkersOf.get(c.classifier);
      if (!checkers || c.polarity !== "affirm" || factsOf.get(c.classifier)?.has(typeOf(c)) === false || ![...checkers].some((k) => answers.has(`${k}|${typeOf(c)}`))) continue;
      const files = [...new Set(c.evidence.map((e) => e.file).filter((f): f is string => !!f))];
      if (!files.length) continue;
      const cov = files.map(covered);
      if (cov.some((x) => x === undefined)) continue;
      const by = claims.filter((x) => checkers.has(x.classifier));
      const bucket: keyof AgreementCell = by.some((x) => x.polarity === "affirm") ? "confirmed" : by.some((x) => x.polarity === "deny") ? "denied" : cov.every(Boolean) ? "silent" : "unindexed";
      const key = `${c.classifier}|${typeOf(c)}|${statedBand(c.confidence)}`;
      (out[key] ??= { confirmed: 0, denied: 0, silent: 0, unindexed: 0 })[bucket]++;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
