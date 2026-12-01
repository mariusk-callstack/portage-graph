// Measured accuracy of iOS classifiers per fact type (see reconcile/calibration.ts), registered with the iOS pack.
import type { CalibrationCell } from "../reconcile/calibration.js";

export const IOS_CALIBRATION: CalibrationCell[] = [
  // Discovery round 2 (§15): syntax edges checked against the compiler index on 4 apps.
  { classifier: "swift.syntax.references", fact: "lang.references", accuracy: 0.945, n: 4000, source: "discovery-2 §15: syntax 'references' at 0.8 right 94.5% vs index" },
  { classifier: "swift.syntax.references", fact: "lang.instantiates", accuracy: 0.95, n: 1500, source: "discovery-2 §15 (constructions resolve like references)" },
  { classifier: "ios.swiftui.composition", fact: "ios.swiftui.body-child", accuracy: 0.996, n: 1200, source: "discovery-2 §15: 'renders' at 0.8 right 99.6% vs index" },
  { classifier: "ios.swiftui.state", fact: "ios.swiftui.reads-environment-object", accuracy: 1.0, n: 200, source: "discovery-2 §15: 'injects' 100%" },
  // Discovery round 3 §5: on large apps an edge only syntax found is right ~9 in 10.
  { classifier: "swift.syntax.references", fact: "lang.calls", accuracy: 0.9, n: 30000, source: "discovery-3 §5: syntax-only edges 6–10% invented on large apps" },
];
