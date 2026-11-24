# Maps the round-1 hand labels for Countries (research/ios-discovery/labels/countries.json, assistant-made, coarse
# vocabulary) to this ontology's role ids. Written before scoring. Labels with no single-role equivalent (navigation,
# ui-support, util) are dropped; entry points are reach, not roles, so they map to "none".
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "..", "research", "ios-discovery", "labels", "countries.json")
MAP = {"entry": "none", "state": "state.holder", "service": "service", "di": "di.container", "model": "data.model", "component": "ui.component", "screen": "ui.screen"}
d = json.load(open(src))
items = [{"q": k, "file": None, "truth": MAP[v]} for k, v in d.items() if not k.startswith("_") and v in MAP]
json.dump({"app": "countries", "madeBy": "assistant-made (round 1 hand labels, vocabulary mapped by eval/map_countries_labels.py)", "items": items}, open(os.path.join(HERE, "truth", "roles-hand", "countries.json"), "w"), indent=1)
print(len(items), "labels")
