# Evaluation results (iOS, 2026-11-24)

Three apps, as asked: one simple, one medium, one complex. They were built with their existing compiler indexes, and again syntax-only. Reproduce with `eval/run.sh` (index), `eval/run.sh <app> --syntax-only`, `python3 -I eval/edges.py <app>`, `python3 eval/misses.py`, `python3 -I eval/navsites.py <app> eval/out/<app>/graph.ndjson`.

| App | Size | Style | Index coverage |
|---|---|---|---|
| Countries (clean-architecture-swiftui) | 63 Swift files | SwiftUI, clean architecture, SwiftData | 61 / 62 files |
| IceCubes | 431 Swift files, 13 local packages, 4 extensions | SwiftUI, Observation, router | 395 / 431 |
| Kickstarter | 2,050 Swift files, storyboards | UIKit MVVM (ReactiveSwift), some SwiftUI, Apollo | 2,022 / 2,050 |

## Completeness round: PG-097 … PG-111 (2026-12-04)

The goal was finding every file, symbol and link of an iOS project. Each fix has a test that fails on the library
before it. Each was checked on Discovery 6 (45 projects) and Discovery 7 (20 projects) with `regress.py`, scoring both
graphs against the same truth. Regressions in any scored category: 0 at every step. Final scores of all 65 projects
(found / truth; truth is `truth.py`'s, so this is recall, not precision):

| Group | Found / truth | % |
|---|---|---|
| Imports & modules | 68,419 / 68,424 | 99.99 |
| Types | 54,822 / 54,831 | 99.98 |
| Files | 36,486 / 36,496 | 99.97 |
| Roles (constructs) | 18,627 / 18,654 | 99.86 |
| Resources (assets, string keys, entities) | 27,185 / 27,303 | 99.57 |
| Interface Builder | 2,052 / 2,069 | 99.18 |
| Targets, entitlements, intents | 1,367 / 1,390 | 98.35 |
| Behaviour links | 4,852 / 5,401 | 89.84 |
| — navigation | 1,194 / 1,367 | 87.3 |
| — back navigation | 489 / 847 | 57.7 |
| — delegate wiring | 933 / 950 | 98.2 |
| — I/O | 2,236 / 2,237 | 99.96 |
| **All** | **213,810 / 214,568** | **99.65** |

| Fix | Change | Measured |
|---|---|---|
| PG-097 | supertypes / extensions through a project `typealias` | bitwarden error types 22 → 113 / 114 |
| PG-098 | a file several targets compile is declared in each module | bitwarden XCTest cases 665 → 770 / 770 |
| PG-099 | an index USR matching several nodes goes to its own module's | rxswift XCTest cases 132 → 253 / 253 |
| PG-100 | C-family imports from C++ headers and sources | realm imports 133 → 196 / 196 |
| PG-101 | the SDK's type hierarchy generated from the compiler (`src/ios/sdk/generate.ts`, 13,630 types) | ≈4,000 `sendable`, ≈2,000 ObjC-exposed labels |
| PG-102 | same-named C structs / enums in different .c files are separate types | damus C structs 83 → 91 / 91 |
| PG-103 | an IB class is looked up in customModule, then the bundling target's module | 26 class links retargeted |
| PG-104 | I/O in an extension of an SDK type | element-x 53/53, xdrip 276/276 |
| PG-105 | a parenthesised type `(any P)?` | bitwarden delegate wiring 12/12 |
| PG-106 | a private / fileprivate type is visible only in its file | ≈520 wrong references removed |
| PG-107 | a private member is the calling file's own | 218 wrong calls removed, 861 resolved |
| PG-108 | a local made by a static factory has its return type | woocommerce delegate wiring 150 → 152 / 155 |
| PG-109 | a route enum that builds its own views | damus navigation 27 → 38 / 44 |
| PG-110 | a project `NavigationLink` init taking such a route | mlem navigation 6 → 29 / 43 |
| PG-111 | an unlabelled parameter matched by an unlabelled argument | woocommerce +1 back navigation |

Remaining gaps:
- Back navigation: woocommerce, mlem, bitwarden, nextcloud.
- Bitwarden's coordinator navigation.
- A navigation wrapper is followed to its callers only when its name starts with a navigation verb. The extractor
  records no other call sites (`siteCallees` / `siteRegex` in swiftsyntax-extract).
- Scoring artifacts, not graph errors: escaped quotes in string keys, `@file`-suffixed scene class ids,
  old Core Data model versions, and imports inside comments.

## Discovery 7 gaps: targets and navigation (2026-12-03, PG-095, PG-096)

Discovery 7's three largest gaps after PG-094 were targets 335/415 (81%), navigation 624/784 (80%) and back navigation
248/519 (48%). Baseline: the library before PG-095 on the 20 projects (run `d7-pg090`; `d7-pg095` for PG-096), scored with
`research/Discovery 7/scripts/regress.py` against the same truth for both graphs.

| Category | Before | After PG-095 | After PG-096 |
|---|---|---|---|
| targets | 335 / 415 | **403 / 415** | 403 / 415 |
| navigation | 624 / 784 | 624 / 784 | **633 / 784** |
| back navigation | 248 / 519 | 248 / 519 | **252 / 519** |
| I/O, delegate wiring | 1,280 / 1,289; 388 / 398 | unchanged | unchanged |

Regressions in any scored category: 0 for both steps.

**PG-095: manifest targets.** Two Package.swift manifests declared most of the targets through expressions: woocommerce
(`targets += [...]` on variables, ternaries) and sentry (`path: "Sources"` with `exclude:` lists, nested target
folders). The manifest reader now evaluates concatenation, ternaries (both branches), `+=` and `append` on top-level
variables, and file ownership follows `exclude:` and the most specific target folder.
- woocommerce targets went from 12/60 to 59/60, and sentry from 48/77 to 69/77.
- The first attempt ignored `exclude:` and moved 1,276 sentry Swift sites into the ObjC target. That was caught by the
  edge diff before commit.
- On the 45-project Discovery 6 corpus, every truth score is unchanged. The only lost edges are 15 `build.bundles`
  edges to files the manifests exclude, such as Alamofire's `Info.plist` and `Test Plans`.

**PG-096: model navigation votes.** These cover navigation calls the rules could not resolve, such as a controller
taken from a dictionary or a closure, or one handed through a signal.
- `portage-graph votes --navigation` asks Apex (thinking off) three blind votes per call, using the same contract as
  role votes.
- The model picks the screen shown from the screens the enclosing type names, or answers unknown. A unanimous answer
  on an unchanged excerpt becomes an edge with `via: model`.
- Back navigation is not asked. It gains presenters from these edges.

Precision was measured with two model judges (Opus, Sonnet):

| Version | Asked sites | Edges | Judged right by both | Main error |
|---|---|---|---|---|
| nav@2 | 527 | 296 | 68 / 80 | the container (`UINavigationController`) named instead of its root (3); the label of a value `NavigationLink` (2); a route enum that is itself a View, judged right on review (5) |
| nav@3 + candidate rules | 426 | 268 | 80 / 80 | about 60 of 80 were alerts the rules already record as `present-dialog`; they were re-made as `present` edges |
| **final** | **211** | **59** | **58 / 59 (census, both judges agree)** | a storyboard sibling named when the container's root is not a candidate |

The rules that made the difference are general, not tuned to items:
- Containers and the bare `UIViewController` are never candidates.
- NavigationLink value forms (`value:`, a leading route value) are not asked.
- A site the rules already resolved as a dialog is covered.
- An alert answer becomes `present-dialog`, as the rules record it.

The calibration cell is 0.95, the lower Wilson bound of the census. Cost: 225 calls for the first full pass and
0 reasoning tokens. Re-asks after the rule changes reused every unchanged entry.

Why navigation moves only +9 and back navigation +4:
- 139 of the 211 asked sites are unanimously unknown. The target is a parameter or a route value whose destination
  lies elsewhere, and the model correctly declines to guess.
- Most of the remaining navigation misses are in types with no navigation call of their own: coordinators,
  modifiers and helpers that the truth attributes navigation to.
- Most back-navigation misses are dismiss / pop calls whose presenter no forward edge names.

The 296 nav@2 edges counted +25 navigation types, but the scoring credits an edge from the right type whatever its
target is. The extra gains were container or label targets, and those are now gone.

## Model role votes: Apex fills role gaps from a cache (2026-12-03, PG-094)

**Gap.** The rules leave most project types without a role: 22,049 of 43,219 in Discovery 7 (51%). On the three evaluation apps, 1,181 types are open (no role, not test, preview, vendored or macro-generated code).

**What runs.** `portage-graph votes` asks Apex (`reasoning_effort: none`: thinking off, 0 reasoning tokens in every call) three blind votes per type and caches them in `.portage/model-votes.json`. The build reads only that file and emits a role when all three votes agree on an unchanged excerpt. Cost on the three apps: 357 calls, about 1.1M input tokens, a few minutes.

**Roles against truth** (right / all; truth sets as in §4):

| App | Rules only | With votes |
|---|---|---|
| Countries (hand) | 32 / 44 | 34 / 44 |
| IceCubes (Apex-made, older prompt) | 22 / 28 | 23 / 28 |
| Kickstarter (Apex-made, older prompt) | 21 / 29 | 22 / 29 |

Precision on labelled truth types stays at 1.00 on Countries and IceCubes. On Kickstarter one more label disagrees with the truth: `AppEnvironment` is a DI container in the votes and a store in the older truth. Its code fits the ontology's definition of a DI container (an environment struct that hands out dependencies). No other score in `score.py` changed.

**Precision of the 230 added roles.** Two model judges (Opus, Sonnet) rated a seeded sample of 80 against the ontology's definitions.

| Prompt | Roles added | Both judges right | Main error |
|---|---|---|---|
| roles@1 | 256 | 63 / 80 (79%) | endpoint enums and GraphQL operations called API clients (8); tab descriptors called components (3) |
| roles@2 | 151 | (sample reused) | over-corrected: GraphQL operations, which are DTOs, became "no role" |
| **roles@3** | **230** | **73 / 80 (91%, CI 0.83–0.96)**, fresh sample, κ 0.57 | none systematic: 2 adapter structs called DTOs, an AppIntent called a service, a ButtonStyle called a component |

The 0.91 replaces the research value 0.9 in the `model.roles` calibration cell. The fix was general: the API-client definition in the ontology now says that endpoint descriptions and operations are not clients, and the prompt adds "judge what the type is, not what it builds". roles@3 was measured on items never judged before, so the tuning does not inflate the number.

**Reproducibility.**
- A second build with the same cache gives byte-identical `graph.ndjson` and `claims.ndjson` (IceCubes); only the revision and timings in the header differ.
- Without the cache file, the build is unchanged: on the 45-project corpus, 0 edges were lost and 0 gained against the previous round's graphs.
- An edited declaration makes its votes stale; they are ignored until `votes` asks again.

## Ontology-consistency round (2026-12-02, PG-084 … PG-093)

An audit of the graphs' consistency with their own ontology: every declared axiom, endpoint and `appliesTo` checked
against the 45 corpus graphs, plus the agent-facing views and engineer decisions. Baseline = the library at `55c0518`,
rebuilt the same way (`research/Discovery 6/archive/base-55c0518`); final = `0c0eeb4` (`archive/final-0c0eeb4`).
Discovery 7's 20 projects were rebuilt with both libraries as a second, never-tuned set.

| Finding (measured on the baseline) | Fix |
|---|---|
| A functional denial was undone by any later edge on the same pair: 1 corpus class kept two trusted superclasses (Bark), 40 more in Nextcloud | PG-084 (store), PG-087 (`@objc(RealmSwiftObject)` resolves to `RealmSwift.Object`: one agreed edge) |
| Application view: 111 duplicate edges (a lifted member edge and its type's own edge had different ids) | PG-085 |
| Domain, range, `appliesTo` and `irreflexive` were never checked on built graphs | PG-086 (shapes); found 152 enum-case edges outside their domain → PG-088 |
| `lang.overrides` meant "overrides" for 16% of its edges: 5,697 of 6,768 point at a protocol requirement | PG-089: `lang.implements-requirement` |
| No Objective-C project had an override edge (clang records them: SDWebImage 291, IRCCloud 889 sites) | PG-090: +1,601 overrides, +1,509 implementations |
| 30 of the corpus's 35 disputed edges: `NSObject` class and protocol shared one node, so `: NSObject <NSObject>` disputed the superclass (15 classes) | PG-092: the protocol is `NSObjectProtocol` |
| Contradicting engineer decisions were settled by file order; one mistyped decision aborted the build | PG-091 |
| `ontologyVersion` stayed 1.0.0 through 51 new concepts and 45 new relationships | PG-093: vocabulary digest in the header, pinned to the version (now 1.1.0) |

**No regression.** 45-project corpus: 0 categories lower (navigation 526, back navigation 234, delegate wiring 542, I/O
944, unchanged); Discovery 7: 0 lower; the three evaluation apps: identical score tables. Trusted-edge changes are the
intended ones: 5,697 overrides relabelled, +7,206 implementations, +1,601 overrides, +15 superclasses and +216
conformances no longer disputed, 209 references renamed to `NSObjectProtocol`. Checked and left alone (no data for a
change): context traversal never reached its 2,000-node cap (max 1,077); no node was shown through an untrusted edge
when a trusted one existed (0 of 22,401); conflicting attribute values among a finding's claims, 11 cases.
**Left:** 5 `@Test`-generated helpers in Home Assistant carry `swift.property` and `swift.method` on one node (a
macro-expansion identity merge, reported by the new `applies-to:` shape); Chanify's iOS / watchOS `CHLogic` (known limit).

## Discovery 7: 20 complex projects never touched (2026-12-02)

10 apps (Element X, Bitwarden, Nextcloud, Damus, Mlem, GoMap, xDrip4iOS, Kodi Remote, Monal, WooCommerce) and 10 SDKs
(Sentry, RxSwift, Apollo, Texture, Realm, Supabase, PINRemoteImage, CareKit, Eureka, AudioKit), selected by heldout-1's
criteria and frozen with their truth before any run; fresh clone, clean `.portage`, fresh `prepare`, library `d1fb27d`.
**135,957 / 136,985 items (99.25%)**, macro-average 0.9913 (Discovery 6: 99.66%, 0.9958); apps 99.30%, SDKs 99.08%.
Weak: back navigation 248 / 519 (47.8%), navigation 624 / 784 (79.6%), targets 335 / 415 (80.7%). Seven `prepare`
problems found (XcodeGen spec names, over-eager example `pod install`, `.xcodeproj` built instead of the CocoaPods
workspace, a scheme from outside the workspace, a dependency's package scheme, an incomplete deployment-target raise, no
`mint` bootstrap). Full report: `research/Discovery 7/REPORT.md`.

## Knowledge-graph design alignment, token budgets and recall round (2026-12-02)

The round checked the library against the design deck (`research/Portage-Knowledge-Graph-Notes.pdf`), with the AI token budget as the priority, and did the open items of the last round. Library at `d1fb27d`; baseline = the library at `0a59f05`, rebuilt the same way at the start of the round (`research/Discovery 6/archive/baseline-0a59f05`).

**Design deck vs library.** Already in place: typed property multigraph; six dimensions with per-classification confidence; platform graphs with a derived unified graph; independent analyzers reconciled with conflicts kept; namespaced, stable, position-free ids; secondary indexes; Zod contract with JSON Schemas; NDJSON snapshots; revisioned deltas; typed traversal; a token-budgeted context with an uncertainty section. Gaps found and closed: the budget was not hard (below), only the context had a budget, the context had one task, could not page and always said "behavior: unknown", there was no workspace overview, deltas were not small, revisions were not checked, there was no real-repository benchmark, and provenance was not in PROV-O terms. Out of scope by design: React Native / Expo packs (this library is the iOS pack); canonical concept nodes (approach B), since cross-platform `corresponds-to` already exists and no concept yet spans several artifacts.

**Token budget (PG-015 … PG-017, PG-074).** Measured with o200k_base, cl100k_base and the public Anthropic tokenizer:

| | Before | After |
|---|---|---|
| Real tokens of a "1,000-token" context | up to 1,310 (characters / 4 under-counts 899 of 957 strings, by up to 40%) | the estimate never under-counts (lowest ratio 1.065, median 1.27) |
| MCP answers with a token budget | context only (neighbors depth 2: median 30k, max 39k tokens; Claude Code refuses > 25k) | every tool (`budget`, default 4,000; `truncated`, `offset` paging) |
| Answers over budget, six apps, budgets 300–16,000 (whole JSON answer) | — | 0 of 912, by all three tokenizers |
| Nodes shown in a 1,000-token context | 8.0 | 9.8 (no implied or duplicate labels, uncertainty grouped) |

New: task contexts (`migrate`, `impact` incoming, `understand` both ways), several foci sharing one budget, paging by `offset`, the focus's static behaviour, syntax-only facts marked; `overview` (a budgeted map of the workspace); `match` path-pattern queries (PG-072). Reproduce: `npx tsx eval/budget.ts out.jsonl <graph.ndjson>…` then `python3 eval/tokens.py out.jsonl` (needs tiktoken).

**Runtime on real graphs (PG-019, `eval/bench.ts`).** Signal 95k nodes / 305k edges: 237 MB snapshot, 1.0 s load, 454 MB heap, typed two-hop query 2.5 µs median (p95 19 µs), context 0.07 ms. Home Assistant 80k / 250k: 464 MB, 2.4 µs, 0.22 ms. About 1.7× the deck's synthetic graph, because real nodes carry claims and evidence. **Deltas (PG-018):** adding one function to NetNewsWire gave a 24 MB delta touching 6,690 nodes and 28,418 edges (insertion-numbered claim ids, unsorted labels); now 1,989 bytes. Deltas apply only at their revision (PG-070).

**45-project corpus** (all 45 rebuilt; 0 build failures; same truth for both):

| Category | Baseline | Final |
|---|---|---|
| Back navigation → back edge | 209 / 328 | **234 / 328** |
| Delegate wiring → delegate edge | 484 / 552 | **542 / 552** |
| Navigation calls → edge | 518 / 583 | **526 / 583** |
| I/O → I/O edge | 943 / 948 | 944 / 948 |
| UIKit views | 713 / 715 | 712 / 715 |
| All items | 76,914 / 77,265 | **77,005 / 77,265** (macro-average 0.9943 → 0.9958) |

The one category that went down is right: Chanify's macOS `CHFormHeaderView` is declared `: UICollectionReusableView`, which `CHUI.h` `#define`s to `NSView` for the macOS target that compiles it (PG-033); the text-scan truth reads it as UIKit. Trusted edges +27,221 / −2,383: the losses are syntax-only edges replaced by index edges in the nine projects with new indexes, architecture-dependency edges to generated code (SwiftGen `L10n`, a generated icon catalog: no role by definition, PG-060), containers now resolved to the controller they wrap (PG-034), notification names joined on their value (PG-061), misowned macro members (PG-075) and wrong Info.plist roots (PG-079). None was lost for a wrong reason, so no fix was removed.

**Held-out set** (12 never-tuned projects; fresh `prepare` with this round's prepare, then the final library; truth frozen): 36,808 → **36,831 / 37,108** (macro-average 0.9898 → 0.9905; every project the same or higher). Back navigation 61 → 69 / 173, navigation 192 → 194 / 274, delegate wiring 127 → 140 / 144; nothing lower. The first held-out run found a crash (Habitica, def-use on an argument with no chain); fixed from the stack trace without reading the held-out source, and a classifier that throws now loses only its own claims (PG-080 / PG-081).

**Index coverage and build setup (PG-040 … PG-048).** Swift files indexed: ResearchKit 69 → 306 / 318, TCA 67 → 194 / 318, Alamofire 47 → 92 / 96, MessageKit 99 → 133 / 135, Kingfisher 110 → 139 / 149, Critical Maps 135 → 166 / 169 (test plans indexed with their tests; up to 8 more schemes into the same store). `prepare` runs `pod install`, `xcodegen` / `tuist generate` and template copies (Bark, Basic-Car-Maintenance from fresh downloads). Kickstarter's peak memory 3.71 → 2.32 GB (the peak was snapshot writing, now streamed in 1 MB chunks), Chanify 4.44 → 0.49 GB.

**Runtime traces (T14, PG-050).** A logging dylib injected on the simulator plus a generic XCUITest crawler (`research/runtime-traces`) traced 7 corpus apps. Of 39 observed transitions the graph explains 24 (0.62), the same before and after this round; misses are split-view columns collapsed into pushes on iPhone (static: hosted columns, not navigation calls), SwiftUI pushes from list rows, and Go Cycling's context-menu presents. The `ios.runtime.trace` classifier is designed (README) but not built.

**Precision audit of what the round added** (`eval/audit.py sample-gained`; 355 trusted items the baseline lacks, 10 per new type, seed 20261202; two judges of different families, blind to confidence and classifiers, each item with its type's ontology definition): raw agreement 0.97, **Cohen's kappa 0.87**, 9 disagreements adjudicated by definition, none to a human. Every new navigation, back-navigation, delegate, notification, KVO, swizzling, selector-call and concurrency type (async, awaits, main actor, nonisolated, tasks, unchecked Sendable) scored 10/10 or all-of-pool right. Overall 315 / 355 right (0.89, unweighted over strata). The wrong ones were fixed and rebuilt: misowned `@Reducer` macro members (Sendable 2/10, PG-075), Swift labels on Objective-C classes (objc-exposed 1/5, PG-076), C-helper and `if let` swizzle sites (dynamic-reference 8/10, PG-077), watchOS / iOS same-named classes (PG-078), test bundles, other modules' scene delegates and tvOS storyboards as Info.plist roots (6/10 and 7/10, PG-079), presenters as services (3/9, PG-082), nested types as unreachable (3/8, PG-083). Left: a loading HUD presented over full screen is labelled a screen (1 item), and web-socket value types named in tests count as network use (3 items, `URLSessionWebSocketTask.Message` is recorded as the outer API type).

**Not done, and why.** Streaming the index per file (no longer the memory peak; it changes the cross-file USR joins); inline-content presentations (need a new anonymous-screen node kind, ARCHITECTURE §12); switch-dispatch wrapper cases as screens (changes labels corpus-wide); the `ios.runtime.trace` classifier (designed); a learned label model (still too little judged data); calibration of more cells (this audit stratified by new type, 10 per cell, under the 50-item threshold).

## Precision audit, held-out set and calibration (2026-12-01)

**Precision audit (PG-004).** `eval/audit.py` sampled 211 trusted items from the 45-project corpus run (seed 20261201, library at 8bb21d5) in 11 strata. Two model judges of different families (Opus, Sonnet), each blind to the other and to the graph's confidence and classifiers, judged every item from the source with one brief that quotes the ontology's definitions. Raw agreement 0.96, **Cohen's kappa 0.79**. All 8 disagreements were TCA `@ObservableState` types: the brief paraphrased `ios.observation.observable` as "@Observable" while the ontology's definition includes `@ObservableState`; adjudicated right against the definition (the macro synthesises `Observation.Observable`, tca ObservableStateMacro.swift:616) and the brief now quotes the definition. No item was unsure, so none went to a human.

| Stratum (pool) | n | Right | Precision, 95% Wilson | Stated confidence (mean) |
|---|---|---|---|---|
| Navigation, SwiftUI (623) | 25 | 24 | 0.96 [0.80, 0.99] | 0.90 |
| Navigation, UIKit (470) | 25 | 15 | **0.60 [0.41, 0.77]** | 0.89 |
| Navigation, Objective-C (252) | 20 | 20 | 1.00 [0.84, 1.00] | 0.80 |
| Objective-C L1 edges from the index (53,400) | 40 | 40 | 1.00 [0.91, 1.00] | 0.99 |
| Screens, `app.screen` (1,073) | 60 | 55 | 0.92 [0.82, 0.96] | 0.80 |
| Construct "extras" the text-scan truth lacks (226) | 41 | 40 | 0.98 [0.87, 1.00] | 0.99 |
| **All** | 211 | 194 | **0.92 [0.87, 0.95]** | 0.90 |

- The 226 construct extras are almost all **truth gaps, not library errors**: 40 of 41 sampled are right (TCA `@ObservableState` types, AppIntent refinements, Error types, UIKit subclasses through project bases). The one wrong is a macOS-only Objective-C header in Chanify whose base class is a platform macro (`NSViewController` on macOS) that resolves through the iOS definition: not fixed, listed under known limits.
- Objective-C parity: its navigation edges and index L1 edges are the most precise strata measured (the first Objective-C edge precision figure).
- Every wrong navigation and screen item was traced; all but one are fixed (commits 9985959, 183e005, 8c2a1d1 and its follow-up):
  - UIKit (9 of 10 wrong): Home Assistant's render tests call a harness, `SwiftUIScreenDriver.show(View())`, read as UIKit's `show(_:sender:)`; one was `ErrorHandler.present(self)`. UIKit's show now needs `sender:`, and a static helper is navigation only when its own body navigates.
  - SwiftUI (1): two file-private `ChildView` types in TCA's examples; private types are now visible only in their own file.
  - Screens (5): 3 were views hosted by test code (now excluded), 1 a toolbar button inside a sheet's inline content (a part, now excluded from presentation targets), 1 a dispatcher view switching over the presented case (`AC_Helper/Sheet`): judged wrong (a generic wrapper around the presented screens) and not changed, because whether a switch-dispatch wrapper or each case is the screen is a definition question this round left open.
- **Calibration (T8, `eval/calibrate.py`).** Expected calibration error over all judged items 0.077, Brier 0.088. By cell: UIKit push (n = 17) stated 0.80 vs observed 0.47 (the harness case, fixed); `unify.labels|app.screen` (n = 60) stated 0.80 vs observed 0.92, the only cell with n >= 50, so it is fitted (isotonic, PAV) and enters the calibration table as accuracy 0.917. On the 5 eval apps the cell changes no finding's status, only its confidence. Every other cell has n < 50 and is reported, not fitted.

**Held-out set (PG-009).** 12 projects never inspected by the people tuning the library (`research/heldout-1/`: 8 apps, 4 SDKs; 3 Objective-C-only or mixed; SwiftUI and UIKit; selection criteria, corpus list and truth frozen with sha256 before the first build, `FROZEN.txt`). Baseline at e86eb42: macro-average over 61 categories **0.9751 [0.9624, 0.9826]** (BCa over projects), semantic rows 0.7298 [0.6622, 0.7732]; weakest rows back navigation 0.353 and navigation 0.708. Scored at this round's intermediate commit 9eebd1a, one category moved: Core Data managed-object 11/13 → 7/13 on one project. It was located by bisecting commits on aggregate scores only (no held-out graph read) to PG-006's functional superclass check, whose cause was then reproduced in general terms and fixed (two resolutions of one superclass name are not rivals); the held-out set itself was not read to find it.

**Final scores of this round (library at 2f83165).**

| Measurement | Before this round | After | Note |
|---|---|---|---|
| Held-out macro-average, 61 categories | 0.9751 [0.9624, 0.9826] | 0.9749 [0.9622, 0.9825] | identical within the interval |
| Held-out items found | 36,810 / 37,108 | 36,808 / 37,108 | −2: navigation 194 → 192 / 274 |
| Corpus navigation (types with navigation calls → an edge) | 520 / 583 | 518 / 583 | see below |
| Corpus back navigation, delegate wiring, I/O | 209 / 328, 484 / 552, 943 / 948 | unchanged | |
| Corpus trusted edges | — | 39,766 gained, 2,106 lost | gained: 36,194 `lang.exports` (member-level API), split overloads; lost: edges moved to split overload nodes (PG-011), 24 wrong macro superclasses (Chanify), wrong navigation targets |

The navigation recall loss is the precision fixes showing through a recall-only metric (PG-004). Home Assistant's
TagApprovalSheet, AssistPipelinePicker, IconPicker and ImprovDiscoverView present sheets whose content is written
inline; the only project view inside is a toolbar `CloseButton`, which was their navigation target before. The graph
now has no edge for them (there is no separate screen to point at), and the corpus metric, which accepts any target,
counts that as a miss. Octopod's tooltip segues, found before only through a wrong self-presentation, are now real
segue edges to their storyboard scenes. The two held-out navigation items are most likely the same mechanism; the
held-out graphs were not read to confirm it.


## Intervals and macro-averages (2026-11-30, PG-005)

Every sampled figure in this file is a proportion from a small sample, so each one is given here with its n and a 95% Wilson interval (`eval/stats.py`; Brown, Cai & DasGupta 2001). `eval/score.py` now prints the same intervals on every precision and recall row, and leads each table with the macro-average (every concept or role counts once). Read a difference between two runs as real only when it is larger than these widths: most ablation decisions in §00 are inside them.

**Corpus (Discovery 6, 45 projects)**, rebuilt from the existing indexes at commit aba1b00 (scores identical to the 224a114 baseline built the same way; 0 regressions, 0 trusted edges lost or gained). The macro-average counts every category once; its interval is a BCa bootstrap over projects (items of one project are not independent). Per-category intervals are item-level Wilson intervals, which ignore that clustering and are therefore too narrow.

| Figure | Value | 95% interval |
|---|---|---|
| **Macro-average over 59 categories** | **98.85%** | 98.69–99.01% (BCa) |
| **Macro-average, semantic rows** (navigation, back navigation, delegate wiring, I/O) | **85.0%** | 83.0–87.5% (BCa) |
| Micro-average over items (the former headline; dominated by string keys, Swift files and assets) | 76,696 / 77,045 = 99.55% | — |
| Back navigation: types with back navigation → back edge | 209 / 328 = 63.7% | 58.4–68.7% |
| Delegate wiring: types wiring a delegate → delegate edge | 484 / 552 = 87.7% | 84.7–90.2% |
| Navigation: types with navigation calls → an edge | 520 / 583 = 89.2% | 86.4–91.5% |
| Targets | 426 / 437 = 97.5% | 95.5–98.6% |

These are recall figures only: the corpus truth has no precision side for navigation, and navigation counts a type as found when it has any navigation edge, whatever the target (PG-004, not fixed yet). Reproduce: `python3 -I "research/Discovery 6/scripts/aggregate.py" <results-dir>`.

**Sampled figures** (all labels model- or assistant-made, one labeller per set; no inter-annotator agreement measured yet):

| Measurement | n | Right | 95% Wilson |
|---|---|---|---|
| Roles, held-out (Signal + Pocket Casts), right / labelled | 52 | 43 (83%) | 70–91% |
| Roles, Wikipedia, right / labelled | 39 | 37 (95%) | 83–99% |
| Semantic edges, seed 11 (tuned on) | 50 | 49 (98%) | 90–100% |
| Semantic edges, seed 23 (fresh when judged, since tuned on) | 30 | 28 (93%) | 79–98% |
| Semantic edges, seed 47, tuning apps | 39 | 35 (90%) | 76–96% |
| Semantic edges, seed 47, Wikipedia | 30 | 29 (97%) | 83–99% |
| Semantic edges, seed 47, Signal | 15 | 15 (100%) | 80–100% |
| Semantic edges, seed 47, Pocket Casts | 15 | 15 (100%) | 80–100% |
| Screen-also-component labels (D1, judged against the source, 5 apps) | 15 | 13 (87%) | 62–96% |
| Nodes whose screen / navigator / component labels changed with body roots and hosted-screen fixes (a6e775f..e0a5956), 5 apps, judged against the source | 12 | 11 (92%) | 65–99% |
| Same, the 45-project corpus (every changed node) | 32 | 28 (88%) | 72–95% |
| Truth-maintenance patterns from simulated engineer decisions (icecubes, kickstarter), real dependencies | 48 | 48 (100%) | 93–100% |

Of the 5 wrong body-root / hosted nodes, 2 are screens now missed because only test code hosted them in a way the
classifier resolves (Home Assistant's AssistView, built by a static factory, and ImprovDiscoverView, held in a property
before it is shown); 3 come from inputs that were wrong before: two sheets owning their stack whose presentation is not
detected (presented from UIKit through a project hosting subclass, or with `.sheet(item:content: T.init)`), so they read
as navigators, and a toast whose wrapper was already a screen.

Per group, the seed samples have n = 3–10 and intervals 40–60 points wide (`python3 -I eval/stats.py judgments eval/edge-judgments-*.json`).

## 0. Held-out apps: Signal and Pocket Casts (2026-11-24)

**Not clean held-out apps:** Signal (discovery-3 corpus) and Wikipedia (discovery rounds) appear in the earlier research that shaped the methods; Pocket Casts was a research held-out app. The first-pass rows predate any fix made from Signal or Pocket Casts in this library. **Reset:** the first runs reused existing checkouts; all three were repeated from fresh clones at the same commits with empty build folders, and every construct and role number was identical. Indexes come from `prepare` (build-for-testing), text and index truth were regenerated, and role labels (40 types per app) were made blind from source by one model each. Two apps is a small sample. Firefox was dropped (needs its bootstrap). Pocket Casts needed `make external_contributor`, `RBENV_VERSION`, and two scheme-picker fixes.

**First pass = the code before any fix made from these apps.** "Now" includes fixes derived from Signal, so Signal's "now" row is no longer held out.

| App | Pass | Truth | Right | Wrong | Missed | Precision | Recall |
|---|---|---|---|---|---|---|---|
| Signal | first | text | 3,165 | 1 | 94 | 0.9997 | 0.971 |
| Signal | first | index | 2,784 | 1 | 4 | 0.9996 | 0.999 |
| Signal | now (tuned on it) | text | 3,197 | 1 | 62 | 0.9997 | 0.981 |
| Pocket Casts | first | text | 3,292 | 3 | 15 | 0.999 | 0.996 |
| Pocket Casts | first | index | 1,896 | 7 | 7 | 0.996 | 0.996 |
| Pocket Casts | now | text | 3,297 | 3 | 10 | 0.999 | 0.997 |

58 of Signal's text misses are conformers of `SDSRecordDelegate`, which Signal declares itself in Objective-C; the text scan treats it as external. Without them Signal's first pass misses 36 (recall 0.989). They are left in the table.

| Roles (blind labels) | Right / labelled | Right / all | "none" types left silent |
|---|---|---|---|
| Signal | 19 / 25 | 19 / 30 | 6 / 10 |
| Pocket Casts | 24 / 27 | 24 / 30 | 10 / 10 |
| **Both** | **43 / 52 (83%)** | **43 / 60 (72%)** | 16 / 20 |

On the tuned apps the same figures are 93 / 95 (98%) and 93 / 115 (81%): the roles are overfitted.

**Semantic edges, seed 47** (3 per group per app; Signal's sample is from the "now" graph):

| Apps | Right | Notes |
|---|---|---|
| Countries, IceCubes, Kickstarter | 35 / 39 | 3 of the 4 wrong are `ios.uikit.root` edges; right under the ontology's wording (38 / 39), wrong under "the source is the container" |
| Signal | 15 / 15 | 2 rest on `#Preview` code |
| Pocket Casts | 15 / 15 | 5 borderline: 3 name the TV module for a type shared by several targets, 1 preview-only, 1 arguably a dialog |

The judges had different briefs (Pocket Casts used the ontology's definitions, the others my paraphrase).

### Third app: Wikipedia (2026-11-24, code frozen at 7aac9f1 before its graph was built)

Wikipedia was used in earlier research rounds, so it is untouched by this library's tuning but not fully held out. Setup: `scripts/setup_bundle_id ci`. `prepare` fell back to a plain build (it used Debug; the scheme tests with a "Test" configuration), so 1,322 of 1,594 Swift files are indexed.

| What | Result |
|---|---|
| Constructs, text truth | 3,190 right, 4 wrong, 8 missed (P 0.999, R 0.998); 1 of the wrong is the xcconfig generated for the build |
| Constructs, index truth | 1,485 right, 3 wrong, 5 missed |
| Roles (57 of 60 types two blind labellers agreed on; 17 borderline) | 37 / 39 labelled right, 37 / 44 overall, 12 / 13 silent on "none"; labeller A 38 / 40 and 38 / 46, B 38 / 41 and 38 / 46 |
| Semantic edges (one judge, ontology wording) | 29 / 30; 3 of the right ones borderline |
| Random claimed screens (one judge) | 25 / 30; 2 of the right ones borderline |
| Navigation call sites with an edge (regex count) | 175 / 249; includes toasts, tooltips and stack resets that are not navigation |

Signal (25 / 26, 25 / 30) and Pocket Casts (28 / 28, 28 / 30) after the role fixes are tuned numbers: the fixes were written from their errors. Not fixed after seeing Wikipedia: pills, snapshot-only and embedded controllers labelled screens; a flow edge that ignores which switch case is taken; `UIHostingController` accepted as a system screen (introduced with the system-screen rule).

### After the fixes made from Wikipedia (tuned on it from here)

- False screens: embedded controllers (arrays, storyboard, `addChild` in extensions), overlay windows, makers that return a non-UI value. Of the 5 judged-wrong Wikipedia screens 3 are gone; `ShareAFactViewController` and `WMFReferencePanelViewController` remain at 0.5. All 25 judged-right ones stay. Signal's `ScreenLockViewController` (a lock screen in a raised window) also lost its label, which is arguable.
- `UIHostingController` is no longer a system screen: 12 bogus navigation edges removed; the hosted SwiftUI view behind them is still not linked.
- `SDSRecordType` and two similar enums get Codable (Signal text misses 62 -> 59). The index truth, blind to them, counts them as 3 false positives.
- Files shared by targets take the iOS app's module: Pocket Casts ids under the TV module 475 -> 286, all TV-only files.
- `prepare` retries in the scheme's test configuration: Wikipedia 1,322 -> 1,422 of 1,594 files indexed.

### Containment facets and counter-evidence (tuned apps only)

Added `ios.arch.shown.*` (7 facets), `ios.arch.shared-state`, and the classifiers `ios.arch.containment`, `ios.arch.counter-evidence` (same evidence group as the screen rules) and `ios.shape.counter-evidence`. On the six apps construct scores and right / labelled, right / all are unchanged; "none" types left silent: Signal 9 -> 10 of 10, Wikipedia 12 -> 13 of 13. Screens lost: Signal 4, Pocket Casts 2 (pager pages, a context menu, an embedded editor, the mini player; read in the source or by name, not judged blind). Escalations: Signal 78 (73 of them protobuf builders), 0 elsewhere.

Screens resting on no facet: IceCubes 1 / 63, Kickstarter 34 / 83, Signal 87 / 342, Pocket Casts 57 / 223, Wikipedia 52 / 157.

### Value flow and hosted-view facets (tuned apps only)

The extractor records returns, assignments and array appends (`flows`); `valueflow.ts` follows them to a construction, cast or concrete type. 42 new UIKit edges on the six apps, none lost; role and construct scores unchanged. The author checked 12 of 44 from the first version: 11 right, 1 wrong (two variables of one name; fixed, with a fixture test), which also removed a second edge. Screens with no facet: 231 -> 173 of 868 -> 870 (Wikipedia 52 -> 25, Signal 87 -> 73, Pocket Casts 57 -> 41, Kickstarter 34 -> 33, IceCubes 1). Navigation sites with an edge: Wikipedia 175 -> 180 / 249, Kickstarter 142 -> 143 / 160, Signal 301 / 510 (first measured here). A SourceKit check typed 30 of Wikipedia's unresolved sites as not navigation, so the 249 overcounts.

**Correction to the scorer.** `score.py` used to excuse a miss as a "truth gap" when the index showed nothing. That hid real misses (Signal's `extension SDSRecordType: Codable {}`). Index silence no longer settles anything; only a positive compiler relation clears a false positive, and the graph uses the same index, so that is not fully independent. The tuned apps' numbers do not change.

## 00. Proof pass (2026-11-24): ablation of every classifier change of the last rounds

Each change was switched off and all six apps rebuilt (`eval/sourcekit/`, scratch scripts kept for reference; they use absolute paths). Truths: SourceKit's static types at navigation calls (no rule was written against them), text-scan constructs, role labels, the judged Wikipedia screens, and the build's own file lists for modules. Kept only if at least two apps get worse without it and none better, or an exact check confirms every changed item.

- **Kept:** DI precision, generic hosting bases, inherited imports, local-type deny, third-party delegates, value flow, if-let bindings, Apple system screens and their table entries. By exact check: supertypes the index names in the clause (1,500 of 1,505 extra edges are literally in the source, 5 unchecked) and the module of shared files (189 ids corrected, 0 broken). `UIHostingController` stays excluded as part of the system-screen rule.
- **Reverted, no effect:** delegate methods, extension mapping, external module update, arrays of held controllers, test-file roots.
- **Reverted, no measured benefit:** containment facets, counter-evidence, page rules, hosted facets, presenting helpers, coordinator rules, maker return guard, static factories, extra delegate prefixes, uppercase mock names.
- **Reverted, one app only:** nested DI groups (Countries), route arrays and shared state (Pocket Casts), `UseCase` enums and builders (Signal), test doubles by shape, SDK-subclass services, overlay windows, initial scenes, addChild from any source (Wikipedia). Candidates for plugins.
- **Reverted, mixed:** the built-by-UI screen fallback, and the hosted-view mark that depended on it.

Earlier sections describe numbers from before this pass. SourceKit also found 27 wrong navigation targets, most from a variable-shadowing bug older than these changes; not fixed here.

## Read this first: how independent the numbers are

- **Truth is independent of this code.** The text-scan truth, the compiler-index truth and the role labels were made by separate tools or people (`truth/PROVENANCE.md`).
- **The apps are not held out.** IceCubes and Kickstarter were tuning apps in the research rounds. This library's rules were written while reading their misses, and Countries' too. Treat every number below as **development data**. A clean number needs apps cloned after a code freeze, with truth written before building.
- **Role samples are small.** About 30 Apex labels per app (model-made), plus 8 hand labels for IceCubes and Kickstarter and 47 for Countries (assistant-made, round 1, vocabulary mapped). One type moves a percentage by 3–4 points.
- **Two edge samples** were judged by reading source (assistant-made). Seed 11 was read and its errors fixed. Seed 23 was drawn after those fixes and judged once; its three errors were then fixed too, so it is now also tuned-on.

## 1. Constructs (L1 / L2 labels) vs mechanical truth

Two concepts are split into a broad and a narrow reading, so both exist and each truth maps to the matching one:
- **Delegates:** `ios.external.delegate` (any SDK delegate, the truth's broad list) with two children: `ios.framework.delegate` (any Apple SDK; its own child `ios.uikit.delegate` is UIKit / Foundation, the truth's strict list) and `ios.thirdparty.delegate` (a non-Apple SDK such as Stripe or Braze).
- **SwiftUI views:** `ios.swiftui.view` (any `View` conformer, UIKit wrappers included) and its child `ios.swiftui.native-view` (written in SwiftUI, not a `UIViewRepresentable` / `UIViewControllerRepresentable`, the truth's `ui.swiftui`).

| App | Truth | Labelled | Right | Missed | Concepts at F1 ≥ 0.97 | Precision | Recall |
|---|---|---|---|---|---|---|---|
| Countries | text scan | 67 | 67 | 0 | 16 / 16 | 1.000 | 1.000 |
| IceCubes | text scan | 642 | 642 | 0 | 26 / 26 | 1.000 | 1.000 |
| IceCubes | compiler index | 360 | 360 | 0 | 15 / 15 | 1.000 | 1.000 |
| Kickstarter | text scan | 1,771 | 1,771 | 0 | 39 / 39 | 1.000 | 1.000 |
| Kickstarter | compiler index | 1,294 | 1,294 | 0 | 25 / 25 | 1.000 | 1.000 |

The splits removed 20 false positives: 9 delegates and 11 UIKit wrappers counted as SwiftUI views. The wrappers are still recognised as wrappers (7 / 7 and 4 / 4).

**Truth gaps.** Where the text scan disagrees with the graph, `score.py` asks a deeper truth: the compiler-index truth for the concepts it covers, else a hand-verified entry with a source citation (`eval/truth/<app>.adjudicated.json`). If that truth positively confirms the graph's label, the false positive is reported as a truth gap and not scored (a miss is never excused, see §0); the text truth itself is unchanged, so it stays independent of the classifiers. Kickstarter has 6 (below); Countries and IceCubes have none. Every item was read:

- **Macro-generated types (formerly 13 + 1 misses vs index truth)** are now resolved by the macro expansion table (§1a): the hidden `__Key_*` structs that `@Entry` generates are nodes, labelled `ios.swiftui.environment-key` through their generated `EnvironmentKey` conformance.
- **Kickstarter `swift.codable` (4 truth gaps, compiler index).** Apollo-generated GraphQL types: the compiler index records their `Decodable` conformance (through Apollo's protocols), which the text scan cannot see.
- **Kickstarter `ios.observation.observable` (1 truth gap, hand-verified; the index truth does not cover the concept).** `MockVideoFeedVideoPlayer` subclasses an `@Observable` class, so it is observable. The text scan only counts the annotated class.
- **Kickstarter `FlowLayout` (1 truth gap, compiler index).** A `Layout` conformer, which the index truth counts as style and the text truth doesn't (the scorer maps truth's style to `ios.swiftui.style` + `ios.swiftui.layout`).
- **Kickstarter broad delegates (formerly 1 miss, now 53 / 53).** `PostCampaignCheckoutViewController` conforms to Stripe's `STPApplePayContextDelegate`, which `ios.framework.delegate` deliberately excludes. `ios.thirdparty.delegate` now covers it: an external `*Delegate` protocol (no project source declares it, the framework table does not know it as Apple's, its module is not an Apple SDK when the index names it) on a type whose files import a non-Apple, non-project module. A second classifier in another evidence group, `ios.rule.delegate-methods`, confirms it when the type has a method taking the delegating object (`applePayContext(_: STPApplePayContext, …)`). Both Kickstarter hits are `agreed`: this one and `AppDelegate: BrazeDelegate`. There are no false positives on the three apps; a fixture test covers a project-defined delegate protocol and an unknown delegate with only Apple imports, and neither is claimed.

**Syntax-only builds** give the same scores on Countries and IceCubes. On Kickstarter they miss 3 `ObservableObject` view models whose conformance comes through types syntax cannot resolve; everything else, the third-party delegates included, matches the index build.

## 1a. Macro expansion: index first, table as fallback

Macro expansions come from two classifiers.

**`swift.index.macros` (compiler group)** discovers every expansion the compiler recorded, for any macro. It recognises definitions whose demangled name says which macro produced them, and implicit members reported on a type's macro attribute line.

**`swift.macro.expansion` (the table in `src/ios/macros.ts`)** predicts what each known macro generates. It is the only source for syntax-only builds and unindexed files; inside indexed files each prediction is confirmed or denied by the compiler.

The table covers:

| Group | Macros |
|---|---|
| Apple | `@Observable`, `@Model`, `@ModelActor`, `@Entry`, `@State` (a macro in the current SDK), `@Generable`, `@Animatable`, `@DebugDescription`, `@TaskLocal`, `#Preview`, `#Playground`, `@Test`, `@Suite` |
| Point-Free | `@Reducer`, `@ObservableState`, `@CasePathable`, `@DependencyClient`, `@DependencyEndpoint`, `@Presents`, `@ViewAction`, `@Perceptible` |
| Third-party | `@Mockable`, `@Spyable`, `@MemberwiseInit` |
| Markers (no expansion of their own) | `@ObservationIgnored`, `@Attribute`, `@Relationship`, `@Transient`, `@Guide`, ... |

Results (index build):

| Macro | Countries | IceCubes | Kickstarter |
|---|---|---|---|
| `@Observable` | — | 463 confirmed | 52 confirmed |
| `@Model` | 38 confirmed | 59 confirmed | — |
| `@ModelActor` | 2 confirmed | — | — |
| `@Entry` | 2 confirmed | 26 confirmed | 2 confirmed |
| `@State` | 5 confirmed | 206 confirmed, 3 denied | 23 confirmed |
| `@Generable` | — | 4 confirmed | — |
| `#Preview` | 3 confirmed | 10 confirmed | 17 confirmed |
| `@Suite` | 36 confirmed | 6 (tests not indexed) | 2 confirmed |
| `@Test` | 240 confirmed | 87 (tests not indexed) | 36 confirmed |
| Expansions the index found beyond the table | 0 | 0 | 0 |

- **Coverage.** The table now predicts every expansion the compiler recorded in these apps, so syntax-only builds get the same generated declarations (as `single` claims).
- **`@State` rule.** Its expansion was measured, not assumed: the compiler adds a peer `_initialStoredValue_` exactly for `private` / `fileprivate` `@State` properties with an initial value (explicit, or the implicit `nil` of an optional).
- **The 3 IceCubes denials.** The rule is right for 234 of the 237 indexed cases. The 3 exceptions are the properties of `MediaPickerPanelView`, where the compiler chose the property-wrapper form instead: backing `__isPhotosPickerPresented` and a memberwise initializer, no peer. With an index the compiler's verdict wins, so those 3 are denied; without one the table over-predicts them.
- **Earlier additions.** `@State`, `@ModelActor`, `@Generable`, `@Model`'s `_SwiftDataNoType` and `@Test`'s third helper were added after the index discovered them.

`@Test` predictions are matched by position (inside the test function's own lines). The compiler's mangled names compress words the enclosing type already used: `storeCountries` in `CountriesDBRepositoryTests` is written `05storeC0`. Each build runs Xcode's demangler once, batched, over the index's mangled definition names; index discovery uses the demangled names to identify the macro.

Two corrections were found while doing this:
- Swift Testing in this toolchain generates static `testContentRecord` / `generator` members, not a container struct. The table follows the observed expansion.
- Subscripts are indexed as properties. The parser's kind is kept, so no node carries two declaration kinds (0 in all three apps).


## 2. Reference graph (L1 edges)

**Syntax-only build vs the compiler index.** Type-level dependency edges (references, constructions, calls, property types, inheritance, conformance, overrides), project types in indexed files:

| App | Truth edges | Precision | Recall | F1 |
|---|---|---|---|---|
| Countries | 439 | 0.986 | 0.795 | 0.880 |
| IceCubes | 2,475 | 0.973 | 0.808 | 0.883 |
| Kickstarter | 17,784 | 0.931 | 0.787 | 0.853 |

For comparison, the research's syntax fallback measured F1 0.73–0.89 on small apps (discovery 2) and **recall 0.51 on Kickstarter** (discovery 3). The scope-aware extractor (`docs/ARCHITECTURE.md` §6.1) is the difference.

**With the index**, L1 edges come from the compiler, and syntax becomes the second, independent source:

| App | Edges agreed by both sources | Syntax edges denied by the index | Nodes / edges / claims |
|---|---|---|---|
| Countries | 962 | 28 | 877 / 2,705 / 5,997 |
| IceCubes | 5,551 | 204 | 7,015 / 19,031 / 46,767 |
| Kickstarter | 42,174 | 4,915 | 43,516 / 128,433 / 302,578 |

## 3. Semantic relationships (navigation, composition, hosting, state)

There is no mechanical truth for these. Edges were sampled with `eval/sample_edges.py` (seeded, stratified by group) and judged by reading the source at each evidence line (`edge-judgments-*.json`).

| Group | Seed 11 (before its fixes) | Seed 23 (fresh, judged once) |
|---|---|---|
| Navigation (SwiftUI + UIKit + segues) | 10 / 10 | 5 / 6 |
| Navigation through calls (`ios.arch.flow`) | 10 / 10 | 6 / 6 |
| Renders (body children, subviews, cells, hosting, representables) | 10 / 10 | 5 / 6 |
| Hosts (tabs, stack roots, scene roots, UIKit roots) | 10 / 10 | 6 / 6 |
| State and injection | 9 / 10 | 6 / 6 |
| **Total** | **49 / 50** | **28 / 30** |

The four errors and their fixes:

| Error | Fix |
|---|---|
| Singleton held in `@State` read as ownership | now observation |
| Project NavigationController subclass taken as the presented screen | now unwrapped to its root |
| Builder used only as sheet content counted as a body child | now excluded |
| Route switch inside `Group` under-confident | now recognised |

**Navigation recall at the site level.** Every push / present / navigation call in non-test code was checked for an edge:

| App | Sites with an edge | What the misses are |
|---|---|---|
| IceCubes (SwiftUI) | 36 / 38 | content behind `#available` in builder properties |
| Kickstarter (UIKit) | 142 / 160 | 9 present a value from a ReactiveSwift signal closure (`$0`, `viewController`, `alert`): no static type, even for the index; 6 sit inside helpers that present their own parameter (the target is at the callers); 2 are the app's own `present(project:)` methods, not UIKit calls; 1 is a screen presenting another instance of itself (self-loops are not drawn) |

In Kickstarter, alerts became `present-dialog` edges, not navigation.

**Ported from the earlier implementation (round 4).** Kickstarter went from 124 to 142 of 160 sites (counted from all claims, so repeated sites are not hidden by the 3-evidence cap on materialised edges):
- **Apple system screens (11 edges, all correct):** a presented `MFMailComposeViewController`, `UIActivityViewController`, `PKPaymentAuthorizationViewController` or `SFSafariViewController` (construction, cast, annotation, static factory or typed parameter) is an `ios.uikit.present` / `push` edge to the external node, marked `sdk: apple`. External nodes never become `app.screen`.
- **Maker functions that call a static factory (6):** `func commentsViewController(...) -> UIViewController { CommentsViewController.configuredWith(...) }`.
- **`if let` / `guard let … as? T` bindings (1):** the extractor now records optional-binding conditions; `if let x {` shorthand keeps the earlier binding of `x`.
- **Helpers that present their own parameter:** found to a fixpoint and matched by name and labels; their callers get the edge at 0.85. No hits on these three apps (their helpers rebind the parameter or receive signal values); covered by a fixture test.

## 4. Roles (L3 / L4) vs labels

"right / labelled" is precision on types the library gave a role; "right / all" counts silence as wrong.

| App | Truth | Right / labelled | Right / all | Types with no role left silent |
|---|---|---|---|---|
| Countries | hand (assistant-made, round 1, mapped) | **35 / 35** | 35 / 44 | 3 / 3 |
| IceCubes | Apex (model-made) | **22 / 22** | 22 / 28 | 2 / 2 |
| IceCubes | hand (assistant-made) | 5 / 5 | 5 / 6 | 2 / 2 |
| Kickstarter | Apex (model-made) | **24 / 25** | 24 / 29 | 1 / 1 |
| Kickstarter | hand (assistant-made) | 7 / 8 | 7 / 8 | — |

Syntax-only builds score the same. This matches the research finding that better edges did not improve roles.

**Progress during this round** (right / all): Countries 31 → 35 (the last two: `DIContainer.WebRepositories` / `.DBRepositories`, dependency groups declared in an extension of the container), IceCubes 19 → 22, Kickstarter 17 → 24. Precision on labelled types reached 1.00, 1.00 and 0.96.

**Remaining misses, read one by one:**

- **Data models (≈ 12 across apps).** Apex labels small state enums and UI-state structs as data models (`Project.State`, `Theme.FontState`). The hand-label definition (v2) excludes them, and so does this ontology's definition. Countries' round-1 labels also count namespace enums (`DBModel`) and `CodingKeys`. These are definition conflicts between truths, not detection errors.
- **Countries `AppState` and friends.** App-wide state *values* held in a `Store<AppState>` subject. The ontology has no "state value" role yet (proposed).
- **Kickstarter `PledgeAmountSummaryViewController`.** Embedded with `addChild`, so it is a component by this ontology's definition; Apex calls it a screen.
- **Kickstarter `PaymentMethodsUseCase`.** Apex says view model, the hand label says use case; the graph says view model (Inputs / Outputs pattern).
- **IceCubes `DismissToolbarItem`** (a ToolbarContent) and **a representable's `Coordinator`.** Not modelled as components.

**Role counts per app** (index build):

| App | Screens | Components | VMs | Stores | Coordinators | Services | DI containers |
|---|---|---|---|---|---|---|---|
| Countries | 3 | 6 | 0 | 0 | 0 | 5 | 5 |
| IceCubes | 63 | 132 | 22 | 12 | 1 | 31 | 5 |
| Kickstarter | 81 | 223 | 173 | 0 | 2 | 48 | 5 |

## 5. Ontology coverage (measured, `eval/emission.json`)

- 232 concepts: 162 emitted directly on these three apps, 20 through refinements, 1 proposed.
- The rest are defined but their constructs don't occur in these apps: TCA, Realm, GRDB, Texture, Objective-C classes, App Clips, split / page containers.
- 74 relationship types: 52 emitted directly, 11 through refinements. Not seen here: TCA scope / store / dependency, storyboard segues (Kickstarter's storyboards contain none), `showDetail`, `@EnvironmentObject`.

## 6. Speed and memory

| App | Index build | Syntax-only build | Peak RSS (index) |
|---|---|---|---|
| Countries | 1.0 s (warm) | 0.4 s | 0.2 GB |
| IceCubes | 3.0 s | 1.0 s | 0.6 GB |
| Kickstarter | 12.4 s | 5.5 s | 3.0 GB |

Kickstarter's memory comes from holding 612k index occurrences and 300k claims in memory at once. Streaming the index per file is the obvious next optimisation; the research measured 1.77 GB → 168 MB for the helper alone.

## 6a. Fresh indexes from `portage-graph prepare` (2026-11-24)

`eval/run.sh --prepared` builds from the index `prepare` recorded in each app's `.portage/` (build-for-testing, recommended scheme, no flags): Countries 24 s, IceCubes 103 s, Kickstarter 220 s, no errors, no project files changed. The graphs and every score are identical to the cached-index runs (same nodes, edges, occurrences and findings), so the numbers above hold for `prepare`.

Swift files without index data are all outside the shipped app: IceCubes 23 (tests of local Swift packages, which the app scheme's test action does not include); Kickstarter 20 (9 build-tool sources under `bin/StringsScript`, 7 Apollo schema files no target compiles, 4 test files outside the scheme). Index coverage of app code is complete in all three apps.

## 7. Known limits

- **Added 2026-12-01.** A presentation whose content is written inline (no project view inside except parts) has no navigation edge: the graph has no node for "this view's own inline content". A switch-dispatch wrapper presented by a sheet (`AC_Helper/Sheet`) is labelled the screen; whether it or each case's view is the screen is not settled. Multi-platform Objective-C headers (macOS-only files whose base class is a platform macro) resolve through the iOS definition (Chanify's CHMainViewController). Calibration is fitted for one cell only (`unify.labels|app.screen`); every other cell has fewer than 50 judged items.

- **Index preparation** (`portage-graph prepare`) runs one standard `xcodebuild`. Projects needing extra steps (pods, generated projects, special flags) must be built by hand and passed with `--index`.
- **Objective-C** method bodies are read from the index (`objc.index.references`: sends, references, constructions, property reads / writes); without an index, declarations, supertypes and lexical references only. Objective-C edge precision is not measured yet.
- **`unreachable` / `test-only`** are hints: reflection, selectors and string keys reach code invisibly.
- **Presentation not seen**: a hosting controller held in a property before it is shown, a root view built by a static
  factory (`AssistView.build(...)`), a project hosting subclass (`PCHostingController(rootView:)`) and
  `.sheet(item:content: T.init)` make no presentation edge, so such screens are missed, and a sheet owning its stack
  reads as a navigator.
- **Truth maintenance does not see edge-only dependencies**: supertype closures, conformance rules, index relations and
  UIKit navigation read edges, not labels, so an engineer's denial of an inheritance or call edge does not reach what was
  derived from it unless the claim names the edge in `derivedFrom`.
- **Not decided by evidence here.** The "state value" role, ToolbarContent as a UI concept, and calibrated confidences per (classifier, fact) cell. The last needs more gold labels than three apps provide.
