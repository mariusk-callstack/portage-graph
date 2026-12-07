# Scores a portage-graph snapshot (graph.ndjson) against independent truths (eval/truth/, see PROVENANCE.md).
# Adapted from research/ios-ontology/eval/score.py: same matching (file + qualified name, then unique fallbacks) and
# metrics; concept ids of the earlier vocabulary are mapped to this ontology's ids (CMAP / RMAP).
#   python3 -I eval/score.py <app> <graph.ndjson> [--json out.json]
import os, sys, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stats import wilson  # noqa: E402  (95% Wilson intervals, PG-005)

HERE = os.path.dirname(os.path.abspath(__file__)); TRUTH = os.path.join(HERE, "truth")
TRUSTED = {"agreed", "single", "resolved"}

CMAP = {  # truth concept → this ontology
    # truth's ui.swiftui = View conformers that are not UIKit wrappers (the narrow reading)
    "ui.swiftui": "ios.swiftui.native-view", "ui.swiftui.modifier": "ios.swiftui.view-modifier", "ui.swiftui.style": ("ios.swiftui.style", "ios.swiftui.layout"), "ui.swiftui.style~style-only": "ios.swiftui.style",
    "ios.uikit.representable": "ios.swiftui.representable", "ios.uikit.hosting-controller": "ios.swiftui.hosting-controller",
    "swift.isolation.main-actor": "swift.main-actor", "ios.coredata.entity": "ios.coredata.managed-object", "ios.storyboard.scene": "@ib-scene-class",
    "ios.ib.outlet": "ios.uikit.ib-outlet",
    # strict truth (UI / NS / URLSession ... delegates) = the narrow label; "any external delegate" = Apple or third-party (the parent label)
    "ios.uikit.delegate": "ios.uikit.delegate", "ios.uikit.delegate~any-external": "ios.external.delegate", "ios.swiftui.environment-key~entry": "ios.swiftui.environment-entry",
    "resource.asset-catalog": "fs.resource.asset-catalog", "resource.strings": "fs.resource.strings", "resource.storyboard": "fs.resource.storyboard", "resource.xib": "fs.resource.xib",
    "resource.shader": "fs.source.metal", "build.info-plist": "fs.config.info-plist", "build.entitlements": "fs.config.entitlements", "build.xcconfig": "fs.config.xcconfig",
    "build.storekit": "fs.config.storekit", "build.test-plan": "fs.config.test-plan", "ios.coredata.model": "fs.resource.coredata-model",
}
RMAP = {"ui.screen": "app.screen", "ui.component": "app.component", "ui.navigation": "app.navigator", "navigation.coordinator": "app.navigation.coordinator",
        "state.holder": "app.state.holder", "state.holder.view-model": "app.state.holder.view-model", "state.holder.store": "app.state.holder.store",
        "service": "app.service", "service.use-case": "app.service.use-case", "data.repository": "app.data.repository", "data.source": "app.data.source",
        "data.source.api": "app.data.source.api", "data.source.database": "app.data.source.database", "data.source.key-value": "app.data.source.key-value", "data.source.file": "app.data.source.file",
        "data.model": "app.data.model", "data.model.dto": "app.data.model.dto", "data.model.entity": "app.data.model.entity", "data.model.error": "app.data.model.error",
        "di.container": "app.di.container", "test": "app.test", "test.mock": "app.test.mock", "none": "none",
        "ui.screen.modal": "app.screen", "ui.dialog": "app.dialog", "ui.preview": "app.preview", "data.source.storage": "app.data.source"}
# the text-scan truth groups SwiftUI Layout conformers under style; this ontology has ios.swiftui.layout for them
# ontology parents not visible in the id
ROLE_PARENTS = {"app.data.repository": ["app.service"], "app.data.source": ["app.service"], "app.service.use-case": ["app.service"]}
ROLES = ["app.screen", "app.component", "app.navigator", "app.navigation.coordinator", "app.state.holder", "app.state.holder.view-model", "app.state.holder.store",
         "app.service", "app.data.repository", "app.data.source", "app.data.model", "app.di.container", "app.test", "app.test.mock"]
FILE_LEVEL = {"resource.asset-catalog", "resource.strings", "resource.storyboard", "resource.xib", "resource.shader", "build.info-plist", "build.entitlements",
              "build.xcconfig", "build.storekit", "build.test-plan", "ios.coredata.model"}
# a label also counts for its ontology parents when the truth lists parents explicitly
IMPLIES = {"ios.uikit.app-delegate": ["ios.uikit.delegate", "ios.framework.delegate", "ios.external.delegate"], "ios.uikit.scene-delegate": ["ios.uikit.delegate", "ios.framework.delegate", "ios.external.delegate"],
           "ios.uikit.delegate": ["ios.framework.delegate", "ios.external.delegate"], "ios.framework.delegate": ["ios.external.delegate"],
           "ios.thirdparty.delegate": ["ios.external.delegate"]}

def closure(r):
    out = set(); st = [r]
    while st:
        x = st.pop()
        if not x or x in out or x == "none": continue
        out.add(x)
        if x.count(".") > 1: st.append(x.rsplit(".", 1)[0])
        st.extend(ROLE_PARENTS.get(x, []))
    return out

def ancestors_of_label(l):
    # concept ids encode most parents by prefix (ios.uikit.view-controller.table → ios.uikit.view-controller)
    out = {l}; x = l
    while x.count(".") > 2: x = x.rsplit(".", 1)[0]; out.add(x)
    if l == "ios.swiftui.hosting-controller": out.add("ios.uikit.view-controller")
    if l.startswith("ios.swiftui.representable"): out |= {"ios.swiftui.representable", "ios.swiftui.view"}
    if l.startswith("swift.codable"): out.add("swift.codable")
    out |= set(IMPLIES.get(l, []))
    return out

def load(path):
    nodes = {}; edges = []
    for line in open(path):
        o = json.loads(line)
        if "n" in o: nodes[o["n"]["id"]] = o["n"]
        elif "e" in o: edges.append(o["e"])
    scene_classes = {e["target"] for e in edges if e["type"] == "ios.ib.custom-class" and e["status"] in TRUSTED and e["source"].startswith("r:") and ".storyboard#" in e["source"]}
    types, props, files = [], [], []
    for n in nodes.values():
        built, roles = set(), set()
        for l in n.get("labels", []):
            if l["status"] not in TRUSTED: continue
            (roles if l["label"].startswith("app.") else built).update(ancestors_of_label(l["label"]) if not l["label"].startswith("app.") else {l["label"]})
        if n["id"] in scene_classes: built.add("@ib-scene-class")
        rec = {"id": n["id"], "file": n.get("file"), "q": n.get("qname") or n.get("name"), "built": built, "roles": roles, "decl": n.get("declKind"), "lang": n.get("language")}
        if n["kind"] == "type": types.append(rec)
        elif n["kind"] == "property": props.append(rec)
        elif n["kind"] == "file": files.append(rec)
    return nodes, edges, types, props, files

def match(truth_items, graph_items):
    g_exact = collections.defaultdict(list); g_fs = collections.defaultdict(list); g_q = collections.defaultdict(list)
    for g in graph_items:
        g_exact[(g["file"], g["q"])].append(g); g_fs[(g["file"], (g["q"] or "").split(".")[-1])].append(g); g_q[g["q"]].append(g)
    t_fs = collections.Counter((t["file"], t["q"].split(".")[-1]) for t in truth_items); t_q = collections.Counter(t["q"] for t in truth_items)
    m = {}; how = collections.Counter()
    for t in truth_items:
        k = (t["file"], t["q"]); s = (t["file"], t["q"].split(".")[-1])
        if g_exact.get(k): m[k] = g_exact[k][0]; how["exact"] += 1
        elif len(g_fs.get(s, [])) == 1 and t_fs[s] == 1: m[k] = g_fs[s][0]; how["file+simple"] += 1
        elif len(g_q.get(t["q"], [])) == 1 and t_q[t["q"]] == 1: m[k] = g_q[t["q"]][0]; how["qualified-unique"] += 1
        else: how["unmatched"] += 1
    return m, how

def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else None; r = tp / (tp + fn) if tp + fn else None
    f = 2 * p * r / (p + r) if p and r else (0.0 if p is not None and r is not None else None)
    return p, r, f

def with_ci(row):
    """Adds 95% Wilson intervals for precision (n = tp + fp) and recall (n = tp + fn) to a scored row (PG-005)."""
    tp, fp, fn = row.get("tp", 0), row.get("fp", 0), row.get("fn", 0)
    row["precisionCI"] = wilson(tp, tp + fp); row["recallCI"] = wilson(tp, tp + fn)
    return row

def macro(rows):
    """Unweighted mean of per-concept precision and recall: every concept counts once, however common."""
    ps = [v["precision"] for v in rows.values() if v["precision"] is not None]; rs = [v["recall"] for v in rows.values() if v["recall"] is not None]
    return {"precision": sum(ps) / len(ps) if ps else None, "recall": sum(rs) / len(rs) if rs else None, "concepts": len(rows)}

def score_types(truth_types, gtypes, concepts):
    truth_types = [t for t in truth_types if t.get("kind") != "protocol"]
    m, how = match(truth_types, gtypes)
    matched = {id(g) for g in m.values()}
    out = {}
    for cid in concepts:
        lab = CMAP.get(cid.split("~")[0] if cid not in CMAP else cid, cid.split("~")[0])
        tp = fp = fn = 0; exfp, exfn, fpk, fnk = [], [], [], []
        for t in truth_types:
            g = m.get((t["file"], t["q"])); pos = cid in t["concepts"]; pred = g is not None and any(x in g["built"] for x in (lab if isinstance(lab, tuple) else (lab,)))
            if pos and pred: tp += 1
            elif pos: fn += 1; fnk.append((t["file"], t["q"])); len(exfn) < 6 and exfn.append(f"{t['file']}::{t['q']}")
            elif pred: fp += 1; fpk.append((t["file"], t["q"])); len(exfp) < 6 and exfp.append(f"{t['file']}::{t['q']}")
        if tp + fp + fn:
            p, r, f = prf(tp, fp, fn)
            out[cid] = with_ci({"label": lab, "truth": tp + fn, "tp": tp, "fp": fp, "fn": fn, "precision": p, "recall": r, "f1": f, "exFP": exfp, "exFN": exfn, "_fp": fpk, "_fn": fnk})
    return out, dict(how)

def adjudicate(text, index_truth, hand):
    """Text-scan disagreements that a deeper truth settles in the graph's favour become truth gaps: reported, not scored.
    index_truth: the compiler-index truth (conformance closure) for the concepts it covers; hand: verified entries
    (eval/truth/<app>.adjudicated.json) for concepts the index truth does not cover. The text truth itself is unchanged."""
    idx = {(t["file"], t["q"]): set(t["concepts"]) for t in (index_truth or {}).get("types", [])}
    covered = set((index_truth or {}).get("conceptsCovered", []))
    verdicts = {(h["concept"], h["file"], h["q"]): h for h in hand}
    gaps = []
    for cid, v in text.items():
        if "_fp" not in v: continue
        for kind, keys in (("fp", v["_fp"]), ("fn", v["_fn"])):
            keep = []
            for k in keys:
                h = verdicts.get((cid, k[0], k[1]))
                if h and h["graph"] == "right": gaps.append({"concept": cid, "file": k[0], "q": k[1], "was": kind, "by": "hand", "reason": h["reason"]}); continue
                if kind == "fp" and cid in covered and k in idx and cid in idx[k]:  # only a positive compiler relation settles; index silence never excuses a miss
                    gaps.append({"concept": cid, "file": k[0], "q": k[1], "was": kind, "by": "compiler index"}); continue
                keep.append(k)
            v[kind] -= len(keys) - len(keep)
        v["precision"], v["recall"], v["f1"] = prf(v["tp"], v["fp"], v["fn"])
        v["truth"] = v["tp"] + v["fn"]
    return gaps

def strip(res):
    for v in res.values(): v.pop("_fp", None); v.pop("_fn", None)

def score_files(truth_files, gfiles):
    out = {}
    for cid, paths in truth_files.items():
        if cid not in FILE_LEVEL: continue
        lab = CMAP[cid]; tset = set(paths)
        pred = {g["file"] for g in gfiles if lab in g["built"]}
        tp = len(tset & pred); fp = len(pred - tset); fn = len(tset - pred)
        if tp + fp + fn:
            p, r, f = prf(tp, fp, fn)
            out[cid] = with_ci({"label": lab, "truth": len(tset), "tp": tp, "fp": fp, "fn": fn, "precision": p, "recall": r, "f1": f, "exFP": sorted(pred - tset)[:5], "exFN": sorted(tset - pred)[:5]})
    return out

def score_roles(items, gtypes):
    """items: [{file, q, role}] (role in this ontology's ids or 'none')."""
    m, how = match([{"file": x["file"], "q": x["q"]} for x in items], gtypes)
    per = {r: collections.Counter() for r in ROLES}; ex = collections.defaultdict(list)
    right_labelled = labelled = right_all = n = none_silent = none_n = found = 0
    co = []
    for x in items:
        g = m.get((x["file"], x["q"]))
        if g is None or g["decl"] in ("protocol", "typealias"): continue
        n += 1
        groles = {r for r in g["roles"] if r in set(ROLES) | {"app.data.source.api", "app.data.source.database", "app.data.source.key-value", "app.data.source.file", "app.data.model.dto", "app.data.model.entity", "app.data.model.error", "app.navigator.stack", "app.navigator.tabs", "app.navigator.split", "app.navigator.pager", "app.service.use-case"}}
        gclos = set().union(*[closure(r) for r in groles]) if groles else set()
        tclos = closure(x["role"])
        for r in ROLES:
            pos, pred = r in tclos, r in gclos
            if pos and pred: per[r]["tp"] += 1
            elif pos: per[r]["fn"] += 1; ex[r].append(f"FN {x['q']} truth={x['role']} graph={sorted(groles)}")
            elif pred: per[r]["fp"] += 1; ex[r].append(f"FP {x['q']} truth={x['role']} graph={sorted(groles)}")
        if x["role"] == "none":
            none_n += 1; none_silent += 0 if groles - {"app.test", "app.test.mock"} else 1
        else:
            # right = the most specific predicted role is the truth role or one of its ancestors/descendants on the same branch
            if groles: labelled += 1
            ok = bool(groles) and any(x["role"] in closure(r) or r in tclos for r in groles) and not any(r not in tclos and x["role"] not in closure(r) and r not in {"app.test", "app.test.mock"} for r in groles)
            if ok: right_labelled += 1; right_all += 1
            # multi-label reading: the truth role is among the predicted roles (co-roles off its branch are listed, not
            # counted wrong: single-role truth cannot judge a second role the artifact really has)
            if bool(groles) and any(x["role"] in closure(r) or r in tclos for r in groles):
                found += 1
                extras = [r for r in groles if r not in tclos and x["role"] not in closure(r) and r not in {"app.test", "app.test.mock"}]
                if extras: co.append(f"{x['q']} truth={x['role']} also={sorted(extras)}")
    out = {}
    for r, c in per.items():
        if c["tp"] + c["fp"] + c["fn"]:
            p, rr, f = prf(c["tp"], c["fp"], c["fn"]); out[r] = with_ci({"truth": c["tp"] + c["fn"], **c, "precision": p, "recall": rr, "f1": f, "examples": ex[r][:8]})
    with_role = sum(1 for x in items if x["role"] != "none" and m.get((x["file"], x["q"])) and m[(x["file"], x["q"])]["decl"] not in ("protocol", "typealias"))
    return {"matched": n, "withRole": with_role, "rightOfLabelled": f"{right_labelled}/{labelled}", "rightOfLabelledCI": wilson(right_labelled, labelled), "truthFoundCI": wilson(found, with_role), "macro": macro(out), "rightOfAll": f"{right_all}/{with_role}", "noneSilent": f"{none_silent}/{none_n}", "truthFound": f"{found}/{with_role}", "coRoles": co[:20], "perRole": out, "matchHow": dict(how)}

def role_items(app):
    sets = {}
    rp = os.path.join(TRUTH, "roles", f"{app}.json")
    if os.path.exists(rp):
        sets["apex (model-made)"] = [{"file": x["file"], "q": x["q"], "role": RMAP.get(x["truth"], x["truth"])} for x in json.load(open(rp))["items"] if x.get("truth")]
    hp = os.path.join(TRUTH, "roles-hand", f"{app}.json")
    if os.path.exists(hp):
        v2 = json.load(open(os.path.join(TRUTH, "roles-hand-v2.json")))["changes"] if os.path.exists(os.path.join(TRUTH, "roles-hand-v2.json")) else {}
        items = []
        for x in json.load(open(hp))["items"]:
            role = v2.get(f"{app}|{x['q']}", x.get("truth"))
            if role: items.append({"file": x["file"], "q": x["q"], "role": RMAP.get(role, role)})
        sets["hand (assistant-made)"] = items
    bp = os.path.join(TRUTH, "roles-heldout", f"{app}.json")
    if os.path.exists(bp):  # held-out apps: fresh sample, labelled blind to the graph
        sets["held-out blind (assistant-made)"] = [{"file": x["file"], "q": x["q"], "role": RMAP.get(x["truth"], x["truth"])} for x in json.load(open(bp))["items"] if x.get("truth")]
    return sets

def score_app(app, path):
    nodes, edges, gtypes, gprops, gfiles = load(path)
    truth = json.load(open(os.path.join(TRUTH, f"{app}.json")))
    res = {"app": app, "graph": path, "graphTypes": len(gtypes), "truthTypes": len([t for t in truth["types"] if t.get("kind") != "protocol"])}
    concepts = sorted({c for t in truth["types"] for c in t["concepts"]} | {"ui.swiftui", "ios.uikit.view-controller", "ios.uikit.view", "swift.codable", "ios.observation.observable", "ios.combine.observable-object"})
    res["text"], res["textMatch"] = score_types(truth["types"], gtypes, concepts)
    pc = sorted({c for p in truth["properties"] for c in p["concepts"]})
    pm, _ = score_types([dict(p, kind="property") for p in truth["properties"]], gprops, pc)
    res["text"].update({k + "@property": v for k, v in pm.items()})
    res["text"].update(score_files(truth["files"], gfiles))
    ip = os.path.join(TRUTH, f"{app}.index.json"); it = None
    if os.path.exists(ip):
        it = json.load(open(ip))
        if it.get("types"):
            res["index"], res["indexMatch"] = score_types(it["types"], gtypes, sorted(set(it["conceptsCovered"])))
            strip(res["index"])
        else: it = None
    hp = os.path.join(TRUTH, f"{app}.adjudicated.json")
    res["truthGaps"] = adjudicate(res["text"], it, json.load(open(hp)) if os.path.exists(hp) else [])
    strip(res["text"])
    res["roles"] = {k: score_roles(v, gtypes) for k, v in role_items(app).items()}
    return res

fmt = lambda x: "  -  " if x is None else f"{x:.2f}"
ci = lambda lohi: "     -     " if lohi[0] is None else f"[{lohi[0]:.2f}-{lohi[1]:.2f}]"
def table(title, rows):
    m = macro(rows)
    print(f"\n{title}\nmacro-average over {m['concepts']} concepts: P {fmt(m['precision'])}  R {fmt(m['recall'])}   (per-concept rows: 95% Wilson intervals)")
    print(f"{'concept':46} {'truth':>6} {'tp':>5} {'fp':>5} {'fn':>5}    P   {'P 95%':11}    R   {'R 95%':11}   F1")
    for c, v in sorted(rows.items()):
        print(f"{c:46} {v['truth']:6} {v['tp']:5} {v['fp']:5} {v['fn']:5}  {fmt(v['precision'])} {ci(v['precisionCI'])}  {fmt(v['recall'])} {ci(v['recallCI'])}  {fmt(v['f1'])}")

if __name__ == "__main__":
    app, path = sys.argv[1], sys.argv[2]
    r = score_app(app, path)
    print(f"{app}: truth types {r['truthTypes']}, graph types {r['graphTypes']}, match {r['textMatch']}")
    table("constructs vs text-scan truth", r["text"])
    if r["truthGaps"]:
        print(f"\ntruth gaps (text scan disagreed, a deeper truth sides with the graph; not scored): {len(r['truthGaps'])}")
        for g in r["truthGaps"]: print(f"  {g['concept']:34} {g['was']}  {g['q']}  ({g['by']}{': ' + g['reason'] if g.get('reason') else ''})")
    if "index" in r: table("constructs vs compiler-index truth", r["index"])
    for k, v in r["roles"].items():
        print(f"\nroles vs {k}: macro over {v['macro']['concepts']} roles P {fmt(v['macro']['precision'])} R {fmt(v['macro']['recall'])}; matched {v['matched']}, with a role {v['withRole']}, right/labelled {v['rightOfLabelled']} {ci(v['rightOfLabelledCI'])}, right/all {v['rightOfAll']}, truth role found {v['truthFound']} {ci(v['truthFoundCI'])} (co-roles {len(v['coRoles'])}), none left silent {v['noneSilent']}")
        for role, x in sorted(v["perRole"].items()): print(f"  {role:32} truth {x['truth']:3}  P {fmt(x['precision'])} {ci(x['precisionCI'])}  R {fmt(x['recall'])} {ci(x['recallCI'])}")
    if "--json" in sys.argv: json.dump(r, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1, default=list)
