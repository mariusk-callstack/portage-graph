# Which concepts and relationship types the library actually emitted (trusted) on the evaluation apps: the source of
# the "status" column in docs/ONTOLOGY.md. python3 -I eval/emission.py > eval/emission.json
import json, collections
APPS = ["countries", "icecubes", "kickstarter"]
labels = collections.defaultdict(dict); edges = collections.defaultdict(dict)
for app in APPS:
    for line in open(f"eval/out/{app}/graph.ndjson"):
        o = json.loads(line)
        if "n" in o:
            for l in o["n"].get("labels", []):
                if l["status"] in ("agreed", "single", "resolved"): labels[l["label"]][app] = labels[l["label"]].get(app, 0) + 1
        elif "e" in o and o["e"]["status"] in ("agreed", "single", "resolved"):
            t = o["e"]["type"]; edges[t][app] = edges[t].get(app, 0) + 1
print(json.dumps({"apps": APPS, "labels": labels, "relationships": edges}, indent=1, sort_keys=True))
