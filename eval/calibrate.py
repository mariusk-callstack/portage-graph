# Calibration from the precision audit (T8; Guo et al. 2017; Zadrozny & Elkan 2002).
#   python3 -I eval/calibrate.py <sample.json> <verdicts.json> [out.json]
# verdicts.json: the final verdict per item ({"<id>": {"verdict": "right"|"wrong"|"unsure"}}, the two judges' agreed
# verdicts plus adjudications; see eval/audit.py). For every stratum and every (classifier, fact type) cell:
#   - n judged (unsure excluded), precision with a 95% Wilson interval, mean stated confidence;
#   - a reliability table (5 equal-width confidence bins: stated vs observed) and the expected calibration error
#     ECE = sum_b (n_b / n) |acc_b - conf_b|, plus the Brier score;
#   - for cells with n >= 50 only, an isotonic (pool-adjacent-violators) map stated -> observed, and the measured
#     accuracy as a calibration cell in the format of src/ios/calibration.ts. Smaller cells are reported, not fitted:
#     an isotonic fit on fewer items mostly memorises them.
import collections, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stats import wilson  # noqa: E402

MIN_CELL = 50
BINS = [0.0, 0.6, 0.7, 0.8, 0.9, 1.0001]


def pav(points):
    """Isotonic regression (pool adjacent violators) of y on x; returns [(x_lo, x_hi, y)] blocks."""
    pts = sorted(points)
    blocks = [[x, x, y, 1] for x, y in pts]
    i = 0
    while i < len(blocks) - 1:
        if blocks[i][2] > blocks[i + 1][2]:
            a, b = blocks[i], blocks[i + 1]
            n = a[3] + b[3]
            blocks[i] = [a[0], b[1], (a[2] * a[3] + b[2] * b[3]) / n, n]
            del blocks[i + 1]
            i = max(0, i - 1)
        else:
            i += 1
    return [(lo, hi, y) for lo, hi, y, _ in blocks]


def reliability(items):
    rows, ece, n = [], 0.0, len(items)
    for lo, hi in zip(BINS, BINS[1:]):
        b = [(c, y) for c, y in items if lo <= c < hi]
        if not b: continue
        acc = sum(y for _, y in b) / len(b); conf = sum(c for c, _ in b) / len(b)
        ece += len(b) / n * abs(acc - conf)
        rows.append({"bin": f"[{lo:.1f},{min(hi, 1):.1f})", "n": len(b), "stated": round(conf, 3), "observed": round(acc, 3)})
    brier = sum((c - y) ** 2 for c, y in items) / n if n else None
    return rows, ece, brier


def main(sample_path, verdict_path, out_path=None):
    S = json.load(open(sample_path)); V = json.load(open(verdict_path))
    groups = collections.defaultdict(list)
    for it in S["items"]:
        v = (V.get(it["id"]) or {}).get("verdict")
        if v not in ("right", "wrong") or it.get("confidence") is None: continue
        y = 1 if v == "right" else 0
        fact = it.get("type") or it.get("label")
        stratum = "extra" if it["stratum"].startswith("extra-") else it["stratum"]
        groups[("stratum", stratum)].append((it["confidence"], y))
        groups[("all", "all")].append((it["confidence"], y))
        # the cell of the finding's (first) supporting classifier: the classifier whose claim the finding rests on
        for k in it.get("classifiers", [])[:1]: groups[("cell", f"{k}|{fact}")].append((it["confidence"], y))
    report = {"cells": [], "strata": [], "fitted": []}
    for (kind, key), items in sorted(groups.items()):
        n = len(items); right = sum(y for _, y in items); lo, hi = wilson(right, n)
        rows, ece, brier = reliability(items)
        r = {"kind": kind, "key": key, "n": n, "precision": right / n, "lo": lo, "hi": hi, "meanStated": sum(c for c, _ in items) / n, "ece": ece, "brier": brier, "reliability": rows}
        if kind == "cell" and n >= MIN_CELL:
            r["isotonic"] = pav(items)
            cls, fact = key.split("|", 1)
            report["fitted"].append({"classifier": cls, "fact": fact, "accuracy": round(right / n, 3), "n": n, "source": f"precision audit {os.path.basename(sample_path)}: {right}/{n} judged right, 95% CI [{lo:.2f}, {hi:.2f}]"})
        report["cells" if kind == "cell" else "strata"].append(r)
        print(f"{kind:7} {key:58} n={n:4} precision {right / n:.2f} [{lo:.2f},{hi:.2f}] stated {r['meanStated']:.2f} ECE {ece:.3f} Brier {brier:.3f}" + ("  <- fitted" if "isotonic" in r else ""))
    if out_path: json.dump(report, open(out_path, "w"), indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
