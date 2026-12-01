# Precision audit over a corpus run (PG-004). The corpus score is recall-only; this samples what the graph asserts and
# has it judged, so every run also says how often a trusted item is right.
#
#   python3 -I eval/audit.py sample <corpus-dir> <results-dir> <seed> <out.json>
#       Stratified, seeded sample of trusted items, each with the source lines at its evidence:
#         nav-swiftui / nav-uikit / nav-objc   navigation triples (source, target, presentation), by origin
#         extra-<construct>                    construct labels the text-scan truth does not have ("extras")
#         objc-l1                              Objective-C call / reference / construction edges from the index
#         screen                               trusted app.screen labels
#   python3 -I eval/audit.py sample-gained <corpus-dir> <baseline-results> <results-dir> <seed> <out.json> [per-stratum]
#       What a round added: trusted edges and labels the baseline run lacks, per type (strata gained-<type>).
#   python3 -I eval/audit.py brief                      the judge brief (ontology definitions quoted, one verdict format)
#   python3 -I eval/audit.py score <sample.json> <judge-a.json> <judge-b.json> [adjudicated.json]
#       Per stratum precision with 95% Wilson intervals, Cohen's kappa between the two judges, and the items they
#       disagree on (to adjudicate). With an adjudication file, precision counts its verdict where the judges disagreed.
#
# Verdict files: {"<item id>": {"verdict": "right" | "wrong" | "unsure", "why": "..."}}. "unsure" is excluded from
# precision and counted separately; an item both judges call unsure goes to a human (the only human step).
import collections, json, os, random, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stats import wilson  # noqa: E402

TRUSTED = {"agreed", "single", "resolved"}
NAV = {"ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.route-push", "ios.swiftui.sheet", "ios.swiftui.full-screen-cover",
       "ios.swiftui.popover", "ios.uikit.push", "ios.uikit.present", "ios.uikit.show-detail", "ios.ib.segue", "ios.uikit.present-dialog"}
OBJC_L1 = {"lang.calls", "lang.references", "lang.instantiates"}
PER = {"nav-swiftui": 25, "nav-uikit": 25, "nav-objc": 20, "objc-l1": 40, "screen": 60}
EXTRA_PER, EXTRA_MAX = 8, 48


def load(path):
    nodes, edges = {}, []
    for line in open(path):
        o = json.loads(line)
        if "n" in o: nodes[o["n"]["id"]] = o["n"]
        elif "e" in o: edges.append(o["e"])
    return nodes, edges


def snippet(root, file, line, before=3, after=4):
    if not file or not line: return ""
    try: lines = open(os.path.join(root, file), errors="replace").read().split("\n")
    except OSError: return ""
    lo, hi = max(0, line - 1 - before), min(len(lines), line + after)
    return "\n".join(f"{i + 1:5}{'>' if i + 1 == line else ' '} {lines[i]}" for i in range(lo, hi))


def decl_of(root, node):
    return snippet(root, node.get("file"), node.get("line"), 1, 6) if node else ""


def extras(truth, nodes):
    """Graph type nodes carrying a construct label the truth does not give that type (same matching as compare.py)."""
    sys.path.insert(0, os.environ.get("D6_SCRIPTS", ""))
    from truth import CONSTRUCTS, ATTR_CONSTRUCTS  # noqa
    accept = {c: labs for c, (_, labs) in CONSTRUCTS.items()} | {c: labs for c, (_, labs) in ATTR_CONSTRUCTS.items()}
    tl = lambda n: {l["label"] for l in n.get("labels", []) if l["status"] in TRUSTED}
    has = lambda n, labs: any(l == a or l.startswith(a + ".") for l in tl(n) for a in labs)
    T = truth
    gtypes = [n for n in nodes.values() if n["kind"] == "type" and not n["id"].startswith("x:")]
    by_fq = collections.defaultdict(list); by_fs = collections.defaultdict(list); by_q = collections.defaultdict(list)
    for n in gtypes:
        q = n.get("qname") or n.get("name"); by_fq[(n.get("file"), q)].append(n); by_fs[(n.get("file"), q.split(".")[-1])].append(n); by_q[q].append(n)
    tcount_fs = collections.Counter((t["file"], t["name"]) for t in T["types"]); tcount_q = collections.Counter(t["q"] for t in T["types"])
    matched = collections.defaultdict(list)
    for i, t in enumerate(T["types"]):
        g = by_fq.get((t["file"], t["q"])) or (by_fs.get((t["file"], t["name"])) if tcount_fs[(t["file"], t["name"])] == 1 else None)
        if not g and t["lang"] == "objc": g = [n for n in by_q.get(t["q"], []) if (n.get("language") or "").startswith("objc") or n.get("file", "").endswith((".h", ".m", ".mm"))] or None
        if not g and tcount_q[t["q"]] == 1 and len(by_q.get(t["q"], [])) == 1: g = by_q[t["q"]]
        if g: matched[g[0]["id"]].append(i)
    truth_files = {t["file"] for t in T["types"]}
    out = []
    for c, labs in accept.items():
        for n in gtypes:
            if n.get("file") not in truth_files or not has(n, labs): continue
            if not any(c in T["types"][i]["constructs"] for i in matched.get(n["id"], [])):
                lab = next(l for l in n["labels"] if l["status"] in TRUSTED and any(l["label"] == a or l["label"].startswith(a + ".") for a in labs))
                out.append((c, n, lab))
    return out


def sample(corpus, results, seed, out_path):
    rng = random.Random(seed)
    corpus_json = json.load(open(os.path.join(corpus, "corpus.json")))
    os.environ.setdefault("D6_SCRIPTS", os.path.join(corpus, "scripts"))
    pools = collections.defaultdict(list)
    for p in corpus_json["projects"]:
        pid = p["id"]; root = os.path.join(corpus, "sdks" if p["kind"] == "sdk" else "apps", pid)
        gp = os.path.join(results, pid, "graph.ndjson")
        if not os.path.exists(gp): continue
        nodes, edges = load(gp)
        for e in edges:
            if e["status"] not in TRUSTED: continue
            if e["type"] in NAV:
                lang = (e.get("attrs") or {}).get("language") or (nodes.get(e["source"], {}).get("language"))
                st = "nav-objc" if lang == "objc" else "nav-swiftui" if e["type"].startswith("ios.swiftui") else "nav-uikit"
                pools[st].append((pid, root, "edge", e))
            elif e["type"] in OBJC_L1 and any(x.get("classifier") == "objc.index.references" for x in e.get("evidence", [])):
                pools["objc-l1"].append((pid, root, "edge", e))
        for n in nodes.values():
            for l in n.get("labels", []):
                if l["label"] == "app.screen" and l["status"] in TRUSTED: pools["screen"].append((pid, root, "label", (n, l)))
        tp = os.path.join(corpus, "truth", f"{pid}.json")
        if os.path.exists(tp):
            for c, n, l in extras(json.load(open(tp)), nodes): pools[f"extra-{c}"].append((pid, root, "label", (n, l)))
        pools["_nodes"].append((pid, nodes))
    nodes_of = {pid: n for pid, n in pools.pop("_nodes")}
    items, sizes = [], {}
    extra_strata = sorted(k for k in pools if k.startswith("extra-"))
    budget = {k: PER[k] for k in PER} | {k: EXTRA_PER for k in extra_strata}
    # extras: EXTRA_PER per construct, at most EXTRA_MAX in all (the largest strata first keep their share)
    while sum(min(budget[k], len(pools[k])) for k in extra_strata) > EXTRA_MAX:
        big = max(extra_strata, key=lambda k: min(budget[k], len(pools[k]))); budget[big] -= 1
    for st in sorted(pools):
        pool = sorted(pools[st], key=lambda x: (x[0], x[3]["id"] if x[2] == "edge" else x[3][0]["id"] + "|" + x[3][1]["label"]))
        sizes[st] = len(pool)
        for j, (pid, root, kind, it) in enumerate(rng.sample(pool, min(budget.get(st, 0), len(pool)))):
            nodes = nodes_of[pid]
            if kind == "edge":
                e = it; ev = (e.get("evidence") or [{}])[0]
                items.append({"id": f"{st}#{j + 1}", "stratum": st, "project": pid, "kind": "edge", "type": e["type"], "source": e["source"], "target": e["target"],
                              "attrs": e.get("attrs", {}), "confidence": e["confidence"], "classifiers": e.get("classifiers", []), "basis": e.get("basis"),
                              "evidence": f"{ev.get('construct')} @ {ev.get('file')}:{ev.get('line')}", "site": snippet(root, ev.get("file"), ev.get("line")),
                              "sourceDecl": decl_of(root, nodes.get(e["source"])), "targetDecl": decl_of(root, nodes.get(e["target"])), "root": root})
            else:
                n, l = it
                items.append({"id": f"{st}#{j + 1}", "stratum": st, "project": pid, "kind": "label", "label": l["label"], "node": n["id"], "confidence": l.get("confidence"),
                              "classifiers": l.get("classifiers", []), "basis": l.get("basis"), "decl": decl_of(root, n), "file": n.get("file"), "line": n.get("line"), "root": root})
    json.dump({"seed": seed, "results": results, "poolSizes": sizes, "items": items}, open(out_path, "w"), indent=1)
    print(f"{len(items)} items from {len(sizes)} strata -> {out_path}")
    for st in sorted(sizes): print(f"  {st:34} pool {sizes[st]:6}  sampled {sum(1 for i in items if i['stratum'] == st)}")


BRIEF = """You are judging items a code knowledge graph asserts about an iOS project. Judge each item ONLY from the source
code (read the files under the item's "root"; the snippets are a starting point, open more of the file when needed).
Do not use the graph's confidence or classifier names to decide. Answer for every item:
  {"<item id>": {"verdict": "right" | "wrong" | "unsure", "why": "<one sentence citing file:line>"}}
Use "unsure" only when the source cannot settle it (generated code missing, a dependency's source not in the repo).

What each kind of item asserts (the ontology's definitions):
- Navigation edge (source, type, target, presentation): code in SOURCE (a type, or one of its members) can show TARGET
  by that mechanism. ios.uikit.push = pushViewController / show(_:sender:) of B; ios.uikit.present = present(_:animated:)
  of B modally; ios.uikit.show-detail = showDetailViewController; ios.uikit.present-dialog = presents a UIAlertController
  (or subclass); ios.swiftui.sheet / full-screen-cover / popover = .sheet / .fullScreenCover / .popover whose content
  builds view B; ios.swiftui.navigation-link = a NavigationLink whose destination builds B; navigation-destination = a
  .navigationDestination whose content builds B; route-push = code pushes a route value whose registered destination
  builds B; ios.ib.segue = a storyboard segue (or performSegue) from A's scene to B's. When a hosting controller is shown,
  the SwiftUI root view it hosts counts as B. RIGHT when that code exists and B is what it shows (B may be one of several
  possible targets if the edge is marked conditional). WRONG when the target is not what is shown, the call is not
  navigation, or the source is not where the code is.
- Objective-C L1 edge: lang.calls = a function/method in SOURCE calls TARGET; lang.references = SOURCE's code names
  TARGET (a type, property or function); lang.instantiates = SOURCE's code constructs an instance of TARGET
  ([[X alloc] init…], [X new]). RIGHT when the code in source does that to that exact target.
- app.screen label (the ontology's definition, verbatim): "A UI unit the user navigates to as a whole: a navigation
  destination, presented content, a tab or stack root, a scene root. Being a view or a view controller is not enough."
  Notes: screen and component are roles, so a screen may also be composed elsewhere; a generic hosting-controller
  wrapper is not the screen (the view it hosts is); a toast / HUD / overlay window root is not a screen. RIGHT when
  the project's own code or storyboards show the type that way.
- extra-<construct>: the graph says the type is that construct, and a text scan did not. The labels mean:
  observable-macro = the ontology's ios.observation.observable: "A class annotated @Observable (Observation framework,
  iOS 17), or a TCA @ObservableState / Perception @Perceptible type" (the macros synthesise the conformance); observable-object = conforms to ObservableObject;
  swiftui-view = conforms to SwiftUI.View (directly or through a supertype); uiviewcontroller = a UIViewController
  subclass (directly or through project supertypes); uiview = a UIView subclass; codable = conforms to Codable /
  Encodable / Decodable; app-delegate = conforms to UIApplicationDelegate; other names read the same way. RIGHT when
  the type really is that construct (follow supertypes, typealiases, macros and extensions in other files), WRONG
  otherwise.
"""


def kappa(pairs):
    cats = sorted({x for p in pairs for x in p})
    n = len(pairs)
    if not n: return None
    po = sum(1 for a, b in pairs if a == b) / n
    pe = sum((sum(1 for a, _ in pairs if a == c) / n) * (sum(1 for _, b in pairs if b == c) / n) for c in cats)
    return (po - pe) / (1 - pe) if pe < 1 else 1.0


def score(sample_path, a_path, b_path, adj_path=None):
    S = json.load(open(sample_path)); A = json.load(open(a_path)); B = json.load(open(b_path)); J = json.load(open(adj_path)) if adj_path else {}
    v = lambda d, i: (d.get(i) or {}).get("verdict", "missing")
    pairs = [(v(A, it["id"]), v(B, it["id"])) for it in S["items"] if v(A, it["id"]) != "missing" and v(B, it["id"]) != "missing"]
    k = kappa(pairs)
    print(f"judged by both: {len(pairs)} of {len(S['items'])}; raw agreement {sum(a == b for a, b in pairs) / max(1, len(pairs)):.2f}; Cohen's kappa {k:.2f}" if k is not None else "no overlap")
    by = collections.defaultdict(lambda: {"right": 0, "wrong": 0, "unsure": 0, "open": 0})
    disagree, human = [], []
    for it in S["items"]:
        a, b = v(A, it["id"]), v(B, it["id"])
        final = a if a == b else (J.get(it["id"]) or {}).get("verdict")
        if a == b == "unsure": human.append(it["id"])
        if a != b and not final: disagree.append(it["id"])
        st = it["stratum"] if not it["stratum"].startswith("extra-") else "extra (all constructs)"
        by[st][final if final in ("right", "wrong", "unsure") else "open"] += 1
        if it["stratum"].startswith("extra-"): by[it["stratum"]][final if final in ("right", "wrong", "unsure") else "open"] += 1
    rows = []
    for st in sorted(by):
        c = by[st]; n = c["right"] + c["wrong"]; lo, hi = wilson(c["right"], n)
        rows.append({"stratum": st, **c, "precision": c["right"] / n if n else None, "lo": lo, "hi": hi})
        print(f"  {st:34} right {c['right']:3} wrong {c['wrong']:3} unsure {c['unsure']:2} open {c['open']:2}  precision " + (f"{c['right'] / n:.2f} [{lo:.2f}, {hi:.2f}]" if n else "-"))
    print(f"to adjudicate: {len(disagree)}; to a human (both unsure): {len(human)}")
    return {"kappa": k, "rows": rows, "disagree": disagree, "human": human}


def sample_gained(corpus, baseline, results, seed, out_path, per=15):
    """What a round added: trusted edges and labels in `results` that `baseline` does not have, sampled per edge type /
    label (`per` each, seeded), with the source lines at their evidence. Strata are `gained-<type>`. Structural L0/L1
    facts that only follow from more index coverage (contains, declares, has-member, compiles) are left out: they are
    the compiler's, not a rule's."""
    rng = random.Random(seed)
    DEFS = {}
    corpus_json = json.load(open(os.path.join(corpus, "corpus.json")))
    skip = re.compile(r"^(fs\.|build\.compiles|build\.bundles|lang\.declares|lang\.has-member|lang\.has-type|lang\.exports)")
    pools = collections.defaultdict(list); nodes_of = {}
    for p in corpus_json["projects"]:
        pid = p["id"]; root = os.path.join(corpus, "sdks" if p["kind"] == "sdk" else "apps", pid)
        gb, gn = os.path.join(baseline, pid, "graph.ndjson"), os.path.join(results, pid, "graph.ndjson")
        if not (os.path.exists(gb) and os.path.exists(gn)): continue
        nb, eb = load(gb); nn, en = load(gn); nodes_of[pid] = nn
        for line in open(gn):  # the vocabulary lines: what each label / relationship means (quoted to the judges)
            if line.startswith('{"v"'): v = json.loads(line)["v"]; DEFS.setdefault(v["id"], v.get("definition", ""))
            elif line.startswith('{"n"'): break
        old_e = {(e["type"], e["source"], e["target"]) for e in eb if e["status"] in TRUSTED}
        old_l = {(n["id"], l["label"]) for n in nb.values() for l in n.get("labels", []) if l["status"] in TRUSTED}
        for e in en:
            if e["status"] in TRUSTED and (e["type"], e["source"], e["target"]) not in old_e and not skip.match(e["type"]):
                pools[f"gained-{e['type']}"].append((pid, root, "edge", e))
        for n in nn.values():
            for l in n.get("labels", []):
                if l["status"] in TRUSTED and (n["id"], l["label"]) not in old_l and l.get("layer") not in ("L0.filesystem",) and not l["label"].startswith(("fs.", "lang.", "swift.struct", "swift.class", "swift.enum", "swift.protocol", "swift.function", "swift.method", "swift.property", "objc.")):
                    pools[f"gained-{l['label']}"].append((pid, root, "label", (n, l)))
    items, sizes = [], {}
    for st in sorted(pools):
        pool = sorted(pools[st], key=lambda x: (x[0], x[3]["id"] if x[2] == "edge" else x[3][0]["id"] + "|" + x[3][1]["label"]))
        sizes[st] = len(pool)
        for j, (pid, root, kind, it) in enumerate(rng.sample(pool, min(per, len(pool)))):
            nodes = nodes_of[pid]
            if kind == "edge":
                e = it; ev = (e.get("evidence") or [{}])[0]
                items.append({"id": f"{st}#{j + 1}", "stratum": st, "project": pid, "kind": "edge", "type": e["type"], "definition": DEFS.get(e["type"], ""), "source": e["source"], "target": e["target"],
                              "attrs": e.get("attrs", {}), "confidence": e["confidence"], "classifiers": e.get("classifiers", []), "basis": e.get("basis"),
                              "evidence": f"{ev.get('construct')} @ {ev.get('file')}:{ev.get('line')}", "site": snippet(root, ev.get("file"), ev.get("line")),
                              "sourceDecl": decl_of(root, nodes.get(e["source"])), "targetDecl": decl_of(root, nodes.get(e["target"])), "root": root})
            else:
                n, l = it
                items.append({"id": f"{st}#{j + 1}", "stratum": st, "project": pid, "kind": "label", "label": l["label"], "definition": DEFS.get(l["label"], ""), "node": n["id"], "confidence": l.get("confidence"),
                              "classifiers": l.get("classifiers", []), "basis": l.get("basis"), "decl": decl_of(root, n), "file": n.get("file"), "line": n.get("line"), "root": root})
    json.dump({"seed": seed, "baseline": baseline, "results": results, "poolSizes": sizes, "items": items}, open(out_path, "w"), indent=1)
    print(f"{len(items)} items from {len(sizes)} strata -> {out_path}")
    for st in sorted(sizes, key=lambda k: -sizes[k]): print(f"  {st:48} pool {sizes[st]:6}  sampled {sum(1 for i in items if i['stratum'] == st)}")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "sample": sample(sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5])
    elif cmd == "sample-gained": sample_gained(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]), sys.argv[6], *(int(x) for x in sys.argv[7:8]))
    elif cmd == "brief": print(BRIEF)
    elif cmd == "score":
        r = score(*sys.argv[2:6])
        if len(sys.argv) > 6: json.dump(r, open(sys.argv[6], "w"), indent=1)
