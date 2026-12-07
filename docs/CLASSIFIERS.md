# Portage Graph — iOS Classifier Catalog

**Generated** from `src/classifiers/catalog.ts` and the ontology by `portage-graph docs`. What a classifier *emits* is computed from the ontology (each concept and relationship lists its classifiers), so the two catalogs cannot drift. Measured accuracy is in `eval/RESULTS.md`.

A **classifier** assigns labels or identifies typed relationships and states them as claims with confidence and evidence. An **analyzer** (extractor) discovers facts: the project reader, the swift-syntax helper, the index reader, the Objective-C and Interface Builder readers. Classifiers read analyzer facts and earlier classifiers' trusted findings. They never write the graph.

| Classifier | Layers | Target | Method | Group | Status | Emits |
|---|---|---|---|---|---|---|
| [`ios.fs.files`](#iosfsfiles) | L0 | both | filesystem | filesystem | implemented | 31 labels, 1 relationships |
| [`ios.fs.generated`](#iosfsgenerated) | L0 | node | text | filesystem | implemented | 1 labels, 0 relationships |
| [`ios.fs.test-paths`](#iosfstest-paths) | L0 | node | manifest | manifest | implemented | 1 labels, 0 relationships |
| [`ios.resources.contents`](#iosresourcescontents) | L0 | both | manifest | manifest | implemented | 10 labels, 4 relationships |
| [`ios.entitlements.usage`](#iosentitlementsusage) | L2 | edge | text | structure | implemented | 0 labels, 1 relationships |
| [`ios.sirikit.intents`](#iossirikitintents) | L2 | node | rule | rules | implemented | 1 labels, 0 relationships |
| [`ios.manifest.xcodeproj`](#iosmanifestxcodeproj) | L0 | both | manifest | manifest | implemented | 22 labels, 7 relationships |
| [`ios.manifest.swiftpm`](#iosmanifestswiftpm) | L0 | both | manifest | manifest | implemented | 10 labels, 5 relationships |
| [`ios.manifest.plist`](#iosmanifestplist) | L0, L2 | both | manifest | manifest | implemented | 1 labels, 3 relationships |
| [`ios.project.kind`](#iosprojectkind) | L0 | node | manifest | manifest | implemented | 4 labels, 0 relationships |
| [`swift.syntax.decls`](#swiftsyntaxdecls) | L1 | both | syntax | syntax | implemented | 27 labels, 6 relationships |
| [`swift.index.symbols`](#swiftindexsymbols) | L1 | node | index | compiler | implemented | 15 labels, 0 relationships |
| [`swift.index.relations`](#swiftindexrelations) | L1 | edge | index | compiler | implemented | 0 labels, 6 relationships |
| [`swift.index.references`](#swiftindexreferences) | L1 | edge | index | compiler | implemented | 0 labels, 7 relationships |
| [`swift.syntax.supertypes`](#swiftsyntaxsupertypes) | L1 | edge | resolution | syntax | implemented | 0 labels, 4 relationships |
| [`swift.syntax.references`](#swiftsyntaxreferences) | L1 | edge | resolution | syntax | implemented | 0 labels, 5 relationships |
| [`swift.dynamic-references`](#swiftdynamic-references) | L1 | both | syntax | syntax | implemented | 2 labels, 4 relationships |
| [`swift.concurrency`](#swiftconcurrency) | L1 | both | syntax | syntax | implemented | 2 labels, 1 relationships |
| [`swift.rule.conformance`](#swiftruleconformance) | L1 | node | rule | rules | implemented | 7 labels, 0 relationships |
| [`swift.macro.expansion`](#swiftmacroexpansion) | L1 | both | rule | syntax | implemented | 16 labels, 4 relationships |
| [`swift.index.macros`](#swiftindexmacros) | L1 | both | index | compiler | implemented | 1 labels, 3 relationships |
| [`objc.text.decls`](#objctextdecls) | L1 | both | text | objc-text | implemented | 6 labels, 8 relationships |
| [`objc.text.references`](#objctextreferences) | L1 | edge | text | objc-text | implemented | 0 labels, 4 relationships |
| [`objc.index.references`](#objcindexreferences) | L1 | both | index | compiler | implemented | 4 labels, 15 relationships |
| [`ios.rule.framework-supertypes`](#iosruleframework-supertypes) | L2 | node | rule | rules | implemented | 56 labels, 0 relationships |
| [`ios.rule.framework-attributes`](#iosruleframework-attributes) | L2 | node | syntax | syntax | implemented | 24 labels, 0 relationships |
| [`ios.rule.framework-members`](#iosruleframework-members) | L2 | node | rule | syntax | implemented | 4 labels, 0 relationships |
| [`ios.ib.storyboard`](#iosibstoryboard) | L2 | both | ib-xml | ib | implemented | 3 labels, 4 relationships |
| [`ios.swiftui.composition`](#iosswiftuicomposition) | L2 | edge | syntax | syntax | implemented | 0 labels, 4 relationships |
| [`ios.swiftui.navigation`](#iosswiftuinavigation) | L2 | edge | syntax | syntax | implemented | 0 labels, 7 relationships |
| [`ios.swiftui.state`](#iosswiftuistate) | L2 | edge | syntax | syntax | implemented | 0 labels, 6 relationships |
| [`ios.uikit.composition`](#iosuikitcomposition) | L2 | edge | syntax | syntax | implemented | 0 labels, 6 relationships |
| [`ios.delegate.wiring`](#iosdelegatewiring) | L2 | edge | syntax | syntax | implemented | 0 labels, 2 relationships |
| [`ios.io.facilities`](#iosiofacilities) | L2 | edge | index | compiler | implemented | 0 labels, 5 relationships |
| [`ios.model.navigation`](#iosmodelnavigation) | L2 | edge | model | llm | implemented | 0 labels, 9 relationships |
| [`ios.navigation.back`](#iosnavigationback) | L2 | edge | rule | rules | implemented | 0 labels, 3 relationships |
| [`ios.uikit.navigation`](#iosuikitnavigation) | L2 | edge | syntax | syntax | implemented | 0 labels, 6 relationships |
| [`ios.ui.events`](#iosuievents) | L2 | both | syntax | syntax | implemented | 1 labels, 3 relationships |
| [`ios.notifications`](#iosnotifications) | L1, L2 | both | syntax | syntax | implemented | 1 labels, 3 relationships |
| [`ios.di.injection`](#iosdiinjection) | L2 | edge | syntax | syntax | implemented | 0 labels, 2 relationships |
| [`ios.tca.rules`](#iostcarules) | L2 | edge | syntax | syntax | implemented | 0 labels, 2 relationships |
| [`ios.deeplink.rules`](#iosdeeplinkrules) | L2 | edge | syntax | syntax | implemented | 0 labels, 2 relationships |
| [`ios.arch.screens`](#iosarchscreens) | L3 | node | structure | structure | implemented | 7 labels, 0 relationships |
| [`ios.arch.containers`](#iosarchcontainers) | L3 | node | rule | structure | implemented | 4 labels, 0 relationships |
| [`ios.arch.state-holders`](#iosarchstate-holders) | L3 | node | structure | structure | implemented | 4 labels, 0 relationships |
| [`ios.arch.coordinators`](#iosarchcoordinators) | L3 | both | structure | structure | implemented | 3 labels, 1 relationships |
| [`ios.arch.dependencies`](#iosarchdependencies) | L3 | edge | derived | structure | implemented | 0 labels, 3 relationships |
| [`ios.arch.reach`](#iosarchreach) | L3 | node | structure | structure | implemented | 2 labels, 0 relationships |
| [`ios.arch.errors`](#iosarcherrors) | L3 | node | rule | structure | implemented | 1 labels, 0 relationships |
| [`ios.arch.flow`](#iosarchflow) | L3 | edge | derived | structure | implemented | 0 labels, 1 relationships |
| [`ios.arch.data`](#iosarchdata) | L3 | node | structure | structure | implemented | 9 labels, 0 relationships |
| [`ios.arch.services`](#iosarchservices) | L3 | node | structure | structure | implemented | 2 labels, 0 relationships |
| [`ios.arch.di`](#iosarchdi) | L3 | node | structure | structure | implemented | 1 labels, 0 relationships |
| [`ios.arch.tests`](#iosarchtests) | L3 | node | rule | manifest | implemented | 2 labels, 0 relationships |
| [`ios.naming.roles`](#iosnamingroles) | L3 | node | naming | naming | implemented | 4 labels, 0 relationships |
| [`unify.labels`](#unifylabels) | L4 | node | derived | derived | implemented | 37 labels, 0 relationships |
| [`unify.reach`](#unifyreach) | L4 | node | structure | derived | implemented | 8 labels, 0 relationships |
| [`unify.relationships`](#unifyrelationships) | L4 | edge | derived | derived | implemented | 0 labels, 21 relationships |
| [`model.roles`](#modelroles) | L4 | node | model | llm | implemented | 20 labels, 0 relationships |
| [`model.domain`](#modeldomain) | L4 | node | model | llm | implemented | 1 labels, 0 relationships |
| [`human.assert`](#humanassert) | L0, L1, L2, L3, L4 | both | human | human | implemented | 0 labels, 2 relationships |
| [`swift.buildfree.index`](#swiftbuildfreeindex) | L1 | edge | index | compiler | proposed | 0 labels, 0 relationships |
| [`objc.index`](#objcindex) | L1 | both | index | compiler | proposed | 0 labels, 0 relationships |
| [`ios.runtime.trace`](#iosruntimetrace) | L4 | edge | structure | runtime | proposed | 0 labels, 0 relationships |

**Correlation groups.** Claims from one group count once in reconciliation: all syntax rules read one parse, and samples of one model are one opinion. Independent agreement needs two groups, for example `syntax` and `compiler`.

## ios.fs.files

**File kinds** — Label files and folders by kind from their path and extension; record containment.

- Layers: L0.filesystem; scope ios; target both; status **implemented**
- Method: filesystem; correlation group: `filesystem`; expected reliability: exact; complete for: file kind of every walked file
- Inputs — facts: file list; labels: —; relationships: —
- Strategy: filesystem. Alternatives: —
- Limitations: Info.plist files are recognised by name or by INFOPLIST_FILE; other plists are not config.
- Emits labels: `fs.directory`, `fs.file`, `fs.source`°, `fs.source.swift`, `fs.source.objc`°, `fs.source.objc-header`, `fs.source.c`°, `fs.source.cpp`°, `fs.source.metal`°, `fs.resource`°, `fs.resource.storyboard`, `fs.resource.xib`, `fs.resource.asset-catalog`, `fs.resource.strings`, `fs.resource.coredata-model`°, `fs.resource.font`, `fs.resource.media`, `fs.config`°, `fs.config.info-plist`, `fs.config.entitlements`, `fs.config.xcconfig`, `fs.config.privacy-manifest`, `fs.config.storekit`°, `fs.resource.intent-definition`°, `fs.config.test-plan`, `fs.manifest`°, `fs.manifest.pbxproj`°, `fs.manifest.package-swift`, `fs.manifest.cocoapods`°, `fs.manifest.xcscheme`°, `fs.vendored`
- Emits relationships: `fs.contains`

## ios.fs.generated

**Generated code** — Mark generated sources (Swift and the C family) and the types they declare, naming the generator: header signatures, generator build phases, generator file names and folders.

- Layers: L0.filesystem; scope ios; target node; status **implemented**
- Method: text; correlation group: `filesystem`; expected reliability: high
- Inputs — facts: file head (first 2 KB), pbxproj shell-script build phases; labels: —; relationships: —
- Strategy: heuristic. Alternatives: index (files the build wrote (DerivedSources) are outside the workspace and surface as swift:Unresolved instead)
- Limitations: Generated files without a marker, a conventional name or a build phase that lists them as outputs are missed. Package build-tool plugins (SwiftGenPlugin, SwiftProtobufPlugin) write into the build folder, not the workspace: nothing to mark.
- Emits labels: `fs.generated`

## ios.fs.test-paths

**Test sources** — Mark files compiled only into test targets; fall back to test folder / name conventions for unclaimed files.

- Layers: L0.filesystem; scope ios; target node; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: high
- Inputs — facts: target membership, product types; labels: —; relationships: —
- Strategy: manifest. Alternatives: heuristic (folder and file-name conventions only)
- Limitations: Test helpers compiled into the app target are not test sources.
- Emits labels: `fs.test-source`

## ios.resources.contents

**Resource contents** — What resource bundles and tables declare: asset catalog entries, localized string keys (one node per table and key), Core Data entities and their classes, entitlement keys, SiriKit intent definitions and the types Xcode generates from them.

- Layers: L0.filesystem; scope ios; target both; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: exact
- Inputs — facts: .xcassets folders, .strings / .stringsdict / .xcstrings, .xcdatamodel contents; labels: —; relationships: —
- Strategy: manifest. Alternatives: —
- Limitations: Keys built at runtime and assets loaded from bundles outside catalogs are not declarations here.
- Emits labels: `fs.asset`°, `fs.asset.image`, `fs.asset.color`, `fs.asset.app-icon`, `fs.asset.symbol`, `fs.asset.data`, `fs.string-key`, `fs.data-entity`°, `fs.entitlement`, `fs.intent-definition`°
- Emits relationships: `build.declares-url-scheme`, `fs.declares-resource`, `build.generates`°, `fs.represented-by`°

## ios.entitlements.usage

**Entitled identifiers in code** — Code that writes an app group, keychain access group or iCloud container identifier from the project's entitlements as a string literal.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: text; correlation group: `structure`; expected reliability: high
- Inputs — facts: entitlements, Swift and Objective-C sources; labels: —; relationships: —
- Strategy: text. Alternatives: —
- Limitations: Identifiers assembled at runtime or read from Info.plist are not seen.
- Emits relationships: `ios.uses-entitlement`

## ios.sirikit.intents

**SiriKit intent handlers** — Types conforming to a handler protocol Xcode generates from an .intentdefinition.

- Layers: L2.framework; scope ios; target node; status **implemented**
- Method: rule; correlation group: `rules`; expected reliability: high
- Inputs — facts: —; labels: —; relationships: `lang.conforms`
- Strategy: hybrid. Alternatives: —
- Limitations: —
- Emits labels: `ios.sirikit.intent-handler`°

## ios.manifest.xcodeproj

**Xcode projects** — Read project.pbxproj (via plutil): targets, product types, sources, synchronized folders, resources, build settings, dependencies, package products.

- Layers: L0.filesystem; scope ios; target both; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: exact; complete for: target membership of files listed in a project
- Inputs — facts: project.pbxproj; labels: —; relationships: —
- Strategy: manifest. Alternatives: index (the index store's unit files say which module compiled each file)
- Limitations: Bazel / Buck / Tuist-generated trees without a committed project have no targets; files are unclaimed.
- Emits labels: `build.project`°, `build.project.xcode`, `build.target`°, `build.target.application`, `build.target.app-clip`°, `build.target.watch-app`°, `build.target.app-extension`°, `build.target.app-extension.widget`, `build.target.app-extension.share`, `build.target.app-extension.notification`, `build.target.app-extension.intents`°, `build.target.app-extension.messages`°, `build.target.framework`, `build.target.library`°, `build.target.bundle`°, `build.target.unit-tests`, `build.target.ui-tests`°, `build.target.tool`, `build.module`, `build.external-module`°, `build.external-module.apple`, `build.external-module.package`
- Emits relationships: `build.declares-target`, `build.compiles`, `build.bundles`, `build.produces`, `build.depends-on`, `build.embeds`, `build.configured-by`

## ios.manifest.swiftpm

**Swift packages** — Read Package.swift as text (never executed): targets, products, dependencies, paths.

- Layers: L0.filesystem; scope ios; target both; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: high
- Inputs — facts: Package.swift; labels: —; relationships: —
- Strategy: manifest. Alternatives: manifest (`swift package dump-package` (exact, but executes project code))
- Limitations: Manifests computed by loops or functions are partly unread; reported as issues.
- Emits labels: `build.project`°, `build.project.swift-package`, `build.target`°, `build.target.package`°, `build.target.package.library`, `build.target.package.executable`°, `build.target.package.test`, `build.target.package.macro`°, `build.target.package.plugin`°, `build.module`
- Emits relationships: `build.declares-target`, `build.compiles`, `build.bundles`, `build.produces`, `build.depends-on`

## ios.manifest.plist

**Info.plist entry points** — Read Info.plist: extension point and principal class, main storyboard, scene delegate class, URL schemes.

- Layers: L0.filesystem, L2.framework; scope ios; target both; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: exact
- Inputs — facts: Info.plist (plutil); labels: `ios.uikit.view-controller`, `ios.swiftui.view`; relationships: —
- Strategy: manifest. Alternatives: —
- Limitations: $(PRODUCT_MODULE_NAME).Class is resolved by stripping the module prefix.
- Emits labels: `ios.extension.principal`
- Emits relationships: `build.principal-class`, `build.declares-url-scheme`, `ios.manifest.root`

## ios.project.kind

**Project kind** — Decide what the workspace ships: app, SDK, both, tooling (shipped vs sample vs internal vs build-mirror deliverables).

- Layers: L0.filesystem; scope ios; target node; status **implemented**
- Method: manifest; correlation group: `manifest`; expected reliability: high
- Inputs — facts: targets, package products, podspecs, XCFramework scripts; labels: —; relationships: —
- Strategy: manifest. Alternatives: LLM (README reading for intent (not needed so far))
- Limitations: Monorepos with several shipped apps are 'app'; per-deliverable kinds are in the attributes.
- Emits labels: `build.kind.app`, `build.kind.sdk`°, `build.kind.app-and-sdk`°, `build.kind.tooling`°

## swift.syntax.decls

**Swift declarations** — Declarations, members, attributes, modifiers, property wrappers, imports, extensions from swift-syntax; the module's public interface (lang.exports of public / open types and members, with @_spi groups and Objective-C visibility).

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: exact; complete for: declarations in parsed Swift files (checked: `swift.struct`, `swift.class`, `swift.enum`, `swift.typealias`, `swift.protocol`, `swift.actor`, `swift.property`, `swift.method`, `swift.initializer`, `swift.enum-case`, `swift.function`; affirm when parsed-file)
- Inputs — facts: swift-syntax tree; labels: —; relationships: —
- Strategy: AST. Alternatives: AST (tree-sitter-swift: rejected, failed on up to 18% of modern Swift files (round 1)); index (index definitions (kinds only, no attributes))
- Limitations: #if branches are all read (inactive configurations included). Exports follow written modifiers: an open class's overrides of SDK members without a modifier, and @usableFromInline, are not listed; `public` in an app target is listed as written.
- Emits labels: `swift.type`°, `swift.class`, `swift.struct`, `swift.enum`, `swift.protocol`, `swift.actor`, `swift.typealias`, `swift.function`, `swift.method`, `swift.initializer`, `swift.property`, `swift.property.stored`, `swift.property.computed`, `swift.property.static`, `swift.enum-case`, `swift.property.wrapped`, `swift.main-entry`, `swift.global-actor`°, `swift.main-actor`, `swift.global-actor-type`°, `swift.nonisolated`, `swift.async`, `swift.objc-exposed`, `swift.property-wrapper-type`, `swift.result-builder`°, `swift.macro-expanded`, `swift.sendable.unchecked`
- Emits relationships: `lang.depends-on`°, `lang.declares`, `lang.has-member`, `swift.extends-type`, `lang.exports`, `lang.imports`

## swift.index.symbols

**Index definitions** — Definition occurrences from the compiler index: USR, kind, module of every declaration, matched to syntax declarations.

- Layers: L1.language; scope ios; target node; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: exact; complete for: declarations in indexed files (checked: `swift.struct`, `swift.class`, `swift.enum`, `swift.typealias`, `swift.protocol`, `swift.actor`, `swift.property`, `swift.method`, `swift.initializer`, `swift.enum-case`, `swift.function`; affirm when indexed-file)
- Inputs — facts: index store; labels: —; relationships: —
- Strategy: index. Alternatives: LSP (SourceKit-LSP: same data, one request per symbol, 19–57 s, nothing cold (round 1))
- Limitations: Only files the indexed scheme compiled. Needs a successful build (prepare) or an existing DerivedData index.
- Emits labels: `swift.type`°, `swift.class`, `swift.struct`, `swift.enum`, `swift.protocol`, `swift.actor`, `swift.typealias`, `swift.function`, `swift.method`, `swift.initializer`, `swift.property`, `swift.property.stored`, `swift.property.computed`, `swift.property.static`, `swift.enum-case`

## swift.index.relations

**Index supertypes and overrides** — Inheritance, conformance and override relations from the compiler index (type-checked, cross-module, macro conformances included when the build ran the macro).

- Layers: L1.language; scope ios; target edge; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: exact; complete for: supertypes of types defined in indexed files (checked: `lang.inherits`, `lang.conforms`, `lang.overrides`, `lang.implements-requirement`; affirm when indexed-file; deny when indexed-file and outside-inactive-if)
- Inputs — facts: index store; labels: —; relationships: `lang.specializes`
- Strategy: index. Alternatives: AST (syntax supertypes + name resolution (swift.syntax.supertypes))
- Limitations: Conformances added by macros are missing if the macro never ran.
- Emits relationships: `lang.depends-on`°, `lang.specializes`°, `lang.inherits`, `lang.conforms`, `lang.overrides`, `lang.implements-requirement`

## swift.index.references

**Index references** — Resolved references, calls, constructions, property reads/writes from the compiler index, attributed to the enclosing declaration.

- Layers: L1.language; scope ios; target edge; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: exact; complete for: references between indexed files (checked: `lang.references`, `lang.calls`, `lang.instantiates`, `lang.reads`, `lang.writes`; affirm when indexed-file; deny when indexed-file and outside-inactive-if)
- Inputs — facts: index store; labels: —; relationships: `lang.calls`, `lang.instantiates`, `lang.references`
- Strategy: index. Alternatives: AST (syntax name resolution: F1 0.73–0.89 vs index (round 2), 51–70% recall on large apps (round 3)); index (build-free index: swiftc -c batch with stub modules (recall 0.82 vs 0.68 syntax on Wikipedia; proposed here))
- Limitations: Dynamic dispatch through protocols resolves to the protocol requirement, not the implementation.
- Emits relationships: `lang.depends-on`°, `lang.references`, `lang.instantiates`, `lang.calls`, `lang.reads`°, `lang.writes`°, `lang.has-type`

## swift.syntax.supertypes

**Syntax supertypes** — Inheritance / conformance from inheritance clauses of types and extensions, resolved by name (scoped: nested, same module, imported modules, framework table).

- Layers: L1.language; scope ios; target edge; status **implemented**
- Method: resolution; correlation group: `syntax`; expected reliability: high
- Inputs — facts: swift-syntax declarations, module map; labels: —; relationships: —
- Strategy: AST. Alternatives: index (swift.index.relations (preferred when present))
- Limitations: Class vs protocol for an unknown external name is decided by the framework table, else by position (first item of a class clause is the superclass when it is not a known protocol).
- Emits relationships: `lang.depends-on`°, `lang.specializes`°, `lang.inherits`, `lang.conforms`

## swift.syntax.references

**Syntax references** — Type references, constructions and calls attributed to the enclosing declaration by the parser, resolved by scoped name lookup. Fallback where the index has nothing; precision-first.

- Layers: L1.language; scope ios; target edge; status **implemented**
- Method: resolution; correlation group: `syntax`; expected reliability: medium
- Inputs — facts: swift-syntax references, symbol table; labels: —; relationships: —
- Strategy: AST. Alternatives: index (swift.index.references (preferred)); LSP (rejected: cost)
- Limitations: Member calls through properties and inferred types are unresolved (recall). Same-named types in different modules need the import set.
- Emits relationships: `lang.depends-on`°, `lang.references`, `lang.instantiates`, `lang.calls`, `lang.has-type`

## swift.dynamic-references

**Dynamic references and unresolved names** — Mark code that reaches things by runtime names, link literal names to the declarations and resources they name (selectors the runtime performs become calls with dispatch=selector, in Swift and Objective-C), record method swizzling (objc.swizzles), and mark type names the index cannot explain as unresolved instead of guessing them.

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: exact
- Inputs — facts: call sites of runtime-name APIs, index occurrences, resource contents, Objective-C runtime sites (lexical); labels: —; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: Names assembled from pieces are reported, never resolved. Unresolved names need an index (without one every SDK name would look unresolved).
- Emits labels: `swift.dynamic-reference`, `swift.unresolved`°
- Emits relationships: `lang.loads-resource`, `lang.references-by-name`°, `lang.calls`, `objc.swizzles`°

## swift.concurrency

**Concurrency** — Awaited calls that can suspend (an async callee, or a hop into another declared isolation) with both sides' declared isolation, and code that starts unstructured or detached tasks.

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: calls inside await (swift-syntax), async declarations, isolation attributes and modifiers, Task call sites; labels: —; relationships: `lang.calls`
- Strategy: AST. Alternatives: index (the index does not record await or isolation)
- Limitations: Isolation inherited through protocols or superclasses, and the build's default actor isolation, are not followed: `crosses` is stated only where both sides declare theirs. async let and implicitly awaited calls are not recorded.
- Emits labels: `swift.creates-task`, `swift.creates-detached-task`°
- Emits relationships: `swift.awaits`

## swift.rule.conformance

**Standard-library conformances** — Codable, Error, Identifiable, Sendable, NSObject exposure from the transitive supertype closure.

- Layers: L1.language; scope ios; target node; status **implemented**
- Method: rule; correlation group: `rules`; expected reliability: high
- Inputs — facts: —; labels: —; relationships: `lang.specializes`
- Strategy: framework-rules. Alternatives: —
- Limitations: Synthesised conformances (e.g. enums without associated values are Hashable) are not labels.
- Emits labels: `swift.objc-exposed`, `swift.codable`°, `swift.codable.decodable`, `swift.codable.encodable`, `swift.error`, `swift.identifiable`, `swift.sendable`

## swift.macro.expansion

**Macro expansion** — Materialise what known macros generate (hidden key types, registrars, backing storage, preview / test registration types, added conformances) as generated nodes linked to the annotated declaration.

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: rule; correlation group: `syntax`; expected reliability: high
- Inputs — facts: attached / freestanding macros on declarations, imports; labels: —; relationships: —
- Strategy: framework-rules. Alternatives: index (the compiler index records the expansions' definitions and conformances when the build ran the macros: it confirms (agreed) the table's output); AST (running the macro plugins (swift-syntax macro expansion): exact, but executes project-provided code)
- Limitations: Only macros in the table (src/ios/macros.ts); unknown macros are recorded as swift.macro-expanded on their declaration and nothing is generated. Generated names are the readable form; the compiler's mangled names (#Preview, @Test) are matched to index definitions by position.
- Emits labels: `swift.type`°, `swift.class`, `swift.struct`, `swift.enum`, `swift.protocol`, `swift.actor`, `swift.typealias`, `swift.function`, `swift.method`, `swift.initializer`, `swift.property`, `swift.property.stored`, `swift.property.computed`, `swift.property.static`, `swift.enum-case`, `swift.macro-generated`
- Emits relationships: `lang.declares`, `lang.has-member`, `swift.expands-to`, `lang.conforms`

## swift.index.macros

**Index macro expansions** — Discover every macro expansion the compiler recorded, for any macro: definitions whose demangled name says which macro expansion produced them, and implicit members reported on a type's macro attribute line. Confirms the table's predictions in indexed files and denies the ones the compiler never produced.

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: exact; complete for: macro expansions in indexed files (checked: `swift.macro-generated`, `swift.expands-to`, `lang.has-member`, `lang.declares`; affirm when indexed-file; deny when indexed-file)
- Inputs — facts: index store (implicit definitions), demangled names, declaration attributes and ranges; labels: —; relationships: —
- Strategy: index. Alternatives: framework-rules (the macro expansion table (swift.macro.expansion): works without an index, only for macros it knows)
- Limitations: Needs an index; files the indexed scheme did not compile are left to the table. Readable member names from an unknown member macro are attributed by attribute line; with several unknown macros on one declaration the attribute order is used.
- Emits labels: `swift.macro-generated`
- Emits relationships: `lang.declares`, `lang.has-member`, `swift.expands-to`

## objc.text.decls

**Objective-C reader** — @interface / @protocol / categories with supertypes and protocol lists from .h/.m/.mm, read lexically; types a framework or library target declares in a Public header are exported (lang.exports).

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: text; correlation group: `objc-text`; expected reliability: high
- Inputs — facts: Objective-C sources; labels: —; relationships: —
- Strategy: text. Alternatives: index (clang's index over the same index store (proposed: exact, needs a build)); AST (libclang (needs header search paths))
- Limitations: No preprocessor: macros that declare classes are missed. No method bodies: references come from objc.index.references when an index exists. Public headers come from Xcode header attributes and SwiftPM publicHeadersPath; a podspec's public_header_files is not read.
- Emits labels: `objc.type`°, `objc.class`°, `objc.category`°, `objc.protocol`°, `objc.enum`°, `objc.struct`°
- Emits relationships: `lang.depends-on`°, `lang.specializes`°, `lang.declares`, `lang.has-member`, `lang.inherits`, `lang.conforms`, `lang.exports`, `lang.imports`

## objc.text.references

**Objective-C lexical references** — Project and SDK type names each Objective-C method mentions, and [X alloc] / [X new] constructions, read lexically from .m / .mm and attributed to the method (or the class when the index gives no member nodes).

- Layers: L1.language; scope ios; target edge; status **implemented**
- Method: text; correlation group: `objc-text`; expected reliability: medium
- Inputs — facts: Objective-C sources, symbol table; labels: —; relationships: —
- Strategy: text. Alternatives: index (objc.index.references (exact; confirms or denies these in indexed files))
- Limitations: No preprocessor: names in inactive #if branches count. Types only: messages are not resolved to methods without the index.
- Emits relationships: `lang.depends-on`°, `lang.references`, `lang.instantiates`, `lang.calls`

## objc.index.references

**Objective-C index** — Objective-C members, message sends, class references, constructions ([X alloc] / [X new]), property reads / writes, supertypes, overrides and protocol implementations from clang's index in the same index store, attributed to the containing method; members a Public header of a framework or library target declares are exported (lang.exports).

- Layers: L1.language; scope ios; target both; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: exact; complete for: references in indexed Objective-C files (checked: `lang.specializes`, `lang.depends-on`, `lang.declares`, `lang.has-member`, `objc.function`, `objc.enum-case`, `objc.method`, `objc.property`; affirm when indexed-file; deny when indexed-file and outside-inactive-if)
- Inputs — facts: index store (Objective-C files); labels: —; relationships: `lang.instantiates`, `lang.references`
- Strategy: index. Alternatives: text (objc.text.decls and the lexical readers (declarations, navigation, delegates) work without a build); AST (libclang (needs header search paths))
- Limitations: Messages to id or through performSelector: are not resolved to a class. C functions and enums declared in the project have no nodes yet.
- Emits labels: `objc.method`°, `objc.enum-case`°, `objc.function`°, `objc.property`°
- Emits relationships: `lang.depends-on`°, `lang.specializes`°, `lang.declares`, `lang.has-member`, `lang.inherits`, `lang.conforms`, `lang.overrides`, `lang.implements-requirement`, `lang.references`, `lang.instantiates`, `lang.calls`, `lang.reads`°, `lang.writes`°, `lang.has-type`, `lang.exports`

## ios.rule.framework-supertypes

**Framework supertypes** — Label types by the framework types they reach in the transitive supertype closure (table in frameworks.ts: SwiftUI, UIKit, Combine, Core Data, WidgetKit, AppIntents, XCTest, Texture, GRDB, Realm, TCA).

- Layers: L2.framework; scope ios; target node; status **implemented**
- Method: rule; correlation group: `rules`; expected reliability: exact; complete for: framework labels of types whose supertypes are fully resolved
- Inputs — facts: —; labels: —; relationships: `lang.specializes`
- Strategy: framework-rules. Alternatives: LLM (not needed: exact given the closure)
- Limitations: App-private UI frameworks (Telegram ComponentFlow) need a user table entry.
- Emits labels: `ios.swiftui.view`, `ios.swiftui.native-view`, `ios.swiftui.view-modifier`, `ios.swiftui.toolbar-content`°, `ios.swiftui.style`, `ios.swiftui.shape`°, `ios.swiftui.layout`, `ios.swiftui.app`, `ios.swiftui.scene`°, `ios.swiftui.environment-key`, `ios.swiftui.preference-key`°, `ios.swiftui.representable`°, `ios.swiftui.representable.view`, `ios.swiftui.representable.view-controller`, `ios.swiftui.hosting-controller`°, `ios.swiftui.preview-provider`, `ios.uikit.view-controller`, `ios.uikit.view-controller.navigation`, `ios.uikit.view-controller.tab-bar`, `ios.uikit.view-controller.split`°, `ios.uikit.view-controller.page`°, `ios.uikit.view-controller.table`, `ios.uikit.view-controller.collection`, `ios.uikit.view-controller.alert`°, `ios.uikit.view`, `ios.uikit.view.table-cell`, `ios.uikit.view.collection-cell`, `ios.uikit.view.control`, `ios.uikit.view.scroll`, `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`, `ios.external.delegate`°, `ios.thirdparty.delegate`, `ios.framework.delegate`, `ios.uikit.delegate`, `ios.uikit.data-source`, `ios.combine.observable-object`, `ios.observation.observable`, `ios.coredata.managed-object`°, `ios.grdb.record`°, `ios.realm.object`°, `ios.tca.reducer`°, `ios.tca.dependency-client`°, `ios.widgetkit.widget`, `ios.widgetkit.widget-bundle`, `ios.widgetkit.timeline-provider`, `ios.widgetkit.timeline-entry`, `ios.activitykit.attributes`°, `ios.appintents.intent`, `ios.sirikit.intent`°, `ios.sirikit.intent-response`°, `ios.appintents.entity`, `ios.appintents.shortcuts-provider`, `ios.extension.principal`, `ios.xctest.case`, `ios.texture.node`°

## ios.rule.framework-attributes

**Framework attributes** — Labels from attributes and macros: @Observable, @Model, @Reducer, @DependencyClient, @Suite/@Test, #Preview, property wrappers, @IBOutlet/@IBAction, EnvironmentValues entries.

- Layers: L2.framework; scope ios; target node; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: exact
- Inputs — facts: attributes, macros; labels: —; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: A project wrapper with the same name as a SwiftUI wrapper is assumed to be SwiftUI's when SwiftUI is imported.
- Emits labels: `ios.swiftui.environment-entry`, `ios.swiftui.preview`, `ios.swiftui.dynamic-property`°, `ios.swiftui.state`, `ios.swiftui.state-object`, `ios.swiftui.observed-object`, `ios.swiftui.environment-object`°, `ios.swiftui.environment`, `ios.swiftui.binding`, `ios.swiftui.bindable`, `ios.swiftui.app-storage`, `ios.swiftui.scene-storage`°, `ios.swiftui.focus-state`, `ios.swiftui.namespace`, `ios.swiftdata.query`, `ios.uikit.ib-outlet`, `ios.uikit.ib-action`, `ios.combine.published`, `ios.observation.observable`, `ios.observation.tracked`, `ios.swiftdata.model`, `ios.tca.reducer`°, `ios.tca.dependency-client`°, `ios.swift-testing.suite`

## ios.rule.framework-members

**Framework members** — Members whose meaning the SDK defines: SwiftUI body and view builders, UIKit lifecycle overrides, app / scene delegate lifecycle methods.

- Layers: L2.framework; scope ios; target node; status **implemented**
- Method: rule; correlation group: `syntax`; expected reliability: exact
- Inputs — facts: member names, modifiers, attributes, types; labels: `ios.swiftui.view`, `ios.swiftui.app`, `ios.swiftui.scene`, `ios.swiftui.view-modifier`, `ios.uikit.view-controller`, `ios.uikit.view`, `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: Members of extensions on SDK types have no project owner and are not labelled.
- Emits labels: `ios.swiftui.view-builder`, `ios.swiftui.body`, `ios.uikit.lifecycle-method`, `ios.uikit.app-lifecycle-method`

## ios.ib.storyboard

**Interface Builder** — Storyboard / xib scenes with custom classes, initial scene, segues (show, present, popover, detail, embed, relationship), outlets.

- Layers: L2.framework; scope ios; target both; status **implemented**
- Method: ib-xml; correlation group: `ib`; expected reliability: exact; complete for: segues declared in storyboards
- Inputs — facts: storyboard / xib XML; labels: —; relationships: —
- Strategy: framework-rules. Alternatives: —
- Limitations: performSegue(withIdentifier:) call sites are not linked to segues yet.
- Emits labels: `ios.ib.scene`, `ios.ib.initial-scene`, `ios.ib.nib-view`
- Emits relationships: `ios.ib.custom-class`, `ios.ib.outlet`, `ios.ib.segue`°, `ios.ib.embed`

## ios.swiftui.composition

**SwiftUI composition** — Body children, view-builder children, tabs, navigation-stack roots, scene roots, from the parser's view-builder sites resolved to view types.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: view-builder sites; labels: `ios.swiftui.app`, `ios.swiftui.layout`, `ios.swiftui.preview`, `ios.swiftui.preview-provider`, `ios.swiftui.scene`, `ios.swiftui.style`, `ios.swiftui.toolbar-content`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.uikit.view-controller`, `ios.widgetkit.widget`; relationships: `ios.swiftui.sheet`, `ios.swiftui.full-screen-cover`, `ios.swiftui.popover`, `ios.swiftui.navigation-link`, `ios.swiftui.navigation-destination`, `ios.swiftui.route-push`, `ios.uikit.present`, `ios.uikit.push`
- Strategy: AST. Alternatives: index (index constructor references give the target type exactly (joined by position))
- Limitations: Views passed in as generic content or closures are not followed to their call sites.
- Emits relationships: `ios.swiftui.body-child`, `ios.swiftui.scene-root`, `ios.swiftui.tab`°, `ios.swiftui.stack-root`

## ios.swiftui.navigation

**SwiftUI navigation** — NavigationLink, navigationDestination, sheet, fullScreenCover, popover and a NavigationStack's destination closure: the view constructed in the destination part of each call; NavigationLink(value:) paired with the navigationDestination(for:) registered for the value's type; TCA NavigationLink(state:) to the view that runs that feature's store.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: navigation sites; labels: `ios.swiftui.app`, `ios.swiftui.scene`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.swiftui.toolbar-content`, `ios.swiftui.style`, `ios.swiftui.layout`, `ios.widgetkit.widget`, `ios.uikit.view-controller`; relationships: `ios.tca.store-of`
- Strategy: AST. Alternatives: hybrid (route enums: follow the `view` / `destination` builder of the route type)
- Limitations: Destinations built by a router function in another type are reached through the route type, not directly. Route values set or pushed in code (`router.sheet = .x`, `router.navigate(to: .x)`, `path.append(.x)`) are matched to the `case .x:` branch of the registration for their declared type; values whose type cannot be read (an untyped `NavigationPath`, a value passed through a variable) get no edge.
- Emits relationships: `ios.swiftui.registers-route`, `ios.swiftui.navigation-link`, `ios.swiftui.navigation-destination`, `ios.swiftui.route-push`, `ios.swiftui.sheet`, `ios.swiftui.full-screen-cover`, `ios.swiftui.popover`

## ios.swiftui.state

**SwiftUI state and environment** — Ownership and observation of state holders through property wrappers; environment provision and consumption.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: wrapped properties, modifier sites; labels: `ios.combine.observable-object`, `ios.observation.observable`, `ios.swiftui.view`; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: @Environment(\.keyPath) values are not linked to their EnvironmentKey type.
- Emits relationships: `ios.swiftui.owns-state-object`, `ios.swiftui.state-observable`, `ios.swiftui.observes-object`, `ios.swiftui.reads-environment-object`°, `ios.swiftui.environment-type`, `ios.swiftui.provides-environment`

## ios.uikit.composition

**UIKit composition** — addSubview / addChild / cell registration / hosting root views / representable wrapping / view-model holding.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: call sites, stored properties; labels: `ios.swiftui.view`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: `lang.conforms`
- Strategy: AST. Alternatives: index (constructor references by position)
- Limitations: Views created in one function and added in another are linked only through a stored property.
- Emits relationships: `ios.uikit.add-subview`, `ios.uikit.add-child`, `ios.uikit.registers-cell`, `ios.swiftui.hosts-root-view`, `ios.swiftui.wraps-uikit`, `ios.uikit.holds-view-model`

## ios.delegate.wiring

**Delegate wiring** — Delegate / data-source assignments (`tableView.delegate = self`, Objective-C `self.x.delegate = self` and `setDelegate:`): the assigned object's type calls back the delegate; delegate properties typed by a protocol.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: assignment sites, local bindings, stored properties, Objective-C delegate assignments, index occurrences; labels: `ios.uikit.view-controller`; relationships: `lang.inherits`
- Strategy: hybrid. Alternatives: —
- Limitations: Without index data the receiver's type must be named by a local, parameter, property or a known inherited UIKit property (Objective-C: a property, instance variable or local declaration); the index names it from the property occurrence at the assignment (its receiver, else the class declaring the property). A type made its own delegate is wired to the class declaring the property.
- Emits relationships: `ios.uikit.delegate-wired`, `ios.uikit.declares-delegate`

## ios.io.facilities

**I/O facilities** — The networking, database, key-value, keychain and file APIs a type references directly (from the index's references to SDK and package types), with read / write from the calls it makes; @AppStorage, @FetchRequest and @Query properties.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: index; correlation group: `compiler`; expected reliability: high
- Inputs — facts: index references to external types, call references, property wrappers; labels: —; relationships: `lang.references`, `lang.calls`, `lang.instantiates`, `lang.has-type`
- Strategy: index. Alternatives: AST (names of the API types in the source)
- Limitations: Objective-C code is not indexed: its I/O is not linked. Read / write is from the method names the type calls, not per call site.
- Emits relationships: `ios.io.network`, `ios.io.database`, `ios.io.key-value`, `ios.io.keychain`, `ios.io.file`

## ios.model.navigation

**Model navigation votes** — Where a navigation call (push, present, show, sheet, cover, popover, NavigationLink, navigationDestination) the rules left unresolved goes: a language model (Apex, thinking off) reads the enclosing code and picks the target from a closed list of candidate screens the graph offers (screens of the required kind the enclosing type names), 3 blind votes, asked offline by `portage-graph votes --navigation` and cached in .portage/model-nav-votes.json. The build reads only the cache: a unanimous answer on an unchanged excerpt is an edge, nothing else.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: model; correlation group: `llm`; expected reliability: medium
- Inputs — facts: .portage/model-nav-votes.json, source excerpt; labels: `ios.swiftui.view`, `ios.uikit.view-controller`; relationships: —
- Strategy: LLM. Alternatives: human (an engineer's decision (.portage/decisions.json) records an edge the votes leave open)
- Limitations: Only call sites with at least one candidate are asked: a target the enclosing type never names (a parameter, a factory elsewhere) stays unresolved. Test, preview and vendored code is not asked. Back calls are not asked: the back classifier, which runs after this one, derives them from the forward edges (including these). Votes are one correlation group, however many samples. Containers (navigation, tab, split, hosting controllers) and the bare UIViewController are never candidates: the screen shown is the root, and when the root is not named the answer is unknown. NavigationLink value forms (`value:`, a route value first) are not asked: their closure is the label, the destination is decided by navigationDestination.
- Emits relationships: `ios.swiftui.navigation-link`, `ios.swiftui.navigation-destination`, `ios.swiftui.sheet`, `ios.swiftui.full-screen-cover`, `ios.swiftui.popover`, `ios.uikit.push`, `ios.uikit.present`, `ios.uikit.show-detail`°, `ios.uikit.present-dialog`

## ios.navigation.back

**Back navigation** — Where a screen returns the user: storyboard unwind segues to the controller declaring the unwind action; dismiss(animated:) / popViewController / popToRootViewController (Swift and Objective-C) and SwiftUI's dismiss action to the screens the graph knows show the screen.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: rule; correlation group: `rules`; expected reliability: medium
- Inputs — facts: call sites, storyboard unwind segues, Objective-C navigation sites, source text (switch cases); labels: `ios.swiftui.view`, `ios.uikit.view-controller`, `ios.swiftui.preview-provider`, `ios.arch.screen`, `ios.arch.container.navigation-stack`, `ios.arch.container.tabs`, `ios.arch.container.split`, `ios.arch.container.pager`; relationships: `app.navigates-to`, `ios.ib.custom-class`, `ios.swiftui.body-child`, `ios.swiftui.stack-root`, `lang.conforms`, `ios.uikit.add-subview`, `ios.uikit.add-child`, `ios.uikit.registers-cell`
- Strategy: hybrid. Alternatives: —
- Limitations: The return target of dismiss / pop is whoever showed the screen at run time: only presenters the graph knows are listed, so a screen shown only from an unresolved site gets no edge. A screen dismissing another controller (`picker.dismiss(animated:)`) returns to itself only when the graph knows it showed that controller.
- Emits relationships: `ios.ib.unwind`°, `ios.uikit.dismiss`, `ios.swiftui.dismiss`

## ios.uikit.navigation

**UIKit navigation** — push / present / showDetail / root assignment, with the target resolved from the argument (construction, local variable, factory call, stored property, inline navigation controller root); performSegue(withIdentifier:) resolved through the storyboard segue of the calling class's scene; functions that show a controller they are handed resolved at each caller; controllers built from a metatype chosen from data.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: call sites, local bindings, storyboard segues; labels: `ios.swiftui.view`, `ios.uikit.view-controller`; relationships: `lang.calls`
- Strategy: AST. Alternatives: index (the index's type of the argument expression is not stored; a constructor occurrence by position is)
- Limitations: A controller passed through parameters is resolved at the wrapper's callers (three levels); through stored closures it is not.
- Emits relationships: `ios.uikit.root`, `ios.uikit.push`, `ios.uikit.present`, `ios.uikit.show-detail`°, `ios.uikit.present-dialog`, `ios.ib.segue`°

## ios.ui.events

**UI event handlers** — Which method handles a UI element's events: target-action (addTarget / target:action: initializers / #selector), SwiftUI Button(action: method), @IBAction methods.

- Layers: L2.framework; scope ios; target both; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: call sites, declarations; labels: `ios.uikit.view-controller`, `ios.uikit.view`, `ios.swiftui.view`; relationships: —
- Strategy: AST. Alternatives: index (the index records the selector's method reference at the #selector site)
- Limitations: Closure handlers (UIAction, Button { … }) run code inline: their calls are the behavior, not a handler edge. Storyboard / xib actions start at the control that sends them (the outlet property holding it, or the control element); an @IBAction whose wiring is not found is attributed to its owner, and an action sent to the First Responder has no static receiver.
- Emits labels: `ios.ib.control`°
- Emits relationships: `ios.uikit.target-action`, `ios.swiftui.button-action`, `ios.ib.action`

## ios.notifications

**Notifications and key-value observing** — Key-value observing of a property by key path (Swift and Objective-C), and NotificationCenter events in Swift and Objective-C: who posts and who observes each notification name (its raw name, through constants, locals and properties; an Objective-C NSString constant means its value in both languages); a name known only at run time is marked as a dynamic reference.

- Layers: L1.language, L2.framework; scope ios; target both; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: medium
- Inputs — facts: call sites, Objective-C runtime sites (lexical), Objective-C NSString constants; labels: —; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: A name computed at run time or passed in as a parameter is unknown and recorded as such (swift:DynamicReference). Notifications posted by the system (UIApplication.didBecomeActiveNotification) have no poster in the workspace.
- Emits labels: `swift.dynamic-reference`
- Emits relationships: `ios.notification.posts`, `ios.notification.observes`, `ios.kvo.observes`

## ios.di.injection

**Injection** — Initializer injection of project types; TCA @Dependency.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: initializer parameters, stored properties; labels: —; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: Third-party DI containers (Swinject, Factory, Resolver) registrations are not read.
- Emits relationships: `ios.init-injection`, `ios.tca.dependency`°

## ios.tca.rules

**TCA composition** — Reducer composition (Scope / ifLet / forEach) and views holding a Store of a reducer.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: medium
- Inputs — facts: call sites, stored properties; labels: `ios.swiftui.view`, `ios.tca.reducer`; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: Child reducers referenced by key path only (Scope(state: \.child)) are resolved through the state's property type.
- Emits relationships: `ios.tca.scope`°, `ios.tca.store-of`°

## ios.deeplink.rules

**Deep links** — onOpenURL / onContinueUserActivity and open-URL delegate methods.

- Layers: L2.framework; scope ios; target edge; status **implemented**
- Method: syntax; correlation group: `syntax`; expected reliability: high
- Inputs — facts: modifier sites, method names; labels: `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`; relationships: —
- Strategy: AST. Alternatives: —
- Limitations: The URL → screen mapping inside the handler is not followed.
- Emits relationships: `ios.swiftui.on-open-url`, `ios.uikit.open-url-delegate`

## ios.arch.screens

**Screens** — Which UI types are screens, and by which route; embedded controllers.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: high
- Inputs — facts: —; labels: `ios.arch.container.navigation-stack`, `ios.arch.container.pager`, `ios.arch.container.split`, `ios.arch.container.tabs`, `ios.arch.screen`, `ios.ib.scene`, `ios.swiftui.app`, `ios.swiftui.preview-provider`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: `app.hosts`, `app.navigates-to`, `app.renders`, `build.principal-class`, `ios.ib.custom-class`, `lang.inherits`, `lang.instantiates`
- Strategy: graph-structure. Alternatives: LLM (role votes on open cases (Apex, 3 votes, unanimous 0.9) — cached answers as a second correlation group); heuristic (names (*Screen, *ViewController): weak prior only)
- Limitations: Screens reached only through runtime-chosen factories or string-keyed instantiation are missed.
- Emits labels: `ios.arch.screen`°, `ios.arch.screen.swiftui-destination`, `ios.arch.screen.view-controller`, `ios.arch.screen.storyboard-scene`°, `ios.arch.screen.hosted-view`, `ios.arch.screen.wrapped-controller`°, `ios.arch.embedded-controller`

## ios.arch.containers

**Navigation containers** — Stack / tab / split / pager containers from supertypes and body roots.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: rule; correlation group: `structure`; expected reliability: high
- Inputs — facts: body roots; labels: `ios.ib.scene`, `ios.swiftui.view`, `ios.uikit.view-controller.navigation`, `ios.uikit.view-controller.page`, `ios.uikit.view-controller.split`, `ios.uikit.view-controller.tab-bar`; relationships: `ios.swiftui.full-screen-cover`, `ios.swiftui.navigation-destination`, `ios.swiftui.navigation-link`, `ios.swiftui.popover`, `ios.swiftui.route-push`, `ios.swiftui.sheet`, `ios.swiftui.stack-root`, `ios.swiftui.tab`, `ios.uikit.present`, `ios.uikit.push`
- Strategy: framework-rules. Alternatives: —
- Limitations: —
- Emits labels: `ios.arch.container.navigation-stack`, `ios.arch.container.tabs`, `ios.arch.container.split`°, `ios.arch.container.pager`°

## ios.arch.state-holders

**State holders** — View models (owned or observed by UI), environment-shared stores, TCA features.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: high
- Inputs — facts: —; labels: `ios.combine.observable-object`, `ios.observation.observable`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.tca.reducer`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: `app.injects`, `app.observes-state`, `app.owns-state`, `app.provides`, `lang.conforms`
- Strategy: graph-structure. Alternatives: heuristic (*ViewModel / *Store names)
- Limitations: A view model created by a parent and passed as a plain stored property is seen only through the parent's construction site.
- Emits labels: `ios.arch.view-model.observable`, `ios.arch.view-model.reactive`, `ios.arch.environment-state`, `ios.arch.tca.feature`°

## ios.arch.coordinators

**Coordinators and routers** — Non-UI types that perform navigation; route value types; observable routers.

- Layers: L3.architecture; scope ios; target both; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: medium
- Inputs — facts: stored properties; labels: `ios.combine.observable-object`, `ios.observation.observable`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: `ios.swiftui.navigation-destination`, `ios.swiftui.registers-route`, `ios.uikit.present`, `ios.uikit.push`, `ios.uikit.root`, `ios.uikit.show-detail`
- Strategy: graph-structure. Alternatives: heuristic (name *Coordinator / *Router only: precision about 0.5)
- Limitations: A coordinator that only delegates to child coordinators, with no push of its own, is seen only by name.
- Emits labels: `ios.arch.coordinator`, `ios.arch.router`, `ios.arch.route`
- Emits relationships: `ios.arch.coordinator-starts`°

## ios.arch.dependencies

**Dependencies between roles** — Read the source graph's calls and references at type level (members roll up to their type) and keep those between two project types that both carry a platform role, as ios.arch.calls / ios.arch.uses, so the unified graph gets them through the platform layer.

- Layers: L3.architecture; scope ios; target edge; status **implemented**
- Method: derived; correlation group: `structure`; expected reliability: high
- Inputs — facts: —; labels: —; relationships: `ios.arch.coordinator-starts`, `ios.arch.navigates-via-call`, `ios.ib.action`, `ios.ib.custom-class`, `ios.ib.embed`, `ios.ib.outlet`, `ios.ib.segue`, `ios.ib.unwind`, `ios.init-injection`, `ios.io.database`, `ios.io.file`, `ios.io.key-value`, `ios.io.keychain`, `ios.io.network`, `ios.manifest.root`, `ios.kvo.observes`, `ios.notification.observes`, `ios.notification.posts`, `ios.swiftui.body-child`, `ios.swiftui.button-action`, `ios.swiftui.dismiss`, `ios.swiftui.environment-type`, `ios.swiftui.full-screen-cover`, `ios.swiftui.hosts-root-view`, `ios.swiftui.navigation-destination`, `ios.swiftui.navigation-link`, `ios.swiftui.observes-object`, `ios.swiftui.on-open-url`, `ios.swiftui.owns-state-object`, `ios.swiftui.popover`, `ios.swiftui.provides-environment`, `ios.swiftui.reads-environment-object`, `ios.swiftui.registers-route`, `ios.swiftui.route-push`, `ios.swiftui.scene-root`, `ios.swiftui.sheet`, `ios.swiftui.stack-root`, `ios.swiftui.state-observable`, `ios.swiftui.tab`, `ios.swiftui.wraps-uikit`, `ios.tca.dependency`, `ios.tca.scope`, `ios.tca.store-of`, `ios.uikit.add-child`, `ios.uikit.add-subview`, `ios.uikit.declares-delegate`, `ios.uikit.delegate-wired`, `ios.uikit.dismiss`, `ios.uikit.holds-view-model`, `ios.uikit.open-url-delegate`, `ios.uikit.present`, `ios.uikit.present-dialog`, `ios.uikit.push`, `ios.uikit.registers-cell`, `ios.uikit.root`, `ios.uikit.show-detail`, `ios.uikit.target-action`, `ios.uses-entitlement`, `lang.calls`, `lang.instantiates`, `lang.reads`, `lang.references`, `lang.specializes`, `lang.writes`
- Strategy: graph-structure. Alternatives: —
- Limitations: Only as complete as the source graph's resolved references (index or syntax resolution).
- Emits relationships: `ios.arch.calls`, `ios.arch.uses`, `ios.arch.specializes`

## ios.arch.reach

**Reach** — Types referenced only from test code, and types nothing in the workspace, Interface Builder or the manifest references and no framework entry explains (the iOS reading of source dependencies).

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: medium
- Inputs — facts: —; labels: `ios.appintents.entity`, `ios.appintents.intent`, `ios.appintents.shortcuts-provider`, `ios.coredata.managed-object`, `ios.extension.principal`, `ios.swift-testing.suite`, `ios.swiftui.app`, `ios.swiftui.environment-key`, `ios.swiftui.preference-key`, `ios.swiftui.preview-provider`, `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`, `ios.widgetkit.widget`, `ios.widgetkit.widget-bundle`, `ios.xctest.case`, `swift.dynamic-reference`, `swift.main-entry`, `swift.objc-exposed`; relationships: `app.depends-on`, `build.principal-class`, `ios.ib.custom-class`, `lang.depends-on`
- Strategy: graph-structure. Alternatives: —
- Limitations: Reflection, selectors and string-keyed instantiation reach code statically invisible.
- Emits labels: `ios.arch.test-only`, `ios.arch.unreachable`

## ios.arch.errors

**Error models** — Types conforming to Error that are not UI, not services and not test code.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: rule; correlation group: `structure`; expected reliability: high
- Inputs — facts: —; labels: `swift.error`, `ios.arch.service`, `ios.swiftui.view`, `ios.uikit.view-controller`; relationships: —
- Strategy: framework-rules. Alternatives: —
- Limitations: —
- Emits labels: `ios.arch.data.model.error`

## ios.arch.flow

**Navigation through calls** — Derive app.navigates-to from a UI type to the screen that a function it calls pushes / presents (one or two call hops, through coordinators and helpers).

- Layers: L3.architecture; scope ios; target edge; status **implemented**
- Method: derived; correlation group: `structure`; expected reliability: medium
- Inputs — facts: —; labels: `ios.arch.coordinator`, `ios.arch.router`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: `ios.swiftui.full-screen-cover`, `ios.swiftui.navigation-destination`, `ios.swiftui.navigation-link`, `ios.swiftui.popover`, `ios.swiftui.route-push`, `ios.swiftui.sheet`, `ios.uikit.present`, `ios.uikit.push`, `ios.uikit.root`, `ios.uikit.show-detail`, `lang.calls`
- Strategy: graph-structure. Alternatives: —
- Limitations: Needs resolved calls (index); with syntax only, calls are matched by name and argument labels.
- Emits relationships: `ios.arch.navigates-via-call`

## ios.arch.data

**Data roles** — API clients, databases, key-value and file stores (by the APIs they call), repositories (wrap a data source), data models (Codable / persistence / error types used across boundaries).

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: medium
- Inputs — facts: references to Apple / third-party data APIs; labels: `ios.arch.coordinator`, `ios.arch.di.container`, `ios.arch.environment-state`, `ios.arch.router`, `ios.arch.tca.feature`, `ios.arch.view-model.observable`, `ios.arch.view-model.reactive`, `ios.coredata.managed-object`, `ios.swiftdata.model`, `ios.swiftui.app`, `ios.swiftui.preview-provider`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`, `ios.uikit.view`, `ios.uikit.view-controller`, `swift.codable`, `swift.error`; relationships: `ios.init-injection`, `lang.calls`, `lang.conforms`, `lang.instantiates`, `lang.references`
- Strategy: graph-structure. Alternatives: LLM (data-model boundary judgments)
- Limitations: Data-model recall is low against model-made labels (0.33–0.43 in v0.3); definitions differ on UI-state structs.
- Emits labels: `ios.arch.persistence-stack`, `ios.arch.data.repository`, `ios.arch.data.source`°, `ios.arch.data.source.api`, `ios.arch.data.source.database`, `ios.arch.data.source.key-value`, `ios.arch.data.source.file`, `ios.arch.data.model`, `ios.arch.data.model.dto`

## ios.arch.services

**Behaviour services** — A class or actor with no other role that has methods, uses two or more project types and is used by others.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: medium
- Inputs — facts: —; labels: `ios.arch.service`, `ios.combine.observable-object`, `ios.coredata.managed-object`, `ios.framework.delegate`, `ios.observation.observable`, `ios.swiftdata.model`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.data-source`, `ios.uikit.view`, `ios.uikit.view-controller`, `swift.codable`; relationships: `lang.calls`, `lang.conforms`, `lang.inherits`, `lang.instantiates`, `lang.references`
- Strategy: graph-structure. Alternatives: heuristic (Service/Manager/Client names)
- Limitations: Precision ~0.8 on a random sample in v0.3; generated code and value transformers excluded.
- Emits labels: `ios.arch.service`, `ios.arch.service.use-case`

## ios.arch.di

**DI containers** — Types that hold many service-typed properties and are passed to many others.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: structure; correlation group: `structure`; expected reliability: medium
- Inputs — facts: —; labels: `ios.arch.coordinator`, `ios.arch.environment-state`, `ios.arch.router`, `ios.arch.view-model.observable`, `ios.arch.view-model.reactive`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`, `swift.codable`; relationships: `ios.init-injection`, `lang.references`
- Strategy: graph-structure. Alternatives: —
- Limitations: —
- Emits labels: `ios.arch.di.container`

## ios.arch.tests

**Tests and mocks** — Test code and test doubles.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: rule; correlation group: `manifest`; expected reliability: high
- Inputs — facts: —; labels: `fs.test-source`, `ios.swift-testing.suite`, `ios.xctest.case`; relationships: `lang.specializes`
- Strategy: framework-rules. Alternatives: —
- Limitations: —
- Emits labels: `ios.arch.test`, `ios.arch.test.mock`

## ios.naming.roles

**Naming priors** — Weak role priors from type names (…Service, …Repository, …Interactor, …Container). Never decisive alone against structure.

- Layers: L3.architecture; scope ios; target node; status **implemented**
- Method: naming; correlation group: `naming`; expected reliability: low
- Inputs — facts: type names; labels: `ios.arch.test`, `ios.extension.principal`, `ios.swiftui.app`, `ios.swiftui.view`, `ios.swiftui.view-modifier`, `ios.texture.node`, `ios.uikit.view`, `ios.uikit.view-controller`; relationships: —
- Strategy: heuristic. Alternatives: —
- Limitations: Folder conventions were measured at 0.73 accuracy and lowered overall accuracy (discovery 3); names only fire where no structural rule did.
- Emits labels: `ios.arch.service`, `ios.arch.service.use-case`, `ios.arch.data.repository`, `ios.arch.di.container`

## unify.labels

**Label unification** — Derive unified node labels from trusted platform findings using the unification rules; keep provenance.

- Layers: L4.application; scope unified; target node; status **implemented**
- Method: derived; correlation group: `derived`; expected reliability: high
- Inputs — facts: —; labels: `ios.arch.screen`, `ios.swiftui.preview`, `swift.main-entry`; relationships: `app.hosts`, `app.navigates-to`, `ios.swiftui.body-child`, `ios.uikit.add-child`, `ios.uikit.add-subview`, `ios.uikit.registers-cell`
- Strategy: framework-rules. Alternatives: —
- Limitations: Unified confidence never exceeds the platform finding's.
- Emits labels: `app.ui`°, `app.screen`, `app.component`, `app.navigator`°, `app.navigator.stack`, `app.navigator.tabs`, `app.navigator.split`°, `app.navigator.pager`°, `app.dialog`°, `app.ui.builder`°, `app.preview`, `app.navigation.coordinator`, `app.route`, `app.state.holder`°, `app.state.holder.view-model`, `app.state.holder.store`, `app.service`, `app.service.use-case`, `app.data.repository`, `app.data.source`°, `app.data.source.api`, `app.data.source.database`, `app.data.source.key-value`, `app.data.source.file`, `app.data.model`, `app.data.model.dto`, `app.data.model.entity`, `app.data.model.error`, `app.di.container`, `app.test`, `app.test.mock`, `app.entry.app`, `app.entry.lifecycle`, `app.entry.extension`, `app.entry.intent`, `app.test-only`, `app.unreachable`

## unify.reach

**Reach** — Entry points, root views, navigation destinations, deep-link handlers, test-only and unreachable code.

- Layers: L4.application; scope unified; target node; status **implemented**
- Method: structure; correlation group: `derived`; expected reliability: high
- Inputs — facts: —; labels: `ios.uikit.app-delegate`, `ios.uikit.scene-delegate`; relationships: `app.depends-on`, `app.handles-deeplink`
- Strategy: graph-structure. Alternatives: —
- Limitations: Reflection, selectors and string keys reach code invisibly: unreachable is a hint.
- Emits labels: `app.entry`°, `app.entry.app`, `app.entry.lifecycle`, `app.entry.extension`, `app.entry.intent`, `app.root-view`, `app.navigation-destination`, `app.deeplink-handler`

## unify.relationships

**Relationship subsumption** — Unified relationship types are the ancestors of platform types; queries match refinements, and materialised edges carry normalised attributes.

- Layers: L4.application; scope unified; target edge; status **implemented**
- Method: derived; correlation group: `derived`; expected reliability: exact
- Inputs — facts: —; labels: —; relationships: —
- Strategy: framework-rules. Alternatives: —
- Limitations: —
- Emits relationships: `app.depends-on`°, `app.extends`°, `app.calls`°, `app.renders`°, `app.navigates-to`°, `app.presents-dialog`°, `app.receives-callbacks`°, `app.performs-io`°, `app.navigates-back`°, `app.hosts`°, `app.owns-state`°, `app.observes-state`°, `app.injects`°, `app.provides`°, `app.handles-deeplink`°, `app.handles-event`°, `app.registers-route`°, `app.emits`°, `app.subscribes`°, `app.binds`°, `app.persists-to`°

## model.roles

**Model role votes** — A language model (Apex, thinking off) names the role of project types the rules left without one, and confirms role findings in the review queue: 3 blind votes per type on its source and compiler facts, asked offline by `portage-graph votes` and cached in .portage/model-votes.json. The build reads only the cache: unanimous votes on an unchanged excerpt are emitted, nothing else.

- Layers: L4.application; scope unified; target node; status **implemented**
- Method: model; correlation group: `llm`; expected reliability: medium
- Inputs — facts: .portage/model-votes.json, source excerpt; labels: `app.screen`, `app.component`, `app.navigator`, `app.dialog`, `app.navigation.coordinator`, `app.route`, `app.state.holder`, `app.service`, `app.data.model`, `app.di.container`; relationships: —
- Strategy: LLM. Alternatives: human (an engineer's decision (.portage/decisions.json) settles a role the votes leave open)
- Limitations: Votes are one correlation group, however many samples. Only unanimous votes are emitted; a type that already has a role is only confirmed, never given another. A changed declaration's votes are stale until `portage-graph votes` asks again. Measured on three apps (PG-094): 91% of added roles right (73/80, two judges); research: unanimous right 91–95%, majority 39–51%.
- Emits labels: `app.screen`, `app.component`, `app.navigator`°, `app.dialog`°, `app.navigation.coordinator`, `app.route`, `app.state.holder.view-model`, `app.state.holder.store`, `app.service`, `app.service.use-case`, `app.data.repository`, `app.data.source.api`, `app.data.source.database`, `app.data.source.key-value`, `app.data.source.file`, `app.data.model`, `app.data.model.dto`, `app.data.model.entity`, `app.data.model.error`, `app.di.container`

## model.domain

**Domain classifications** — Apply domain classifications an agent (a language model) or an engineer recorded in .portage/domains.json: node, feature name, confidence, who.

- Layers: L4.application; scope unified; target node; status **implemented**
- Method: model; correlation group: `llm`; expected reliability: medium
- Inputs — facts: .portage/domains.json; labels: —; relationships: —
- Strategy: LLM. Alternatives: human (an engineer can record the same file)
- Limitations: Only what has been classified; the build never calls a model.
- Emits labels: `domain.feature`°

## human.assert

**Engineer assertions** — An engineer asserts or denies a label or relationship; settles disputes.

- Layers: L0.filesystem, L1.language, L2.framework, L3.architecture, L4.application; scope unified; target both; status **implemented**
- Method: human; correlation group: `human`; expected reliability: exact
- Inputs — facts: —; labels: —; relationships: —
- Strategy: human. Alternatives: —
- Limitations: Goes stale when the code changes; stale assertions are flagged, not applied.
- Emits relationships: `x.corresponds-to`°, `x.migrated-from`°

## swift.buildfree.index

**Build-free index** — Compile all app files as one module with swiftc -c (errors tolerated, stub modules for non-SDK imports) to get an index without building the project.

- Layers: L1.language; scope ios; target edge; status **proposed**
- Method: index; correlation group: `compiler`; expected reliability: high
- Inputs — facts: Swift sources, SDK; labels: —; relationships: —
- Strategy: index. Alternatives: —
- Limitations: Same-named types in different modules collide. Measured in v0.3 to improve edges (recall 0.68 → 0.82) but not roles.

## objc.index

**Clang index** — Objective-C declarations and references from the same index store.

- Layers: L1.language; scope ios; target both; status **proposed**
- Method: index; correlation group: `compiler`; expected reliability: exact
- Inputs — facts: index store; labels: —; relationships: —
- Strategy: index. Alternatives: —
- Limitations: Needs a build.

## ios.runtime.trace

**Runtime traces** — Observed navigation and calls from UI tests or instrumentation, to confirm or deny static edges.

- Layers: L4.application; scope ios; target edge; status **proposed**
- Method: structure; correlation group: `runtime`; expected reliability: high
- Inputs — facts: —; labels: —; relationships: —
- Strategy: hybrid. Alternatives: —
- Limitations: Coverage only of exercised paths.

° not emitted on the evaluation apps (construct absent there, or emitted only through refinements).
