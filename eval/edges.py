# Edge accuracy of the syntax-only graph against the compiler index (truth = edges the index claimed in the index build).
# Type-level dependency edges: lang.references / lang.instantiates / lang.calls / lang.has-type / lang.inherits / lang.conforms
# rolled up to (owner type → owner type), project types only, both endpoints in indexed files.
#   python3 -I eval/edges.py <app>
import json, sys, collections
app = sys.argv[1]
DEP = {"lang.references", "lang.instantiates", "lang.calls", "lang.has-type", "lang.inherits", "lang.conforms", "lang.overrides", "lang.implements-requirement"}
TRUSTED = {"agreed", "single", "resolved"}

def load(path):
    nodes, edges = {}, []
    for line in open(path):
        o = json.loads(line)
        if "n" in o: nodes[o["n"]["id"]] = o["n"]
        elif "e" in o: edges.append(o["e"])
    return nodes, edges

def owner(nodes, i):
    if i.startswith("t:"): return i
    if i.startswith(("f:", "p:", "e:")):
        # member id f:Mod/Owner#sig → owner type t:Mod/Owner (when the owner is a project type)
        mod_owner = i[2:].split("#", 1)[0]
        t = "t:" + mod_owner
        return t if t in nodes else None
    return None

def type_edges(nodes, edges, classifiers=None, only_types=None):
    out = set()
    for e in edges:
        if e["type"] not in DEP or e["status"] not in TRUSTED: continue
        if classifiers and not (set(e["classifiers"]) & classifiers): continue
        s, t = owner(nodes, e["source"]), owner(nodes, e["target"])
        if not s or not t or s == t: continue
        if only_types is not None and (s not in only_types or t not in only_types): continue
        out.add((s, t))
    return out

inodes, iedges = load(f"eval/out/{app}/graph.ndjson")
snodes, sedges = load(f"eval/out/{app}-syntax/graph.ndjson")
indexed = {n["file"] for n in inodes.values() if n.get("kind") == "file" and any(l["label"] == "fs.source.swift" for l in n.get("labels", []))}
idx_files = set()
for e in iedges:
    if "swift.index.references" in e["classifiers"] or "swift.index.relations" in e["classifiers"]:
        for x in e.get("evidence", []):
            if x.get("file"): idx_files.add(x["file"])
in_scope = {i for i, n in inodes.items() if i.startswith("t:") and n.get("file") in idx_files and n.get("language") == "swift"}
truth = type_edges(inodes, iedges, {"swift.index.references", "swift.index.relations"}, in_scope)
pred = type_edges(snodes, sedges, None, in_scope)
tp = len(truth & pred); fp = len(pred - truth); fn = len(truth - pred)
p = tp / (tp + fp) if tp + fp else 0; r = tp / (tp + fn) if tp + fn else 0
f = 2 * p * r / (p + r) if p + r else 0
both = type_edges(inodes, iedges, None, in_scope)
agreed = sum(1 for e in iedges if e["type"] in DEP and e["status"] == "agreed")
denied_line = json.load(open(f"eval/out/{app}.build.json"))["header"]["stats"]["findingStatus"].get("edge:denied", 0)
print(json.dumps({"app": app, "indexedFiles": len(idx_files), "typesInScope": len(in_scope), "truthEdges": len(truth), "syntaxEdges": len(pred),
                  "syntaxPrecision": round(p, 3), "syntaxRecall": round(r, 3), "syntaxF1": round(f, 3),
                  "indexBuildEdgesAgreedBySyntax": agreed, "edgesDeniedByIndex": denied_line}))
