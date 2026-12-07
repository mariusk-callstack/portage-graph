# Site-level navigation recall: push / present / show / setViewControllers call sites in non-test Swift files with no
# navigation claim at that line (claims, not the materialised graph, so repeated sites are not hidden).
#   python3 -I eval/navsites.py <app> eval/out/<app>/graph.ndjson
import json, os, re, sys, collections
app, graph = sys.argv[1], sys.argv[2]
root = json.loads(open(graph).readline())["h"]["root"]
NAV = re.compile(r"\.(pushViewController|present|show|showDetailViewController|setViewControllers)\(\s*([^,)]*)")
types = {"ios.uikit.push", "ios.uikit.present", "ios.uikit.show-detail", "ios.uikit.present-dialog", "app.navigates-to", "ios.arch.navigates-via-call", "app.presents-dialog", "ios.uikit.root"}
hit = set()
NAVT = types | {"ios.swiftui.navigation-link", "ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.swiftui.navigation-destination", "ios.swiftui.route-push"}
for line in open(graph.replace("graph.ndjson", "claims.ndjson")):
    c = json.loads(line).get("c")
    if c and c["fact"]["kind"] == "edge" and c["polarity"] == "affirm" and (c["fact"]["type"] in NAVT):
        for ev in c.get("evidence", []):
            if ev.get("file") and ev.get("line"): hit.add((ev["file"], ev["line"]))
sites, miss = 0, []
for d, _, fs in os.walk(root):
    if any(x in d for x in ("/.build", "/Pods", "/Carthage", "/.portage", "Tests", "/DerivedData", "/SourcePackages")): continue
    for f in fs:
        if not f.endswith(".swift") or "Test" in f: continue
        p = os.path.join(d, f); rel = os.path.relpath(p, root)
        for i, l in enumerate(open(p, errors="ignore"), 1):
            s = l.strip()
            if s.startswith("//"): continue
            m = NAV.search(l)
            if not m or "func " in l: continue
            sites += 1
            if (rel, i) not in hit: miss.append((rel, i, m.group(1), m.group(2).strip()[:50]))
print(f"{app}: {sites - len(miss)}/{sites} sites with an edge")
for m in miss: print("  ", f"{m[0]}:{m[1]}", m[2], m[3])
