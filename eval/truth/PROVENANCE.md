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

## 2026-11-25: regenerated from fresh indexes, two truth-tool fixes

All text and index truth was regenerated from the apps as they are scored (`research/reset-eval/*`, `discovery-3/apps/*`, `ios-apps/clean-architecture-swiftui`), each re-prepared from a clean checkout. Two defects in the tools were fixed, and every resulting change was checked in source:

- **`scan.py` (text) and `index_truth.py` (index): Objective-C declared in the project.** A project `@protocol …Delegate` in a header (Signal's `SDSRecordDelegate`, Wikipedia's `WMFPreferredLanguagesViewControllerDelegate`) was counted as an external framework delegate. That gave 58 false `ios.uikit.delegate~any-external` entries in Signal and 4 in Wikipedia. The index tool now also continues the superclass closure through project Objective-C classes. Examples: `FLAnimatedImageView : UIImageView`, and `WMFImageGalleryViewController : NYTPhotosViewController`.
- **`index_truth.py`: files compiled into several targets.** The index returns one unit per file, whose USRs carry that target's module (`s:21Pocket_Casts_App_Clip…`). Bases are now joined to definitions on the USR without its module, when that names one definition. In Pocket Casts this fixed `NowPlayingPlayerItemViewController` and `VideoViewController` (view controllers) and `PlayPauseLabeledButton` (a control).
- **`scan.py` skips `.portage/`.** That folder is the library's working folder and holds the built app with copies of plists and strings.

Other changes come from the newer indexes and source state, not from the tools:
- Wikipedia's index now covers 1,422 of 1,598 Swift files (it was 1,322), adding test targets.
- Pocket Casts' build now generates `Strings+Generated.swift`, `ThemeColor.swift` and `ThemeStyle.swift`.
