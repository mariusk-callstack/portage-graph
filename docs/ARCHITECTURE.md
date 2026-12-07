# Portage Graph — Classification and Relationship Architecture (iOS)

This document specifies how Portage Graph turns an iOS workspace into a graph. It covers the classifier abstraction and how classifiers compose, confidence aggregation, dispute resolution, relationship discovery, and unification. Node classifications and relationships are treated alike throughout: both are **claims** made by classifiers and reconciled into **findings**.

Companion documents, both generated from the code's data:
- [ONTOLOGY.md](ONTOLOGY.md): the vocabulary.
- [CLASSIFIERS.md](CLASSIFIERS.md): every classifier.

Measured accuracy is in [../eval/RESULTS.md](../eval/RESULTS.md).

Contents:
1. Where the design comes from
2. Graph construction pipeline (iOS)
3. The claim model
4. The classifier contract
5. Composition and scheduling
6. Relationship discovery
7. Confidence and calibration
8. Reconciliation and dispute resolution
9. Unification
10. Efficiency and escalation
11. Extending
12. What is deliberately not done

---

## 1. Where the design comes from

Every design choice below was measured in the research rounds under `research/`, and only the winning variant was kept:

| Decision | Kept | Rejected | Evidence |
|---|---|---|---|
| Structure parser | swift-syntax helper (0 parse failures) | tree-sitter-swift (fails on up to 18% of modern Swift files), Joern (recall ≤ 0.31, 8 GB) | discovery 1–2 |
| Resolved references | compiler index store (F1 0.93–1.00) | SourceKit-LSP (19–57 s per app, nothing when cold) | discovery 2 §3 |
| Fallback without an index | precision-first syntax resolution | permissive scoped resolution (higher recall, lower precision) | discovery 2 §3 |
| Identity | module-qualified name + kind descriptor; file suffix only on collision | path-based ids (239× more churn), position-based ids (14,632×) | discovery 2 §5 |
| Store | Graphology behind a domain wrapper with secondary indexes | ngraph, graphlib, Cytoscape.js | discovery 2 §4 |
| Snapshot | canonical NDJSON | a single JSON document (fails near 500k nodes) | discovery 2 §7 |
| Labels | multi-layer findings with status and provenance | a single class per node | knowledge-graph deck |
| Dispute policy | `contested`: engineer, then complete source, then specific beats general by margin; losers named | silent overrides, majority vote | discovery 4 |
| More cheap classifiers | only independent and good ones | folder conventions lowered accuracy from 0.846 to 0.727 | discovery 3 §7 |
| Roles | structural evidence; names only as weak priors in their own group | name rules (rules stated at 0.95 were right 58–71% of the time) | discovery 2 §6, ontology v0.3 |

This library keeps the measured choices and rebuilds the extractor for accuracy (§6.1).

---

## 2. Graph construction pipeline (iOS)

```
extract (analyzers: facts + node identity)
  project reader  → targets, modules, file membership, Info.plist entry points, project kind
  swiftsyntax-extract v2 (Swift helper) → declarations, scope-attributed references, call sites, bindings
  indexstore-extract (Swift helper) → compiler index occurrences (optional: an explicit store, or the one `prepare` recorded)
  Objective-C text reader, Interface Builder reader
classify (classifiers: claims)    — 46 classifiers, ordered by declared dependencies
reconcile (findings)             — incremental per fact, then ontology constraints per node / node pair
validate                         — every finding's label / relationship is declared in the ontology
materialise                      — Graphology multigraph; edges carry unified type + normalised attributes
snapshot                         — graph.ndjson (header, vocabulary: the definition of every label / relationship type used, nodes, edges), claims.ndjson (every claim + evidence), escalations.json, review.json
```

The build never runs project code. Package.swift is read as text, and there are no xcodebuild side effects. It writes only to its output folder.

**Index preparation is a separate command.** `portage-graph prepare` produces the compiler index:
- **What it builds.** A root workspace, else the shallowest non-sample project, else `Package.swift`. The scheme is the iOS app scheme compiling the most Swift files; test, extension and other-platform schemes are excluded. These rules were measured on 11 repositories in research round 3. A scheme's file count follows its targets' dependencies, linked local packages and test targets, because a file only gets index data if the build compiles it. With more than one candidate and no `--scheme`, an interactive terminal shows a picker (arrow keys, Enter) with the recommended scheme preselected. `--yes`, a pipe or CI takes the recommendation without asking. A scheme's test plan counts as its test action (its enabled test targets).
- **Setup first (PG-045).** A fresh clone often does not build as it is. Before reading the project, `prepare` runs `pod install` where a Podfile's pods are missing or out of date, `xcodegen generate` for a `project.yml` whose project is not generated, `tuist generate` for a Tuist project when tuist is installed, and copies a configuration file the targets need from its template (`X.xcconfig.template`, `Secrets.example.swift`). What it cannot do (no tool, a secret, a file outside the repository) is reported in the record's notes. The steps run with the build's consent (`--yes`, a pipe, CI); `confirmSetup` lets a caller ask first.
- **The build.** One `xcodebuild build-for-testing` (falling back to `build`) into DerivedData outside the repository (`~/.portage-graph/derived/<folder>-<hash>`). Code signing is off, packages are pinned to `Package.resolved`, warnings are not errors (a deprecation a newer Xcode adds otherwise stops a `-Werror` target before it is indexed), and the index store is forced on per compiler (`SWIFT_`/`CLANG_INDEX_STORE_ENABLE` and its path): Xcode 27 builds a test-plan scheme's targets as a separate variant that otherwise writes no index. A watchdog stops a build that neither prints nor downloads for 10 minutes; that is usually a macOS prompt.
- **More schemes into the same store (PG-044).** One scheme leaves examples, demo apps, test targets in no app scheme, extensions and macOS targets to syntax. After the chosen scheme, up to 8 more (60 min) are built into the same DerivedData, each the one compiling the most sources the index does not cover yet (measured after every build), at least 3. A project's scheme builds through the root workspace that references it, and from its own project when the workspace's packages do not resolve. iOS simulator or macOS, by the scheme's first target's SDK. Several schemes in one store are safe because identical occurrences of a file compiled more than once are kept once (PG-042) and node keys drop the module from USRs. On the corpus: ResearchKit 69 → 306 of 318 Swift files, TCA 67 → 194, Alamofire 47 → 92, MessageKit 99 → 133.
- **What it records.** `.portage/index.json` holds the store, scheme, commit, a hash of every Swift and Objective-C file, the setup steps that ran and the extra schemes built (`extraBuilds`). It also lists project files the build changed (git status before vs after).
- **It runs project code.** The build executes the project's build-phase scripts, package plugins and macros, and downloads packages. That is why it is separate from `build`.
- **How `build` uses it.** `build` stays read-only: it uses the recorded index automatically and ignores index data for files whose hash changed since `prepare`, so stale positions never reach the graph.

---

## 3. The claim model

```ts
type Polarity = "affirm" | "deny" | "unknown";          // unknown = "looked, could not decide"
interface Evidence { file?: string; line?: number; col?: number; construct: string; note?: string }
type Fact = { kind: "label"; subject: string; label: string }
          | { kind: "edge"; subject: string; type: string; object: string };

interface Claim {
  id: string; fact: Fact;
  classifier: string; group: string;   // correlation group (catalog)
  polarity: Polarity;
  confidence: number;                  // the classifier's own score; calibrated only where measured
  complete?: boolean;                  // this classifier would have seen it: its denial is a "no"
  evidence: Evidence[];
  derivedFrom?: string[];              // finding keys this claim consumed (provenance across layers); alternatives
  requires?: string[];                 // label queries L|node|label it checked and found true (in-list): all must hold
  unless?: string[];                   // label queries it checked and found false (out-list): none may become true
  attrs?: Record<string, string | number | boolean>;   // presentation, conditional, via, sourceSemantics...
}

interface Finding {
  key: string; fact: Fact;
  status: "agreed" | "single" | "resolved" | "disputed" | "denied" | "conditional" | "unknown";
  confidence: number;                  // aggregated (§7), not a raw score
  support: string[]; against: string[];// claim ids on each side: nobody wins silently
  groups: string[]; decidedBy?: string; reason: string;
}
```

- A node can carry any number of labels from any layer, and two nodes can be joined by any number of typed relationships. Each label and each relationship is its own finding.
- Claims are immutable. Repeated sites from one classifier merge into one claim that collects the evidence (up to 8 sites).
- `agreed`, `single` and `resolved` findings are **trusted**: queries return them by default, and downstream classifiers read only these. Disputed and conditional findings are returned separately as "uncertain". Denied findings are kept in `claims.ndjson` and left out of the graph.

---

## 4. The classifier contract

```ts
interface Classifier<F> {
  id: string;                 // must exist in the catalog
  after?: string[];           // classifiers whose findings it consumes
  before?: string[];          // emitters of something it reads that it deliberately runs before (must not see their output)
  run(ctx: ClassifierContext<F>): void | Promise<void>;
}
interface ClassifierContext<F> {
  facts: F; nodes: NodeRegistry;
  label(subject, label, confidence, evidence, opts?): void;          // opts: polarity, complete, derivedFrom, attrs
  edge(subject, type, object, confidence, evidence, opts?): void;
  hasLabel(node, label): boolean;            // trusted, label or any descendant
  labels(node, includeUntrusted?): Finding[];
  nodesWithLabel(label): string[];
  edges(type, { from?, to?, includeUntrusted? }): Finding[];   // type matches its refinements
  finding(fact): Finding | undefined;
  claimsOf(findingKey): readonly Claim[];    // read-only provenance
}
```

The runtime enforces the contract on every call:
- An undeclared label or relationship is rejected.
- A label or relationship the ontology does not list for this classifier is rejected. During development this caught two real ontology gaps: the macro-synthesised `Observable` conformance, and unification targets with no emitter.
- Unknown nodes and out-of-range confidences are rejected.
- **Order (PG-002).** Every classifier that emits something another declares as an input (refinements included) must be ordered against the reader, either way (`after`, or `before` / the emitter's own `after`). An unordered pair is refused before anything runs, and an `after` or `before` naming an id outside the catalog is an error (a known but absent one, disabled or of another pack, is skipped). Reads are recorded; a read the catalog `inputs` do not declare is reported (`BuildResult.undeclaredReads`) and fails the fixture test, so the declared inputs stay what the order check relies on. Measured when introduced: 27 of 32 reading classifiers read undeclared inputs. One deliberate `before`: `swift.index.relations` runs before `swift.macro.expansion`, because after it the index check denies macro-added conformances the index does not record (6 `@Observable` conformances in icecubes).

What the contract supports:

| Need | How |
|---|---|
| Classify one artifact or a group | A classifier iterates whatever it likes and claims per artifact. Group-level facts are claims on a group node (workspace, target, module). |
| Discover and classify relationships | `edge()` with a typed relationship. Several relationships between the same two nodes are independent findings. |
| Several labels per artifact | Independent findings per label; only declared `excludes` constrain them. |
| Confidence and evidence on everything | Required arguments. |
| Unknown or inconclusive outcomes | `polarity: "unknown"`. Absence is never a denial unless the classifier is `complete` for the fact. |
| Depend on earlier labels or relationships | `after` plus the read API, which returns trusted findings only. |
| Independent execution and replacement | Classifiers share nothing but the store. A competing implementation of the same question is another claim source in its own correlation group, reconciled with the first. `BuildOptions.disable` switches a built-in off, and `classifiers` adds plugins. |
| Engineer decisions | `human.assert` reads `.portage/decisions.json` and wins reconciliation. It is the only source allowed to claim any declared fact, and the only one that emits cross-platform correspondences (§9.1). |

---

## 5. Composition and scheduling

Classifiers are topologically ordered by `after`, and cycles are an error. Higher layers consume lower ones: L0/L1 facts → L2 framework labels and relationships → L3 architecture → L4 unification and reach.

**Example: a unified navigation edge composed from lower layers.** `ProjectPageViewController.swift:921` contains `self.present(UINavigationController(rootViewController: dialog))`. The edge it produces is built in six steps:

1. **Syntax (analyzer).** The call site is recorded with structured arguments: a construction `UINavigationController` wrapping identifier `dialog`, bound locally to `MessageDialogViewController.configuredWith(...)`.
2. **L1.** The compiler index confirms `MessageDialogViewController` is a project class, and `swift.index.relations` gives its superclass chain.
3. **L2 label.** `ios.rule.framework-supertypes` labels it `ios.uikit.view-controller` (closure reaches `UIViewController`).
4. **L2 relationship.** `ios.uikit.navigation` resolves the argument through the wrapper and the static factory and claims `ProjectPageViewController —ios.uikit.present→ MessageDialogViewController`. The edge carries `presentation=modal` and `fn=` the function that presents.
5. **L3.** `ios.arch.screens` reads the trusted present edge and claims `ios.arch.screen.view-controller`, with `derivedFrom` the edge.
6. **L4.** `unify.labels` claims `app.screen` (rule `u.screen.uikit`, `sourceSemantics=ios.arch.screen.view-controller`). The edge is an `app.navigates-to` by subsumption, so a query for `app.navigates-to` finds it.

Each step reads only trusted findings from the step before, and each claim records what it consumed.

Flow composition goes one step further. `ios.arch.flow` derives `app.navigates-to` from `lang.calls` plus a navigation edge performed in the called function. For example, IceCubes tabs call `withAppRouter()`, which registers the destinations. The derived edge carries `via=flow`, the hop count, and the derivation.

---

## 6. Relationship discovery

### 6.1 Extraction built for exact attribution

The swift-syntax helper (v2, `swift/swiftsyntax-extract`) differs from the earlier research extractor in what makes relationships accurate:

- **Exact attribution.** Every reference is attributed by the parser to its innermost type- or member-level declaration, not by line ranges. It carries `line:col`, so it joins exactly with compiler-index occurrences.
- **Region.** Each reference knows its region: rendered view-builder content, a navigation destination (`.sheet { X }`, `NavigationLink(destination: X)`), an action closure (`Button { }`, `.task { }`), or a label. A view constructed in a sheet is presented, not rendered. A view constructed in a `Button` action is neither.
- **Builder path.** Each reference records its path of enclosing constructions and modifiers (`NavigationStack › List`, `.sheet2`) and whether it is conditional (`if` / `switch` / `?:`).
- **Structured call sites.** Navigation, composition, state and injection sites record their arguments: constructions, identifiers, maker calls, static factories, casts, `X.self`, wrapped root controllers. Local bindings (`let vc = X.configuredWith(...)`, including operator pipelines such as `|> \.a .~ b`) are recorded per declaration.
- **Property references in builder positions.** `var body: some View { content }` and `WindowGroup { appDelegate.rootView }` are recorded, so builders reached through properties are followed.

### 6.1a Macro expansion

Macros hide real declarations: types, members and conformances that the compiler and its index see but the source does not show. Two classifiers materialise them as `swift.macro-generated` nodes, linked to the declaration carrying the macro by `swift.expands-to`.

1. **`swift.index.macros` (compiler group, index first).** Discovers every expansion the compiler recorded, for any macro, known or not.
   - It identifies the macro from the demangled name of implicit definitions (one batched `swift-demangle` call per build): "peer macro @State expansion #1 of collections", "freestanding macro expansion #1 of Preview".
   - Or from implicit members reported on a type's macro attribute line.
   - Compiler synthesis that is not a macro (Codable, Equatable, raw values, memberwise initializers, accessors) is excluded.
2. **`swift.macro.expansion` (syntax group, the table in `src/ios/macros.ts`).** Predicts what known macros generate, so syntax-only builds and unindexed files still get them.
   - In indexed files, `swift.index.macros` confirms each prediction (agreed) or denies it (the table is out of date for that SDK).
   - Predictions are matched to index definitions by position inside the annotated declaration, because mangled names compress words.

Generated nodes never get architectural roles; their conformances and references attach normally. On the evaluation apps the index found `@State` (a macro in the current SDK), `@ModelActor` and `@Generable`, none of which the table knows, and confirmed every table prediction in indexed files.

### 6.2 Resolution

A name is resolved in Swift's lookup order:
1. enclosing types, innermost first;
2. the file's module;
3. project modules the file imports or its target depends on;
4. the framework knowledge table (`src/ios/frameworks.ts`, SDK and third-party types as data).

Static factories and makers are followed to their return type (`X.make()`, `Self`).

**Def-use value flow (PG-030).** When a shown value is typed only `UIViewController`, its constructions are found by following it backwards. The SwiftSyntax extractor records each non-trivial initializer, assignment, return and alternative argument as a *value chain* (a root — local, parameter, `self`, type, construction, call, closure — then member, call, unapplied-function, cast and alternative steps), every closure with its parameters, the call it is handed to, that call's receiver chain and its returned values, and function values handed to initializers. `defuse.ts` evaluates a chain to the project types it can hold: a closure parameter of an element operator (`observeValues`, `sink`, `map`, `forEach` …) is an element of the receiver; `map(f)` gives what `f` returns; element-preserving operators (`skipNil`, `filter`, `observeForUI`, `receive(on:)` …, a fixed list) pass elements on; `merge` is a union; a property is followed into its type, and for a protocol into the types adopting it (at most 8), to what they assign it; a function to its declared type, else its returned values; `UINavigationController.init(rootViewController:)` used as a function wraps its input; an initializer's function parameter is followed to the function values its constructions pass. Ternaries, `??`, if / switch expressions and array elements are alternatives, and a site whose value has alternatives gets one edge per alternative, marked conditional. Tuple-valued closure parameters (two or more parameters) and closures handed to unknown functions are not followed. Edges found this way are inferences (`via: value-flow`). Objective-C has the same rules lexically (PG-031): a local's latest declaration and every later assignment, a typed parameter, an instance variable or property (what the class assigns to it, else its declared class), `[self maker…]` (declared class, else its returns), `[[[self class] alloc] init…]`, and class convenience constructors named after their class.

**Platform of a declaration (PG-033).** Targets record their SDK (`SDKROOT`, the target's or the project's). A type declared only in files that macOS targets alone compile is AppKit code, so it takes no UIKit label from its supertype closure: names shared through macros (`#define CHUIViewController NSViewController` under `#if TARGET_OS_OSX`, else `UIViewController`) resolve through the iOS branch otherwise. When one Objective-C class name is declared in several headers, the node keeps a header a non-macOS target compiles (then one outside test folders).

With an index, the occurrence at the same position wins. Syntax answers only where the index has nothing, and the index never denies outside the files it compiled.

### 6.3 Two independent sources for L1 edges

Inheritance, conformance, references, constructions and calls are claimed by both `swift.syntax.*` (group `syntax`) and `swift.index.*` (group `compiler`). Where the index covers a file it is **complete**:
- it confirms syntax edges, which become `agreed`;
- it denies those it never saw, provided every syntax site lies in indexed files. Typical denials are code in inactive `#if` branches and a name that syntax resolved to the wrong type.

On Kickstarter this produced 42k agreed edges and 4.9k denials.

### 6.3a The public interface

`lang.exports` lists a module's contract member by member (`src/ios/access.ts`), which is what an SDK port goes by:
- **Swift.** Types and members whose effective access is `public` or `open`, with every enclosing type exported. A member without a modifier takes its extension's access; enum cases and protocol requirements take their type's. `package`, `internal` and narrower are not exported. The edge carries `access`, `spi` (the `@_spi` group of the declaration, its extension or its type: exported to SPI clients only) and `objc` (visible to Objective-C). Members visible to Objective-C also get `swift.objc-exposed`.
- **Objective-C.** Declarations in a header a framework or library target installs as Public (the Xcode header attribute, or SwiftPM's `publicHeadersPath`, default `include/`). Declarations only in `.m` files or in project / private headers are not exported. Members come from the index, so without one only types are listed.

Measured on Alamofire every one of 1,084 declarations written `public` / `open` is exported, and nothing else apart from enum cases and protocol requirements, which inherit their type's access. On Mantle 73 of 73 method and property declarations in Public headers are exported. On SDWebImage 580 of 624 are; 32 of the missing ones are macOS-only and absent from the iOS index, and 12 belong to a class that shares its name with a protocol, so they merged with the protocol's members. No declaration outside a Public header is exported.

### 6.4 Framework relationships

Navigation is resolved from destinations, including indirect routes:
- builder members and route switches;
- presenting wrappers learned from their bodies, e.g. `.sheet2(content:)` → `InspectableSheet(popupBuilder:)` → `.sheet(content: popupBuilder)`;
- UIKit push/present whose argument is a construction, a binding, a factory, a navigation controller wrapping a controller, or a hosting controller wrapping a SwiftUI view;
- alerts presented as dialogs (not navigation).

Composition covers:
- body children (conditional flagged);
- tabs, stack roots and scene roots, including custom containers learned from their bodies (`NavigationTab { X }`);
- subviews, child controllers, cells, hosting root views and representables.

State covers ownership vs observation (`@StateObject`, `@State` of an `@Observable` object, `@ObservedObject` / `@Bindable`, a singleton held in `@State` counted as observed), environment provision and consumption, initializer injection and TCA dependencies.

### Edges: one per relationship, a record per site, and whether it can occur

**Edges.** An edge is one relationship. It is identified by:
- its type and endpoints;
- its **identity attributes** (`identity` on the relationship type), so a push and a sheet from A to B are two edges (`variant: presentation=sheet`).

Other attributes and repeated sites are evidence of that one edge.

**Records.** Each site behind an edge is a record. A record holds:
- the file, line and column;
- the construct seen;
- the classifier, and that site's confidence and basis;
- for runtime relationships, whether that site always runs (`cond`, with `under`).

At most 8 records are kept per claim. When the list is full, a site that runs unconditionally is preferred.

**Edge totals** are computed from the records:
- **Confidence:** combined across independent sources (§8). Repeated sites from one source are one opinion.
- **Basis:** the strongest record's (fact > inference > derived).
- **Occurs:** set on runtime relationships only (`runtime` on the type: calls, renders, navigation, hosting, constructing, reading, writing). It takes one of three values:
  - `always`: some site runs every time its enclosing code runs;
  - `may`: every site is conditional;
  - `unknown`: it cannot be told.

  Static analysis never proves a run-time event, so `always` means "whenever the enclosing code runs".

**Where conditional code comes from.** The Swift extractor reports conditionally executed spans, and a site inside one is a `may` site. The spans are:
- if/else bodies, switch cases and ternary branches;
- the else-block of a guard, and the rest of a block after a guard or an early-exit `if`;
- loop bodies, the right-hand side of `&&`, `||` and `??`, and the rest of an optional chain;
- `#if` clauses;
- event closures (a Button action, `.onAppear`, `.sheet` content, `.sink`, `UIAction`);
- per-element closures (`ForEach`, `.map`, `List(data)`).

A closure handed to a function of unknown behaviour, a completion handler or a local function gives `unknown`. So does a line that is only partly covered, when the site has no column.

**Inherently conditional relationships.** Declarative presentations are always `may` (`onlyWhen` on the type). A sheet is shown when its binding is set, and a NavigationLink navigates when tapped. A classifier can also state a site's occurrence: a cell renders only for data rows, and an Info.plist entry point always starts.

**Derived edges.** A derived edge occurs only when its own site and its input occur (a call AND the push it reaches). Several inputs combine with OR, as in a roll-up.

**Navigation through calls.** A UI type or coordinator that calls a function which pushes or presents gets `ios.arch.navigates-via-call` to what is shown.
- Its evidence is the call site in the caller, so its position and `occurs` are the call's. It is AND-ed with the navigation it reaches.
- Up to two hops are followed. Calls inside a helper's own type (a public overload calling a private one) are not hops. Calls inside a screen's own code are hops, because they are that screen's behaviour.
- **Presenter and presented.**
  - A controller that presents itself (`func present(from presenter:) { presenter.present(self, …) }`) has the edge leave that function, so its callers are the presenters.
  - A function that presents on a controller it was handed (`presenter: parameter`) is followed whatever type it belongs to.
  - In a call whose arguments are all labelled (`X.present(fromViewController: self)`), a `from:` / `fromViewController:` / `presenter:` argument is the presenter, never what is shown. So is `self` when it is not handed to another object.
- **Values traced to what is shown:**
  - constructions, casts, factories and makers;
  - the result of a single-expression trailing closure (`store.read { tx in X.load(tx) }`);
  - a stored closure called like a function (`makeController()`);
  - optional bindings of properties (`if let vc = self.cached`);
  - parameters of nested functions.

**Compiler index across targets.**
- A file compiled into several targets (an app and its App Clip or watch app) gives each declaration one USR per module, and the index returns one unit's occurrences per file. A USR that differs only in its module (the `s:` and `@objc` `c:@M@` forms) resolves to the same declaration when that is unique.
- **The USR is a secondary key.** Every type, function, property and enum case the index resolved (Swift and Objective-C) carries `usr`, module-free where the USR starts with its module (the form the cross-target join uses), so one declaration in two targets, or moved to another target, keeps it. The readable id stays primary, as in SCIP.
  - Member identity follows it: declarations with one USR are one member whatever their spelling (`[Int]` / `Array<Int>`), and distinct USRs that one file would otherwise merge get `{static}`, `{extension}` (a protocol's default implementation beside its requirement), `{->Ret}` or their generic and where clauses (`{<T: P>}`, `{extension ->Int where T == Int}`); an Objective-C class method beside an instance method with the same selector is `+name`. Without an index the spelling decides. On Kickstarter the spelling alone merged 42 distinct symbols, on Wikipedia 68 (and 1 Objective-C class method); the build log's `identity:` line reports these counts.
  - Deltas match a removed and an added node with the same kind and USR as one node `renamed` (an overload added beside a method, a collision suffix, a move to another target), not a removal plus an addition. A source rename changes the USR too, so it stays a removal plus an addition.
- A file the index returns empty is not indexed.
- The complete-index rule never denies a syntax site inside `#if`, because the configuration the index was built with may have compiled it out.

**Known limits.**
- A presenter that is neither a UI type nor a coordinator (an object managing views) is not a navigation source.
- Navigation dispatched through closures that callers supply (a preview harness, an enum of closures) is not resolved.

---

## 7. Confidence and calibration

- A classifier's stated confidence is a **ranking, not a probability**, unless the calibration table has a measured accuracy for that classifier and fact type. The table is per pack: each pack brings the cells of its own classifiers (`PlatformPack.calibration`; iOS's are in `src/ios/calibration.ts`), `registerPack` adds them to `src/reconcile/calibration.ts`, which holds only the cells of shared classifiers, and `validatePacks()` refuses a cell for another platform's classifier. Then the measurement replaces it, with the source cited (for example, syntax `renders` edges were measured right 99.6% of the time against the index).
- **Bands.** A classifier that states several confidences (by how firmly it resolved a name) is calibrated band by band: a cell may name the stated value it covers (`stated`), and a band without a cell keeps its stated confidence. Stated values do not rank by accuracy on their own: Swift syntax `inherits` stated 0.95 is right 99% of the time, stated 0.7 (the guess for an unknown first entry) 44%.
- **Measured per build.** A pack names which classifiers check which (`PlatformPack.crossChecks`; iOS: Swift syntax against the Swift index, Objective-C text against clang's index), and every build records in its header `stats.agreement`, per `classifier|fact type|stated band`, how many heuristic facts the checker confirmed, denied, left silent although it covers every file cited, or could not see. confirmed / (confirmed + denied + silent) over a corpus run is the band's precision; the cells use its Wilson 95% lower bound (`src/ios/calibration.ts`, regenerated from a Discovery 6 fast rebuild). A heuristic never ties with the compiler: in a functional or exclusive contest a complete claim beats a heuristic one of equal confidence.
- **Individual vs aggregated.** Claims keep their own confidence. A finding's confidence is the aggregate (§8), and reports never present one as the other.
- **Correlated evidence** is collapsed before combining. Within a correlation group the strongest claim speaks. A group whose members contradict each other speaks only if one side leads by the margin; otherwise it abstains.
- **Combination** across independent groups is a log-odds sum of calibrated inputs, capped at 0.99. Two weak independent sources make a stronger one. Ten samples of one model do not.
- **Derived claims** never exceed their inputs. Unification uses min(rule ceiling, platform finding).
- **Not done (needs gold data).** Per-cell isotonic calibration and a learned label model (Dawid–Skene / Snorkel) per predicate. The survey (`research/ontology/survey.md` §3) recommends switching to them once a predicate has three or more independent sources over a large corpus. Today most facts have one or two.

---

## 8. Reconciliation and dispute resolution

Deterministic and order-independent (`src/reconcile/reconcile.ts`, `store.ts`). Per fact:

1. **Engineer.** A `human.assert` claim decides. The other side is listed as overridden.
2. **Unknowns only** → `unknown` (someone looked and could not decide). No claim at all → no finding: absence is not denial.
3. **Collapse per correlation group** (§7).
4. **Completeness.** A classifier complete for the fact settles it either way. Examples: the index for the supertypes of a type it compiled; the manifest for target membership. Completeness is a declared predicate, not a flag a classifier sets at will: its catalog entry's `completeFor` names the facts and the conditions (`indexed-file`, `parsed-file`, `outside-inactive-if`), the pack implements each condition per evidence site, and the contract checks every claim marked complete (an affirmation needs one site where all conditions hold, a denial every site). A claim outside them loses the mark and is counted (`stats.completenessDropped`); completeness for an undeclared fact is dropped and reported as a catalog gap (`<classifier> undeclared <fact>`); the 45-project corpus run found one (macro-generated `lang.declares`, Home Assistant only), now declared. On Wikipedia and icecubes (2026-12-01) no mark was dropped: the existing hand-coded exceptions match the declarations.
5. **Agreement.** Affirming groups and no denial → `agreed` (two or more groups) or `single`, with the combined confidence.
6. **Contradiction between groups.** The side with the higher combined confidence wins only by a clear margin (0.25) → `resolved` (affirmed) or `denied`, with the losers named. Within the margin → `disputed`: the finding is kept and shown, but not trusted, and it is escalated (§10).

Then **ontology constraints**, per node and per node pair:
- **Exclusive labels.** Only alternatives of one kind exclude each other (the validator requires excluded labels to be siblings): `swift.class` vs `swift.struct`, `app.screen` vs `app.navigator` vs `app.dialog`, `app.state.holder.view-model` vs `.store`. Roles that co-occur do not: a type can be both `app.screen` and `app.component` (navigated to as a whole, and composed into another UI type's content), and both `app.state.holder` and `app.service`. Exclusivity is resolved in one pass per node in a fixed priority order (an engineer's finding, then confidence, then fact key): a label is denied by a stronger standing alternative that leads by half the base margin (0.125), with the reason "excluded by …"; disputed with it within that margin; kept otherwise. The result does not depend on the order claims arrived in.
- **Relation axioms are data (PG-006).** Relationship types declare OWL 2-style characteristics (`src/ontology/types.ts`): `disjointWith`, `functional`, `inverseFunctional`, `acyclic`, `transitive`, `irreflexive`, `inverse`. The store reads them; nothing is hard-coded.
  - **Disjoint relationship types** (`lang.inherits` `disjointWith` `lang.conforms`, declared on both sides) between the same pair: an engineer's finding wins, then the complete source, else by margin, else disputed.
  - **Functional relationships** (`lang.inherits`: a class has one superclass; not `lang.overrides`, since one method can satisfy requirements of two protocols): several trusted targets from one subject go through the same priority pass; the loser is denied or, within the margin, both are disputed. A wrongly resolved supertype name is the usual cause.
  - **Acyclic relationships** (`lang.inherits`, `fs.contains`, `lang.overrides`; not `lang.specializes`: `protocol D: SomeVC` with `SomeVC: D` is legal Swift): after the last classifier, each strongly connected component (Tarjan) disputes its weakest edge until no cycle is left — real code with an inheritance cycle does not compile. Like truth maintenance this is an overlay, reverted on the next change.
  - **Shapes** (`src/ontology/shapes.ts`, after SHACL): cardinality checks over the trusted graph with a severity (violation, warning, info) — functional and inverse-functional axioms become max-count shapes, plus "every file is in one directory", "every project type is declared by a file", "every screen is navigated to or hosted". Counts go in the header (`stats.shapes`), non-info ones in the build log.
  - **Rigidity** (OntoClean): concepts are `rigid` (L0–L2 kinds), `anti-rigid` (L3–L4 roles) or `derived-query` (`app.unreachable`, `app.test-only`: answers of a reachability query, materialised as labels and recomputed on every build). The validator refuses a kind that refines a role, and anything that refines a query answer. Vocabulary lines carry `rigidity` and `axioms`.
- A constraint's outcome is a pure function of the claims: every finding a constraint changed is recomputed from its claims whenever its node or pair changes, so overturning the winner restores the loser (PG-001).
- These constraints apply between symbols, never to file-level aggregate edges (discovery 3: 1,264 false disputes came from that).

Then **truth maintenance** (PG-007), once after the last classifier: a trusted finding stays trusted only when it is well-founded, that is, one of its supporting claims holds. A claim holds when it has no recorded dependencies, or when all of these are true: one of its `derivedFrom` inputs is well-founded (any one input is enough: merged claims list alternative inputs), every `requires` query is answered by a well-founded finding (the label or a refinement, as `hasLabel` answers it), and no `unless` query is answered by a trusted finding. This is a least fixpoint, so findings that only support each other do not keep each other alive (justification-based truth maintenance, Doyle 1979, with in- and out-lists). Out-lists are read against the reconciled status rather than well-foundedness, which keeps the iteration monotone (stratified negation). The rest become `conditional`, naming the lost inputs and changed conditions.

The context records `requires` and `unless` itself: the label queries a classifier made about the claim's own nodes since its previous claim about that node (a loop's guards for the candidate). Queries about the emitted label's own family on its subject ("already labelled?") are not conditions. A classifier may state them instead (`unify.labels` passes the queries each rule's condition made, through `ctx.queries`, so one rule's checks do not bind another rule's claim). Repeated sites of one claim keep only the conditions they share. Edge reads about specific endpoints are conditions too: `E|type|from|to` (an open endpoint is `*`), answered like `edges()` — a trusted edge of the type or a refinement between the endpoints. `edges(t, { from: x })` records whether x had any such edge (a disjunction over the result, never a conjunction of every edge returned), so a count or an alternative never over-binds. Labels from the supertype closure state theirs: exactly the `lang.specializes` edges on every path to a type giving the label (an edge with an alternative route is not a condition). A claim's own finding never violates its out-list. Simulated edge denials (2026-12-01): icecubes 12 denials → 43 conditional in 13 patterns, kickstarter 14 → 38 in 16, all real dependencies (a denied View conformance → the view label → its body-child and environment edges; a denied UIView superclass → its subview edges and component labels). Simulated engineer decisions (deny 12 sampled preconditions, assert 6 sampled guards; icecubes and kickstarter) made 113 findings conditional in 48 distinct (classifier, fact type, condition) patterns, all real dependencies when checked against the classifier code. Without decisions no finding is conditional on 5 apps, and claims grow 0.7–1.6%.

How each case the brief names is handled:

| Case | Handling |
|---|---|
| Several classifiers find the same label / relationship | Independent groups → `agreed`, confidence combined; the same group → counted once |
| Same finding, different confidences | Strongest claim per group; calibrated values replace stated ones where measured |
| Contradictory labels | Exclusivity constraint: clear margin decides, otherwise both `disputed` |
| Disagreement on existence | Affirm vs deny across groups: completeness, then margin, otherwise `disputed` |
| Disagreement on type | Exclusive relationship types (`inherits` / `conforms`): completeness, then margin |
| Disagreement on direction | A → B and B → A are separate facts. Both can be true (mutual navigation). Where the ontology forbids it (`acyclic`: inheritance, containment), the weakest edge of the cycle is disputed |
| Some classifiers cannot decide | `unknown` claims are kept and shown; they never count as denial |
| Higher layer depends on uncertain lower layer | Readers see trusted findings only, so nothing is derived from a disputed input. A classifier that chooses to read untrusted input must mark its claim `conditional` |

The policy is unit-tested case by case (`test/reconcile.test.ts`, including the knowledge-graph deck's ProfileCard example).

---

## 9. Unification

Specified with its full tables in [ONTOLOGY.md § Unification](ONTOLOGY.md#unification). The process in brief:

1. **Nodes.** For each rule (`src/ontology/unification.ts`): find nodes carrying a trusted `from` label, check the rule's condition, and claim the `app.*` label. The claim carries `derivedFrom`, `sourceSemantics`, `platform` and `rule`, at confidence min(ceiling, platform finding). Screens and navigators are unified before components, because a component is a UI construct with no screen, navigator or dialog finding.
2. **Relationships.** Subsumption: platform types refine unified ones (`ios.swiftui.sheet` IS-A `app.navigates-to`). Materialised edges carry `unified` plus normalised attributes (`presentation=sheet`). Multi-hop unified edges are derived claims with provenance (`ios.arch.flow`).
3. **No equivalent.** `noUnifiedEquivalent` with the reason, e.g. `ios.ib.custom-class` is an identity binding and `swift.extends-type` is not specialization.
4. **Semantic compatibility before naming.** Each relationship mapping states why the semantics are compatible. Each node rule states what the unified label loses: a TCA reducer unifies to the parent `app.state.holder`, because neither view model nor store fits.
5. **Contradictions** between unified interpretations are resolved by the same reconciliation, using unified `excludes`.
6. **Future platforms** add their own L2/L3 concepts and rules mapping to the same `app.*` vocabulary. The unified layer contains nothing iOS-specific.

### 9.1 Cross-platform relationships

Unification says that an iOS screen and an Android screen are both `Screen`. It cannot say that *this* Android screen is the port of *that* iOS screen: no one workspace's evidence shows it. The cross-platform family holds those statements:

- `x.corresponds-to`: A is the counterpart of B in another workspace or on another platform (attributes `method` = human | model | rule | name-match, and `confidence`, the asserter's own). Symmetric in meaning, stored once.
- `x.migrated-from` refines it: A was ported from B (B is the original). A query for `x.corresponds-to` matches it.

They are unified (L4) vocabulary in their own namespace, `x.*`, and the validator keeps them apart from `app.*`: they are only **asserted** (human or model classifiers), never derived by `unify.*`. Today only `human.assert` emits them, from `.portage/decisions.json` (`{ "subject": "t:Shop/CartScreen", "type": "x.migrated-from", "object": "shop-ios:t:Shop/CartViewController", "attrs": { "confidence": 0.9 } }`); `method` defaults to `human`.

**Global ids.** Node ids are workspace-local; `<workspace>:<id>` (`globalId`, the header's `workspace`, default the root folder's name) is unique across workspaces. A decision names a node of another workspace by that global id. It enters this graph as a **foreign node** `xw:<workspace>:<id>` (kind `external`, attributes `x.workspace` and `x.id`), and the edge points at it. The `xw:` prefix keeps foreign ids apart from every local id (`t:`, `file:`, `x:` …) whatever the workspace is called, and a foreign id is `xw:` plus exactly the global id it stands for, so merging graphs by global id joins it to the real node (`parseGlobalId` reads both forms). This workspace's own global ids resolve to its nodes. One end must be local; workspace names containing `:` cannot be referred to. The views keep only nodes with that view's labels, so a correspondence to a foreign node is in the full graph and the snapshot, not in the application view.

---

### 9a. Competency questions (PG-010)

The ontology's scope is fixed by the questions Portage asks of a graph (Grüninger & Fox; Noy & McGuinness), written as executable queries in `src/graph/competency.ts` and run as acceptance tests on the fixture app (`test/competency.test.ts`). There are 38: which screens exist and how the user reaches each one from an entry point (CQ01–06, CQ08–10), a screen's transitive closure (CQ07), state, services, I/O, data models and injection (CQ11–16), composition, callbacks and deep links (CQ17–19), module seams (CQ20), tests, unreachable code and previews (CQ21–22, CQ29), the files, targets, declarations, language facts, frameworks and public API a port has to account for (CQ23–25, CQ30–35), the L3 evidence behind the unified roles (CQ36), cross-workspace correspondence (CQ37), domains (CQ38), and what the graph is unsure of (CQ26). Each declares the vocabulary it reads. Every one of the 276 concepts and 115 relationship types serves some question, directly, as a refinement, or by a unification rule that projects it onto one, so nothing is a pruning candidate (the test fails when a new term serves no question).

Closure answers follow the relationships whose axioms say they compose (`transitive`: `lang.depends-on`, `app.depends-on`, `lang.specializes`) through a type's members, and say how much of the answer rests on files the compiler index did not cover. File nodes carry `fs.indexed` when the build had an index, so "this closure is 23% syntax-only" is computed, not guessed.

## 10. Efficiency and escalation

- Findings are recomputed lazily, only for facts touched since the last read. Constraints are rechecked only on the nodes and pairs those facts touch.
- One claim per (classifier, polarity, fact): repeated sites only add evidence.
- No model is called during a build. Disputed and conditional findings on facts that decide migration seams are written to `escalations.json` with their claims. These are screen, component, navigator, view model, store, coordinator, service, repository, data model, `navigates-to` and supertypes. Model role votes (`model.roles`, PG-094) are a separate correlation group fed from cached answers only. `portage-graph votes` asks Apex (thinking off: `reasoning_effort: none`) about the types the rules left without a role and the role findings in `review.json`, three blind votes per type (the type's source and compiler facts, never the rules' labels; each vote sees the batch in its own order with its own seed), and writes `.portage/model-votes.json` with the excerpt hash and model settings of every answer. The build emits a vote only when all three agree and the excerpt is unchanged; a type that already has a role is only confirmed. Research measured unanimous votes right 91–95% of the time and majority votes 39–51%, so only unanimous answers are used. Model navigation votes (`ios.model.navigation`, PG-096) use the same contract for navigation calls the rules left unresolved (`votes --navigation`, `.portage/model-nav-votes.json`): the candidates are the screens of the required kind the enclosing type names (never containers or the bare `UIViewController`), the excerpt is the enclosing member with the call marked, and a unanimous answer on an unchanged excerpt is an edge with `via: model`. Back calls are not asked: the back classifier runs after and derives presenters from these edges.
- **Evidence is checked mechanically before a claim enters the store.** A cited file must exist and a cited line must be within it. A claim whose every cited position fails is set aside and counted per classifier in the header (`stats.evidenceRejected`); failing positions are dropped from claims that keep others. On the 45-project corpus this rejects nothing; it guards against classifiers that cite stale or generated positions.
- **Review is ranked by impact, not only by disagreement.** `review.json` lists up to 100 trusted platform and architecture findings that touch a hub node (top 2% by trusted edges, at least 20) and rest on one independent classifier group, at most five per hub. Unanimous agreement among classifiers that share inputs cannot catch a shared mistake, and a mistake on a hub changes the most closures. `scripts/correlation.py` in the Discovery 6 corpus measures whether classifiers in different groups fail on the same items (lift over independence).
- The index store is read once per build (Kickstarter: 2,022 files, 612k occurrences in 0.9 s). The Swift helpers are built once and rebuilt incrementally when their source changes.

### 10a. What an agent reads: budgeted projections (PG-015 … PG-019, PG-070 … PG-073)

The graph lives in the harness; a model's context only ever holds a projection of it, cut to a token budget. Every agent-facing answer has one, and the budget is hard.
- **Counting.** No current Claude tokenizer is public, so budgets use a conservative estimate (`src/graph/budget.ts`): letter runs per 6, digits and ASCII punctuation runs per 3, newlines 1, other symbols 2, × 1.15. It was fitted on 1,512 strings cut from the library's own answers on four corpus apps and checked against o200k_base, cl100k_base and Anthropic's public tokenizer. On the 957 strings of 50+ tokens it never under-counts the largest of the three (lowest ratio 1.065, median 1.27); characters / 4, the earlier rule, under-counted 899 of them by up to 40%, so a "1,000-token" context really used up to 1,310 tokens. On six apps (912 whole answers at budgets 300–16,000) no answer exceeds its budget by any of the three. The estimate is additive over lines joined by newlines, so contexts fill line by line. An exact counter can be passed instead.
- **Every tool.** MCP list answers take `budget` (default 4,000) and `offset`: lists are cut in step until the JSON fits, `truncated` says how many items each lost and where the next part starts; an answer whose fixed part alone is over the budget says so instead. Before this, `neighbors` (depth 2) answered 30k tokens at the median, over Claude Code's 25k default limit for MCP answers.
- **Context** (`buildContext`): task presets `migrate` (what the focus needs: renders, navigation, calls, state, injection, persistence, events, I/O; outgoing), `impact` (what needs it; incoming) and `understand` (both ways, 2 hops), several foci sharing one budget, paging by `offset`. It ranks nearest first, then trusted, then most confident. It names the focus's static behaviour (its run-time relationships by type: possible, not observed) and groups what not to trust: disputed labels, untrusted edges, inferred (~) and conditional (?) relationships, facts read from syntax only. Summaries leave out labels implied by a shown refinement or named like a shown unified label: 9.8 reachable nodes fit a 1,000-token context on average (8.0 before).
- **Overview** (`buildOverview`): where an agent starts — size, index coverage, entry points, screens and where they navigate, navigators, state holders, services and data, most connected first, filled round-robin so every section is represented, with counts of what did not fit.
- **Pattern queries** (`matchPattern`, MCP `match`): start nodes by label, kind or name (or not a label), then steps over relationship types and their refinements, min..max hops, to nodes matching a constraint; every (start, end) pair with one shortest witness path. It covers the recursive closure and seam questions without a query language to learn.
- **Deltas that carry only what changed.** Claim ids are hashes of what makes a claim one claim (fact, classifier, polarity), not insertion numbers, and nodes compare as the snapshot writes them. Adding one function to NetNewsWire gave a 24 MB delta touching 6,690 nodes and 28,418 edges before, and 1,989 bytes (1 node and 1 edge added, 1 edge updated) after. A delta applies only at its `fromRevision` (`applyDelta(g, d, at, digest)`, `applyDeltas` in order; RevisionMismatch otherwise, also when the digest shows another build's revision), and `deltaFromNdjson` reads one back. A build only starts a new revision when the snapshot's content digest changes, and `--delta` keeps the chain (`deltas/<from>-<to>.ndjson`) with the claims added and removed, so a reader that missed a build can catch up and keep claims.ndjson in step.
- **Provenance in standard terms.** `portage-graph schema` writes `provenance.context.jsonld`, a JSON-LD context that reads claims, labels and edges as PROV-O (wasAttributedTo, wasDerivedFrom, used, generatedAtTime) over the existing field names.
- **Runtime on real graphs** (`eval/bench.ts`). Signal: 95k nodes and 305k edges, a 237 MB snapshot that loads in 1.0 s and holds 454 MB of heap; a typed two-hop query takes 2.5 µs at the median and a 1,000-token context 0.07 ms. That is about 1.7× the design deck's synthetic 100k-node graph (270 MB), because real nodes carry their claims and evidence.

---

## 11. Extending

- **New concept or relationship.** Add it to `src/ontology/` with a definition, detection routes, valid endpoints and classifiers. `npm test` validates. `portage-graph docs` regenerates the catalogs and `docs/ontology.ttl`, the same ontology in OWL 2 (Turtle) with SKOS labels and definitions and the claim model in PROV-O terms (a claim is a `prov:Entity` attributed to a classifier, `derivedFrom` is `prov:wasDerivedFrom`). Concepts become classes (`excludes` → `owl:disjointWith`), relationships object properties with their characteristics; acyclicity and rigidity are annotations, and endpoint labels are not asserted as domains (a reasoner would read them as entailments). Checked 2026-12-01 with rdflib and an OWL 2 RL closure (owlrl): 3,144 triples, no dangling references, no unsatisfiable class.
- **New framework.** Add rows to `src/ios/frameworks.ts` (external type → module, kind, concepts, supertypes). App-private UI frameworks belong in a user table, not built in.
- **New classifier.** Add a catalog entry (group, method, inputs, completeness, limitations), list it on the concepts and relationships it may emit, and implement it in its pack (`Classifier<IosFacts>` for iOS). A plugin passed in `BuildOptions.classifiers` reads every active pack's facts by platform id. It is reconciled with the built-ins and never overrides them silently.
- **New platform.** A `PlatformPack` (`src/platform/pack.ts`) carries everything platform-specific a build needs:
  - detection, an extractor that adds to the shared node registry, classifiers, unification hooks, occurrence spans and prepare;
  - `languages`: the node languages it produces (`GraphNode.language` is any lower-case name in the schema; a build's registry accepts only its active packs' languages);
  - `structure`: its structural namespaces (iOS: `swift`, `objc`), which the review queue treats like the core `fs`, `lang`, `build`;
  - `calibration`: measured cells for its own classifiers (§7), and `crossChecks`: which of its classifiers check which, for the agreement counts the cells are measured from;
  - its own build options, by augmenting `PackOptions` from its module (iOS adds `indexStore`, `useRecordedIndex`, `exclude`), so `BuildOptions` never imports a platform;
  - its vocabulary, with that scope, building on `core` vocabulary: concepts and relationships, L3 twins (`platformTwins(...)`), unification rules (screen, navigator and route rules read L3 usage evidence only; each rule reads one platform) and catalog entries. iOS's is built into `src/ontology/` with its id in `PLATFORM_IDS`; a pack registered at run time brings it in `ontology` (`PlatformOntology`, with `extends` for a platform that builds on another's graph, as Expo does on React Native), and `registerPack` adds it all-or-nothing through `extendOntology` and `validateOntology()`.

  Test code in the shared views is whatever unifies to `app.test` (`testLabels()`), so a platform's test frameworks need no list in shared code. The validator and `validatePacks()` check that the pieces agree. Graph construction, reconciliation, unification, views and snapshots need no change. The MCP server takes what it says about a platform from the active packs: the files it watches (`watches`), the example labels and namespaces in its tool descriptions and the labels the unknowns tool lists (`agentVocabulary`), and the platform names in its instructions. `prepare` (building a compiler index) is the one iOS-only command, and its usage says so. `test/stub-pack.ts` is a minimal second pack (three concepts, one relationship, unification to `app.screen` and `app.test`, a language, a structure namespace and an analyzer over `test/fixtures/StubApp`), registered only by `test/pack-boundary.test.ts`, which checks this boundary.

---

## 12. What is deliberately not done

- **Build steps beyond the standard ones.** `prepare` runs pod install, XcodeGen / Tuist generation and template copies (§2), never installs a tool and never writes outside the repository. Secrets, service configuration (GoogleService-Info.plist), a file the README says to create elsewhere, and fixes to the project itself (a script phase that breaks on a space in the path) are reported, not done. Projects that need more pass an explicit `--index`, or build syntax-only. tvOS / watchOS / visionOS schemes are not built (simulator runtimes are often missing).
- **Build-free index** (swiftc with stub modules). Measured in research to improve edges (recall 0.68 → 0.82) but not roles. It is a proposed classifier in the same correlation group as the index.
- **Objective-C references.** With an index, method bodies are read: `objc.index.references` records message sends, class references, constructions and property reads / writes from clang's index. Without one, only declarations, supertypes and lexical references (`objc.text.*`). Messages to `id` and through `performSelector:` are not resolved to a class. Their precision is measured by the precision audit's `objc-l1` stratum (RESULTS), and index calls with the Dynamic role are inferences (`dispatch: dynamic`).
- **Runtime evidence and joint whole-graph inference.** Proposed (`ios.runtime.trace`). The constraint pass is the deterministic subset of joint inference. A runtime navigation truth needs each app driven through its screens on a simulator (an XCUITest per app that logs `viewDidAppear` transitions); none of the corpus apps ships such a test, and writing one per app is the work, so it is not done yet (critique T14).
- **A relationship hierarchy with several parents.** Concepts allow several IS-A parents; relationships keep one `parent`. The critique's example, a tab that also pushes, is two edges (one `ios.swiftui.tab`, one push), which the store keeps apart, not one relationship with two meanings; no relationship type in the current data has been found to need two parents, but that is a judgement, not a measurement, and the field can become a list when one does. Core source relationships stay a separate tree under `lang.depends-on` (§9; `app.depends-on`'s definition says so).
- **Dimension as a second axis.** `dimension` stays a facet derived from the layer (L0 physical … L3/L4 architectural); only `domain` is declared explicitly (`behavioral` is deferred and the validator refuses concepts in it). It is read by the MCP server's per-dimension answers, so it is kept, but it is never set where the layer already says it.
- **Streaming the index per file.** Measured on Kickstarter, the 3.7–4.2 GB peak was snapshot writing (graph and claims, 170 MB each, held as line arrays and joined strings), not the index: written in 1 MB chunks the peak is 2.3 GB (PG-040), and the index takes 710 MB with one copy of each string (PG-041; was 1,020 MB). What remains is classification (claims and facts, ~1.3 GB heap). Streaming occurrences per file would change the index reader's contract (cross-file joins on USRs) for a part that is no longer the peak, so it is not done.
- **A full OWL / RDF store.** The ontology is exported to OWL 2 / SKOS / PROV-O (`docs/ontology.ttl`); the library keeps its own store. A learned label model (Snorkel, Dawid–Skene) waits for more judged data than the precision audit has (§7).
- **Presentations whose content is written inline** (`.sheet { NavigationStack { List { … } } }`, `NavigationLink { Form { … } } label: { … }`, a sheet showing the presenter's own builder property). No navigation edge is drawn, deliberately. `app.navigates-to` says "using A can take the user to screen B", and its target must be a type, function, file, resource or external: inline content is none of these, so every available target says something false. The presenter itself (a self-loop with an `inline` attribute) would claim A navigates to A and make A "presented content"; a toolbar button or row inside the content is a part, not the screen (the edge removed in the precision audit); the enclosing `body` property is A's own rendering, not the sheet's. The semantically right form is a node for the anonymous screen (kind `inline-content`, identified by file and position, labelled `app.screen`, with `ios.swiftui.sheet` from the presenter and the content's body children under it). That is a new node kind across the store, shapes, viewer and MCP server and is not done in this round. The corpus counts 12 such types as navigation misses (Home Assistant 10: six sheets, four links; TCA 1; Pulse 1, a popover).
- **A switch-dispatch wrapper and its cases** (`AC_Helper/Sheet`, presented by `.sheet(item:) { Sheet(sheetType: $0) }`, whose body switches over the item and shows one view per case). By `app.screen`'s definition ("presented content") the wrapper is a screen, and it stays one; the precision audit's judges called it a generic wrapper, but the definition decides, not the judgement. What the graph misses is the other half: each case view is the whole presented content for its case, so it is navigated to as a whole too, yet it is labelled only `app.component` (a body child of the wrapper). Treating the cases of a switch-only body of a presented view as hosted screens is the fix; it changes screen and component labels corpus-wide and is left for a round that can judge those changes.
