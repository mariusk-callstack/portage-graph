# Seeded sample of semantic UI edges for reading-based verification (assistant-made truth). Prints each edge with the
# source lines at its evidence so a reader can judge it. python3 -I eval/sample_edges.py <seed> <per-type> [app,app] > sample.txt
import json, random, sys, os
seed, k = int(sys.argv[1]), int(sys.argv[2])
ROOTS = {"countries": "../research/ios-apps/clean-architecture-swiftui", "icecubes": "../research/discovery-3/apps/icecubes", "kickstarter": "../research/discovery-3/apps/kickstarter",
         "signal-ios": "../research/discovery-3/apps/signal-ios", "wikipedia-ios": "../research/ios-apps/wikipedia-ios", "pocket-casts-ios": "../research/ios-ontology/heldout/work/pocket-casts-ios"}
if len(sys.argv) > 3: ROOTS = {a: ROOTS[a] for a in sys.argv[3].split(",")}  # optional app list
GROUPS = {
  "navigation": {"ios.swiftui.navigation-link", "ios.swiftui.navigation-destination", "ios.swiftui.route-push", "ios.swiftui.sheet", "ios.swiftui.full-screen-cover", "ios.swiftui.popover", "ios.uikit.push", "ios.uikit.present", "ios.uikit.show-detail", "ios.ib.segue"},
  "navigation-flow": {"app.navigates-to", "ios.arch.navigates-via-call"},
  "renders": {"ios.swiftui.body-child", "ios.uikit.add-subview", "ios.uikit.add-child", "ios.uikit.registers-cell", "ios.swiftui.hosts-root-view", "ios.swiftui.wraps-uikit"},
  "hosts": {"ios.swiftui.tab", "ios.swiftui.stack-root", "ios.swiftui.scene-root", "ios.uikit.root", "ios.ib.embed"},
  "state": {"ios.swiftui.owns-state-object", "ios.swiftui.state-observable", "ios.swiftui.observes-object", "ios.uikit.holds-view-model", "ios.swiftui.environment-type", "ios.swiftui.reads-environment-object", "ios.swiftui.provides-environment", "ios.init-injection"},
}
rng = random.Random(seed)
pool = {g: [] for g in GROUPS}
for app in ROOTS:
    for line in open(f"eval/out/{app}/graph.ndjson"):
        if not line.startswith('{"e"'): continue
        e = json.loads(line)["e"]
        if e["status"] not in ("agreed", "single", "resolved"): continue
        for g, ts in GROUPS.items():
            if e["type"] in ts: pool[g].append((app, e))
for g in GROUPS:
    items = sorted(pool[g], key=lambda x: (x[0], x[1]["id"]))
    for i, (app, e) in enumerate(rng.sample(items, min(k, len(items)))):
        print(f"### {g} #{i+1} [{app}] {e['type']}  {e['source']} -> {e['target']}  conf {e['confidence']} {e.get('attrs', {})}")
        for x in e.get("evidence", [])[:1]:
            f, l = x.get("file"), x.get("line")
            print(f"    evidence: {x['construct']} @ {f}:{l}")
            if f and l:
                try:
                    lines = open(os.path.join(ROOTS[app], f), encoding="utf-8", errors="replace").read().split("\n")
                    for j in range(max(0, l - 3), min(len(lines), l + 2)): print(f"      {j+1:5}{'>' if j+1 == l else ' '} {lines[j][:150]}")
                except OSError: pass
    print(f"## pool {g}: {len(items)}")
