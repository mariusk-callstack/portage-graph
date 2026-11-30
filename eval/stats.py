# Interval estimates for every sampled figure (PG-005).
#   wilson(k, n): 95% Wilson score interval for a proportion. Used for every precision / recall / judged sample: unlike
#     the normal approximation it stays inside [0, 1] and keeps its coverage at small n and near 0 or 1
#     (Brown, Cai & DasGupta 2001, "Interval Estimation for a Binomial Proportion", Statistical Science 16(2)).
#   bca(clusters, stat): bias-corrected and accelerated bootstrap over clusters (projects), for statistics that are not
#     a single proportion, such as a macro-average across categories (Efron 1987, JASA 82(397)). Never a plain
#     percentile bootstrap at n < 50: it under-covers there.
#   python3 -I eval/stats.py judgments eval/edge-judgments-*.json   # per group, total and macro, with intervals
import json, math, random, statistics, sys

Z95 = 1.959963984540054

def wilson(k, n, z=Z95):
    if not n: return (None, None)
    p = k / n; d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))

def ci_text(k, n, digits=2):
    if not n: return "  -  "
    lo, hi = wilson(k, n)
    return f"{k}/{n} = {k / n:.{digits}f} [{lo:.{digits}f}, {hi:.{digits}f}]"

def _ndtri(p):
    # inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9)
    a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00]
    b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00]
    if p < 0.02425:
        q = math.sqrt(-2 * math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    if p > 1 - 0.02425:
        q = math.sqrt(-2 * math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    q = p - 0.5; r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)

def _ncdf(x): return 0.5 * (1 + math.erf(x / math.sqrt(2)))

def bca(clusters, stat, reps=4000, seed=0, alpha=0.05):
    """clusters: list of per-cluster data; stat: list-of-clusters -> float. Returns (estimate, lo, hi)."""
    n = len(clusters); theta = stat(clusters)
    if n < 2: return (theta, None, None)
    rng = random.Random(seed)
    boots = sorted(stat([clusters[rng.randrange(n)] for _ in range(n)]) for _ in range(reps))
    below = sum(1 for b in boots if b < theta) + 0.5 * sum(1 for b in boots if b == theta)
    z0 = _ndtri(min(max(below / reps, 1e-9), 1 - 1e-9))
    jack = [stat(clusters[:i] + clusters[i + 1:]) for i in range(n)]
    jm = statistics.fmean(jack); num = sum((jm - j) ** 3 for j in jack); den = 6 * sum((jm - j) ** 2 for j in jack) ** 1.5
    acc = num / den if den else 0.0
    def q(a):
        z = _ndtri(a); adj = _ncdf(z0 + (z0 + z) / (1 - acc * (z0 + z)))
        return boots[min(reps - 1, max(0, int(adj * reps)))]
    return (theta, q(alpha / 2), q(1 - alpha / 2))

def judgments(paths):
    for p in paths:
        j = json.load(open(p)); groups = j.get("groups")
        if groups is None:  # item format: one verdict per judged edge
            groups = {}
            for it in j.get("items") or j.get("edges") or []:
                g = groups.setdefault(it.get("group", "all"), {"right": 0, "n": 0}); g["n"] += 1; g["right"] += it.get("verdict") == "right"
        k = sum(g["right"] for g in groups.values()); n = sum(g["n"] for g in groups.values())
        rates = [g["right"] / g["n"] for g in groups.values() if g["n"]]
        print(f"{p}\n  macro over {len(rates)} groups {statistics.fmean(rates):.2f}   total {ci_text(k, n)}")
        for name, g in groups.items(): print(f"    {name:24} {ci_text(g['right'], g['n'])}")

if __name__ == "__main__":
    if sys.argv[1:2] == ["judgments"]: judgments(sys.argv[2:])
