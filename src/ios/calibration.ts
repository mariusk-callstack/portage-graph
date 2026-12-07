// Measured accuracy of iOS classifiers per fact type (see reconcile/calibration.ts), registered with the iOS pack.
import type { CrossCheck } from "../reconcile/agreement.js";
import type { CalibrationCell } from "../reconcile/calibration.js";

// Measured from build stats (stats.agreement, reconcile/agreement.ts), band by band: a classifier states different
// confidences for different resolutions, and they are not equally right (Swift `inherits` stated 0.95 is right 99%,
// stated 0.7, the guess for an unknown first entry, 44%; a conformance stated 0.6 is right every time). A heuristic
// fact is right when the compiler index confirms it, wrong when it denies it or is silent although it covers every
// file the evidence cites. Measured where the index answers, applied where it cannot (files outside the indexed
// scheme). The accuracy is the Wilson 95% lower bound (a small band is not trusted to its point estimate, and a
// measured heuristic stays below the compiler). Bands with n < 50 keep their stated confidence. To re-measure: fast-rebuild the corpus, sum stats.agreement
// per key and regenerate these lines.
const AGREEMENT = "PG-148 agreement, Discovery 6 corpus (36 indexed projects, 2026-12-07)";
export const IOS_CALIBRATION: CalibrationCell[] = [
  { classifier: "objc.text.decls", fact: "lang.conforms", stated: 0.54, accuracy: 0.849, n: 54, source: `${AGREEMENT}: 51/54 confirmed (0.944; 0 denied, 3 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.decls", fact: "lang.conforms", stated: 0.855, accuracy: 0.955, n: 521, source: `${AGREEMENT}: 507/521 confirmed (0.973; 0 denied, 14 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.decls", fact: "lang.inherits", stated: 0.54, accuracy: 0.604, n: 68, source: `${AGREEMENT}: 49/68 confirmed (0.721; 0 denied, 19 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.decls", fact: "lang.inherits", stated: 0.855, accuracy: 0.983, n: 949, source: `${AGREEMENT}: 941/949 confirmed (0.992; 0 denied, 8 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.references", fact: "lang.instantiates", stated: 0.8, accuracy: 0.988, n: 714, source: `${AGREEMENT}: 711/714 confirmed (0.996; 1 denied, 2 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.references", fact: "lang.instantiates", stated: 0.85, accuracy: 0.951, n: 929, source: `${AGREEMENT}: 896/929 confirmed (0.964; 30 denied, 3 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.references", fact: "lang.references", stated: 0.8, accuracy: 0.908, n: 3428, source: `${AGREEMENT}: 3145/3428 confirmed (0.917; 268 denied, 15 silent), Wilson 95% lower bound` },
  { classifier: "objc.text.references", fact: "lang.references", stated: 0.85, accuracy: 0.946, n: 7729, source: `${AGREEMENT}: 7351/7729 confirmed (0.951; 333 denied, 45 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.calls", stated: 0.85, accuracy: 0.961, n: 37534, source: `${AGREEMENT}: 36158/37534 confirmed (0.963; 451 denied, 925 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.instantiates", stated: 0.54, accuracy: 0.924, n: 527, source: `${AGREEMENT}: 499/527 confirmed (0.947; 0 denied, 28 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.instantiates", stated: 0.675, accuracy: 0.729, n: 1492, source: `${AGREEMENT}: 1122/1492 confirmed (0.752; 0 denied, 370 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.instantiates", stated: 0.855, accuracy: 0.984, n: 23601, source: `${AGREEMENT}: 23262/23601 confirmed (0.986; 55 denied, 284 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.references", stated: 0.54, accuracy: 0.946, n: 1347, source: `${AGREEMENT}: 1291/1347 confirmed (0.958; 0 denied, 56 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.references", stated: 0.675, accuracy: 0.95, n: 3944, source: `${AGREEMENT}: 3775/3944 confirmed (0.957; 67 denied, 102 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.references", fact: "lang.references", stated: 0.855, accuracy: 0.947, n: 49533, source: `${AGREEMENT}: 46985/49533 confirmed (0.949; 460 denied, 2088 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.conforms", stated: 0.6, accuracy: 0.99, n: 367, source: `${AGREEMENT}: 367/367 confirmed (1.000; 0 denied, 0 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.conforms", stated: 0.7, accuracy: 0.963, n: 309, source: `${AGREEMENT}: 304/309 confirmed (0.984; 0 denied, 5 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.conforms", stated: 0.95, accuracy: 0.928, n: 6465, source: `${AGREEMENT}: 6040/6465 confirmed (0.934; 2 denied, 423 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.inherits", stated: 0.6, accuracy: 0.949, n: 72, source: `${AGREEMENT}: 72/72 confirmed (1.000; 0 denied, 0 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.inherits", stated: 0.7, accuracy: 0.335, n: 72, source: `${AGREEMENT}: 32/72 confirmed (0.444; 0 denied, 40 silent), Wilson 95% lower bound` },
  { classifier: "swift.syntax.supertypes", fact: "lang.inherits", stated: 0.95, accuracy: 0.985, n: 1480, source: `${AGREEMENT}: 1467/1480 confirmed (0.991; 1 denied, 12 silent), Wilson 95% lower bound` },
  // not checked by the index: kept from research
  { classifier: "ios.swiftui.composition", fact: "ios.swiftui.body-child", accuracy: 0.996, n: 1200, source: "discovery-2 §15: 'renders' at 0.8 right 99.6% vs index" },
  { classifier: "ios.swiftui.state", fact: "ios.swiftui.reads-environment-object", accuracy: 1.0, n: 200, source: "discovery-2 §15: 'injects' 100%" },
];

// Which classifier checks which (stats.agreement): Swift syntax against the Swift index, Objective-C text against
// clang's index of the same store. Both deny references the compiler never recorded in a file it covers; supertypes are
// denied for Swift only, so an Objective-C one the index is silent about counts as `silent`, not `denied`.
export const IOS_CROSS_CHECKS: CrossCheck[] = [
  { classifier: "swift.syntax.references", checkers: ["swift.index.references"] },
  { classifier: "swift.syntax.supertypes", checkers: ["swift.index.relations"] },
  { classifier: "objc.text.references", checkers: ["objc.index.references"] },
  // the Objective-C index declares only foreign members (PG-138): its supertypes are the comparable facts
  { classifier: "objc.text.decls", checkers: ["objc.index.references"], facts: ["lang.inherits", "lang.conforms"] },
];
