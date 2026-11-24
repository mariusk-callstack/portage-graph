// Calibration: a classifier's stated confidence is replaced by the accuracy measured for that (classifier, fact type)
// cell, when a measurement exists. Uncalibrated scores are kept as-is but flagged: they are rankings, not
// probabilities. Values below come from research measurements (cited) and from this library's own evaluation runs
// (eval/RESULTS.md); each carries its source so it can be re-measured.

export interface CalibrationCell {
  classifier: string;
  /** Label or relationship type (prefix match on ancestors is NOT applied: cells are exact). "*" = any fact. */
  fact: string;
  accuracy: number;
  n: number;
  source: string;
}

export const CALIBRATION: CalibrationCell[] = [
  // Discovery round 2 (§15): syntax edges checked against the compiler index on 4 apps.
  { classifier: "swift.syntax.references", fact: "lang.references", accuracy: 0.945, n: 4000, source: "discovery-2 §15: syntax 'references' at 0.8 right 94.5% vs index" },
  { classifier: "swift.syntax.references", fact: "lang.instantiates", accuracy: 0.95, n: 1500, source: "discovery-2 §15 (constructions resolve like references)" },
  { classifier: "ios.swiftui.composition", fact: "ios.swiftui.body-child", accuracy: 0.996, n: 1200, source: "discovery-2 §15: 'renders' at 0.8 right 99.6% vs index" },
  { classifier: "ios.swiftui.state", fact: "ios.swiftui.reads-environment-object", accuracy: 1.0, n: 200, source: "discovery-2 §15: 'injects' 100%" },
  // Discovery round 3 §5: on large apps an edge only syntax found is right ~9 in 10.
  { classifier: "swift.syntax.references", fact: "lang.calls", accuracy: 0.9, n: 30000, source: "discovery-3 §5: syntax-only edges 6–10% invented on large apps" },
  // Round 2 votes (proposed model classifier).
  { classifier: "model.roles", fact: "*unanimous", accuracy: 0.9, n: 512, source: "discovery-2 §6: unanimous votes right 91–95%" },
  { classifier: "model.roles", fact: "*majority", accuracy: 0.45, n: 512, source: "discovery-2 §6: majority votes right 39–51%" },
];

const byKey = new Map(CALIBRATION.map((c) => [`${c.classifier}|${c.fact}`, c]));

/** The calibrated confidence for a claim, and whether it is calibrated. */
export function calibrate(classifier: string, fact: string, stated: number): { p: number; calibrated: boolean } {
  const cell = byKey.get(`${classifier}|${fact}`);
  if (cell) return { p: Math.min(cell.accuracy, 0.99), calibrated: true };
  return { p: stated, calibrated: false };
}
