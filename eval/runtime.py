# Runtime navigation truth vs the graph (critique PG-014 / T14).
#   python3 -I eval/runtime.py <traces-dir> <graphs-dir> [<static-truth-dir>] [--json out.json]
# <traces-dir>/<app>/truth.json is research/runtime-traces' normalised trace (harness/normalise.py): screens the
# crawler reached and the transitions between them, observed in the running app on the simulator.
# <graphs-dir>/<app>/graph.ndjson is the graph. Only trusted findings count (agreed, single, resolved).
#
# Matching, by owner type (members roll up to their type, as in Discovery 6 compare.py):
#   - a forward transition A -> B (push / present / swap / root) is explained when a trusted edge of the
#     app.navigates-to family runs from a type of A's screen (its controller / root view, the app views rendered on it,
#     or the type whose code made the navigation call) to B's screen type;
#   - a tab / root / swap transition, and the launch screen (kind `launch`: the first screen of a run, from the calls
#     made before it), is explained by a navigation edge from the caller as above, or by an app.hosts edge (tab, stack
#     root, scene root, window root) or the manifest entry point into B;
#   - recall = explained / observed, over transitions whose destination maps to a project type (or an Apple screen
#     the graph models as external).
# Graph edges are then sorted by what the crawl saw: confirmed (a matching transition), source screen reached but
# the transition never seen, and source never reached. Not seeing an edge does not make it wrong: the crawler taps a
# few elements per screen within a time budget, so crawl coverage is reported next to it.
import json, os, re, sys, collections

TRUSTED = {"agreed", "single", "resolved"}

def load(path):
    nodes, edges, vocab = {}, [], {}
    for line in open(path):
        o = json.loads(line)
        if "n" in o: nodes[o["n"]["id"]] = o["n"]
        elif "e" in o: edges.append(o["e"])
        elif "v" in o: vocab[o["v"]["id"]] = o["v"]
    return nodes, edges, vocab

def family(vocab, root):
    out = {root}
    changed = True
    while changed:
        changed = False
        for k, v in vocab.items():
            if k not in out and any(p in out for p in v.get("parents", []) + ([v["parent"]] if v.get("parent") else [])):
                out.add(k); changed = True
    return out

def owner_type(nid):
    m = re.match(r"^[fpe]:([^#]+)#", nid)
    return "t:" + m.group(1) if m else nid

class TypeMap:
    """Runtime type names (Module.Outer.Inner, Objective-C class names) -> graph type ids."""
    def __init__(self, nodes):
        self.ids = {i for i, n in nodes.items() if n["kind"] == "type"}
        self.by_q = collections.defaultdict(set); self.by_name = collections.defaultdict(set)
        for i in self.ids:
            n = nodes[i]
            self.by_q[n.get("qname") or n.get("name")].add(i)
            self.by_name[n.get("name")].add(i)
        self.ext = {i: n for i, n in nodes.items() if n["kind"] == "external"}
        self.ext_by_name = collections.defaultdict(set)
        for i, n in self.ext.items(): self.ext_by_name[(n.get("name") or i.split("/")[-1])].add(i)

    def __call__(self, rt):
        if not rt: return set()
        rt = re.sub(r"<.*", "", rt)                       # generic arguments
        if rt.startswith("external:"):
            name = rt.split(":", 1)[1].split(".")[-1]
            return set(self.ext_by_name.get(name, ()))
        parts = rt.split(".")
        if len(parts) > 1:
            mod, q = parts[0], ".".join(parts[1:])
            for m in (mod, mod.replace("_", " "), mod.replace("_", "-")):
                if f"t:{m}/{q}" in self.ids: return {f"t:{m}/{q}"}
            c = self.by_q.get(q) or set()
            if len(c) == 1: return set(c)
            return set()
        c = self.by_q.get(rt) or self.by_name.get(rt) or set()
        return set(c) if len(c) == 1 else set()

def score(app, truth, gpath, static=None):
    nodes, edges, vocab = load(gpath)
    nav_t = set()
    for root in ("app.navigates-to", "app.presents-dialog"):   # a dialog (alert, action sheet) is a presented Apple screen
        if root in vocab: nav_t |= family(vocab, root)
    host_t = family(vocab, "app.hosts") if "app.hosts" in vocab else set()
    tm = TypeMap(nodes)
    nav, host = collections.defaultdict(set), collections.defaultdict(set)
    nav_edges = []
    # storyboard scenes stand for their custom class; a container scene (navigation controller) for the scene it embeds,
    # because the screen the user sees, and the runtime records, is the embedded one
    cls, embed = {}, {}
    for e in edges:
        if e["status"] not in TRUSTED: continue
        if e["type"] == "ios.ib.custom-class": cls[e["source"]] = e["target"]
        elif e["type"] == "ios.ib.embed": embed.setdefault(e["source"], e["target"])
    def scene(i, depth=0):
        if i in cls: return cls[i]
        if i in embed and depth < 4: return scene(embed[i], depth + 1)
        return i
    for e in edges:
        if e["status"] not in TRUSTED: continue
        s, t = scene(owner_type(e["source"])), scene(owner_type(e["target"]))
        if e["type"] in nav_t:
            nav[s].add(t); nav_edges.append((s, t, e["type"]))
        elif e["type"] in host_t or e["type"] == "ios.manifest.root":   # the launch screen: Info.plist / storyboard entry
            host[s].add(t)
    screens_lab = {i for i, n in nodes.items() if any(l["label"] in ("app.screen",) or l["label"].startswith("app.screen.") for l in n.get("labels", []) if l["status"] in TRUSTED)}
    static_nav = set()
    if static:
        for x in static.get("navigation", []):
            static_nav |= tm(x["q"]) or {i for i in tm.by_name.get(x["q"].split(".")[-1], ()) if nodes[i].get("file") == x["file"]}

    def ids(names):
        out = set()
        for n in names: out |= tm(n)
        return out

    reached = set()
    for s in truth["screens"]:
        reached |= ids([s["primary"]] if s.get("primary") else s["types"][:1])
    rows, conf = [], set()
    for tr in truth["transitions"]:
        if tr["kind"] == "back" or tr["from"] == tr["to"]: continue
        to_ids = ids(tr["toTypes"]) if tr["toKind"] != "external" else ids(["external:" + tr["to"].split(":", 1)[-1]])
        if tr["toKind"] == "external" and not to_ids: to_ids = {"external:" + tr["to"].split(":", 1)[-1]}
        from_ids = ids(tr["fromTypes"]) | ids(tr.get("callers", []))
        if not to_ids or (tr["toKind"] != "external" and not (to_ids & tm.ids)):
            rows.append({**tr, "status": "unmapped"}); continue
        hit = sorted((s, t) for s in from_ids for t in nav.get(s, ()) if t in to_ids)
        if tr["kind"] in ("tab", "swap", "root", "launch") and not hit:
            # hosts: any container hosting B (tab / stack root / scene root), directly or through a stack root
            hosted = {t for ts in host.values() for t in ts}
            hit = sorted(("hosts", t) for t in to_ids if t in hosted)
        conf |= set(hit)
        rows.append({**tr, "status": "explained" if hit else "missed", "byEdge": hit[:3],
                     "staticTruthHasSource": bool(from_ids & static_nav) if static else None,
                     "targetHasAnyNavIn": any(t in to_ids for ts in nav.values() for t in ts)})
    scored = [r for r in rows if r["status"] != "unmapped"]
    exp = [r for r in scored if r["status"] == "explained"]
    # graph edges by what the crawl saw
    entered = set()
    for r in scored:
        entered |= ids(r["toTypes"]) if r["toKind"] != "external" else set()
    e_conf, e_target, e_reached, e_unreached = [], [], [], []
    for s, t, ty in sorted(set(nav_edges)):
        if (s, t) in conf: e_conf.append((s, t, ty))
        elif s in reached: e_reached.append((s, t, ty))
        elif t in entered: e_target.append((s, t, ty))     # e.g. a router / coordinator: not a screen, its target was shown
        else: e_unreached.append((s, t, ty))
    pairs = {(s, t) for s, t, _ in nav_edges}
    graph_screens = {i for i in screens_lab if i in tm.ids}
    out = {
        "app": app,
        "crawl": truth["crawl"],
        "screensObserved": len(truth["screens"]),
        "screenTypesReached": len(reached & tm.ids),
        "graphScreens": len(graph_screens),
        "graphScreensReached": len(graph_screens & reached),
        "transitions": len(rows), "scored": len(scored), "explained": len(exp),
        "recall": round(len(exp) / len(scored), 3) if scored else None,
        "missedTargetHasOtherNavIn": sum(1 for r in scored if r["status"] == "missed" and r["targetHasAnyNavIn"]),
        "staticTruthLacksSource": sum(1 for r in scored if r.get("staticTruthHasSource") is False) if static else None,
        "staticTruthLacksSourceOfMissed": sum(1 for r in scored if r["status"] == "missed" and r.get("staticTruthHasSource") is False) if static else None,
        "byKind": {k: {"observed": sum(1 for r in scored if r["kind"] == k), "explained": sum(1 for r in exp if r["kind"] == k)} for k in sorted({r["kind"] for r in scored})},
        "graphNavPairs": len(pairs),
        "graphPairsConfirmed": len({(s, t) for s, t, _ in e_conf}),
        "graphPairsSourceReachedNotSeen": len({(s, t) for s, t, _ in e_reached}),
        "graphPairsTargetShownOtherSource": len({(s, t) for s, t, _ in e_target}),
        "graphPairsSourceNotReached": len({(s, t) for s, t, _ in e_unreached}),
        "missed": [{k: r[k] for k in ("from", "to", "kind", "callers", "staticTruthHasSource", "targetHasAnyNavIn") if k in r} for r in scored if r["status"] == "missed"],
        "unmapped": [{k: r[k] for k in ("from", "to", "kind")} for r in rows if r["status"] == "unmapped"],
        "notSeenSourceReached": [f"{s} -> {t} ({ty})" for s, t, ty in e_reached],
        "targetShownOtherSource": [f"{s} -> {t} ({ty})" for s, t, ty in e_target],
        "notSeenSourceNotReached": [f"{s} -> {t} ({ty})" for s, t, ty in e_unreached],
    }
    return out

def main(argv):
    js = argv[argv.index("--json") + 1] if "--json" in argv else None
    argv = [a for i, a in enumerate(argv) if a != "--json" and (i == 0 or argv[i - 1] != "--json")]
    tdir, gdir = argv[0], argv[1]
    sdir = argv[2] if len(argv) > 2 else None
    res = []
    for app in sorted(os.listdir(tdir)):
        tp = os.path.join(tdir, app, "truth.json"); gp = os.path.join(gdir, app, "graph.ndjson")
        if not (os.path.exists(tp) and os.path.exists(gp)): continue
        st = json.load(open(os.path.join(sdir, app + ".json"))) if sdir and os.path.exists(os.path.join(sdir, app + ".json")) else None
        res.append(score(app, json.load(open(tp)), gp, st))
    print("| app | screens seen | graph screens reached | taps | transitions scored | explained | recall | missed, static truth also lacks source | graph nav pairs | confirmed | target shown (other source) | src reached, not seen | neither reached |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    T = collections.Counter()
    for r in res:
        print(f"| {r['app']} | {r['screensObserved']} | {r['graphScreensReached']}/{r['graphScreens']} | {r['crawl']['taps']} | {r['scored']} | {r['explained']} | "
              f"{r['recall']} | {r['staticTruthLacksSourceOfMissed']} | {r['graphNavPairs']} | {r['graphPairsConfirmed']} | {r['graphPairsTargetShownOtherSource']} | {r['graphPairsSourceReachedNotSeen']} | {r['graphPairsSourceNotReached']} |")
        for k in ("scored", "explained", "graphNavPairs", "graphPairsConfirmed", "graphPairsTargetShownOtherSource", "graphPairsSourceReachedNotSeen", "graphPairsSourceNotReached", "graphScreens", "graphScreensReached"): T[k] += r[k] or 0
    if res:
        print(f"| **all** | | {T['graphScreensReached']}/{T['graphScreens']} | | {T['scored']} | {T['explained']} | {round(T['explained'] / T['scored'], 3) if T['scored'] else None} | | "
              f"{T['graphNavPairs']} | {T['graphPairsConfirmed']} | {T['graphPairsTargetShownOtherSource']} | {T['graphPairsSourceReachedNotSeen']} | {T['graphPairsSourceNotReached']} |")
    for r in res:
        if r["missed"]:
            print(f"\n{r['app']} missed:")
            for m in r["missed"]: print("  ", m)
    if js: json.dump(res, open(js, "w"), indent=1)

if __name__ == "__main__":
    main(sys.argv[1:])
