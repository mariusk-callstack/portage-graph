// Calibration: a classifier's stated confidence is replaced by the accuracy measured for that (classifier, fact type)
// cell, when a measurement exists. Uncalibrated scores are kept as-is but flagged: they are rankings, not
// probabilities. Values come from research measurements (cited) and from this library's own evaluation runs
// (eval/RESULTS.md); each carries its source so it can be re-measured.
//
// The table is per pack: a platform pack brings the cells of its own classifiers (`PlatformPack.calibration`, e.g.
// src/ios/calibration.ts) and the registry adds them here when it registers the pack. Only the cells of shared
// classifiers live in this file.

export interface CalibrationCell {
  classifier: string;
  /** Label or relationship type (prefix match on ancestors is NOT applied: cells are exact). "*" = any fact. */
  fact: string;
  accuracy: number;
  n: number;
  source: string;
}

/** Every registered cell: the shared ones below, then each registered pack's. */
export const CALIBRATION: CalibrationCell[] = [];

const byKey = new Map<string, CalibrationCell>();

/** Add measured cells (a pack's, when it is registered). A cell declared twice is an error: one measurement per cell. */
export function registerCalibration(cells: readonly CalibrationCell[]): void {
  const key = (c: CalibrationCell) => `${c.classifier}|${c.fact}`;
  const keys = cells.map(key);
  const twice = keys.find((k, i) => byKey.has(k) || keys.indexOf(k) !== i);
  if (twice) throw new Error(`calibration cell ${twice} is declared twice`);
  for (const c of cells) { byKey.set(key(c), c); CALIBRATION.push(c); }
}

registerCalibration([
  // Precision audit, 2026-12-01 (eval/audit.py, seed 20261201, corpus run at 8bb21d5~): two model judges, Cohen's
  // kappa 0.79 over 211 items; the only (classifier, fact) cell with n >= 50. Stated confidence averaged 0.80 against
  // 0.92 observed (ECE 0.17): the unified screen label was under-confident.
  { classifier: "unify.labels", fact: "app.screen", accuracy: 0.917, n: 60, source: "precision audit 2026-12-01: 55/60 judged right, 95% CI [0.82, 0.96]" },
  // Round 2 votes (proposed model classifier, shared by every platform).
  { classifier: "model.roles", fact: "*unanimous", accuracy: 0.9, n: 512, source: "discovery-2 §6: unanimous votes right 91–95%" },
  { classifier: "model.roles", fact: "*majority", accuracy: 0.45, n: 512, source: "discovery-2 §6: majority votes right 39–51%" },
]);

/** The calibrated confidence for a claim, and whether it is calibrated. */
export function calibrate(classifier: string, fact: string, stated: number): { p: number; calibrated: boolean } {
  const cell = byKey.get(`${classifier}|${fact}`);
  if (cell) return { p: Math.min(cell.accuracy, 0.99), calibrated: true };
  return { p: stated, calibrated: false };
}
