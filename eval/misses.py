# Prints each role miss once per app and truth set (from eval/out/<app>/score.json).
import json, sys
for app in (sys.argv[1:] or ["countries", "icecubes", "kickstarter"]):
    r = json.load(open(f"eval/out/{app}/score.json"))
    for k, v in r["roles"].items():
        print(f"== {app} {k}: right/all {v['rightOfAll']}  right/labelled {v['rightOfLabelled']}  none silent {v['noneSilent']}")
        seen = set()
        for role, x in v["perRole"].items():
            for e in x["examples"]:
                q = e.split()[1]
                if q not in seen: seen.add(q); print("   ", e)
