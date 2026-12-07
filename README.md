# portage-graph

A knowledge graph of a mobile workspace, built for migration work. **iOS is the only platform supported today**; the library is organised in platform packs so others (React Native, Expo, Android) can be added without touching the graph model, the claim store or the unified layer (see [Platforms](#platforms)). It produces a typed property multigraph of files, targets, modules, types and members, in which:
- every node carries several labels at once, on five semantic layers (filesystem, language, framework, iOS architecture, unified application semantics);
- every artifact is classified in six dimensions, each classification with its own confidence, basis and source (confidence belongs to the classification, not the node): **physical** (`fs:SwiftSource`, `fs:ImageSet`), **language** (`swift:Struct`), **framework** (`swiftui:View`, `uikit:LifecycleMethod`), **architectural** (`ios:ShownViewController`, unified `Screen`), **domain** (`domain:Profile`, recorded by an agent or an engineer with its confidence) and **behavioral** (deferred: reads as unknown until it has an analyzer);
- labels form a DAG, not a tree: a label may have several parents (a `Screen` is a UI element and a navigation destination), and roles that can co-occur never exclude each other (a store that is also a service, an entity that is its own data source, a controller shown as a screen and embedded as a component); only alternatives of one kind exclude each other, and the validator requires them to be siblings;
- relationships are typed at the same layers;
- every file, directory, declaration and resource element is a node: asset catalog entries (`fs:ImageSet`, `fs:ColorSet`, …), localized keys (`fs:LocalizedStringKey`, one per table and key), Core Data entities, storyboard scenes and XIB top-level objects; code that loads a resource by a literal name links to it (`lang.loads-resource`);
- what static analysis cannot settle stays visible instead of being guessed: code reaching classes, selectors, keys, nibs or resources by computed names carries `swift:DynamicReference` (kind, name, resolved: false), types the compiler resolved to a workspace module but no workspace file declares carry `swift:Unresolved` (generated at build time, e.g. Xcode's asset symbols), and Objective-C visible types are reach-unknown rather than unreachable when the workspace looks classes up by computed names;
- the layers form three logical graphs over the one store, each fed only by the one below: the **source graph** (L0 files and build structure, L1 declarations and references), the **platform semantic graph** (L2 SwiftUI / UIKit / framework constructs, L3 their iOS architectural reading) and the **unified application graph** (L4 screens, components, services, state, navigation). Each graph has its own vocabulary, written `namespace:Term`: source `swift:Struct`, `swift:Method`, `objc:Class`, `fs:SwiftSource`, `build:ApplicationTarget`; platform `swiftui:View`, `swiftui:Body`, `uikit:ViewController`, `uikit:LifecycleMethod`, `combine:Published`, `ios:Coordinator`; unified bare terms `Screen`, `StateHolder`, `Service`. One node carries one label per graph that applies (a SwiftUI screen: `swift:Struct` · `swiftui:View`, `ios:SwiftUIDestinationView` · `Screen`). The validator enforces the layering: a namespace belongs to one graph, labels of one graph never imply labels of another, source relationships never refine unified ones, and unified labels and edges are only derived (`unify.*`) from platform findings; every label and edge carries its `basis` (`fact`: the compiler, SDK definitions, manifest or Interface Builder say so; `inference`: an interpretation, including a navigation target reached through a variable, factory or value flow; `derived`: a unified projection) and `from`, the findings it was derived from in written form; `graph.view("application")` or `--view application` returns one of them without copying;
- every label and relationship is a **claim** from a named classifier, with confidence and evidence, reconciled into a **finding** with a status (`agreed`, `single`, `resolved`, `disputed`, `denied`, `conditional`, `unknown`).

The three deliverables of this round:

| Document | What it is |
|---|---|
| [docs/ONTOLOGY.md](docs/ONTOLOGY.md) | Ontology catalog (version 1.2.0): 287 concepts, 119 relationship types, their layers, definitions, endpoints, hierarchies, classifiers, measured status, and the unified ontology with its mapping rules. Generated from `src/ontology/`. |
| [docs/CLASSIFIERS.md](docs/CLASSIFIERS.md) | Classifier catalog: 64 classifiers (61 implemented, 3 proposed) with inputs, outputs, correlation groups, strategies, alternatives and limits. Generated from `src/classifiers/catalog.ts`. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Classification and relationship architecture: claim model, classifier contract, composition, confidence, reconciliation and disputes, relationship discovery, unification. |

Measured accuracy on three apps is in [eval/RESULTS.md](eval/RESULTS.md). Highlights:
- **Constructs:** 1.000 on the three tuned apps; on two held-out apps (first pass, text truth) precision 0.999+, recall 0.971 (Signal) and 0.996 (Pocket Casts). Roles drop from 98% to 83% right on held-out apps. On Wikipedia, with the role rules revised and frozen first: 37 / 39 roles and 29 / 30 sampled edges right, but 25 / 30 sampled screens. See eval/RESULTS.md §0.
- **Syntax-only references:** F1 0.85–0.88 against the compiler index (research baseline: Kickstarter recall 0.51; now 0.79).
- **Semantic edges:** 49 of 50 and 28 of 30 judged right in two sampled reads.
- **Roles:** precision on labelled types 33/33, 22/22, 24/25.

## Use

Requirements: macOS with Xcode (Swift 6 toolchain), Node ≥ 22. The first build compiles two small Swift helpers into `~/.portage-graph/tools/` (2–3 minutes, once).

```sh
npm install
npx tsx src/cli/main.ts prepare --root path/to/App                 # optional, once per code change: builds the compiler index into
                                                                   # ~/.portage-graph/derived/<App>-<hash> (runs xcodebuild: the project's build
                                                                   # scripts, plugins and macros; downloads packages). Never committed.
                                                                   # Several schemes: a picker in a terminal; --scheme S or --yes to skip it.
npx tsx src/cli/main.ts build --root path/to/App                   # read-only; uses the prepared index if there is one
npx tsx src/cli/main.ts build --root path/to/App --index ~/Library/Developer/Xcode/DerivedData/App-xxxx   # or any existing index
npx tsx src/cli/main.ts nodes --label app.screen                 # screens (disputed ones listed separately)
npx tsx src/cli/main.ts node ProjectPageViewController           # labels per layer with status, classifiers, reasons; edges
npx tsx src/cli/main.ts neighbors ProjectPageViewController --view application   # only the unified application graph
npx tsx src/cli/main.ts neighbors CountriesList --types app.navigates-to,app.renders --depth 2
npx tsx src/cli/main.ts path MainApp CountryDetails
npx tsx src/cli/main.ts disputes
npx tsx src/cli/main.ts votes --root path/to/App                 # optional, offline: Apex (thinking off) votes on the roles of types the rules
                                                                   # left open; cached in .portage/model-votes.json, which the next build reads
npx tsx src/cli/main.ts votes --root path/to/App --navigation    # the same for navigation calls the rules left unresolved (.portage/model-nav-votes.json)
npx tsx src/cli/main.ts view --root path/to/App --open                 # explore the built graph in a browser (see Viewer)
npx tsx src/cli/main.ts ontology --check
npx tsx src/cli/main.ts docs --out docs                          # regenerate the catalogs (status from eval/emission.json)
# --root defaults to the current directory in every command: inside the workspace, `prepare`, `build`, `view` need no flags
```

The graph is written to `<root>/.portage/graph/` (or `--out`):
- `graph.ndjson`: canonical NDJSON (header; the vocabulary: one `v` line per label and relationship type used, and each ancestor, with its written term, name, definition, layer, parents and exclusions, so the file explains itself; nodes with labels; edges with unified type and attributes);
- `claims.ndjson`: every claim with evidence;
- `escalations.json`: disputed facts worth a model's or an engineer's time.

Engineer decisions go in `<root>/.portage/decisions.json` and win reconciliation.

Model role votes (`model.roles`) go in `<root>/.portage/model-votes.json`, written by `votes`. A build never calls a model: it reads that file, and uses a type's votes only when all three agree and the type's source is unchanged since. Same code and same file give the same graph; without the file the graph is the rules' alone. Model navigation votes (`ios.model.navigation`) work the same way for push / present / sheet / NavigationLink calls the rules could not resolve: the model picks the screen shown from the candidate screens the enclosing type names, or answers unknown; a unanimous answer on an unchanged excerpt becomes an edge (`attrs.via: "model"`), and back navigation derives presenters from it. The key comes from `PORTAGE_LLM_API_KEY` or, on macOS, the keychain item `portage-apex`; `PORTAGE_LLM_BASE_URL`, `PORTAGE_LLM_MODEL` and `PORTAGE_LLM_REASONING_EFFORT` (default `none`: thinking off) override the endpoint.

As a library:

```ts
import { build } from "portage-graph";
const { graph, store, escalations } = await build("path/to/App", { indexStore: "…/DerivedData/App-xxxx", out: false });
graph.withLabel("app.screen").items;                          // trusted screens
graph.neighbors(id, { types: ["app.navigates-to"], depth: 2 });
store.claimsFor(findingKey);                                  // provenance behind any finding
```

## Node identity

A node id is module-qualified and position-free, in the style of SCIP: `t:Module/Outer.Inner`, `f:Module/Type#name(label:)`, `p:…`, `file:<path>`, `target:…`, `x:Module/Name` (external), `r:<file>#<id>` (resource element).
- Lines and columns are evidence, never identity.
- Overloads that share name and labels are told apart by parameter types: `f:M/T#format(_:)[Int]`.
- Ids are workspace-local. `<workspace>:<id>` (`globalId`, `header.workspace`, `--workspace`) is unique across merged graphs.

A node carries four kinds of data:
- **Classifications:** labels, each with its own confidence, status, basis, provenance and `claims`, the ids of the claims behind it in `claims.ndjson` (analyzer, sites, confidence).
- **Enrichment:** namespaced attributes (`build.productType`, `fs.table`, `ib.customClass`, `swift.macro`).
- **Unknowns, stated explicitly:** the deferred behavioural dimension, `unknown` / `disputed` findings, and `swift:DynamicReference`.
- **Edges:** each points at its claims too.

## Relationships, conflicts, context, deltas

**Relationship families.** Every relationship belongs to one of seven families:
- structural: contains, declares, **exports**, imports;
- type system: extends, implements, references a type;
- UI: renders, wraps, **binds**, **handles events**;
- navigation: **registers a route**, navigates to, presents;
- behavior: calls, reads, writes, **emits**, **subscribes**;
- architecture: depends on, provides, consumes, persists to;
- cross-platform: not defined until a second platform exists.

On iOS, the new ones are:
- target-action (`addTarget`, `UIBarButtonItem(target:action:)`, gesture recognizers, `#selector`);
- `Button(action: method)`;
- `@IBAction`, wired from the control that sends it in the storyboard or xib (its outlet property, or the control element itself);
- NotificationCenter posts and observes. Each notification is a node named by its raw name, resolved through constants, enum raw values, extension members, locals and properties. A name known only at run time is a `swift:DynamicReference`;
- `navigationDestination(for:)` route registration;
- the public interface of each module.

**Written forms.** Relationships are written `NAVIGATES_TO`, `CALLS`, `CONSUMES` (unified and shared source terms), or `uikit:PUSH` (platform). Edges carry marks: `~` inferred or derived, `?` may happen. `CALLS` and `NAVIGATES_TO~` stay distinct edges.

**Conflicts stay in the graph.** A denied classification or relationship is kept on its node or edge, with status `denied`, the reason, and the claims on both sides. Queries, views and context leave it out; a disputed one is listed apart.

**Domain API** (`WorkspaceGraph`):
- `screens()`;
- `neighborhood(start, follow, hops)`, a typed breadth-first traversal;
- `buildContext(focus, { budget, task })`: the neighborhood an agent needs for a task, ranked nearest and most certain first, cut to a hard token budget, with the focus's static behaviour, an *Uncertain* section (disputed labels, inferred or conditional relationships, facts read from syntax only) and the number of reachable nodes left out. `task` is `migrate` (what the focus needs, outgoing; default), `impact` (what needs it, incoming) or `understand` (both ways, 2 hops); several foci share one budget; `offset` (the `nextOffset` of a part) returns the next part;
- `buildOverview({ budget })`: a map of the whole workspace for an agent to start from — size, index coverage, entry points, screens and where they lead, navigators, state, services and data, most connected first — with counts of what did not fit.

- `matchPattern(pattern)`: a path-pattern query for multi-hop questions — start nodes (label, kind, name, not a label), then steps that follow relationship types and their refinements between min and max hops to nodes matching a constraint — answering every (start, end) pair with one shortest witness path ("screens that reach a database within four hops").

These are available as CLI commands `screens`, `context`, `overview` and `match`, and as MCP tools `screens`, `context`, `overview`, `match` and `changes`.

**Token budgets.** Everything an agent reads is cut to a hard token budget: `context` (default 1,000), `overview` (1,500) and every other MCP tool (`budget`, default 4,000; lists are cut in step, `truncated` says how many items were left out and `offset` pages through them). No tokenizer of the current Claude models is public, so tokens are counted with a conservative estimate (`src/graph/budget.ts`): on 957 strings cut from the library's own answers it never under-counts the largest of three public tokenizers (o200k_base, cl100k_base, Anthropic's public tokenizer; lowest ratio 1.065, median 1.27), where characters / 4 under-counted 94% of them by up to 40%. An exact counter can be passed instead.

**Revisions and deltas.** Every snapshot has a `revision` and a content `digest` (of its vocabulary, nodes, edges and claims). A rebuild whose content is unchanged keeps its revision. `build --delta` writes `delta.ndjson` and keeps every step in `deltas/<from>-<to>.ndjson`: the added, updated, renamed and removed nodes and edges, the claims added and removed, and the digests of both ends. `applyDelta` is idempotent and, given the graph's digest, refuses a delta from another build's revision. `readSnapshot(file, { validate: true })` checks every line against the schema. The MCP server keeps the last rebuild's delta (`changes`).

**Schema.** The Zod contract (`src/graph/schema.ts`) is the runtime truth. Nodes from extractors and claims from classifiers are validated when they are handed in. `portage-graph schema` writes JSON Schemas for the snapshot, claims and delta lines.

## Platforms

A build detects which platforms the workspace holds (`portage-graph detect`) and runs one **platform pack** per platform (`src/platform/`). A pack brings detection, an extractor that adds nodes to the shared registry, classifiers over its facts, the hooks the shared unification needs, control-flow facts for `occurs`, and how to prepare a compiler index. Everything else is shared.

- **Vocabulary has a scope.** `core` is the platform-neutral source vocabulary every platform shares (files, directories, targets, modules, `lang.calls`, `lang.inherits` …). A platform id (`ios`) marks that platform's concepts (`swift:Struct`, `swiftui:View`, Xcode targets). `unified` is the application layer. The validator lets a platform build only on core, itself and platforms it extends, and makes each unification rule read exactly one platform's evidence.
- **A UI construct is not a screen by itself.** A SwiftUI View or a Compose `@Composable` is a component until usage evidence (navigated to, presented, hosting) makes it a screen. The validator rejects a rule that maps a framework kind straight to a screen, navigator or route.
- **Packs extend, not duplicate.** An extension pack (Expo over React Native) declares `extends`, reads its base's facts and adds labels to its base's nodes; its concepts may refine its base's. Several packs can be active at once (a React Native app with native iOS code) and add to one graph.
- **Unsupported platforms are reported, not half-analysed.** React Native, Expo, Android and Flutter are recognised; a build that finds only those stops with that message, and one that also finds iOS says what it skipped.
- **Adding a platform** means: its id in `PLATFORM_IDS` (and `PLATFORM_EXTENDS`), its concepts and relationships with that scope (its L3 twins from `platformTwins(...)`), its unification rules, and a pack in `src/platform/registry.ts`.

## Layout

```
src/ontology/     concepts (L0–L4), relationships, unification rules, registry + validator
src/classifiers/  classifier catalog and contract (runtime-enforced), scheduler
src/reconcile/    claim store, reconciliation policy, calibration, ontology constraints
src/platform/     platform pack interface, registry, detection, pack composition (extends)
src/unify/        shared unification engine (rules → unified labels; platforms supply rule conditions)
src/ios/          the iOS pack: project reader, framework table, symbol table + resolver, extraction, prepare, iOS classifiers
src/ios/sdk/      the iOS SDK's own types (module, kind, direct supertypes of 13,630 names), generated from the compiler's symbol
                  graphs by `npx tsx src/ios/sdk/generate.ts` and committed: a graph does not depend on the Xcode installed
src/graph/        Graphology-backed WorkspaceGraph with label/kind indexes, typed traversal, NDJSON snapshots
src/viewer/       `view`: read-only HTTP API over the graph, claims and sources; browser app in web/ (plain JS, no build); HTML export
src/build.ts      pipeline;  src/cli/main.ts  CLI;  src/docs/render.ts  catalog generator
swift/            swiftsyntax-extract (scope-aware syntax facts), indexstore-extract (compiler index reader)
eval/             truth (independent), scorer, edge evaluation, sampled judgments, RESULTS.md
test/             ontology validation, reconciliation policy, framework table, end-to-end fixture app
```

`npm test` runs the ontology validator, the reconciliation cases, the framework-table consistency check, and an end-to-end build of `test/fixtures/MiniApp`.

## Viewer

`portage-graph view [--root <app> | --graph <graph.ndjson>] [--start <id|name>] [--port 4173] [--open]` serves a local, read-only explorer of a built graph (127.0.0.1 only; foreign `Host` headers refused). It loads the snapshot into memory (Kickstarter, 46k nodes and 150k edges: under a second) and answers from it.

- **Start anywhere.** The overview lists the workspace, projects and targets, every screen, every label by layer and every relationship type with counts; any label opens the list of nodes carrying it (descendants included). Search takes names, ids, qualified names and paths, and `label:Screen`, `label:swiftui:View`, `kind:file` filters.
- **Expand on demand.** Double-click expands the most meaningful relationships both ways (higher layers first; members, references and macro expansions last). The panel lists a node's relationships by type and direction, with trusted, untrusted and denied counts; each type can be drawn or listed on its own. Edges added later are connected to everything already on the canvas.
- **Four views over one store.** Full, source (L0+L1), platform (L2+L3) and application (L4, platform edges read as their unified type and lifted from members to their types), with or without test code. Switching keeps the canvas and redraws its edges.
- **Everything behind a finding.** Node labels grouped by the six dimensions (the deferred behavioural one says so), each with status, confidence, basis, layer, classifiers, `from`, reason and attributes, and its claims from `claims.ndjson` (classifier, polarity, group, evidence sites). Edges show the relationship definition, what it refines, status, `occurs`, variant, evidence sites (conditional ones say under what) and claims. Evidence and declarations open the source lines in place.
- **Paths and unknowns.** Shortest path between two nodes (directed or not, optionally through untrusted edges, optionally limited to types). The Unknowns panel lists untrusted labels and edges, denied edges, dynamic references and unresolved symbols.
- **Canvas.** Fill colour is the node's highest trusted layer, shape its kind, a red / amber ring an untrusted label; edge colour is the relationship family (click a family in the legend to hide it), dashed `~` inferred, dotted `?` may happen. Drag to pin, right-click for expand / collapse / focus / path / remove; `/` search, `e` expand, `f` fit, Delete removes.

`portage-graph view --html out.html [--start <id|name>] [--depth 2] [--max-nodes 400] [--view application]` writes one self-contained file of a subgraph (breadth-first around the start, highest layers first, cut at the node budget; the whole view when it fits) with every panel, claim and source snippet inside it: it opens from disk, no server.

## MCP server

`portage-graph mcp --root <app> [--index <DerivedData or DataStore>]` serves the graph over stdio (MCP). It builds once (starting from the incremental cache a CLI build left), answers every query from memory (milliseconds on Wikipedia iOS), and watches the workspace: after a change the next query first rebuilds incrementally (changed files re-parsed, the unchanged index reused; about 9 s on Wikipedia iOS, most of it re-reasoning over the whole workspace). Every answer names its revision and lists what not to trust.

Tools: `status`, `rebuild`, `find_nodes` (label id or written form, kind, name, view), `get_node` (classifications by dimension and edges), `neighbors`, `path`, `unknowns` (disputes, dynamic references, unresolved symbols, deferred dimensions), `ontology`, `classify_domain` (record a node's domain with a confidence; applied from the next revision).

Claude Code: `claude mcp add portage-graph -- npx tsx /path/to/portage-graph/src/cli/main.ts mcp --root /path/to/app`.
