// Calibration: a classifier's stated confidence is replaced by the accuracy measured for that (classifier, fact type)
// cell, when a measurement exists. Uncalibrated scores are kept as-is but flagged: they are rankings, not
// probabilities. Values come from research measurements (cited) and from this library's own evaluation runs
// (eval/RESULTS.md); each carries its source so it can be re-measured.
//
// The table is per pack: a platform pack brings the cells of its own classifiers (`PlatformPack.calibration`, e.g.
// src/ios/calibration.ts) and the registry adds them here when it registers the pack. Only the cells of shared
// classifiers live in this file.

import { statedBand } from "./agreement.js";

export interface CalibrationCell {
  classifier: string;
  /** Label or relationship type (prefix match on ancestors is NOT applied: cells are exact). "*" = any fact. */
  fact: string;
  /** A band: the cell covers only claims the classifier stated at this confidence (to 3 places, statedBand). A
   * classifier that states several confidences is calibrated band by band; a band without a cell keeps its stated
   * confidence. */
  stated?: number;
  accuracy: number;
  n: number;
  source: string;
}

/** Every registered cell: the shared ones below, then each registered pack's. */
export const CALIBRATION: CalibrationCell[] = [];

const byKey = new Map<string, CalibrationCell>();

/** Add measured cells (a pack's, when it is registered). A cell declared twice is an error: one measurement per cell. */
export function registerCalibration(cells: readonly CalibrationCell[]): void {
  const key = (c: CalibrationCell) => `${c.classifier}|${c.fact}${c.stated !== undefined ? `|${statedBand(c.stated)}` : ""}`;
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
  // Round 2 votes (model.roles, shared by every platform).
  // Model role votes: only unanimous votes are emitted (majority votes were right 39–51% and stay in the cache), so one
  // cell covers every role the classifier emits ("*" = any fact of that classifier).
  // Measured on this pipeline (PG-094, prompt roles@3, Apex with reasoning_effort none): a fresh seeded sample of 80 of
  // the 230 roles added on the three evaluation apps, two model judges (kappa 0.57), 73/80 right by both [0.83, 0.96];
  // research measured 91–95% for unanimous votes (discovery-2 §6, n=512).
  { classifier: "model.roles", fact: "*", accuracy: 0.91, n: 80, source: "PG-094 precision audit 2026-12-03: 73/80 judged right by both judges, 95% CI [0.83, 0.96]; discovery-2 §6: unanimous votes right 91–95% (majority 39–51%, never emitted)" },
  { classifier: "ios.model.navigation", fact: "*", accuracy: 0.95, n: 59, source: "PG-096 precision audit 2026-12-03: every unanimous answer the Discovery 7 build emits (59) judged by two judges (Opus, Sonnet): 58/59 right by both (95% Wilson CI [0.91, 1.0]; 0.95 used); the one miss names a storyboard sibling when the container's root is not a candidate. nav@2 had 68/80 before the container, value-link and dialog rules" },
]);

/** The calibrated confidence for a claim, and whether it is calibrated. */
export function calibrate(classifier: string, fact: string, stated: number): { p: number; calibrated: boolean } {
  const cell = byKey.get(`${classifier}|${fact}|${statedBand(stated)}`) ?? byKey.get(`${classifier}|${fact}`) ?? byKey.get(`${classifier}|*`);
  if (cell) return { p: Math.min(cell.accuracy, 0.99), calibrated: true };
  return { p: stated, calibrated: false };
}
