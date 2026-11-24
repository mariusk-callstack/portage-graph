# Truth provenance

All truth is independent of this library's code (no shared code paths).

| File | Made by | Method |
|---|---|---|
| `<app>.json` | `tools/scan.py` (research/ios-ontology, 2026-11-23) | mechanical text scan of Swift / ObjC / storyboards with its own supertype closure |
| `<app>.index.json` | `tools/index_truth.py` | compiler-index baseOf / extendedBy / childOf relations, own closure (prebuilt IndexStoreDB dump) |
| `<app>.adjudicated.json` | hand, with a source citation per entry | text-scan disagreements the index truth cannot settle (concepts it does not cover), each checked in the source; `score.py` reports them as truth gaps, not errors |
| `roles/<app>.json` | Apex (Callstack), **model-made** | 3 blind votes per sampled type; majority; ties excluded |
| `roles-hand/<app>.json` + `roles-hand-v2.json` | **assistant-made** hand labels (research/ios-ontology) | from source excerpts, blind to Apex; v2 relabels data shapes under the 2026-11-23 definition |
| `roles-hand/countries.json` | **assistant-made** round-1 hand labels (`research/ios-discovery/labels/countries.json`) | vocabulary mapped by `eval/map_countries_labels.py` (written before scoring) |

- IceCubes and Kickstarter files are copied unchanged from `research/ios-ontology/truth/`.
- Countries text truth was generated here on 2026-11-24 with `tools/scan.py`. The research's prebuilt index helper
  reads no files from the Countries store, so Countries has no index truth.
- None of the three apps is held out: they were tuning apps in earlier rounds, and this library's rules were written
  while looking at them. See eval/RESULTS.md for what that means for the numbers.

- **Held-out: Signal and Pocket Casts.** Text and index truth regenerated with `tools/` (index truth now feeds files to the
  helper on stdin). `roles-heldout/<app>.json`: one model labelled 40 types per app from source, blind to the graph
  (`tools/roles_sample.py`, new seed). Pocket Casts is a writable copy of the research clone.
