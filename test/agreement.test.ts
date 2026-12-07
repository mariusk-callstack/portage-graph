// PG-148: how often heuristic classifiers agree with the compiler (stats.agreement), calibration by stated-confidence
// band, and a complete claim winning a functional contest at equal confidence.
import { describe, expect, it } from "vitest";
import type { Claim, Fact } from "../src/model/claims.js";
import { agreement, statedBand } from "../src/reconcile/agreement.js";
import { calibrate, registerCalibration } from "../src/reconcile/calibration.js";
import { ClaimStore } from "../src/reconcile/store.js";

const edge = (subject: string, type: string, object: string): Fact => ({ kind: "edge", subject, type, object });
const claim = (fact: Fact, classifier: string, confidence: number, file: string, extra: Partial<Claim> = {}): Omit<Claim, "id"> =>
  ({ fact, classifier, group: classifier, polarity: "affirm", confidence, evidence: [{ basis: "fact", file, line: 1 }], ...extra } as Omit<Claim, "id">);

describe("agreement", () => {
  it("counts confirmed, denied, silent and unindexed per classifier, fact type and stated band", () => {
    const s = new ClaimStore();
    const a = edge("f:A#x", "lang.calls", "f:B#y"), b = edge("f:A#x", "lang.calls", "f:C#z"), c = edge("f:A#x", "lang.calls", "f:D#w"), d = edge("f:E#v", "lang.calls", "f:B#y");
    s.add(claim(a, "syn", 0.85, "A.swift")); s.add(claim(a, "idx", 1, "A.swift", { complete: true }));
    s.add(claim(b, "syn", 0.85, "A.swift")); s.add(claim(b, "idx", 0.9, "A.swift", { polarity: "deny", complete: true }));
    s.add(claim(c, "syn", 0.85, "A.swift"));
    s.add(claim(d, "syn", 0.675, "E.swift"));
    s.add(claim(edge("f:A#x", "lang.declares", "t:Q"), "syn", 0.85, "A.swift")); // the checker never emits lang.declares: not counted
    const covered = (f: string) => (f === "A.swift" ? true : f === "E.swift" ? false : undefined);
    expect(agreement(s, [{ classifier: "syn", checkers: ["idx"] }], covered)).toEqual({
      "syn|lang.calls|0.675": { confirmed: 0, denied: 0, silent: 0, unindexed: 1 },
      "syn|lang.calls|0.85": { confirmed: 1, denied: 1, silent: 1, unindexed: 0 },
    });
    // a cross-check limited to some fact types counts only those
    expect(agreement(s, [{ classifier: "syn", checkers: ["idx"], facts: ["lang.inherits"] }], covered)).toEqual({});
  });

  it("a banded cell calibrates only its band; other bands keep their stated confidence", () => {
    registerCalibration([{ classifier: "test.banded", fact: "lang.inherits", stated: 0.7, accuracy: 0.335, n: 72, source: "test" }]);
    expect(statedBand(0.7000000001)).toBe("0.7");
    expect(calibrate("test.banded", "lang.inherits", 0.7)).toEqual({ p: 0.335, calibrated: true });
    expect(calibrate("test.banded", "lang.inherits", 0.95)).toEqual({ p: 0.95, calibrated: false });
  });

  it("a complete claim wins a functional contest against a heuristic of equal confidence, whichever sorts first", () => {
    const s = new ClaimStore();
    // x:ObjectiveC/NSObject sorts before x:UIKit/UIResponder: the heuristic arrives first in the contest
    s.add(claim(edge("t:AppDelegate", "lang.inherits", "x:ObjectiveC/NSObject"), "objc.text.decls", 0.99, "Mac/AppDelegate.h"));
    s.add(claim(edge("t:AppDelegate", "lang.inherits", "x:UIKit/UIResponder"), "objc.index.references", 0.99, "iOS/AppDelegate.h", { complete: true }));
    const by = new Map(s.allFindings().map((f) => [(f.fact as { object: string }).object, f.status]));
    expect(by.get("x:UIKit/UIResponder")).not.toBe("disputed");
    expect(by.get("x:UIKit/UIResponder")).not.toBe("denied");
    expect(by.get("x:ObjectiveC/NSObject")).toBe("denied");
  });
});
