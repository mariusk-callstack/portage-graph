# Second mechanical truth from the Xcode compiler index (inheritance/conformance concepts only). It reads the index through the
# prebuilt indexstore-extract helper (a thin IndexStoreDB dump), not through Portage Graph code, and computes its own closure.
# Usage: python3 -I truth/index_truth.py <slug> <root> <DataStore> <mechanical truth json> <out.json>
# Concept mapping from framework names reuses concepts_for/FW_PARENT of scan.py (public SDK facts); the closure, type identity and
# nesting come from the index alone. Attribute-based concepts (@MainActor, @Observable, @Model, @Reducer macro, @Suite) are not
# derivable from the index and are left out.
import os, sys, json, glob, subprocess, collections, time, importlib.util, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("scan", os.path.join(HERE, "scan.py")); scan = importlib.util.module_from_spec(spec); spec.loader.exec_module(scan)
EXTRACT = sorted(glob.glob(os.path.expanduser("~/.portage-graph/tools/indexstore-extract*/out/Products/Release/indexstore-extract")))[-1]  # the prebuilt helper (thin IndexStoreDB dump)
TYPE_KINDS = {"class", "struct", "enum", "protocol"}
INDEX_CONCEPTS = {"ui.swiftui", "ui.swiftui.modifier", "ui.swiftui.style", "ui.swiftui.style~style-only", "ios.swiftui.app", "ios.swiftui.scene",
                  "ios.swiftui.environment-key", "ios.swiftui.preference-key", "ios.uikit.representable", "ios.uikit.view-controller",
                  "ios.uikit.view-controller.navigation", "ios.uikit.view-controller.tab-bar", "ios.uikit.view-controller.table", "ios.uikit.view-controller.collection",
                  "ios.uikit.view-controller.page", "ios.uikit.view-controller.split", "ios.uikit.hosting-controller", "ios.uikit.view", "ios.uikit.view.table-cell",
                  "ios.uikit.view.collection-cell", "ios.uikit.view.control", "ios.uikit.view.scroll", "ios.uikit.app-delegate", "ios.uikit.scene-delegate",
                  "ios.uikit.delegate", "ios.uikit.delegate~any-external", "ios.uikit.data-source", "ios.uikit.data-source~any-external", "ios.texture.node",
                  "ios.combine.observable-object", "swift.codable", "ios.coredata.entity", "ios.grdb.record", "ios.xctest.case", "swift.actor"}

def main(slug, root, store, mech_path, out_path):
    t0 = time.time()
    mech = json.load(open(mech_path))
    files = mech["swiftFiles"]
    defs = {}          # usr -> {name, kind, file, line, parent usr}
    bases = collections.defaultdict(set)   # usr (or extension usr) -> {(base usr, base name)}
    ext_of = {}        # extension usr -> extended type usr
    indexed_files = set()
    for k in range(0, len(files), 300):
        chunk = [os.path.join(root, f) for f in files[k:k + 300]]
        p = subprocess.run([EXTRACT, store, root], input="\n".join(chunk) + "\n", capture_output=True, text=True)  # current helper: files on stdin
        for line in p.stdout.splitlines():
            try: d = json.loads(line)
            except Exception: continue
            rel = d["file"]
            if d["occurrences"]: indexed_files.add(rel)
            for o in d["occurrences"]:
                kind = o["kind"]
                if kind in TYPE_KINDS and o["roles"] & 2:  # definition
                    parent = next((r["usr"] for r in o["rels"] if r["roles"] & 512), None)  # childOf
                    defs.setdefault(o["usr"], {"name": o["name"], "kind": kind, "file": rel, "line": o["line"], "parent": parent})
                for r in o["rels"]:
                    if r["roles"] & 1024: bases[r["usr"]].add((o["usr"], o["name"]))          # o is base of r
                    if r["roles"] & 16384 and r["kind"] == "extension": ext_of[r["usr"]] = o["usr"]  # o extended by r
    for e, t in ext_of.items():
        if e in bases: bases[t] |= bases[e]
    # actors: the index reports them as class kind in some toolchains; take actor-ness from the text scan only (not used here)
    def qual(u, seen=()):
        d = defs[u]; p = d["parent"]
        if p and p in defs and p not in seen: return qual(p, seen + (u,)) + "." + d["name"]
        if p and p in ext_of and ext_of[p] in defs and ext_of[p] not in seen: return qual(ext_of[p], seen + (u,)) + "." + d["name"]
        return d["name"]
    memo = {}
    def names(u, seen=frozenset()):
        if u in memo: return memo[u]
        out = set()
        for b, bn in bases.get(u, ()):
            if b in seen: continue
            if b in defs:
                out |= names(b, seen | {u})
                if bn in ("Reducer",) and defs[b]["kind"] == "protocol": out.add(bn)
            else:
                stack = [bn]
                while stack:
                    x = stack.pop()
                    if x in out: continue
                    out.add(x)
                    if x in scan.FW_PARENT: stack.append(scan.FW_PARENT[x])
        if not seen: memo[u] = out
        return out
    types = []; counts = collections.Counter()
    for u, d in defs.items():
        if d["kind"] == "protocol": continue
        ns = names(u)
        c = scan.concepts_for({"kind": d["kind"], "attrs": [], "tests": 0}, ns, {"SwiftUI", "ComposableArchitecture"}, "Reducer" in ns) & INDEX_CONCEPTS
        c.discard("swift.actor")
        for x in c: counts[x] += 1
        types.append({"q": qual(u), "file": d["file"], "line": d["line"], "usr": u, "kind": d["kind"], "fwAncestors": sorted(ns), "concepts": sorted(c)})
    out = {"app": slug, "root": root, "store": store, "method": "compiler index (indexstore-extract) baseOf/extendedBy/childOf relations, own closure",
           "script_sha256": hashlib.sha256(open(__file__, "rb").read()).hexdigest(), "conceptsCovered": sorted(INDEX_CONCEPTS - {"swift.actor"}),
           "swiftFilesScanned": len(files), "swiftFilesIndexed": len(indexed_files), "indexedFiles": sorted(indexed_files),
           "counts": dict(sorted(counts.items())), "types": types, "seconds": round(time.time() - t0, 1)}
    json.dump(out, open(out_path, "w"), separators=(",", ":"))
    print(slug, f"indexed {len(indexed_files)}/{len(files)} swift files, {len(types)} types, {out['seconds']}s")
    print("  " + " ".join(f"{k}={v}" for k, v in sorted(counts.items())))

if __name__ == "__main__":
    main(*sys.argv[1:6])
