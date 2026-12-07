# Portage Graph — iOS Ontology Catalog

Ontology version 1.2.0. **Generated** from `src/ontology/` by `portage-graph docs`: edit the data, not this file.
Emission status is measured on the evaluation apps (countries, icecubes, kickstarter), from trusted findings only.

This is the complete vocabulary of node classifications (concepts) and relationship types the library can emit, for iOS only. It is a living document: add a concept or relationship as data, give it a definition, detection routes, valid endpoints and the classifiers that emit it; `validateOntology()` and the test suite enforce the rules below.

## Contents

1. [Model](#model) — layers, scopes, artifact kinds, rules
2. [Summary](#summary)
3. [Node concepts by layer](#node-concepts)
4. [Relationship types by layer](#relationship-types)
5. [Hierarchies](#hierarchies)
6. [Unified ontology and unification](#unification)

## Model

**Nodes have one structural kind and many labels.** A kind says what an artifact *is* (a file, a type, a target); labels say what it means, on several semantic layers at once. `CountryDetails` is a Swift struct (L1), a SwiftUI view (L2), a SwiftUI destination view (L3) and a screen (L4). Each label is a reconciled finding with a status, a confidence and the classifiers that produced it.

| Layer | Meaning | Concepts | Relationship types |
|---|---|---|---|
| `L0.filesystem` | Files, folders, resources, projects, targets, modules, deliverable kind. Decided from paths and manifests. | 76 | 13 |
| `L1.language` | Swift / Objective-C declarations and language facts: kinds, attributes, inheritance, conformance, references, calls. | 48 | 22 |
| `L2.framework` | What a declaration is to a framework: SwiftUI view, UIKit controller, @Observable, SwiftData model, TCA reducer; framework relationships (NavigationLink, push, @StateObject). | 86 | 56 |
| `L3.architecture` | iOS-specific architectural interpretation: how a screen is shown, which kind of view model, and the iOS evidence for every role the unified layer names (twins `ios.arch.<role>`). With L2 it forms the platform semantic graph. | 35 | 5 |
| `L4.application` | Unified, platform-independent application semantics (screen, navigator, view model, service, navigates-to), only ever derived (`unify.*`) from platform findings or graph structure, with provenance; cross-platform correspondences between workspaces (`x.*`) are asserted, never derived. The unified application graph. | 42 | 23 |

**Scopes.** `ios` concepts are meaningful only for iOS code (Swift and Objective-C language concepts included: this library meets them only in iOS projects). `unified` concepts live in the `app.*` namespace and are platform-independent; another platform's analyzer may emit them from its own evidence without changing their meaning.

**Artifact kinds:** `workspace`, `project`, `target`, `module`, `directory`, `file`, `type`, `function`, `property`, `enum-case`, `resource`, `external`, `concept`. Identity is SCIP-style (module-qualified names plus a kind descriptor, a file suffix only on collision, argument labels for functions), measured in research round 2 to be ~1,000× more stable than position- or path-based ids.

**Rules (enforced):**

- Every label and relationship type the library emits is declared here; an undeclared id is a build error, and a classifier may only emit what the ontology lists it as a classifier for.
- IS-A is a DAG with multiple inheritance; a label implies its ancestors. A parent is never on a higher layer than its child.
- `excludes` are hard constraints used by reconciliation between alternatives of one kind (a screen is not a navigator); roles that co-occur, such as screen and component, do not exclude each other.
- Relationship characteristics are data (OWL 2 property axioms): `disjointWith` and `functional` are enforced during reconciliation, `acyclic` after the last classifier (a cycle disputes its weakest edge), `inverseFunctional`, cardinalities, `irreflexive`, every relationship's endpoint kinds (domain and range) and every concept's `appliesTo` are checked as shapes on each built graph (src/ontology/shapes.ts; counts in the snapshot header). Concepts carry OntoClean rigidity: L0–L2 kinds are rigid, L3–L4 roles anti-rigid, graph-query answers `derived-query`; a kind never refines a role.
- Relationship refinements (`parent`) are declared only when the platform relationship entails the unified one in every case. A platform relationship without a unified ancestor must say why (`noUnifiedEquivalent`).
- Endpoint labels (`expect`) are consistency checks, never gates: research round 3 measured 6,141 false disputes when derived labels gated relationships.
- Status is measured, never claimed.

## Summary

- 287 concepts: 194 emitted directly, 23 through their refinements, 0 proposed, the rest defined but absent from the evaluation apps (TCA, Realm, Objective-C, Texture, ...).
- 119 relationship types: 79 emitted directly, 22 through refinements.
- 45 unification rules, 34 relationship mappings, 64 classifiers (see CLASSIFIERS.md).

## Node concepts

### L0 — Filesystem and build structure

| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |
|---|---|---|---|---|---|---|---|
| `fs.directory` | Directory | A folder in the workspace.<br>e.g. `Packages/Env/Sources/Env/` | directory | — | filesystem/exact: directory entry | `ios.fs.files` | emitted (countries 23, icecubes 158, kickstarter 667) |
| `fs.file` | File | A file in the workspace that the analysis read or recorded. | file | — | filesystem/exact: file entry | `ios.fs.files` | emitted (countries 75, icecubes 575, kickstarter 3827) |
| `fs.source` | Source file | A file of program source compiled into some product. | file | `fs.file` | filesystem/exact: file extension .swift .m .mm .h | `ios.fs.files` | emitted via refinements |
| `fs.source.swift` | Swift source | A Swift source file.<br>e.g. `IceCubesApp/App/Main/AppView.swift` | file | `fs.source` | filesystem/exact: file extension .swift | `ios.fs.files` | emitted (countries 62, icecubes 418, kickstarter 2042) |
| `fs.source.objc` | Objective-C implementation | An Objective-C or Objective-C++ implementation file. | file | `fs.source` | filesystem/exact: file extension .m .mm | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.source.objc-header` | C-family header | A C / C++ / Objective-C header. | file | `fs.source` | filesystem/exact: file extension .h .hh .hpp .hxx | `ios.fs.files` | emitted (kickstarter 1) |
| `fs.source.c` | C source | A C implementation file. | file | `fs.source` | filesystem/exact: file extension .c | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.source.cpp` | C++ source | A C++ implementation file. | file | `fs.source` | filesystem/exact: file extension .cc .cpp .cxx | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.source.metal` | Metal shader | A Metal shading-language source. | file | `fs.source` | filesystem/exact: file extension .metal | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.resource` | Resource file | A non-source file bundled into a product. | file | `fs.file` | filesystem/exact: file extension (various) | `ios.fs.files` | emitted via refinements |
| `fs.resource.storyboard` | Storyboard | An Interface Builder storyboard.<br>e.g. `Kickstarter-iOS/Features/.../Main.storyboard` | file | `fs.resource` | filesystem/exact: file extension .storyboard | `ios.fs.files` | emitted (kickstarter 21) |
| `fs.resource.xib` | XIB | An Interface Builder nib source. | file | `fs.resource` | filesystem/exact: file extension .xib | `ios.fs.files` | emitted (kickstarter 20) |
| `fs.resource.asset-catalog` | Asset catalog | An .xcassets catalog of images, colours, data and app icons. | file | `fs.resource` | filesystem/exact: file extension .xcassets (bundle) | `ios.fs.files` | emitted (countries 2, icecubes 5, kickstarter 3) |
| `fs.resource.strings` | Localized strings | A localization table (.strings, .stringsdict) or string catalog (.xcstrings). | file | `fs.resource` | filesystem/exact: file extension .strings .stringsdict .xcstrings | `ios.fs.files` | emitted (countries 1, icecubes 13, kickstarter 10) |
| `fs.resource.coredata-model` | Core Data model | A Core Data managed object model bundle. | file | `fs.resource` | filesystem/exact: file extension .xcdatamodeld (bundle) | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.asset` | Asset | An entry of an asset catalog: an image, colour, app icon, symbol or data set. | resource | — | filesystem/exact: file extension .imageset .colorset .appiconset .symbolset .dataset inside .xcassets | `ios.resources.contents` | emitted via refinements |
| `fs.asset.image` | Image set | An image set in an asset catalog. | resource | `fs.asset` | filesystem/exact: file extension .imageset | `ios.resources.contents` | emitted (icecubes 36, kickstarter 517) |
| `fs.asset.color` | Color set | A named colour in an asset catalog. | resource | `fs.asset` | filesystem/exact: file extension .colorset | `ios.resources.contents` | emitted (countries 1, icecubes 4, kickstarter 75) |
| `fs.asset.app-icon` | App icon set | An app icon set in an asset catalog. | resource | `fs.asset` | filesystem/exact: file extension .appiconset / .iconset | `ios.resources.contents` | emitted (countries 1, icecubes 34, kickstarter 12) |
| `fs.asset.symbol` | Symbol set | A custom SF Symbol in an asset catalog. | resource | `fs.asset` | filesystem/exact: file extension .symbolset | `ios.resources.contents` | emitted (icecubes 2) |
| `fs.asset.data` | Data set | A data asset in an asset catalog. | resource | `fs.asset` | filesystem/exact: file extension .dataset | `ios.resources.contents` | emitted (kickstarter 1) |
| `fs.string-key` | Localized string key | A key of a localization table, one node per table across languages (attribute `languages`). | resource | — | filesystem/exact: file extension keys of .strings / .stringsdict / .xcstrings | `ios.resources.contents` | emitted (countries 22, icecubes 742, kickstarter 2068) |
| `fs.data-entity` | Data model entity | An entity declared in a Core Data model. | resource | — | filesystem/exact: file extension <entity> in .xcdatamodel/contents | `ios.resources.contents` | defined (not present in the evaluation apps) |
| `fs.resource.font` | Font | A bundled font. | file | `fs.resource` | filesystem/exact: file extension .ttf .otf | `ios.fs.files` | emitted (icecubes 2, kickstarter 2) |
| `fs.resource.media` | Media | A bundled image, sound, video or JSON fixture outside an asset catalog. | file | `fs.resource` | filesystem/exact: file extension .png .jpg .pdf .json .mp3 .mp4 .lottie | `ios.fs.files` | emitted (countries 1, icecubes 68, kickstarter 1561) |
| `fs.config` | Build configuration file | A file that configures how a product is built or what it is entitled to. | file | `fs.file` | filesystem/exact: file extension (various) | `ios.fs.files` | emitted via refinements |
| `fs.config.info-plist` | Info.plist | A bundle Info.plist (the product's declared identity, entry points and capabilities). | file | `fs.config` | filesystem/exact: file extension Info.plist or a plist referenced by INFOPLIST_FILE | `ios.fs.files` | emitted (icecubes 5, kickstarter 3) |
| `fs.config.entitlements` | Entitlements | A code-signing entitlements plist. | file | `fs.config` | filesystem/exact: file extension .entitlements | `ios.fs.files` | emitted (icecubes 6, kickstarter 4) |
| `fs.config.xcconfig` | Build settings file | An .xcconfig build-settings file. | file | `fs.config` | filesystem/exact: file extension .xcconfig | `ios.fs.files` | emitted (icecubes 2, kickstarter 1) |
| `fs.config.privacy-manifest` | Privacy manifest | A PrivacyInfo.xcprivacy privacy manifest. | file | `fs.config` | filesystem/exact: file extension .xcprivacy | `ios.fs.files` | emitted (kickstarter 1) |
| `fs.config.storekit` | StoreKit configuration | A StoreKit testing configuration. | file | `fs.config` | filesystem/exact: file extension .storekit | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.resource.intent-definition` | Intent definition | A SiriKit intent definition (custom intents, types and enums Xcode generates code for). | file | `fs.resource` | filesystem/exact: file extension .intentdefinition | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.entitlement` | Entitlement | One key of an entitlements file: a capability or entitled identifier (app group, keychain group, associated domain, push, iCloud). | resource | — | manifest/exact: plist keys of an .entitlements file | `ios.resources.contents` | emitted (icecubes 34, kickstarter 18) |
| `fs.intent-definition` | Intent definition entry | A custom intent, type or enum declared in an .intentdefinition file. | resource | — | manifest/exact: entries of an .intentdefinition plist | `ios.resources.contents` | defined (not present in the evaluation apps) |
| `fs.config.test-plan` | Test plan | An Xcode test plan. | file | `fs.config` | filesystem/exact: file extension .xctestplan | `ios.fs.files` | emitted (kickstarter 2) |
| `fs.manifest` | Project manifest | A file that declares projects, targets or dependencies. | file | `fs.file` | filesystem/exact: file extension (various) | `ios.fs.files` | emitted via refinements |
| `fs.manifest.pbxproj` | Xcode project file | The project.pbxproj inside an .xcodeproj. | file | `fs.manifest` | filesystem/exact: file extension project.pbxproj | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.manifest.package-swift` | Swift package manifest | A Package.swift manifest. | file | `fs.manifest` | filesystem/exact: file extension Package.swift | `ios.fs.files` | emitted (countries 1, icecubes 13, kickstarter 8) |
| `fs.manifest.cocoapods` | CocoaPods manifest | A Podfile or podspec. | file | `fs.manifest` | filesystem/exact: file extension Podfile *.podspec *.podspec.json | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.manifest.xcscheme` | Scheme | An Xcode scheme. | file | `fs.manifest` | filesystem/exact: file extension .xcscheme | `ios.fs.files` | defined (not present in the evaluation apps) |
| `fs.generated` | Generated source | Source produced by a generator (SwiftGen, Sourcery, SwiftProtobuf / protoc, gRPC, Apollo, R.swift, Needle, Mockolo, Core Data codegen, gyb / ERB templates run by a script) rather than written by hand; on a type, a type whose declaration is in such a file. Attributes: `generator` (swiftgen \| sourcery \| swift-protobuf \| protobuf \| grpc \| apollo \| rswift \| needle \| mockolo \| coredata \| gyb \| erb \| remodel \| swift-header \| unknown) and `how` (header \| path \| build-phase).<br>*Generated code is not migrated by hand; its edges are real but its roles are not the engineer's design: role classifiers skip generated types, except that the value types of wire-format generators (protobuf, gRPC, Apollo) are transport data models. Scaffolding from templates or one-off converters (Clean Swift Xcode templates, JSONExport) is edited by hand afterwards and is not generated code.*<br>e.g. `Library/GraphAPI/*.graphql.swift (Apollo, Kickstarter)`, `L10n/Generated/L10n.swift (generator swiftgen)`, `GPBType.pbobjc.m (generator protobuf)` | file, type | — | text/high: the generator's signature in the file's header comments ("Generated using SwiftGen", "Generated by the protocol buffer compiler", "@generated" with import Apollo); a generic "DO NOT EDIT" / "autogenerated" banner gives generator unknown<br>manifest/high: an output path of a pbxproj shell-script build phase that runs a known generator (swiftgen, sourcery, rswift, needle, mockolo, protoc, Apollo codegen)<br>filesystem/medium: a generator's file name (*.pb.swift, *.pbobjc.m, *.grpc.swift, *.graphql.swift, R.generated.swift, NeedleGenerated.swift, +CoreDataProperties) or folder (Generated/, Protos/) | `ios.fs.generated` | emitted (kickstarter 2158) |
| `fs.test-source` | Test source | A source file compiled only into test bundles, or (when no target claims it) living in a test folder or named *Tests / *Spec.<br>e.g. `KsApi/KsApiTests/...Tests.swift` | file | — | manifest/exact: every target that compiles the file is a unit- or UI-test bundle / SwiftPM test target<br>naming/high: unclaimed file under *Tests/, UITests/, Tests/ or named *Tests.swift / *Spec.swift | `ios.fs.test-paths` | emitted (countries 26, icecubes 23, kickstarter 654) |
| `fs.vendored` | Vendored third-party source | Third-party source checked into the repository (Pods/, Carthage/Checkouts, vendor/, third_party/). | file, directory | — | filesystem/high: path segment Pods/, Carthage/, Vendor(ed)?/, third[_-]?party/, External/ | `ios.fs.files` | emitted (kickstarter 2) |
| `build.project` | Project | A unit that declares targets: an Xcode project, a Swift package or a podspec. | project | — | manifest/exact: project.pbxproj / Package.swift / podspec present | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted via refinements |
| `build.project.xcode` | Xcode project | An .xcodeproj.<br>e.g. `CountriesSwiftUI.xcodeproj` | project | `build.project` | manifest/exact: an .xcodeproj with a project.pbxproj | `ios.manifest.xcodeproj` | emitted (countries 1, icecubes 1, kickstarter 2) |
| `build.project.swift-package` | Swift package | A directory with a Package.swift.<br>e.g. `IceCubes Packages/Env` | project | `build.project` | manifest/exact: Package.swift, read as text (never executed) | `ios.manifest.swiftpm` | emitted (countries 1, icecubes 13, kickstarter 8) |
| `build.target` | Target | A buildable unit that compiles sources into a product. | target | — | manifest/exact: PBXNativeTarget or Package.swift .target/.executableTarget/.testTarget/.macro/.plugin | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted via refinements |
| `build.target.application` | Application target | A target whose product type is application.<br>e.g. `IceCubesApp` | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.application | `ios.manifest.xcodeproj` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `build.target.app-clip` | App Clip target | A target whose product type is application.on-demand-install-capable. | target | `build.target.application` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.application.on-demand-install-capable | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.watch-app` | Watch app target | A target whose product type is application.watchapp2 / watchapp2-container. | target | `build.target.application` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.application.watchapp2 / watchapp2-container | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.app-extension` | App extension target | A target whose product type is app-extension*.<br>e.g. `IceCubesShareExtension`, `IceCubesAppWidgetsExtension` | target | `build.target` | manifest/exact: productType com.apple.product-type.app-extension* / extensionkit-extension<br>manifest/exact: the extension point is NSExtension.NSExtensionPointIdentifier in its Info.plist (widget, share, notification-service, ...) | `ios.manifest.xcodeproj` | emitted via refinements |
| `build.target.app-extension.widget` | Widget extension | A target whose product type is app-extension (com.apple.widgetkit-extension). | target | `build.target.app-extension` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.app-extension (com.apple.widgetkit-extension) | `ios.manifest.xcodeproj` | emitted (icecubes 1) |
| `build.target.app-extension.share` | Share / action extension | A target whose product type is app-extension (com.apple.share-services / ui-services). | target | `build.target.app-extension` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.app-extension (com.apple.share-services / ui-services) | `ios.manifest.xcodeproj` | emitted (icecubes 2) |
| `build.target.app-extension.notification` | Notification extension | A target whose product type is app-extension (usernotifications.service / .content-extension). | target | `build.target.app-extension` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.app-extension (usernotifications.service / .content-extension) | `ios.manifest.xcodeproj` | emitted (icecubes 1, kickstarter 1) |
| `build.target.app-extension.intents` | Intents extension | A target whose product type is app-extension (com.apple.intents-service / intents-ui-service / appintents-extension). | target | `build.target.app-extension` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.app-extension (com.apple.intents-service / intents-ui-service / appintents-extension) | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.app-extension.messages` | iMessage extension | A target whose product type is app-extension.messages / messages-sticker-pack. | target | `build.target.app-extension` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.app-extension.messages / messages-sticker-pack | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.framework` | Framework target | A target whose product type is framework / framework.static. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.framework / framework.static | `ios.manifest.xcodeproj` | emitted (kickstarter 2) |
| `build.target.library` | Library target | A target whose product type is library.static / library.dynamic. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.library.static / library.dynamic | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.bundle` | Resource bundle target | A target whose product type is bundle. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.bundle | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.unit-tests` | Unit test bundle | A target whose product type is bundle.unit-test. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.bundle.unit-test | `ios.manifest.xcodeproj` | emitted (countries 1, kickstarter 3) |
| `build.target.ui-tests` | UI test bundle | A target whose product type is bundle.ui-testing. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.bundle.ui-testing | `ios.manifest.xcodeproj` | defined (not present in the evaluation apps) |
| `build.target.tool` | Command-line tool | A target whose product type is tool. | target | `build.target` | manifest/exact: PBXNativeTarget.productType = com.apple.product-type.tool | `ios.manifest.xcodeproj` | emitted (kickstarter 1) |
| `build.target.package` | Swift package target | A target declared in a Package.swift.<br>e.g. `.target(name: "Env")` | target | `build.target` | manifest/exact: Package.swift target declaration (read as text) | `ios.manifest.swiftpm` | emitted via refinements |
| `build.target.package.library` | Package library target | A regular (library) package target. | target | `build.target.package` | manifest/exact: .target(...) | `ios.manifest.swiftpm` | emitted (countries 1, icecubes 13, kickstarter 14) |
| `build.target.package.executable` | Package executable target | An executable package target. | target | `build.target.package` | manifest/exact: .executableTarget(...) | `ios.manifest.swiftpm` | defined (not present in the evaluation apps) |
| `build.target.package.test` | Package test target | A package test target. | target | `build.target.package` | manifest/exact: .testTarget(...) | `ios.manifest.swiftpm` | emitted (countries 1, icecubes 6, kickstarter 7) |
| `build.target.package.macro` | Package macro target | A Swift macro implementation target. | target | `build.target.package` | manifest/exact: .macro(...) | `ios.manifest.swiftpm` | defined (not present in the evaluation apps) |
| `build.target.package.plugin` | Package plugin target | A SwiftPM build or command plugin. | target | `build.target.package` | manifest/exact: .plugin(...) | `ios.manifest.swiftpm` | defined (not present in the evaluation apps) |
| `build.module` | Module | A Swift or Clang module produced by a target: the name `import` uses and the namespace of its symbols.<br>e.g. `module:Env` | module | — | manifest/exact: PRODUCT_MODULE_NAME, else the target name with non-identifier characters as _ | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 2, icecubes 24, kickstarter 26) |
| `build.external-module` | External module | A module imported but not built from workspace sources: an Apple SDK framework or a fetched dependency.<br>e.g. `SwiftUI`, `Alamofire` | external | — | syntax/exact: an `import X` with no workspace target producing X | `ios.manifest.xcodeproj` | emitted via refinements |
| `build.external-module.apple` | Apple SDK module | A module shipped in an Apple SDK (iOS, or another Apple platform a multi-platform target also builds for: AppKit, WatchKit) or with the Swift toolchain (Glibc, FoundationNetworking behind #if canImport).<br>e.g. `UIKit` | external | `build.external-module` | rule/high: name in the SDK module list (SwiftUI, UIKit, Foundation, Combine, ...) | `ios.manifest.xcodeproj` | emitted (countries 7, icecubes 37, kickstarter 30) |
| `build.external-module.package` | Third-party module | A module from a fetched dependency (SwiftPM remote package, CocoaPods, Carthage). When a lockfile pins it, the node carries build.package, build.package-manager, build.version (build.versions when lockfiles disagree; build.revision for a branch pin), build.source and build.purl.<br>e.g. `ComposableArchitecture` | external | `build.external-module` | manifest/high: listed in Package.resolved / XCRemoteSwiftPackageReference / Podfile, or not an SDK module | `ios.manifest.xcodeproj` | emitted (countries 2, icecubes 15, kickstarter 33) |
| `build.kind.app` | App project | The workspace ships one or more apps and publishes no library.<br>*Decides how a migration is planned: an app goes feature by feature; an SDK goes by its public API.*<br>e.g. `IceCubes`, `Kickstarter`<br>excludes `build.kind.sdk`, `build.kind.app-and-sdk`, `build.kind.tooling` | workspace | — | manifest/high: a shipped application target; no podspec, XCFramework script or root package library product | `ios.project.kind` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `build.kind.sdk` | SDK project | The workspace ships libraries (package products, frameworks, pods, XCFrameworks); apps in it are samples.<br>e.g. `Alamofire`, `SDWebImage`<br>excludes `build.kind.app`, `build.kind.app-and-sdk`, `build.kind.tooling` | workspace | — | manifest/high: shipped library deliverables and no shipped app (sample apps excluded) | `ios.project.kind` | defined (not present in the evaluation apps) |
| `build.kind.app-and-sdk` | App and SDK project | The workspace ships both an app and a published library.<br>excludes `build.kind.app`, `build.kind.sdk`, `build.kind.tooling` | workspace | — | manifest/medium: both a shipped app and a published library | `ios.project.kind` | defined (not present in the evaluation apps) |
| `build.kind.tooling` | Tooling project | The workspace ships only macros, plugins or command-line tools.<br>excludes `build.kind.app`, `build.kind.sdk`, `build.kind.app-and-sdk` | workspace | — | manifest/high: only macro / plugin / tool products | `ios.project.kind` | defined (not present in the evaluation apps) |

### L1 — Language (Swift, Objective-C)

| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |
|---|---|---|---|---|---|---|---|
| `swift.type` | Swift type | A nominal type declared in Swift (class, struct, enum, protocol, actor) or a typealias. | type | — | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted via refinements |
| `swift.class` | Class | A Swift class.<br>e.g. `final class AppAccountsManager`<br>excludes `swift.struct`, `swift.enum`, `swift.protocol`, `swift.actor` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 33, icecubes 97, kickstarter 1162) |
| `swift.struct` | Struct | A Swift struct.<br>e.g. `struct AppView: View`<br>excludes `swift.class`, `swift.enum`, `swift.protocol`, `swift.actor` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 65, icecubes 475, kickstarter 1616) |
| `swift.enum` | Enum | A Swift enum.<br>e.g. `enum AppTab`<br>excludes `swift.class`, `swift.struct`, `swift.protocol`, `swift.actor` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 24, icecubes 150, kickstarter 610) |
| `swift.protocol` | Protocol | A Swift protocol.<br>e.g. `protocol CountriesWebRepository`<br>excludes `swift.class`, `swift.struct`, `swift.enum`, `swift.actor` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 16, icecubes 15, kickstarter 645) |
| `swift.actor` | Actor | A Swift actor (reference type with isolated state).<br>e.g. `actor ImageCache`<br>excludes `swift.class`, `swift.struct`, `swift.enum`, `swift.protocol` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 1, icecubes 6) |
| `swift.typealias` | Type alias | A typealias declaration.<br>e.g. `typealias Store = StoreOf<AppFeature>` | type | `swift.type` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 10, icecubes 3, kickstarter 516) |
| `swift.function` | Function | A free (top-level) function. | function | — | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 19, icecubes 89, kickstarter 798) |
| `swift.method` | Method | A function declared inside a type or extension.<br>e.g. `func loadCountries()` | function | — | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 424, icecubes 1182, kickstarter 10269) |
| `swift.initializer` | Initializer | An init declared in a type or extension. | function | `swift.method` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 44, icecubes 237, kickstarter 2422) |
| `swift.property` | Property | A variable declared in a type or extension, or a global variable. | property | — | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 373, icecubes 4022, kickstarter 18305) |
| `swift.property.stored` | Stored property | A property with storage (no getter-only accessor block).<br>excludes `swift.property.computed` | property | `swift.property` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 180, icecubes 2627, kickstarter 10572) |
| `swift.property.computed` | Computed property | A property computed by a getter.<br>e.g. `var body: some View`<br>excludes `swift.property.stored` | property | `swift.property` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 61, icecubes 765, kickstarter 7659) |
| `swift.property.static` | Static property | A static or class property. | property | `swift.property` | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 16, icecubes 170, kickstarter 2960) |
| `swift.enum-case` | Enum case | A case of an enum. | enum-case | — | syntax/exact: swift-syntax declaration node<br>index/exact: index symbol kind of the definition occurrence | `swift.syntax.decls`, `swift.index.symbols`, `swift.macro.expansion` | emitted (countries 52, icecubes 686, kickstarter 2581) |
| `swift.property.wrapped` | Wrapped property | A property declared with a property-wrapper attribute (@State, @Published, @AppStorage, a project wrapper, ...). The framework meaning of the wrapper is an L2 label.<br>e.g. `@State private var selectedTab` | property | `swift.property` | syntax/exact: an attribute on the variable declaration whose name resolves to a property wrapper (any attribute that is not a known declaration attribute) | `swift.syntax.decls` | emitted (countries 20, icecubes 991, kickstarter 598) |
| `swift.main-entry` | @main entry type | A type annotated @main (or @UIApplicationMain / @NSApplicationMain): the program's entry point.<br>e.g. `@main struct IceCubesApp: App` | type | — | syntax/exact: attribute main / UIApplicationMain on the type | `swift.syntax.decls` | emitted (countries 1, icecubes 2, kickstarter 1) |
| `swift.global-actor` | Global-actor isolated | A declaration isolated to a global actor by an attribute written on it: a type (all its members are isolated), a member, or a member of an extension annotated with the actor. Attribute `actor`: the global actor (a project @globalActor type; MainActor is its own label).<br>*Members of an isolated type carry no label of their own: the type's label implies them. Isolation inherited from a protocol, a superclass (UIViewController is @MainActor in the SDK) or from the build's default isolation is not labelled.*<br>e.g. `@DatabaseActor final class Store`, `@DatabaseActor func save()` | type, function, property | — | syntax/exact: a global-actor attribute (@MainActor or a workspace @globalActor type) on the declaration or its extension | `swift.syntax.decls` | emitted via refinements |
| `swift.main-actor` | Main-actor isolated | A declaration annotated @MainActor: a type (all its members are main-actor isolated), a member, or a member of an @MainActor extension.<br>e.g. `@MainActor @Observable final class RouterPath`, `@MainActor func reload()` | type, function, property | `swift.global-actor` | syntax/exact: attribute MainActor on the declaration, or on the extension that declares the member | `swift.syntax.decls` | emitted (countries 34, icecubes 264, kickstarter 26) |
| `swift.global-actor-type` | Global actor type | A type annotated @globalActor: it defines a global actor other declarations can be isolated to.<br>e.g. `@globalActor actor DatabaseActor { static let shared = DatabaseActor() }` | type | — | syntax/exact: attribute globalActor | `swift.syntax.decls` | defined (not present in the evaluation apps) |
| `swift.nonisolated` | Nonisolated member | A member declared `nonisolated` (or `nonisolated(unsafe)`, attribute unsafe=true): it opts out of its type's actor isolation.<br>e.g. `nonisolated func hash(into hasher: inout Hasher)`, `nonisolated(unsafe) static var shared` | function, property | — | syntax/exact: the nonisolated declaration modifier | `swift.syntax.decls` | emitted (icecubes 22) |
| `swift.async` | Async function | A function or initializer declared `async`: calling it is a suspension point (it must be awaited).<br>e.g. `func loadTimeline() async throws -> [Status]` | function | — | syntax/exact: the async effect specifier of the function signature | `swift.syntax.decls` | emitted (countries 106, icecubes 357, kickstarter 76) |
| `swift.creates-task` | Creates a task | Code that starts an unstructured task (`Task { }`, `Task(priority:) { }`): the task's body runs concurrently with the code after it, isolated like the code that creates it.<br>e.g. `Task { await viewModel.refresh() }` | type, function, property, file | — | syntax/exact: a call of Swift's Task initializer with an operation closure (not a project type named Task) | `swift.concurrency` | emitted (countries 4, icecubes 130) |
| `swift.creates-detached-task` | Creates a detached task | Code that starts a detached task (`Task.detached { }`): its body runs concurrently and on no actor, whatever the creating code's isolation.<br>e.g. `Task.detached(priority: .background) { try await store.compact() }` | type, function, property, file | `swift.creates-task` | syntax/exact: a call of Task.detached with an operation closure | `swift.concurrency` | defined (not present in the evaluation apps) |
| `swift.objc-exposed` | Objective-C exposed | A Swift declaration visible to the Objective-C runtime. A class annotated @objc / @objcMembers or inheriting from NSObject; a member annotated @objc (or @IBAction, @IBOutlet, @IBInspectable, @IBSegueAction, @NSManaged, which imply it), declared in an @objc extension, in an @objcMembers class, or a requirement of an @objc protocol.<br>*Members of an NSObject subclass are not exposed by inheritance alone (Swift 4 and later): they need @objc or @objcMembers. On an exported member the export edge also carries objc=true.*<br>e.g. `class AppDelegate: NSObject, UIApplicationDelegate`, `@objc func didTap(_ sender: UIButton)`, `@IBOutlet weak var titleLabel: UILabel!` | type, function, property | — | syntax/exact: attribute objc / objcMembers on the type; on a member, @objc or an attribute implying it, an @objc extension, an @objcMembers owner, an @objc protocol (@nonobjc excludes)<br>index/exact: superclass chain reaches NSObject | `swift.syntax.decls`, `swift.rule.conformance` | emitted (countries 1, icecubes 24, kickstarter 1066) |
| `swift.property-wrapper-type` | Property wrapper type | A type annotated @propertyWrapper (it defines a wrapper).<br>e.g. `@propertyWrapper struct Injected<T>` | type | — | syntax/exact: attribute propertyWrapper | `swift.syntax.decls` | emitted (kickstarter 1) |
| `swift.result-builder` | Result builder type | A type annotated @resultBuilder. | type | — | syntax/exact: attribute resultBuilder | `swift.syntax.decls` | defined (not present in the evaluation apps) |
| `swift.macro-generated` | Macro-generated declaration | A declaration that does not exist in source: the compiler synthesises it when it expands a macro (the hidden EnvironmentKey struct of @Entry, the observation registrar of @Observable, the PreviewRegistry struct of #Preview, ...). It is linked to the declaration that carries the macro by swift.expands-to.<br>*Generated declarations never get architectural roles; they exist so compiler facts about them (conformances, references) have a node, and so migration sees what the macro hides.*<br>e.g. `__Key_isCompact (from @Entry var isCompact)`, `_$observationRegistrar (from @Observable)`, `_initialStoredValue_ (from SwiftUI's @State macro)` | type, property, function | — | rule/high: the macro expansion table (src/ios/macros.ts): what each known macro generates, from the documented / observed expansion<br>index/exact: an index definition at the macro's position that no source declaration accounts for | `swift.macro.expansion`, `swift.index.macros` | emitted (countries 326, icecubes 861, kickstarter 132) |
| `swift.macro-expanded` | Macro-annotated declaration | A declaration with an attached macro whose expansion adds members or conformances not visible in source (@Observable, @Model, @Reducer, @DependencyClient, ...).<br>*The index sees macro-synthesised conformances only when the build ran the macro; the syntax pass reads the attribute.*<br>e.g. `@Reducer struct AppFeature` | type, property | — | syntax/high: attribute in the known attached-macro table (framework knowledge as data) | `swift.syntax.decls` | emitted (countries 4, icecubes 61, kickstarter 6) |
| `swift.codable` | Codable | A type that conforms to Decodable and/or Encodable (directly, through Codable, or through a project protocol that refines them).<br>e.g. `struct Country: Codable` | type | — | index/exact: the compiler's baseOf/conformance relations reach Codable, Decodable or Encodable (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Codable, Decodable or Encodable through resolved project types | `swift.rule.conformance` | emitted via refinements |
| `swift.codable.decodable` | Decodable | A Decodable conformer. | type | `swift.codable` | index/exact: the compiler's baseOf/conformance relations reach Decodable (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Decodable through resolved project types | `swift.rule.conformance` | emitted (countries 4, icecubes 102, kickstarter 184) |
| `swift.codable.encodable` | Encodable | An Encodable conformer. | type | `swift.codable` | index/exact: the compiler's baseOf/conformance relations reach Encodable (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Encodable through resolved project types | `swift.rule.conformance` | emitted (countries 4, icecubes 98, kickstarter 19) |
| `swift.error` | Error type | A type that conforms to Swift.Error.<br>e.g. `enum APIError: Error` | type | — | index/exact: the compiler's baseOf/conformance relations reach Error / LocalizedError (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Error / LocalizedError through resolved project types | `swift.rule.conformance` | emitted (countries 6, icecubes 12, kickstarter 12) |
| `swift.identifiable` | Identifiable | A type that conforms to Identifiable. | type | — | index/exact: the compiler's baseOf/conformance relations reach Identifiable (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Identifiable through resolved project types | `swift.rule.conformance` | emitted (icecubes 75, kickstarter 30) |
| `swift.sendable` | Sendable | A type that explicitly conforms to Sendable. | type | — | index/exact: the compiler's baseOf/conformance relations reach Sendable (transitively through project types)<br>resolution/high: the inheritance clauses (type and extensions, any file) reach Sendable through resolved project types | `swift.rule.conformance` | emitted (countries 4, icecubes 205, kickstarter 15) |
| `swift.sendable.unchecked` | Unchecked Sendable | A type that declares `@unchecked Sendable`: its thread safety is asserted by the author, not checked by the compiler.<br>e.g. `final class ImageCache: @unchecked Sendable` | type | `swift.sendable` | syntax/exact: @unchecked Sendable in the inheritance clause of the type or an extension | `swift.syntax.decls` | emitted (countries 1, icecubes 8, kickstarter 2) |
| `objc.type` | Objective-C type | A type declared in Objective-C. | type | — | text/high: @interface / @protocol in .h/.m/.mm, read lexically (no preprocessor) | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.class` | Objective-C class | An @interface X : Super declaration.<br>e.g. `@interface WMFArticleViewController : UIViewController` | type | `objc.type` | text/high: @interface Name : Super | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.category` | Objective-C category | A category or class extension @interface X (Name) adding members or conformances to X.<br>*Conformances declared in a class extension `@interface X ()` belong to X itself and are inherited by its subclasses.* | type | `objc.type` | text/high: @interface Name (Category) | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.protocol` | Objective-C protocol | An @protocol declaration. | type | `objc.type` | text/high: @protocol Name <...> | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.method` | Objective-C method | A - or + method a project class, protocol or category declares or implements.<br>e.g. `-[SeafAppDelegate enterAccount:]` | function | — | index/exact: clang index definition of an instance / class method (c:objc(cs)X(im)sel) | `objc.index.references` | defined (not present in the evaluation apps) |
| `objc.enum` | Enum | An NS_ENUM / NS_OPTIONS / C enum declared in project Objective-C or C code.<br>e.g. `typedef NS_ENUM(NSInteger, SeafTabIndex)` | type | `objc.type` | text/high: typedef NS_ENUM(T, Name), typedef enum {…} Name;, enum Name { | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.struct` | Struct | A C struct declared in project Objective-C or C code. | type | `objc.type` | text/high: typedef struct {…} Name;, struct Name { | `objc.text.decls` | defined (not present in the evaluation apps) |
| `objc.enum-case` | Enum constant | A constant of a project enum. | enum-case | — | index/exact: clang index definition of an enum constant (c:@E@Enum@Case) | `objc.index.references` | defined (not present in the evaluation apps) |
| `objc.function` | C function | A C function defined in project Objective-C or C code (including static functions). | function | — | index/exact: clang index definition of a function (c:@F@name) | `objc.index.references` | defined (not present in the evaluation apps) |
| `objc.property` | Objective-C property | An @property of a project class, protocol or category; its getter and setter are the property.<br>e.g. `@property UITabBarController *tabbarController` | property | — | index/exact: clang index declaration of an instance / class property (c:objc(cs)X(py)name) | `objc.index.references` | defined (not present in the evaluation apps) |
| `swift.dynamic-reference` | Dynamic reference | Code that reaches a class, selector, key, nib or resource by a name at runtime (NSClassFromString, NSSelectorFromString, perform / responds(to:) without #selector, value(forKey:), Mirror, UINib(nibName:), UIImage(named:), Image("…"), NSLocalizedString). Attributes: `kind`, `name` when it is a literal, `resolved` whether the literal names something in the workspace. An unresolved one is an explicit unknown: the target is not guessed.<br>e.g. `NSClassFromString(className)`, `UIImage(named: "logo")`, `NotificationCenter.default.post(name: name, object: nil)` | type, function, property, file | — | syntax/exact: call sites of runtime-name APIs; literal arguments matched to declarations and resources | `swift.dynamic-references`, `ios.notifications` | emitted (countries 1, icecubes 11, kickstarter 71) |
| `swift.unresolved` | Unresolved symbol | A type the compiler resolved to a workspace module that no workspace file declares: code generated at build time outside the root (asset symbols, credentials, protobufs into DerivedSources). Attributes `reason`, `uses`. Needs an index; names inside #if clauses are not counted.<br>e.g. `ApiCredentials (generated into DerivedSources)` | external | — | index/exact: an indexed file names the type and the index has no workspace declaration for it | `swift.dynamic-references` | defined (not present in the evaluation apps) |

### L2 — Framework (iOS SDK and third-party)

| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |
|---|---|---|---|---|---|---|---|
| `ios.swiftui.view` | SwiftUI view | A type that conforms to SwiftUI.View. Says nothing about whether it is a screen.<br>*A View is a component until navigation, presentation or a scene makes it a screen (L3). Most views are not screens.*<br>e.g. `struct AppView: View`, `struct CountryDetails: View` | type | — | index/exact: the compiler's supertype relations reach SwiftUI.View, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.View through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 9, icecubes 191, kickstarter 77) |
| `ios.swiftui.native-view` | Native SwiftUI view | A SwiftUI view written in SwiftUI: it conforms to View (directly or through project protocols) and is not a UIKit wrapper (UIViewRepresentable / UIViewControllerRepresentable).<br>*The narrow reading. ios.swiftui.view is the broad one (every View conformer, UIKit wrappers included); both labels exist so either reading can be queried.*<br>e.g. `struct CountryDetails: View`<br>excludes `ios.swiftui.representable` | type | `ios.swiftui.view` | index/exact: the compiler's supertype relations reach SwiftUI.View, and not UIViewRepresentable / UIViewControllerRepresentable, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.View, and not UIViewRepresentable / UIViewControllerRepresentable through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 9, icecubes 184, kickstarter 73) |
| `ios.swiftui.view-modifier` | View modifier | A type that conforms to ViewModifier.<br>e.g. `struct ErrorBannerModifier: ViewModifier` | type | — | index/exact: the compiler's supertype relations reach SwiftUI.ViewModifier, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.ViewModifier through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 3, icecubes 6, kickstarter 3) |
| `ios.swiftui.toolbar-content` | Toolbar content | A type that conforms to ToolbarContent: toolbar items a view places in its toolbar (`.toolbar { ToolbarItems() }`).<br>e.g. `struct ToolbarItems: ToolbarContent` | type | — | index/exact: the compiler's supertype relations reach SwiftUI.ToolbarContent / CustomizableToolbarContent, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.ToolbarContent / CustomizableToolbarContent through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.swiftui.style` | SwiftUI style | A type that conforms to a SwiftUI style protocol.<br>e.g. `struct PrimaryButtonStyle: ButtonStyle` | type | — | index/exact: the compiler's supertype relations reach ButtonStyle, LabelStyle, ToggleStyle, ... (any SwiftUI *Style protocol), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach ButtonStyle, LabelStyle, ToggleStyle, ... (any SwiftUI *Style protocol) through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 1, kickstarter 3) |
| `ios.swiftui.shape` | Shape | A type that conforms to Shape. | type | — | index/exact: the compiler's supertype relations reach SwiftUI.Shape / InsettableShape, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.Shape / InsettableShape through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.swiftui.layout` | Custom layout | A type that conforms to SwiftUI's Layout protocol (a container layout algorithm). Not a style: it places subviews.<br>e.g. `struct FlowLayout: Layout` | type | — | index/exact: the compiler's supertype relations reach SwiftUI.Layout, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.Layout through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 3, kickstarter 1) |
| `ios.swiftui.app` | SwiftUI app | The type that conforms to SwiftUI.App (with @main it is the process entry).<br>e.g. `@main struct IceCubesApp: App` | type | — | index/exact: the compiler's supertype relations reach SwiftUI.App, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.App through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, icecubes 1) |
| `ios.swiftui.scene` | SwiftUI scene | A custom type that conforms to SwiftUI.Scene. | type | — | index/exact: the compiler's supertype relations reach SwiftUI.Scene, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.Scene through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.swiftui.environment-key` | Environment key | A type that conforms to EnvironmentKey (defines an environment value). | type | — | index/exact: the compiler's supertype relations reach SwiftUI.EnvironmentKey, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.EnvironmentKey through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, icecubes 13, kickstarter 2) |
| `ios.swiftui.environment-entry` | Environment value | A property that declares an environment value: @Entry inside an EnvironmentValues extension, or a computed property of an EnvironmentValues extension.<br>e.g. `extension EnvironmentValues { @Entry var isCompact = false }` | property | — | syntax/exact: property inside `extension EnvironmentValues` (with @Entry or a get/set pair) | `ios.rule.framework-attributes` | emitted (countries 1, icecubes 13, kickstarter 2) |
| `ios.swiftui.preference-key` | Preference key | A type that conforms to PreferenceKey. | type | — | index/exact: the compiler's supertype relations reach SwiftUI.PreferenceKey, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach SwiftUI.PreferenceKey through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.swiftui.representable` | UIKit representable | A SwiftUI type that wraps a UIKit view or view controller.<br>e.g. `struct SafariView: UIViewControllerRepresentable` | type | `ios.swiftui.view` | index/exact: the compiler's supertype relations reach UIViewRepresentable / UIViewControllerRepresentable, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIViewRepresentable / UIViewControllerRepresentable through resolved project types | `ios.rule.framework-supertypes` | emitted via refinements |
| `ios.swiftui.representable.view` | UIView representable | Wraps a UIView. | type | `ios.swiftui.representable` | index/exact: the compiler's supertype relations reach UIViewRepresentable, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIViewRepresentable through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 4, kickstarter 4) |
| `ios.swiftui.representable.view-controller` | UIViewController representable | Wraps a UIViewController. | type | `ios.swiftui.representable` | index/exact: the compiler's supertype relations reach UIViewControllerRepresentable, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIViewControllerRepresentable through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 3) |
| `ios.swiftui.hosting-controller` | Hosting controller | A UIHostingController subclass: a UIKit view controller that hosts SwiftUI.<br>e.g. `final class SettingsHostingController: UIHostingController<SettingsView>` | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UIHostingController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIHostingController through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.swiftui.preview-provider` | Preview provider | A PreviewProvider (Xcode previews only, never shipped behaviour).<br>e.g. `struct ContentView_Previews: PreviewProvider` | type | — | index/exact: the compiler's supertype relations reach PreviewProvider, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach PreviewProvider through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 7, kickstarter 1) |
| `ios.swiftui.preview` | #Preview | A #Preview macro block (a preview, not part of the app's runtime).<br>e.g. `#Preview { AppView() }` | file | — | syntax/exact: freestanding macro #Preview in the file | `ios.rule.framework-attributes` | emitted (countries 3, icecubes 10, kickstarter 17) |
| `ios.swiftui.dynamic-property` | SwiftUI dynamic property | A property managed by SwiftUI's dynamic-property machinery: one of the SwiftUI / SwiftData wrappers below. | property | — | syntax/exact: property attribute in the SwiftUI wrapper table | `ios.rule.framework-attributes` | emitted via refinements |
| `ios.swiftui.state` | @State | View-owned state (value, or an @Observable object since iOS 17). | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @State | `ios.rule.framework-attributes` | emitted (countries 10, icecubes 253, kickstarter 27) |
| `ios.swiftui.state-object` | @StateObject | View-owned ObservableObject (created once per view identity). | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @StateObject | `ios.rule.framework-attributes` | emitted (icecubes 1, kickstarter 8) |
| `ios.swiftui.observed-object` | @ObservedObject | An ObservableObject passed in and observed, not owned. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @ObservedObject | `ios.rule.framework-attributes` | emitted (kickstarter 6) |
| `ios.swiftui.environment-object` | @EnvironmentObject | An ObservableObject read from the environment. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @EnvironmentObject | `ios.rule.framework-attributes` | defined (not present in the evaluation apps) |
| `ios.swiftui.environment` | @Environment | An environment value (key path) or an @Observable object (type) read from the environment. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @Environment | `ios.rule.framework-attributes` | emitted (countries 7, icecubes 522, kickstarter 22) |
| `ios.swiftui.binding` | @Binding | A two-way reference to state owned elsewhere. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @Binding | `ios.rule.framework-attributes` | emitted (countries 1, icecubes 74, kickstarter 20) |
| `ios.swiftui.bindable` | @Bindable | Bindings into an @Observable object. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @Bindable | `ios.rule.framework-attributes` | emitted (icecubes 2, kickstarter 1) |
| `ios.swiftui.app-storage` | @AppStorage | A UserDefaults-backed value. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @AppStorage | `ios.rule.framework-attributes` | emitted (icecubes 76) |
| `ios.swiftui.scene-storage` | @SceneStorage | Per-scene restored state. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @SceneStorage | `ios.rule.framework-attributes` | defined (not present in the evaluation apps) |
| `ios.swiftui.focus-state` | @FocusState | Keyboard focus state. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @FocusState | `ios.rule.framework-attributes` | emitted (icecubes 9, kickstarter 2) |
| `ios.swiftui.namespace` | @Namespace | A matched-geometry namespace. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @Namespace | `ios.rule.framework-attributes` | emitted (icecubes 5, kickstarter 1) |
| `ios.swiftdata.query` | @Query | A SwiftData fetch bound to the view. | property | `ios.swiftui.dynamic-property` | syntax/exact: property attribute @Query | `ios.rule.framework-attributes` | emitted (countries 1, icecubes 15) |
| `ios.uikit.view-controller` | View controller | A UIViewController subclass. Says nothing about whether it is a screen, a child or a container.<br>*Inheritance is followed through project base classes (Signal OWSViewController, Firefox ThemedTableViewController).*<br>e.g. `final class ProjectPageViewController: UIViewController` | type | — | index/exact: the compiler's supertype relations reach UIKit.UIViewController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIKit.UIViewController through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 2, kickstarter 80) |
| `ios.uikit.view-controller.navigation` | Navigation controller | A UINavigationController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UINavigationController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UINavigationController through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 2) |
| `ios.uikit.view-controller.tab-bar` | Tab bar controller | A UITabBarController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UITabBarController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UITabBarController through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 1) |
| `ios.uikit.view-controller.split` | Split view controller | A UISplitViewController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UISplitViewController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UISplitViewController through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.uikit.view-controller.page` | Page view controller | A UIPageViewController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UIPageViewController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIPageViewController through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.uikit.view-controller.table` | Table view controller | A UITableViewController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UITableViewController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UITableViewController through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 16) |
| `ios.uikit.view-controller.collection` | Collection view controller | A UICollectionViewController subclass. | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UICollectionViewController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UICollectionViewController through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 1) |
| `ios.uikit.view-controller.alert` | Alert controller | A UIAlertController subclass (a dialog, not a screen). | type | `ios.uikit.view-controller` | index/exact: the compiler's supertype relations reach UIAlertController, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIAlertController through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.uikit.view` | UIKit view | A UIView subclass.<br>e.g. `final class ProjectCardView: UIView` | type | — | index/exact: the compiler's supertype relations reach UIKit.UIView, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIKit.UIView through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 2, kickstarter 161) |
| `ios.uikit.view.table-cell` | Table cell | A UITableViewCell subclass. | type | `ios.uikit.view` | index/exact: the compiler's supertype relations reach UITableViewCell, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UITableViewCell through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 88) |
| `ios.uikit.view.collection-cell` | Collection cell | A UICollectionViewCell subclass (supplementary headers / footers are plain views). | type | `ios.uikit.view` | index/exact: the compiler's supertype relations reach UICollectionViewCell, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UICollectionViewCell through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 8) |
| `ios.uikit.view.control` | Control | A UIControl subclass (button, switch, slider, custom control). | type | `ios.uikit.view` | index/exact: the compiler's supertype relations reach UIControl, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIControl through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 4) |
| `ios.uikit.view.scroll` | Scroll view | A UIScrollView subclass. | type | `ios.uikit.view` | index/exact: the compiler's supertype relations reach UIScrollView (incl. UITableView, UICollectionView, UITextView), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIScrollView (incl. UITableView, UICollectionView, UITextView) through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 1, kickstarter 2) |
| `ios.uikit.app-delegate` | App delegate | The type that conforms to UIApplicationDelegate.<br>e.g. `class AppDelegate: UIResponder, UIApplicationDelegate` | type | `ios.uikit.delegate` | index/exact: the compiler's supertype relations reach UIApplicationDelegate, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIApplicationDelegate through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `ios.uikit.scene-delegate` | Scene delegate | The type that conforms to UIWindowSceneDelegate. | type | `ios.uikit.delegate` | index/exact: the compiler's supertype relations reach UIWindowSceneDelegate / UISceneDelegate, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach UIWindowSceneDelegate / UISceneDelegate through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `ios.external.delegate` | External delegate | A type that conforms to a delegate protocol from any SDK the project links: Apple's or a third party's. Project-defined delegate protocols are not included.<br>*The parent reading: query it to get Apple and third-party delegates together. Classifiers emit the children (ios.framework.delegate, ios.thirdparty.delegate).* | type | — | index/exact: the compiler's supertype relations reach a *Delegate protocol declared outside the project (any Apple or third-party SDK), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach a *Delegate protocol declared outside the project (any Apple or third-party SDK) through resolved project types | `ios.rule.framework-supertypes` | emitted via refinements |
| `ios.thirdparty.delegate` | Third-party delegate | A type that conforms to a *Delegate protocol from a non-Apple SDK (Stripe, Braze, Lottie, ...): declared outside the project's own modules and not an Apple framework type.<br>*Conformance only: the SDK's own symbols are not read. A delegate protocol vendored as project sources is a project protocol, not this.*<br>e.g. `extension PostCampaignCheckoutViewController: STPApplePayContextDelegate` | type | `ios.external.delegate` | index/high: the compiler's conformance reaches an external *Delegate protocol whose module (from the USR) is neither a project module nor an Apple SDK, and the type's files import a non-Apple module<br>resolution/high: the inheritance clause names a *Delegate protocol no project source declares and the framework table does not know as Apple's, and the type's files import a non-Apple module | `ios.rule.framework-supertypes` | emitted (kickstarter 2) |
| `ios.framework.delegate` | Apple framework delegate | A type that conforms to a delegate protocol of any Apple SDK framework. Third-party delegates (Stripe, Lottie, ...) are ios.thirdparty.delegate.<br>*The broad reading. ios.uikit.delegate is the UIKit / Foundation subset; both labels exist so either reading can be queried.*<br>e.g. `extension PushNotificationsService: UNUserNotificationCenterDelegate` | type | `ios.external.delegate` | index/exact: the compiler's supertype relations reach an Apple *Delegate protocol from any SDK framework (UIKit, Foundation, UserNotifications, SafariServices, MessageUI, WebKit, SwiftUI DropDelegate, ...), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach an Apple *Delegate protocol from any SDK framework (UIKit, Foundation, UserNotifications, SafariServices, MessageUI, WebKit, SwiftUI DropDelegate, ...) through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, icecubes 4, kickstarter 13) |
| `ios.uikit.delegate` | UIKit / Foundation delegate | A type that conforms to a UIKit or Foundation delegate protocol.<br>*A role in a framework callback protocol, not an architectural role. Many view controllers carry it too.*<br>e.g. `extension ProjectPageViewController: UITableViewDelegate` | type | `ios.framework.delegate` | index/exact: the compiler's supertype relations reach a UIKit or Foundation *Delegate protocol (UI*, NS*, URLSession*, XMLParser, FileManager, Stream, Port, NetService), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach a UIKit or Foundation *Delegate protocol (UI*, NS*, URLSession*, XMLParser, FileManager, Stream, Port, NetService) through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 5, kickstarter 46) |
| `ios.uikit.data-source` | Framework data source | A type that conforms to an Apple framework *DataSource protocol. | type | — | index/exact: the compiler's supertype relations reach an Apple *DataSource protocol (UITableViewDataSource, ...), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach an Apple *DataSource protocol (UITableViewDataSource, ...) through resolved project types | `ios.rule.framework-supertypes` | emitted (kickstarter 36) |
| `ios.uikit.ib-outlet` | IBOutlet | A property annotated @IBOutlet (connected from a storyboard or xib).<br>e.g. `@IBOutlet private var titleLabel: UILabel!` | property | — | syntax/exact: attribute IBOutlet / IBOutletCollection | `ios.rule.framework-attributes` | emitted (kickstarter 371) |
| `ios.uikit.ib-action` | IBAction | A method annotated @IBAction. | function | — | syntax/exact: attribute IBAction / IBSegueAction | `ios.rule.framework-attributes` | emitted (kickstarter 40) |
| `ios.swiftui.view-builder` | View builder | A function or property that produces SwiftUI views or toolbar content: annotated @ViewBuilder / @ToolbarContentBuilder, or returning `some View` / `some ToolbarContent`.<br>e.g. `var header: some View` | function, property | — | syntax/exact: @ViewBuilder / @ToolbarContentBuilder attribute, or declared type / return type `some View` / `some ToolbarContent` | `ios.rule.framework-members` | emitted (countries 28, icecubes 264, kickstarter 99) |
| `ios.swiftui.body` | Body | The `body` requirement of a SwiftUI View, App, Scene (property) or ViewModifier (`body(content:)`): what the framework renders.<br>e.g. `FeedView.body` | function, property | `ios.swiftui.view-builder` | rule/exact: member named body on a type labelled SwiftUI view / app / scene / view modifier | `ios.rule.framework-members` | emitted (countries 13, icecubes 191, kickstarter 76) |
| `ios.uikit.lifecycle-method` | Lifecycle method | An override of a UIViewController or UIView lifecycle method (viewDidLoad, viewWillAppear, layoutSubviews, prepare(for:sender:), …): code UIKit calls at a defined moment.<br>e.g. `override func viewDidLoad()` | function | — | rule/exact: `override func` with a lifecycle name on a type labelled view controller / UIKit view | `ios.rule.framework-members` | emitted (icecubes 5, kickstarter 191) |
| `ios.uikit.app-lifecycle-method` | App lifecycle method | A UIApplicationDelegate or UIWindowSceneDelegate method (application(_:didFinishLaunchingWithOptions:), scene(_:willConnectTo:options:), sceneDidBecomeActive, …) implemented by an app or scene delegate.<br>e.g. `func sceneDidBecomeActive(_:)` | function | — | rule/exact: method with a UIApplicationDelegate / UIWindowSceneDelegate name on a type labelled app / scene delegate | `ios.rule.framework-members` | emitted (countries 8, icecubes 6, kickstarter 13) |
| `ios.ib.scene` | Storyboard scene | A view controller scene in a storyboard, with its customClass, storyboard identifier and whether it is the initial scene. | resource | — | ib-xml/exact: <scene><objects><viewController customClass=... storyboardIdentifier=...> | `ios.ib.storyboard` | emitted (kickstarter 34) |
| `ios.ib.initial-scene` | Initial storyboard scene | The scene named by the storyboard's initialViewController. | resource | `ios.ib.scene` | ib-xml/exact: <document initialViewController=id> | `ios.ib.storyboard` | emitted (kickstarter 7) |
| `ios.ib.control` | Storyboard control | A control in a storyboard or xib scene (button, bar button item, switch, refresh control, gesture recognizer, …) that sends an action and has no outlet property: the element itself stands for it.<br>e.g. `<barButtonItem systemItem="add"><connections><action selector="addPrinter:" …/></connections></barButtonItem>` | resource | — | ib-xml/exact: <button> / <barButtonItem> / … with an <action> connection and no outlet to it | `ios.ui.events` | defined (not present in the evaluation apps) |
| `ios.ib.nib-view` | XIB root object | A top-level view or view controller in a xib, with its customClass. | resource | — | ib-xml/exact: top-level <objects> children of a .xib with customClass | `ios.ib.storyboard` | emitted (kickstarter 32) |
| `ios.combine.observable-object` | ObservableObject | A class that conforms to ObservableObject.<br>e.g. `final class ProfileViewModel: ObservableObject` | type | — | index/exact: the compiler's supertype relations reach Combine.ObservableObject, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach Combine.ObservableObject through resolved project types | `ios.rule.framework-supertypes` | emitted (countries 1, kickstarter 14) |
| `ios.combine.published` | @Published | A property annotated @Published (emits on change). | property | — | syntax/exact: attribute Published | `ios.rule.framework-attributes` | emitted (kickstarter 36) |
| `ios.observation.observable` | @Observable | A class annotated @Observable (Observation framework, iOS 17), or a TCA @ObservableState / Perception @Perceptible type.<br>e.g. `@MainActor @Observable final class RouterPath` | type | — | syntax/exact: attribute Observable (also ObservableState, Perceptible)<br>index/exact: the compiler index records the Observation.Observable conformance the macro synthesises | `ios.rule.framework-attributes`, `ios.rule.framework-supertypes` | emitted (icecubes 43, kickstarter 6) |
| `ios.observation.tracked` | Tracked stored property | A stored instance var of an @Observable class not marked @ObservationIgnored (reads of it are tracked). | property | — | syntax/exact: stored instance var in an @Observable class, no @ObservationIgnored | `ios.rule.framework-attributes` | emitted (icecubes 291, kickstarter 32) |
| `ios.swiftdata.model` | SwiftData model | A class annotated @Model.<br>e.g. `@Model class Draft` | type | — | syntax/exact: attribute Model | `ios.rule.framework-attributes` | emitted (countries 3, icecubes 5) |
| `ios.coredata.managed-object` | Core Data entity class | An NSManagedObject subclass.<br>e.g. `class CDArticle: NSManagedObject` | type | — | index/exact: the compiler's supertype relations reach NSManagedObject, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach NSManagedObject through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.grdb.record` | GRDB record | A GRDB record type. | type | — | index/exact: the compiler's supertype relations reach GRDB FetchableRecord / PersistableRecord / TableRecord / Record, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach GRDB FetchableRecord / PersistableRecord / TableRecord / Record through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.realm.object` | Realm object | A Realm object subclass. | type | — | index/exact: the compiler's supertype relations reach RealmSwift.Object / EmbeddedObject, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach RealmSwift.Object / EmbeddedObject through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.tca.reducer` | TCA reducer | A type annotated @Reducer, or conforming to ComposableArchitecture.Reducer / ReducerProtocol.<br>e.g. `@Reducer struct AppFeature` | type | — | syntax/exact: attribute Reducer<br>index/exact: the compiler's supertype relations reach ComposableArchitecture.Reducer, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach ComposableArchitecture.Reducer through resolved project types | `ios.rule.framework-attributes`, `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.tca.dependency-client` | TCA dependency client | A type annotated @DependencyClient, or registered as a DependencyKey (liveValue).<br>e.g. `@DependencyClient struct ApiClient` | type | — | syntax/exact: attribute DependencyClient<br>index/exact: the compiler's supertype relations reach Dependencies.DependencyKey / TestDependencyKey, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach Dependencies.DependencyKey / TestDependencyKey through resolved project types | `ios.rule.framework-attributes`, `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.widgetkit.widget` | Widget | A type that conforms to Widget.<br>e.g. `struct LatestPostsWidget: Widget` | type | — | index/exact: the compiler's supertype relations reach WidgetKit.Widget, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach WidgetKit.Widget through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 5) |
| `ios.widgetkit.widget-bundle` | Widget bundle | A WidgetBundle (with @main, the extension's entry). | type | — | index/exact: the compiler's supertype relations reach WidgetKit.WidgetBundle, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach WidgetKit.WidgetBundle through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 1) |
| `ios.widgetkit.timeline-provider` | Timeline provider | A widget timeline provider. | type | — | index/exact: the compiler's supertype relations reach TimelineProvider / AppIntentTimelineProvider / IntentTimelineProvider, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach TimelineProvider / AppIntentTimelineProvider / IntentTimelineProvider through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 5) |
| `ios.widgetkit.timeline-entry` | Timeline entry | A widget timeline entry. | type | — | index/exact: the compiler's supertype relations reach WidgetKit.TimelineEntry, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach WidgetKit.TimelineEntry through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 2) |
| `ios.activitykit.attributes` | Live Activity attributes | The data model of a Live Activity. | type | — | index/exact: the compiler's supertype relations reach ActivityKit.ActivityAttributes, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach ActivityKit.ActivityAttributes through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.appintents.intent` | App intent | A type that conforms to AppIntent.<br>e.g. `struct PostIntent: AppIntent` | type | — | index/exact: the compiler's supertype relations reach AppIntents.AppIntent (and its refinements), transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach AppIntents.AppIntent (and its refinements) through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 10) |
| `ios.sirikit.intent` | SiriKit intent | A custom SiriKit intent class (generated from an .intentdefinition). | type | — | index/exact: the compiler's supertype relations reach Intents.INIntent, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach Intents.INIntent through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.sirikit.intent-response` | SiriKit intent response | The response class of a custom SiriKit intent. | type | — | index/exact: the compiler's supertype relations reach Intents.INIntentResponse, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach Intents.INIntentResponse through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |
| `ios.sirikit.intent-handler` | SiriKit intent handler | A type that handles a custom SiriKit intent: it conforms to the generated XIntentHandling protocol.<br>e.g. `class SetBedTempIntentHandler: NSObject, SetBedTempIntentHandling` | type | — | rule/high: lang.conforms to a protocol generated from an .intentdefinition | `ios.sirikit.intents` | defined (not present in the evaluation apps) |
| `ios.appintents.entity` | App entity | A type exposed to App Intents as an entity or enum. | type | — | index/exact: the compiler's supertype relations reach AppIntents.AppEntity / AppEnum, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach AppIntents.AppEntity / AppEnum through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 5) |
| `ios.appintents.shortcuts-provider` | App shortcuts provider | Declares App Shortcuts. | type | — | index/exact: the compiler's supertype relations reach AppIntents.AppShortcutsProvider, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach AppIntents.AppShortcutsProvider through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 1) |
| `ios.extension.principal` | Extension principal class | The class an app extension's Info.plist names as its principal class, or a known extension base class.<br>e.g. `class ActionRequestHandler: NSObject, NSExtensionRequestHandling` | type | — | index/exact: the compiler's supertype relations reach NSExtensionRequestHandling / UNNotificationServiceExtension / NSExtensionPrincipalClass, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach NSExtensionRequestHandling / UNNotificationServiceExtension / NSExtensionPrincipalClass through resolved project types | `ios.rule.framework-supertypes`, `ios.manifest.plist` | emitted (icecubes 3, kickstarter 1) |
| `ios.xctest.case` | XCTest case | An XCTestCase subclass.<br>e.g. `final class CountriesInteractorTests: XCTestCase` | type | — | index/exact: the compiler's supertype relations reach XCTest.XCTestCase, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach XCTest.XCTestCase through resolved project types | `ios.rule.framework-supertypes` | emitted (icecubes 12, kickstarter 461) |
| `ios.swift-testing.suite` | Swift Testing suite | A type annotated @Suite, or a type with an @Test method.<br>e.g. `@Suite struct TimelineTests` | type | — | syntax/exact: attribute Suite on the type, or attribute Test on a member function | `ios.rule.framework-attributes` | emitted (countries 21, icecubes 3, kickstarter 1) |
| `ios.texture.node` | Texture node | A Texture (AsyncDisplayKit) node subclass: a UI element outside UIKit's view hierarchy.<br>e.g. `final class ChatMessageNode: ASDisplayNode` | type | — | index/exact: the compiler's supertype relations reach AsyncDisplayKit.ASDisplayNode, transitively through project base classes and protocols<br>resolution/high: inheritance clauses of the type and all its extensions reach AsyncDisplayKit.ASDisplayNode through resolved project types | `ios.rule.framework-supertypes` | defined (not present in the evaluation apps) |

### L3 — iOS architecture

| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |
|---|---|---|---|---|---|---|---|
| `ios.arch.screen` | iOS screen (any route) | An iOS UI type that the app shows as a whole screen: it is navigated to, presented, set as a root, or reached by a segue. Abstract; one of the children says how.<br>rigidity: anti-rigid | type | — | structure/high: one of the child routes holds | `ios.arch.screens` | emitted via refinements |
| `ios.arch.screen.swiftui-destination` | SwiftUI destination view | A SwiftUI view constructed as the destination of NavigationLink, the content of .navigationDestination, .sheet, .fullScreenCover or .popover, a NavigationStack / TabView root, or a WindowGroup root.<br>*A view inside the destination's body is a component, not a screen. A destination that is only a thin wrapper (its body is one other view) passes the screen to that view, unless that view is a container generic over its View content (it lays out what it is given) or other UI also renders it as a part (a reused component the screen shows).*<br>e.g. `NavigationLink(destination: CountryDetails(country: c))`, `.sheet(item: $route) { ReportView(...) }`<br>rigidity: anti-rigid | type | `ios.arch.screen` | structure/high: the view is the target of an ios.swiftui navigation / hosting edge | `ios.arch.screens` | emitted (countries 3, icecubes 62, kickstarter 8) |
| `ios.arch.screen.view-controller` | Shown view controller | A view controller that is pushed, presented, shown, set as a window / navigation / tab root, the destination of a storyboard segue or the initial scene, or the principal class of a UI extension.<br>e.g. `navigationController?.pushViewController(ProjectPageViewController.configuredWith(...), animated: true)`<br>rigidity: anti-rigid | type | `ios.arch.screen` | structure/high: target of an ios.uikit navigation edge, a hosting/root edge, or a segue<br>structure/medium: an app view controller not built or embedded by another UI type (fallback, 0.5) | `ios.arch.screens` | emitted (icecubes 1, kickstarter 63) |
| `ios.arch.screen.storyboard-scene` | Storyboard screen scene | A storyboard scene of a content controller (viewController, tableViewController, collectionViewController, hostingController, …) that a segue or relationship reaches, the initial scene, a scene with a storyboard identifier, or one that starts segues: the screen as laid out in the storyboard, whatever its class. Its class, when it has a project one, is a shown view controller too.<br>e.g. `<tableViewController id="A9g-sp-S6T" customClass="AddTSDPrinterViewController"> reached by a show segue`<br>rigidity: anti-rigid | resource | `ios.arch.screen` | structure/high: ios.ib.scene with a content controller element, target of ios.ib.segue / ios.ib.embed, initial, identified or starting segues; not of a container or alert class | `ios.arch.screens` | defined (not present in the evaluation apps) |
| `ios.arch.screen.hosted-view` | Hosted SwiftUI screen | A SwiftUI view passed as the rootView of a UIHostingController that is shown as a screen.<br>e.g. `present(UIHostingController(rootView: SettingsView()), animated: true)`<br>rigidity: anti-rigid | type | `ios.arch.screen` | structure/high: target of ios.swiftui.hosts-root-view from a hosting controller that is itself shown | `ios.arch.screens` | emitted (kickstarter 11) |
| `ios.arch.screen.wrapped-controller` | Wrapped controller screen | A view controller returned by a UIViewControllerRepresentable's makeUIViewController, when that representable is itself a screen (or the whole body of one).<br>e.g. `struct SafariView: UIViewControllerRepresentable { func makeUIViewController(...) -> SFSafariViewController }`<br>rigidity: anti-rigid | type | `ios.arch.screen` | structure/high: target of ios.swiftui.wraps-uikit from a representable that is a screen | `ios.arch.screens` | defined (not present in the evaluation apps) |
| `ios.arch.embedded-controller` | Embedded child controller | A view controller embedded in another controller's view (addChild, a container's child list) or held in a stored property of another UI type and never navigated to.<br>e.g. `addChild(pageViewController); view.addSubview(pageViewController.view)`<br>rigidity: anti-rigid | type | — | structure/high: target of ios.uikit.add-child, or held by a UI type and never a navigation target | `ios.arch.screens` | emitted (icecubes 1, kickstarter 9) |
| `ios.arch.container.navigation-stack` | iOS navigation stack container | A UINavigationController subclass or storyboard navigationController scene, or a SwiftUI view whose body root is NavigationStack / NavigationView and whose root content is another project view. With the root content written inline (`NavigationStack { List { ... } }`) the view is the screen, not a navigator over other screens.<br>rigidity: anti-rigid | type, resource | — | rule/high: UINavigationController supertype<br>structure/high: body root call is NavigationStack / NavigationView whose first content (not its arguments) constructs a project view | `ios.arch.containers` | emitted (icecubes 5, kickstarter 2) |
| `ios.arch.container.tabs` | iOS tab container | A UITabBarController subclass or storyboard tabBarController scene, or a SwiftUI view whose body root is a TabView in the tab style (a paged TabView is a pager), or that hosts two or more tabs.<br>e.g. `struct AppView: View { var body: some View { TabView { ... } } }`<br>rigidity: anti-rigid | type, resource | — | rule/high: UITabBarController supertype<br>structure/high: body root call is TabView without .tabViewStyle(.page)<br>structure/high: two or more ios.swiftui.tab edges | `ios.arch.containers` | emitted (kickstarter 1) |
| `ios.arch.container.split` | iOS split container | A UISplitViewController subclass or storyboard splitViewController scene, or a SwiftUI view whose body root is NavigationSplitView.<br>rigidity: anti-rigid | type, resource | — | rule/high: UISplitViewController supertype<br>structure/high: body root call is NavigationSplitView | `ios.arch.containers` | defined (not present in the evaluation apps) |
| `ios.arch.container.pager` | iOS pager container | A UIPageViewController subclass or storyboard pageViewController scene (pages are hosted children), or a SwiftUI view whose body root is a TabView with the page style whose pages are project views (inline pages make the view a screen or part that has pages).<br>e.g. `TabView { PrintersView(); CamerasView() }.tabViewStyle(.page)`<br>rigidity: anti-rigid | type, resource | — | rule/high: UIPageViewController supertype<br>structure/high: body root call is TabView with .tabViewStyle(.page) / PageTabViewStyle() hosting project views | `ios.arch.containers` | defined (not present in the evaluation apps) |
| `ios.arch.view-model.observable` | Observable view model | An ObservableObject or @Observable class that a UI type owns or observes (@StateObject, @State, @ObservedObject, @Bindable, a stored property of a view controller) and that is not shared app-wide.<br>e.g. `@StateObject private var viewModel = TimelineViewModel()`<br>rigidity: anti-rigid | type | — | structure/high: target of ios.swiftui.state-object / observed-object / owns-state edges from a UI type | `ios.arch.state-holders` | emitted (icecubes 22, kickstarter 17) |
| `ios.arch.view-model.reactive` | Reactive (inputs/outputs) view model | A non-UI type held by a view controller whose type conforms to a project *ViewModelType / *ViewModelInputs / *ViewModelOutputs protocol (ReactiveSwift / RxSwift MVVM).<br>e.g. `private let viewModel: ProjectPageViewModelType = ProjectPageViewModel()`<br>rigidity: anti-rigid | type | — | structure/high: held in a stored property of a UI type<br>rule/high: conforms to a project protocol named *ViewModel(Type\|Inputs\|Outputs) | `ios.arch.state-holders` | emitted (kickstarter 156) |
| `ios.arch.environment-state` | Environment-shared state | An observable object injected into the SwiftUI environment (.environment(obj) / .environmentObject(obj)) and read by several views: app-wide shared state.<br>e.g. `.environment(appAccountsManager)`<br>rigidity: anti-rigid | type | — | structure/high: target of ios.swiftui.provides-environment and of two or more consuming edges | `ios.arch.state-holders` | emitted (icecubes 12) |
| `ios.arch.tca.feature` | TCA feature reducer | A TCA reducer: state, actions and effects of one feature, driven by a Store.<br>e.g. `@Reducer struct GameFeature`<br>rigidity: anti-rigid | type | — | derived/high: from ios.tca.reducer | `ios.arch.state-holders` | defined (not present in the evaluation apps) |
| `ios.arch.coordinator` | UIKit coordinator | A non-UI class that decides navigation: it creates view controllers and pushes / presents them, or owns a navigation controller it drives.<br>e.g. `final class AppCoordinator { let navigationController: UINavigationController; func start() { ... push ... } }`<br>rigidity: anti-rigid | type | — | structure/high: a non-UI type that is the source of ios.uikit push/present edges or owns a UINavigationController<br>naming/low: name ends in Coordinator / Router / Flow | `ios.arch.coordinators` | emitted (icecubes 1, kickstarter 3) |
| `ios.arch.router` | SwiftUI router | An observable object that holds navigation state (a NavigationPath, a [Route] path array or a presented-sheet value) that views bind to.<br>e.g. `@Observable final class RouterPath { var path: [RouterDestination] = [] }`<br>rigidity: anti-rigid | type | — | structure/high: observable type with a stored NavigationPath / [T] path where T is a route type, bound by a NavigationStack(path:) | `ios.arch.coordinators` | emitted (icecubes 1) |
| `ios.arch.route` | SwiftUI route value | A value type used in .navigationDestination(for: T.self) (or appended to a navigation path) to name a destination, or an enum whose values pick what an item-driven sheet, cover or popover shows.<br>e.g. `enum RouterDestination: Hashable`, `enum SheetDestination: Identifiable`<br>rigidity: anti-rigid | type | — | structure/high: the for: type of a navigationDestination<br>structure/high: the item type of .sheet / .fullScreenCover / .popover(item:) whose cases build the presented views | `ios.arch.coordinators` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `ios.arch.persistence-stack` | Persistence stack owner | The type that creates and owns a Core Data NSPersistentContainer / NSManagedObjectContext stack, a SwiftData ModelContainer, a GRDB DatabaseQueue/Pool or a Realm configuration.<br>e.g. `final class PersistenceController { let container: NSPersistentContainer }`<br>rigidity: anti-rigid | type | — | structure/high: constructs or stores NSPersistentContainer / ModelContainer / DatabaseQueue / DatabasePool / Realm | `ios.arch.data` | emitted (icecubes 1) |
| `ios.arch.service` | Service (iOS evidence) | A non-UI object that performs work for others (networking, persistence, business logic). It may also be a state holder: an observable store or a reactive view model that performs work for others plays both roles.<br>e.g. `CountriesWebRepository`, `StreamWatcher`<br>rigidity: anti-rigid | type | — | structure/medium: behaviour: a class/actor with methods that uses two or more project types and is used by others; no UI, state or data-model evidence<br>naming/low: name ends Service / Manager / Client / Provider | `ios.arch.services`, `ios.naming.roles` | emitted (countries 5, icecubes 36, kickstarter 51) |
| `ios.arch.service.use-case` | Use case / interactor (iOS evidence) | A service that implements one business operation (Clean Architecture interactor / use case).<br>e.g. `RealCountriesInteractor`<br>rigidity: anti-rigid | type | `ios.arch.service` | naming/low: name ends Interactor / UseCase<br>structure/high: called by a state holder, calls a repository | `ios.arch.services`, `ios.naming.roles` | emitted (countries 6, kickstarter 10) |
| `ios.arch.data.repository` | Repository (iOS evidence) | A service that wraps one or more data sources behind a domain-facing interface.<br>e.g. `RealCountriesDBRepository`<br>rigidity: anti-rigid | type | `ios.arch.service` | structure/high: wraps a data source (holds or calls a data.source type)<br>naming/low: name ends Repository | `ios.arch.data`, `ios.naming.roles` | emitted (countries 4, kickstarter 2) |
| `ios.arch.data.source` | Data source (iOS evidence) | A service that talks to a storage or transport directly.<br>rigidity: anti-rigid | type | `ios.arch.service` | structure/high: uses a transport / storage API directly | `ios.arch.data` | emitted via refinements |
| `ios.arch.data.source.api` | API client (iOS evidence) | A data source that performs network requests itself (through URLSession, an HTTP or GraphQL client). The endpoint descriptions and request / GraphQL operation values it sends are not API clients (an operation with its payload types is a DTO).<br>e.g. `Service (KsApi)`<br>rigidity: anti-rigid | type | `ios.arch.data.source` | structure/high: calls URLSession / Alamofire / Apollo / a generated API client directly | `ios.arch.data` | emitted (countries 3, icecubes 8, kickstarter 3) |
| `ios.arch.data.source.database` | Database (iOS evidence) | A data source over a database (Core Data, SwiftData, GRDB, Realm, SQLite).<br>rigidity: anti-rigid | type | `ios.arch.data.source` | structure/high: fetches / saves through a context | `ios.arch.data` | emitted (icecubes 1) |
| `ios.arch.data.source.key-value` | Key-value store (iOS evidence) | A data source over UserDefaults, Keychain or iCloud KVS.<br>rigidity: anti-rigid | type | `ios.arch.data.source` | structure/high: wraps UserDefaults / Keychain (SecItem*) / NSUbiquitousKeyValueStore | `ios.arch.data` | emitted (icecubes 3, kickstarter 2) |
| `ios.arch.data.source.file` | File store (iOS evidence) | A data source over files (FileManager, Data(contentsOf:), write(to:)).<br>rigidity: anti-rigid | type | `ios.arch.data.source` | structure/high: reads / writes files through FileManager | `ios.arch.data` | emitted (icecubes 2, kickstarter 1) |
| `ios.arch.data.model` | Data model (iOS evidence) | A data shape that crosses a network, storage or feature boundary. UI state and small option enums are not data models.<br>e.g. `struct Country: Codable`<br>rigidity: anti-rigid | type | — | rule/high: Codable / SwiftData / Core Data / GRDB / Realm types used by a service or across modules<br>structure/high: value type used by two or more other types across features | `ios.arch.data` | emitted (countries 1, icecubes 82, kickstarter 173) |
| `ios.arch.data.model.dto` | DTO (iOS evidence) | A data model that mirrors a transport payload (decoded from / encoded to a network or file format).<br>rigidity: anti-rigid | type | `ios.arch.data.model` | rule/high: Codable and used by an API client or decoded with JSONDecoder | `ios.arch.data` | emitted (countries 2, icecubes 10, kickstarter 988) |
| `ios.arch.di.container` | Dependency container (iOS evidence) | An object whose job is to create and hand out dependencies (DI container, environment/dependencies struct, service locator).<br>e.g. `DIContainer (Countries)`<br>rigidity: anti-rigid | type | — | structure/high: holds three or more service-typed stored properties and is injected / passed to many types<br>naming/low: name ends Container / Dependencies / Environment / Resolver / Assembly | `ios.arch.di`, `ios.naming.roles` | emitted (countries 2, kickstarter 1) |
| `ios.arch.test` | Test code (iOS evidence) | Code that exists to test the app.<br>rigidity: anti-rigid | type, file, function | — | structure/high: declared in test code (test target or test folder) | `ios.arch.tests` | emitted (countries 48, icecubes 39, kickstarter 1165) |
| `ios.arch.test.mock` | Test double (iOS evidence) | A mock, stub, fake or spy standing in for a real dependency.<br>e.g. `MockedCountriesWebRepository`<br>rigidity: anti-rigid | type | `ios.arch.test` | structure/high: declared in test code or a mocks folder and conforms to / subclasses a project protocol or class<br>naming/low: name starts or ends Mock / Stub / Fake / Spy | `ios.arch.tests` | emitted (countries 41, icecubes 7, kickstarter 431) |
| `ios.arch.data.model.error` | Error model (iOS evidence) | A type that represents a failure.<br>e.g. `enum APIError: Error`<br>rigidity: anti-rigid | type | `ios.arch.data.model` | rule/high: conforms to Error; not UI, not a service, not test code | `ios.arch.errors` | emitted (countries 2, icecubes 11, kickstarter 7) |
| `ios.arch.test-only` | Test-only (iOS evidence) | Reachable only from test code.<br>rigidity: derived-query | type, file | — | structure/high: all incoming references come from test code | `ios.arch.reach` | emitted (kickstarter 12) |
| `ios.arch.unreachable` | Unreachable (iOS evidence) | Not referenced from any entry point, any other workspace code, or the framework (by supertype or attribute).<br>*Reflection, selectors, storyboards and string-keyed instantiation can reach code statically invisible; treat as a review hint.*<br>rigidity: derived-query | type | — | structure/medium: no incoming dependency edges and no framework entry evidence | `ios.arch.reach` | emitted (icecubes 1, kickstarter 22) |

### L4 — Unified application semantics

| Concept | Name | Definition | Applies to | Parents | Detection | Classifiers | Status |
|---|---|---|---|---|---|---|---|
| `app.ui` | UI element | Any artifact that defines user interface. Abstract parent of screen, component, navigator, dialog and UI builder.<br>rigidity: anti-rigid | type, function, property, file, resource | — | derived/high: any platform UI construct | `unify.labels` | emitted via refinements |
| `app.screen` | Screen | A UI unit the user navigates to as a whole: a navigation destination, presented content, a tab or stack root, a scene root, a storyboard scene a segue reaches. Being a view or a view controller is not enough.<br>*Screen and component are roles, not kinds: an artifact navigated to as a whole and also composed into another UI artifact's content carries both labels. A consumer that needs one role per artifact takes screen as the primary one.*<br>e.g. `CountryDetails (pushed by NavigationLink)`, `ProjectPageViewController (pushed)`<br>excludes `app.navigator`, `app.dialog`<br>rigidity: anti-rigid | type, function, file, resource | `app.ui`, `app.navigation-destination` | derived/high: from ios.arch.screen.* (any route)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 3, icecubes 63, kickstarter 82) |
| `app.component` | Component | A UI piece composed into another UI artifact's content (a view in a body, a subview, a child controller, a cell). It may also be a screen elsewhere: an artifact can play both roles. A wrapper that shows a screen (a hosting controller, a representable) does not make that screen a component.<br>e.g. `StatusRowView`, `ProjectCardView`, `CardBackgroundModifier`, `ToolbarTab (ToolbarContent)`, `a storyboard bar button item sending addPrinter:`<br>excludes `app.navigator`, `app.dialog`<br>rigidity: anti-rigid | type, function, file, resource | `app.ui` | derived/high: a platform UI construct (SwiftUI view, UIView, embedded controller, representable) with no screen, navigator or dialog evidence<br>derived/high: a screen that another UI type composes into its content (not from previews or tests, and not from a parent that also navigates to or hosts it)<br>derived/high: a SwiftUI view modifier, toolbar content type, style or custom layout (outside tests and previews): UI a view applies to or places in its own content<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 6, icecubes 127, kickstarter 222) |
| `app.navigator` | Navigator | A container that hosts screens and manages moving between them (stack, tabs, split, pager). Not itself a screen.<br>excludes `app.screen`, `app.component`, `app.dialog`<br>rigidity: anti-rigid | type, function, file, resource | `app.ui` | derived/high: from ios.arch.container.*<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted via refinements |
| `app.navigator.stack` | Stack navigator | Push / pop navigation.<br>rigidity: anti-rigid | type, function, file, resource | `app.navigator` | derived/high: from ios.arch.container.navigation-stack | `unify.labels` | emitted (icecubes 5, kickstarter 2) |
| `app.navigator.tabs` | Tab navigator | Sibling screens switched by tabs.<br>e.g. `AppView (TabView)`<br>rigidity: anti-rigid | type, function, file, resource | `app.navigator` | derived/high: from ios.arch.container.tabs | `unify.labels` | emitted (kickstarter 1) |
| `app.navigator.split` | Split navigator | Master / detail columns.<br>rigidity: anti-rigid | type, function, file, resource | `app.navigator` | derived/high: from ios.arch.container.split | `unify.labels` | defined (not present in the evaluation apps) |
| `app.navigator.pager` | Pager | Swipeable pages.<br>rigidity: anti-rigid | type, function, file, resource | `app.navigator` | derived/high: from ios.arch.container.pager | `unify.labels` | defined (not present in the evaluation apps) |
| `app.dialog` | Dialog | A transient window over a screen that is not a screen: an alert, action sheet or confirmation dialog type.<br>excludes `app.screen`, `app.component`, `app.navigator`<br>rigidity: anti-rigid | type, function, file | `app.ui` | derived/high: from ios.uikit.view-controller.alert<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | defined (not present in the evaluation apps) |
| `app.ui.builder` | UI builder | A function or computed property outside any UI type that builds UI for whoever uses it: a route or tab enum's view builder (`AppTab.makeContentView()`, `Route.view`), a view-modifier function (`extension View { func withAppRouter() -> some View }`); or a table / collection data source object that builds its view's cells (`final class MovieCreditsDataSource: NSObject, UICollectionViewDataSource`). Not a screen or a component itself: the UI it renders, hosts or navigates to is what its callers get.<br>e.g. `AppTab.makeContentView()`, `View.withSheetDestinations(sheetDestinations:routerPath:)`<br>excludes `app.screen`, `app.component`, `app.navigator`, `app.dialog`<br>rigidity: anti-rigid | function, property, type | `app.ui` | derived/high: from ios.swiftui.view-builder on a member whose owner is not a UI type (view, view modifier, toolbar content, style, layout, app, scene, controller), outside tests and previews | `unify.labels` | defined (not present in the evaluation apps) |
| `app.preview` | Preview | Design-time preview code; not part of runtime behaviour. It is UI (it renders the views it previews), but not the app's own.<br>rigidity: anti-rigid | type, file | `app.ui` | derived/high: from ios.swiftui.preview-provider / ios.swiftui.preview | `unify.labels` | emitted (countries 3, icecubes 17, kickstarter 18) |
| `app.navigation.coordinator` | Navigation coordinator | A non-UI object that decides navigation: coordinators, routers, flow controllers.<br>rigidity: anti-rigid | type | — | derived/high: from ios.arch.coordinator / ios.arch.router<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 2, kickstarter 3) |
| `app.route` | Route | A value that names a destination (route enum, path value, deep-link target).<br>rigidity: anti-rigid | type, function, file | — | derived/high: from ios.arch.route<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `app.state.holder` | State holder | An object that holds UI-relevant state and logic that UI observes.<br>rigidity: anti-rigid | type | — | derived/high: from ios.arch.view-model.* / environment-state / tca.feature | `unify.labels` | emitted via refinements |
| `app.state.holder.view-model` | View model | A state holder dedicated to one screen or component.<br>e.g. `TimelineViewModel`<br>excludes `app.state.holder.store`<br>rigidity: anti-rigid | type | `app.state.holder` | derived/high: from ios.arch.view-model.observable / .reactive<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 22, kickstarter 173) |
| `app.state.holder.store` | Store | A state holder shared across screens (app-wide or feature-wide state container).<br>e.g. `AppAccountsManager injected at the root`<br>excludes `app.state.holder.view-model`<br>rigidity: anti-rigid | type | `app.state.holder` | derived/high: from ios.arch.environment-state<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 12) |
| `app.service` | Service | A non-UI object that performs work for others (networking, persistence, business logic). It may also be a state holder: an observable store or a reactive view model that performs work for others plays both roles.<br>e.g. `CountriesWebRepository`, `StreamWatcher`<br>rigidity: anti-rigid | type | — | derived/high: from the platform twin (<platform>.arch.service)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 5, icecubes 36, kickstarter 51) |
| `app.service.use-case` | Use case / interactor | A service that implements one business operation (Clean Architecture interactor / use case).<br>e.g. `RealCountriesInteractor`<br>rigidity: anti-rigid | type | `app.service` | derived/high: from the platform twin (<platform>.arch.service.use-case)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 6, kickstarter 10) |
| `app.data.repository` | Repository | A service that wraps one or more data sources behind a domain-facing interface.<br>e.g. `RealCountriesDBRepository`<br>rigidity: anti-rigid | type | `app.service` | derived/high: from the platform twin (<platform>.arch.data.repository)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 4, kickstarter 2) |
| `app.data.source` | Data source | A service that talks to a storage or transport directly.<br>rigidity: anti-rigid | type | `app.service` | derived/high: from the platform twin (<platform>.arch.data.source) | `unify.labels` | emitted via refinements |
| `app.data.source.api` | API client | A data source that performs network requests itself (through URLSession, an HTTP or GraphQL client). The endpoint descriptions and request / GraphQL operation values it sends are not API clients (an operation with its payload types is a DTO).<br>e.g. `Service (KsApi)`<br>rigidity: anti-rigid | type | `app.data.source` | derived/high: from the platform twin (<platform>.arch.data.source.api)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 3, icecubes 8, kickstarter 3) |
| `app.data.source.database` | Database | A data source over a database (Core Data, SwiftData, GRDB, Realm, SQLite).<br>rigidity: anti-rigid | type | `app.data.source` | derived/high: from the platform twin (<platform>.arch.data.source.database)<br>derived/high: from ios.arch.persistence-stack<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 2) |
| `app.data.source.key-value` | Key-value store | A data source over UserDefaults, Keychain or iCloud KVS.<br>rigidity: anti-rigid | type | `app.data.source` | derived/high: from the platform twin (<platform>.arch.data.source.key-value)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 3, kickstarter 2) |
| `app.data.source.file` | File store | A data source over files (FileManager, Data(contentsOf:), write(to:)).<br>rigidity: anti-rigid | type | `app.data.source` | derived/high: from the platform twin (<platform>.arch.data.source.file)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (icecubes 2, kickstarter 1) |
| `app.data.model` | Data model | A data shape that crosses a network, storage or feature boundary. UI state and small option enums are not data models.<br>e.g. `struct Country: Codable`<br>rigidity: anti-rigid | type | — | derived/high: from the platform twin (<platform>.arch.data.model)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 1, icecubes 82, kickstarter 173) |
| `app.data.model.dto` | DTO | A data model that mirrors a transport payload (decoded from / encoded to a network or file format).<br>rigidity: anti-rigid | type | `app.data.model` | derived/high: from the platform twin (<platform>.arch.data.model.dto)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 2, icecubes 10, kickstarter 988) |
| `app.data.model.entity` | Persistent entity | A data model stored in a database.<br>e.g. `@Model class Draft`<br>rigidity: anti-rigid | type | `app.data.model` | derived/high: from ios.swiftdata.model / ios.coredata.managed-object / ios.grdb.record / ios.realm.object<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 3, icecubes 5) |
| `app.data.model.error` | Error model | A type that represents a failure.<br>e.g. `enum APIError: Error`<br>rigidity: anti-rigid | type | `app.data.model` | derived/high: from the platform twin (<platform>.arch.data.model.error)<br>derived/high: from swift.error<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 2, icecubes 11, kickstarter 7) |
| `app.di.container` | Dependency container | An object whose job is to create and hand out dependencies (DI container, environment/dependencies struct, service locator).<br>e.g. `DIContainer (Countries)`<br>rigidity: anti-rigid | type | — | derived/high: from the platform twin (<platform>.arch.di.container)<br>model/medium: unanimous cached votes of a language model (Apex) on the type's source; only where the rules gave no role, or naming the role they gave | `unify.labels`, `model.roles` | emitted (countries 2, kickstarter 1) |
| `app.test` | Test code | Code that exists to test the app.<br>rigidity: anti-rigid | type, file, function | — | derived/high: from the platform twin (<platform>.arch.test)<br>derived/high: from ios.xctest.case / ios.swift-testing.suite / fs.test-source | `unify.labels` | emitted (countries 54, icecubes 39, kickstarter 1166) |
| `app.test.mock` | Test double | A mock, stub, fake or spy standing in for a real dependency.<br>e.g. `MockedCountriesWebRepository`<br>rigidity: anti-rigid | type | `app.test` | derived/high: from the platform twin (<platform>.arch.test.mock) | `unify.labels` | emitted (countries 41, icecubes 7, kickstarter 431) |
| `app.entry` | Entry point | Where the system starts running app code.<br>rigidity: anti-rigid | type, target | — | derived/high: from entry-point constructs | `unify.reach` | emitted via refinements |
| `app.entry.app` | App entry | The process entry (@main App / UIApplicationMain app delegate).<br>rigidity: anti-rigid | type | `app.entry` | derived/high: from ios.swiftui.app + swift.main-entry, or the @main app delegate | `unify.reach`, `unify.labels` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `app.entry.lifecycle` | Lifecycle delegate | An app or scene lifecycle delegate.<br>rigidity: anti-rigid | type | `app.entry` | derived/high: from ios.uikit.app-delegate / ios.uikit.scene-delegate | `unify.reach`, `unify.labels` | emitted (countries 2, icecubes 2, kickstarter 2) |
| `app.entry.extension` | Extension entry | The principal class or @main type of an app extension (widget bundle, share extension, notification service), or a widget the system instantiates and renders (each Widget of a bundle).<br>rigidity: anti-rigid | type | `app.entry` | derived/high: from ios.extension.principal / ios.widgetkit.widget-bundle / ios.widgetkit.widget | `unify.reach`, `unify.labels` | emitted (icecubes 4, kickstarter 1) |
| `app.entry.intent` | Intent entry | An App Intent the system can invoke.<br>rigidity: anti-rigid | type | `app.entry` | derived/high: from ios.appintents.intent | `unify.reach`, `unify.labels` | emitted (icecubes 10) |
| `app.root-view` | Root view | The first UI a scene shows.<br>rigidity: anti-rigid | type, function, file | — | structure/high: target of a scene-root edge | `unify.reach` | emitted (countries 1, icecubes 3) |
| `app.navigation-destination` | Navigation destination | Something the user can be taken to: every screen (by IS-A), and any other target of a navigation edge.<br>rigidity: anti-rigid | type, function, file | — | structure/high: in-degree of app.navigates-to > 0 | `unify.reach` | emitted (countries 2, icecubes 57, kickstarter 63) |
| `app.deeplink-handler` | Deep-link handler | Code that receives an opened URL or user activity.<br>rigidity: anti-rigid | type, function | — | structure/high: source of app.handles-deeplink | `unify.reach` | emitted (countries 1, icecubes 1, kickstarter 2) |
| `app.test-only` | Test-only | Reachable only from test code.<br>rigidity: derived-query | type, file | — | derived/high: from the platform twin (<platform>.arch.test-only) | `unify.labels` | emitted (kickstarter 12) |
| `app.unreachable` | Unreachable | Not referenced from any entry point, any other workspace code, or the framework (by supertype or attribute).<br>*Reflection, selectors, storyboards and string-keyed instantiation can reach code statically invisible; treat as a review hint.*<br>rigidity: derived-query | type | — | derived/high: from the platform twin (<platform>.arch.unreachable) | `unify.labels` | emitted (icecubes 1, kickstarter 22) |
| `domain.feature` | Domain feature | The business domain or feature the artifact belongs to (Profile, Checkout, Onboarding), in attribute `name`. Not derivable from syntax: classified by a language model (an agent, through the MCP tool classify_domain) or an engineer, each classification with its own confidence.<br>e.g. `ProfileScreen → domain:Profile (0.7, by llm)`<br>rigidity: anti-rigid | type, file, function, directory, target, module | — | model/medium: an agent reads the code and names the feature; recorded in .portage/domains.json | `model.domain` | defined (not present in the evaluation apps) |

## Relationship types

### L0 — Filesystem and build structure

| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |
|---|---|---|---|---|---|---|---|---|---|
| `fs.contains` | `CONTAINS` | structural | contains | Directory A directly contains file or directory B.<br>axioms: inverse functional; acyclic; irreflexive; inverse: contained in | — | directory/workspace → directory/file | none — physical containment carries no application meaning | `ios.fs.files` | emitted (countries 98, icecubes 733, kickstarter 4494) |
| `build.declares-target` | `DECLARES_TARGET` | structural | declares target | Project A declares target B. | — | project → target | none — build structure | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 4, icecubes 24, kickstarter 29) |
| `build.compiles` | `COMPILES` | structural | compiles | Target A compiles source file B. | — | target → file | none — membership, not dependency (a file does not depend on its target) | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 124, icecubes 419, kickstarter 2040) |
| `build.bundles` | `BUNDLES` | structural | bundles resource | Target A copies resource file B into its product. | — | target → file | none — membership | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 6, icecubes 52, kickstarter 1617) |
| `build.produces` | `PRODUCES` | structural | produces module | Target A produces module B. | — | target → module | none — identity of a build product | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 4, icecubes 24, kickstarter 29) |
| `build.depends-on` | `DEPENDS_ON` | architecture | target depends on | Target A depends on target / package product / module B at build time. | — | target → target/module/external | none —  | `ios.manifest.xcodeproj`, `ios.manifest.swiftpm` | emitted (countries 6, icecubes 105, kickstarter 105) |
| `build.embeds` | `EMBEDS` | architecture | embeds | App target A embeds extension / framework / watch target B in its bundle. | `build.depends-on` | target → target | none —  | `ios.manifest.xcodeproj` | emitted (icecubes 4, kickstarter 1) |
| `build.configured-by` | `CONFIGURED_BY` | structural | configured by | Target A is configured by Info.plist / entitlements / xcconfig file B. | — | target → file | none — configuration binding | `ios.manifest.xcodeproj` | emitted (icecubes 10, kickstarter 4) |
| `build.principal-class` | `build:` | structural | principal class | Extension target A names type B as its NSExtensionPrincipalClass (or main storyboard / scene delegate class in Info.plist). | — | target → type/resource | none —  | `ios.manifest.plist` | emitted (icecubes 3, kickstarter 3) |
| `build.declares-url-scheme` | `build:` | navigation | declares URL scheme | Target A's Info.plist registers a URL scheme / associated domain (attribute `scheme`).<br>attrs: scheme = the scheme or domain | — | target → file | none — OS registration; the in-app half is app.handles-deeplink | `ios.manifest.plist`, `ios.resources.contents` | emitted (icecubes 1, kickstarter 3) |
| `fs.declares-resource` | `DECLARES_RESOURCE` | structural | declares resource | Resource file A declares element B: an asset catalog entry, a localized key (the development language's table), a Core Data entity, an entitlement, an intent definition entry. | — | file → resource | none —  | `ios.resources.contents` | emitted (countries 24, icecubes 852, kickstarter 2691) |
| `build.generates` | `build:` | structural | generates | Resource A (an intent definition entry) makes Xcode generate declaration B at build time.<br>e.g. `SetBedTemp → SetBedTempIntent` | — | resource → type | none — build-time code generation | `ios.resources.contents` | defined (not present in the evaluation apps) |
| `fs.represented-by` | `fs:` | structural | represented by class | Core Data entity A names class B as its representedClassName. | — | resource → type/external | none —  | `ios.resources.contents` | defined (not present in the evaluation apps) |

### L1 — Language (Swift, Objective-C)

| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |
|---|---|---|---|---|---|---|---|---|---|
| `lang.depends-on` | `DEPENDS_ON` | architecture | code depends on | Code in A needs B: it names, calls, constructs, reads, writes, overrides or imports it. The root of source-level dependencies. An enum case depends on what its associated values name, what its raw value reads and the requirement it satisfies.<br>axioms: transitive | — | file/type/function/property/enum-case → module/type/function/property/enum-case/external/resource/file | none —  | `swift.index.references`, `swift.syntax.references`, `swift.index.relations`, `swift.syntax.decls`, `objc.text.decls`, `swift.syntax.supertypes`, `objc.index.references`, `objc.text.references` | emitted via refinements |
| `lang.loads-resource` | `LOADS_RESOURCE` | behavior | loads resource | Code in A loads resource B by a literal name: an asset (UIImage(named:), Image("…"), Color("…")), a localized key (NSLocalizedString, String(localized:)), a nib (UINib(nibName:)). | `lang.depends-on` | type/function/property/file → resource/file | none —  | `swift.dynamic-references` | emitted (countries 2, icecubes 37, kickstarter 28) |
| `lang.references-by-name` | `REFERENCES_BY_NAME` | behavior | references by name | Code in A names project type B in a string that the runtime resolves (NSClassFromString("B")). | `lang.depends-on` | type/function/property/file → type | none —  | `swift.dynamic-references` | defined (not present in the evaluation apps) |
| `lang.specializes` | `SPECIALIZES` | type-system | specializes (type system) | Type A subclasses or conforms to B.<br>axioms: transitive; irreflexive; inverse: generalizes | `lang.depends-on` | type → type/external | none —  | `swift.index.relations`, `swift.syntax.supertypes`, `objc.text.decls`, `objc.index.references` | emitted via refinements |
| `lang.declares` | `DECLARES` | structural | declares | File A contains the declaration of B (a type, top-level function or global).<br>axioms: inverse functional; inverse: declared in | — | file → type/function/property/enum-case | none — physical location of a declaration | `swift.syntax.decls`, `objc.text.decls`, `swift.macro.expansion`, `swift.index.macros`, `objc.index.references` | emitted (countries 174, icecubes 891, kickstarter 6332) |
| `lang.has-member` | `HAS_MEMBER` | structural | has member | Type A declares member B (method, property, initializer, nested type, enum case), in its body or an extension in its own module. A member an extension or category in another module adds (a test target's mock(), an app's helpers on a package type) is declared by its file (lang.declares), which swift.extends-type links to A.<br>axioms: inverse functional; irreflexive; inverse: member of | — | type → type/function/property/enum-case | none — structural containment | `swift.syntax.decls`, `objc.text.decls`, `swift.macro.expansion`, `swift.index.macros`, `objc.index.references` | emitted (countries 871, icecubes 6173, kickstarter 34377) |
| `swift.extends-type` | `swift:` | structural | extends (Swift extension) | File A contains an `extension B` that adds members or conformances to type B.<br>e.g. `extension AppView: Sendable` | — | file → type/external | none — adding members to a type is not specialization; the conformances it adds are separate lang.conforms edges | `swift.syntax.decls` | emitted (countries 43, icecubes 135, kickstarter 709) |
| `swift.expands-to` | `swift:` | structural | expands to | The macro on declaration (or file) A generates declaration B at compile time (attribute `macro`).<br>attrs: macro = the macro name<br>e.g. `@Entry var isCompact → __Key_isCompact` | — | type/property/function/file → type/property/function | none — compile-time code generation: the generated code has no application meaning of its own; its conformances and references are ordinary edges | `swift.macro.expansion`, `swift.index.macros` | emitted (countries 326, icecubes 864, kickstarter 132) |
| `lang.inherits` | `INHERITS` | type-system | inherits from | Class A's superclass is B.<br>e.g. `class AppDelegate: UIResponder`<br>axioms: functional; acyclic; irreflexive; disjoint with `lang.conforms`; inverse: superclass of | `lang.specializes` | type → type/external | none —  | `swift.index.relations`, `swift.syntax.supertypes`, `objc.text.decls`, `objc.index.references` | emitted (countries 11, icecubes 34, kickstarter 754) |
| `lang.conforms` | `CONFORMS` | type-system | conforms to | Type A conforms to protocol B (declared on the type or in any extension of it), or protocol A refines protocol B.<br>attrs: addedIn = the module whose extension (or Objective-C category) adds the conformance, when it is not A's own: a retroactive conformance is that module's dependency on A, so closures and seams from A do not follow it<br>e.g. `struct AppView: View`<br>axioms: irreflexive; disjoint with `lang.inherits`; inverse: adopted by | `lang.specializes` | type → type/external | none —  | `swift.index.relations`, `swift.syntax.supertypes`, `objc.text.decls`, `swift.macro.expansion`, `objc.index.references` | emitted (countries 124, icecubes 1152, kickstarter 3233) |
| `lang.overrides` | `OVERRIDES` | type-system | overrides | Method or property A overrides B, a member of a superclass (the compiler's overrideOf relation to a class member). Implementing a protocol requirement is lang.implements-requirement.<br>axioms: acyclic; irreflexive; inverse: overridden by | `lang.depends-on` | function/property → function/property/external | none —  | `swift.index.relations`, `objc.index.references` | emitted (icecubes 13, kickstarter 654) |
| `lang.implements-requirement` | `IMPLEMENTS_REQUIREMENT` | type-system | implements requirement | Member A is what its type provides for requirement B of a protocol the type conforms to (the compiler's overrideOf relation to a protocol member): a method, property, initializer or enum case satisfying the requirement.<br>e.g. `func tableView(_:numberOfRowsInSection:) in a UITableViewDataSource`, `case binding(BindingAction<State>) for BindableAction.binding(_:)`<br>axioms: irreflexive; inverse: implemented by | `lang.depends-on` | function/property/enum-case → function/property/external | none —  | `swift.index.relations`, `objc.index.references` | emitted (countries 74, icecubes 257, kickstarter 3149) |
| `lang.references` | `REFERENCES` | type-system | references type | Declaration A names type B (annotation, generic argument, static member access, cast, an enum case's associated value). | `lang.depends-on` | type/function/property/file/enum-case → type/external | none —  | `swift.index.references`, `swift.syntax.references`, `objc.index.references`, `objc.text.references` | emitted (countries 613, icecubes 4071, kickstarter 35156) |
| `lang.instantiates` | `INSTANTIATES` | behavior | instantiates | Code in A constructs an instance of B (calls one of its initializers).<br>e.g. `let vc = ProjectPageViewController()` | `lang.depends-on` | type/function/property/file → type/external | none —  | `swift.index.references`, `swift.syntax.references`, `objc.index.references`, `objc.text.references` | emitted (countries 244, icecubes 969, kickstarter 6576) |
| `lang.calls` | `CALLS` | behavior | calls function | Code in A calls function or method B.<br>attrs: dispatch = dynamic: the compiler resolved the call to the declaration the receiver's static type names (an Objective-C message send, an overridable method, a protocol requirement); the implementation that runs may be an override or conformance, so the index claim is an inference \| selector: the runtime performs a selector on A's behalf later (perform(_:with:afterDelay:), performSelector:withObject:, performSelectorOnMainThread:, an NSTimer / Timer or NSThread target); B is the method the #selector / @selector literal or literal selector string names on the receiver's declared class (an inference)<br>e.g. `perform(#selector(flush), with: nil, afterDelay: 0.5) (dispatch=selector)`, `[self performSelector:@selector(cleanUp) withObject:nil afterDelay:1.0] (dispatch=selector)` | `lang.depends-on` | type/function/property/file → function/external | none —  | `swift.index.references`, `swift.syntax.references`, `objc.index.references`, `objc.text.references`, `swift.dynamic-references` | emitted (countries 355, icecubes 1499, kickstarter 18414) |
| `lang.reads` | `READS` | behavior | reads property | Code in A reads property B (an enum constant whose value is computed from another reads it). | `lang.depends-on` | type/function/property/file/enum-case → property/enum-case/external | none —  | `swift.index.references`, `objc.index.references` | defined (not present in the evaluation apps) |
| `lang.writes` | `WRITES` | behavior | writes property | Code in A assigns property B. | `lang.depends-on` | type/function/property/file → property/external | none —  | `swift.index.references`, `objc.index.references` | defined (not present in the evaluation apps) |
| `objc.swizzles` | `objc:` | behavior | swizzles | Code in A replaces the implementation of Objective-C method B at run time (method_exchangeImplementations, class_replaceMethod, method_setImplementation, from Objective-C or Swift): calls to B run other code. B is a project method, or an SDK method named by class and selector (external `Class.selector`). Attributes: `how` (exchange \| replace \| set), `with` (the replacing selector, when known).<br>attrs: how = exchange \| replace \| set; with = the selector whose implementation runs instead<br>*A closure over calls reaches B but not the code that runs in its place: follow objc.swizzles back from B (and its `with`) to see it. A class or selector known only at run time ([self class] in an instance method) is recorded as swift:DynamicReference.*<br>e.g. `+[UIViewController load] swizzles x:UIKit/UIViewController.viewWillAppear: (how=exchange, with=track_viewWillAppear:)` | `lang.depends-on` | type/function/file → function/external | none —  | `swift.dynamic-references` | defined (not present in the evaluation apps) |
| `swift.awaits` | `swift:` | behavior | awaits | Code in A calls B inside an `await`, and the call can suspend: B is async, or B is isolated to another actor than A's declared isolation (a hop). Every swift.awaits pairs with the lang.calls edge of the same call. Attributes: `async` (B is async), `isolation` (B's declared isolation: MainActor, a global actor, `actor T`, nonisolated), `from` (A's), `crosses` (true when both are declared and differ).<br>attrs: async = true: B is declared async; isolation = B's declared isolation; from = A's declared isolation (not inside a closure, which may run elsewhere); crosses = true / false when both isolations are declared; absent when either is unknown (or B is nonisolated async, whose executor depends on the language mode)<br>*Isolation is what the source declares; the build's default isolation and isolation inherited through protocols or superclasses are not followed, so `crosses` is only stated where both sides are written.*<br>e.g. `await imageCache.image(for: url) (isolation=actor ImageCache)`, `await MainActor-isolated viewModel.apply(page) from an actor (crosses=true)` | `lang.depends-on` | type/function/property/file → function | none —  | `swift.concurrency` | emitted (countries 56, icecubes 560, kickstarter 70) |
| `lang.has-type` | `HAS_TYPE` | type-system | has type | Property A is declared with (or initialised to) type B. | `lang.references` | property → type/external | none —  | `swift.syntax.references`, `swift.index.references`, `objc.index.references` | emitted (countries 91, icecubes 865, kickstarter 4312) |
| `lang.exports` | `EXPORTS` | structural | exports | Module A makes declaration B part of its interface: other modules can use it. The member-level contract an SDK port goes by: types, methods, initializers, subscripts, properties and enum cases.<br>attrs: access = public \| open (Swift; Objective-C declarations are public); spi = the @_spi group name: exported only to clients that import the module with @_spi(Name), so not the public contract; objc = true: usable from Objective-C (an Objective-C declaration; Swift @objc and the attributes that imply it, an @objc extension, an @objcMembers class, an @objc protocol)<br>*Swift: effective access public or open, with every enclosing type exported. A member without a modifier takes its extension's access (public extension); enum cases and protocol requirements take their type's. Not exported: internal, fileprivate, private, package (visible inside its package only), @usableFromInline internal. Objective-C: declared in a header a framework or library target installs as Public (Xcode header attribute, or under SwiftPM's publicHeadersPath, default include/); declarations only in .m files or in project / private headers are not. Objective-C members are nodes only with an index; without one, only types are listed.*<br>e.g. `public final class Client`, `open func request(_:) in a public class`, `public extension String { func trimmed() }`, `case success in a public enum`, `@_spi(Internal) public func reset() (spi=Internal)`, `- (void)setImageWithURL:(NSURL *)url; in a Public header` | — | module → type/function/property/enum-case | none —  | `swift.syntax.decls`, `objc.text.decls`, `objc.index.references` | emitted (icecubes 2274, kickstarter 23658) |
| `lang.imports` | `IMPORTS` | structural | imports | File A imports module B. | `lang.depends-on` | file → module/external | none —  | `swift.syntax.decls`, `objc.text.decls` | emitted (countries 147, icecubes 1557, kickstarter 6736) |

### L2 — Framework (iOS SDK and third-party)

| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |
|---|---|---|---|---|---|---|---|---|---|
| `ios.swiftui.body-child` | `swiftui:BODY_CHILD` | ui | body child | SwiftUI view, view modifier, toolbar content or view builder A constructs view, view modifier, toolbar content, style or layout B in its body (or in a @ViewBuilder member it calls): `VStack { HeaderView() }`, `.modifier(CardStyle())`, `.toolbar { EditorToolbar() }`.<br>attrs: conditional = true; via = body \| builder; within = NavigationStack \| NavigationView: the root of a stack owned by a presented view, part of that screen<br>e.g. `var body: some View { VStack { HeaderView() } }` | `app.renders` | type/function/property/file (ios.swiftui.view, ios.swiftui.view-modifier, ios.swiftui.toolbar-content, ios.swiftui.style, ios.swiftui.layout, ios.swiftui.view-builder) → type (ios.swiftui.view, ios.swiftui.view-modifier, ios.swiftui.toolbar-content, ios.swiftui.style, ios.swiftui.layout) | `app.renders` | `ios.swiftui.composition` | emitted (countries 8, icecubes 257, kickstarter 63) |
| `ios.uikit.add-subview` | `uikit:ADD_SUBVIEW` | ui | adds subview | UIKit type A adds an instance of view B to its hierarchy (addSubview, addArrangedSubview, insertSubview) or holds it as a view-typed stored subview.<br>e.g. `view.addSubview(headerView)` | `app.renders` | type (ios.uikit.view, ios.uikit.view-controller) → type (ios.uikit.view) | `app.renders` | `ios.uikit.composition` | emitted (icecubes 1, kickstarter 71) |
| `ios.uikit.add-child` | `uikit:ADD_CHILD` | ui | embeds child controller | View controller A embeds view controller B (addChild, viewControllers of a container).<br>e.g. `addChild(pageVC)` | `app.renders` | type (ios.uikit.view-controller) → type (ios.uikit.view-controller) | `app.renders` | `ios.uikit.composition` | emitted (kickstarter 7) |
| `ios.uikit.registers-cell` | `uikit:REGISTERS_CELL` | ui | registers cell | A registers or dequeues cell / reusable view class B for a table or collection.<br>e.g. `tableView.register(ProjectCell.self, ...)` | `app.renders` | type → type (ios.uikit.view.table-cell, ios.uikit.view.collection-cell) | `app.renders` | `ios.uikit.composition` | emitted (kickstarter 7) |
| `ios.swiftui.hosts-root-view` | `swiftui:HOSTS_ROOT_VIEW` | ui | hosts SwiftUI root view | UI code in A creates a UIHostingController (or subclass) whose rootView is SwiftUI view B (a screen embedding a SwiftUI part); or hosting-controller subclass A is generic over B. Non-UI code building one to show it (a coordinator presenting, a scene delegate setting a window root) is navigation or hosting, not rendering: those edges target B.<br>attrs: bridge = uikit→swiftui<br>e.g. `UIHostingController(rootView: SettingsView())` | `app.renders` | type/function/property/file → type (ios.swiftui.view) | `app.renders` | `ios.uikit.composition` | emitted (icecubes 1, kickstarter 23) |
| `ios.swiftui.wraps-uikit` | `swiftui:WRAPS_UIKIT` | ui | wraps UIKit | Representable A returns UIKit view or controller B from makeUIView / makeUIViewController.<br>attrs: bridge = swiftui→uikit | `app.renders` | type (ios.swiftui.representable) → type/external (ios.uikit.view, ios.uikit.view-controller) | `app.renders` | `ios.uikit.composition` | emitted (icecubes 6, kickstarter 2) |
| `ios.ib.custom-class` | `ib:CUSTOM_CLASS` | structural | IB custom class | Storyboard scene / xib object A is an instance of class B. | — | resource → type/external | none — identity binding between a nib object and its class; the class carries the semantics | `ios.ib.storyboard` | emitted (kickstarter 53) |
| `ios.ib.outlet` | `ib:OUTLET` | ui | outlet type | Type A has an @IBOutlet of type B. | `app.binds` | type → type/external | `app.binds` | `ios.ib.storyboard` | emitted (kickstarter 209) |
| `ios.uikit.target-action` | `uikit:TARGET_ACTION` | ui | target-action | Control or recognizer A (a stored property, or the type itself) sends events to handler B through target-action (addTarget(_:action:for:), a target / action initializer, #selector).<br>e.g. `button.addTarget(self, action: #selector(save), for: .touchUpInside)` | `app.handles-event` | type/property → function | `app.handles-event` | `ios.ui.events` | emitted (icecubes 1, kickstarter 102) |
| `ios.swiftui.button-action` | `swiftui:BUTTON_ACTION` | ui | button action | SwiftUI view A has a Button whose action is method B.<br>e.g. `Button("Save", action: save)` | `app.handles-event` | type/function/property → function | `app.handles-event` | `ios.ui.events` | emitted (countries 1, icecubes 2) |
| `ios.ib.action` | `ib:ACTION` | ui | storyboard action | Control A, wired in a storyboard or xib (the outlet property that holds it, or the control element itself), sends an event to @IBAction method B. When no wiring is found, A is the type that declares the action.<br>e.g. `@IBAction func save(_ sender: UIButton)` | `app.handles-event` | type/property/resource → function | `app.handles-event` | `ios.ui.events` | emitted (kickstarter 40) |
| `ios.swiftui.registers-route` | `swiftui:REGISTERS_ROUTE` | navigation | registers route | View A registers a navigationDestination for route type B, or presents a sheet / cover / popover driven by an item of enum B whose cases pick the view (attrs.presentation).<br>attrs: presentation = sheet \| full-screen \| popover: an item-driven presentation<br>e.g. `.navigationDestination(for: Route.self) { … }`, `.sheet(item: $router.presentedSheet) { switch $0 { case .about: AboutView() } }` | `app.registers-route` | type/function/property → type/external | `app.registers-route` | `ios.swiftui.navigation` | emitted (countries 1, icecubes 1, kickstarter 1) |
| `ios.notification.posts` | `notification:POSTS` | behavior | posts notification | Code in A posts notification B through NotificationCenter.<br>e.g. `NotificationCenter.default.post(name: .didLogin, object: nil)`, `[[NSNotificationCenter defaultCenter] postNotificationName:kIRCCloudEventNotification object:nil]` | `app.emits` | type/function/property/file → resource | `app.emits` | `ios.notifications` | emitted (icecubes 8, kickstarter 23) |
| `ios.notification.observes` | `notification:OBSERVES` | behavior | observes notification | Code in A observes notification B (addObserver, publisher(for:), notifications(named:)).<br>e.g. `NotificationCenter.default.addObserver(self, selector: #selector(update), name: .didLogin, object: nil)` | `app.subscribes` | type/function/property/file → resource | `app.subscribes` | `ios.notifications` | emitted (icecubes 7, kickstarter 49) |
| `ios.kvo.observes` | `kvo:OBSERVES` | behavior | observes key path | Code in A observes changes of property B by key-value observing (observe(\.b) / addObserver(_:forKeyPath:) in Swift, addObserver:forKeyPath:options:context: in Objective-C). B is the property the key path's first component names on the observed object's declared class: a project property, or an SDK property (external, `Class.property`). A receiver or key known only at run time is recorded as swift:DynamicReference instead.<br>attrs: keyPath = the key path as written (a.b.c: B is a)<br>*Who changes B is what writes it (lang.writes) or, for an SDK property, the SDK: the observer and the writers meet at B.*<br>e.g. `monitor.observe(\.status, options: [.new]) { … }`, `[self.player addObserver:self forKeyPath:@"status" options:0 context:nil] (B = x:AVFoundation/AVPlayer.status)` | `app.subscribes` | type/function/property/file → property/external | `app.subscribes` | `ios.notifications` | emitted (kickstarter 1) |
| `ios.swiftui.scene-root` | `swiftui:SCENE_ROOT` | navigation | scene root | App or Scene A shows view B as a WindowGroup / Window / DocumentGroup root; or Widget A shows view B as its configuration's content (`AppIntentConfiguration(…) { entry in AccountWidgetView(entry: entry) }`, slot widget).<br>attrs: slot = scene-root \| widget<br>e.g. `WindowGroup { AppView() }` | `app.hosts` | type (ios.swiftui.app, ios.swiftui.scene, ios.widgetkit.widget) → type (ios.swiftui.view) | `app.hosts` | `ios.swiftui.composition` | emitted (countries 1, icecubes 3) |
| `ios.swiftui.tab` | `swiftui:TAB` | navigation | tab | View A's TabView shows view B as a tab.<br>attrs: slot = tab<br>e.g. `TabView { TimelineTab().tabItem { ... } }` | `app.hosts` | type/function/property/file (ios.swiftui.view) → type (ios.swiftui.view) | `app.hosts` | `ios.swiftui.composition` | defined (not present in the evaluation apps) |
| `ios.swiftui.stack-root` | `swiftui:STACK_ROOT` | navigation | navigation stack root | View A's NavigationStack / NavigationView / NavigationSplitView shows view B as its root or a column.<br>attrs: slot = root \| column<br>e.g. `NavigationStack { CountriesList() }` | `app.hosts` | type/function/property/file (ios.swiftui.view) → type (ios.swiftui.view) | `app.hosts` | `ios.swiftui.composition` | emitted (icecubes 11) |
| `ios.uikit.root` | `uikit:ROOT` | navigation | UIKit root | A sets view controller B as a window root, a navigation controller's root (init(rootViewController:), setViewControllers) or a tab bar controller's tab. B may be the SwiftUI root view of a UIHostingController built for the call (`present(UIHostingController(rootView: SettingsView()))`): the view is what is shown.<br>attrs: slot = root \| tab \| overlay (the root of a window the same code raises above the normal level: a toast, HUD or banner shown over screens, not a screen)<br>e.g. `window.rootViewController = RootTabBarViewController()`, `self.window.rootViewController = [[MainViewController alloc] init]; (Objective-C)`, `toastWindow.rootViewController = host; toastWindow.windowLevel = .alert + 1 (slot overlay)` | `app.hosts` | type/function/property/file → type (ios.uikit.view-controller, ios.swiftui.view) | `app.hosts` | `ios.uikit.navigation` | emitted (kickstarter 40) |
| `ios.swiftui.navigation-link` | `swiftui:NAVIGATION_LINK` | navigation | NavigationLink | View A has a NavigationLink whose destination constructs view B.<br>attrs: presentation = push<br>e.g. `NavigationLink(destination: CountryDetails(...))` | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation`, `ios.model.navigation` | emitted (icecubes 22, kickstarter 1) |
| `ios.swiftui.navigation-destination` | `swiftui:NAVIGATION_DESTINATION` | navigation | navigationDestination | View A registers .navigationDestination whose content constructs view B (for a route type, isPresented or item).<br>attrs: presentation = push; forType = the route type<br>e.g. `.navigationDestination(for: RouterDestination.self) { $0.view }` | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation`, `ios.model.navigation` | emitted (countries 1, icecubes 23, kickstarter 5) |
| `ios.swiftui.route-push` | `swiftui:ROUTE_PUSH` | navigation | pushes route value | Code in A pushes a route value (`router.navigate(to: .detail(x))`, `path.append(.settings)`) whose case the registered navigationDestination(for:) builds as view B.<br>attrs: presentation = push; forType = the route type; case = the route case; registration = the function registering the destination<br>e.g. `routerPath.navigate(to: .accountDetail(id: id))` | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation` | emitted (icecubes 50) |
| `ios.swiftui.sheet` | `swiftui:SHEET` | navigation | sheet | View A presents view B with .sheet.<br>attrs: presentation = sheet | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation`, `ios.model.navigation` | emitted (countries 1, icecubes 75, kickstarter 1) |
| `ios.swiftui.full-screen-cover` | `swiftui:FULL_SCREEN_COVER` | navigation | fullScreenCover | View A presents view B with .fullScreenCover.<br>attrs: presentation = full-screen | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation`, `ios.model.navigation` | emitted (icecubes 2) |
| `ios.swiftui.popover` | `swiftui:POPOVER` | navigation | popover | View A presents view B with .popover (or .inspector).<br>attrs: presentation = popover | `app.navigates-to` | type/function/property/file → type (ios.swiftui.view) | `app.navigates-to` | `ios.swiftui.navigation`, `ios.model.navigation` | emitted (icecubes 1) |
| `ios.uikit.push` | `uikit:PUSH` | navigation | push | Code in A pushes view controller B (pushViewController, show(_:sender:)). B may be an Apple system screen (external). B may be the SwiftUI root view of a UIHostingController built for the call (`present(UIHostingController(rootView: SettingsView()))`): the view is what is shown.<br>attrs: presentation = push | `app.navigates-to` | type/function/property/file → type/external (ios.uikit.view-controller, ios.swiftui.view) | `app.navigates-to` | `ios.uikit.navigation`, `ios.model.navigation` | emitted (kickstarter 47) |
| `ios.uikit.present` | `uikit:PRESENT` | navigation | present | Code in A presents view controller B modally (present(_:animated:)). B may be an Apple system screen (external: mail composer, share sheet, Safari, Apple Pay). B may be the SwiftUI root view of a UIHostingController built for the call (`present(UIHostingController(rootView: SettingsView()))`): the view is what is shown.<br>attrs: presentation = modal | `app.navigates-to` | type/function/property/file → type/external (ios.uikit.view-controller, ios.swiftui.view) | `app.navigates-to` | `ios.uikit.navigation`, `ios.model.navigation` | emitted (icecubes 1, kickstarter 70) |
| `ios.uikit.show-detail` | `uikit:SHOW_DETAIL` | navigation | show detail | Code in A shows view controller B as split detail (showDetailViewController). B may be the SwiftUI root view of a UIHostingController built for the call (`present(UIHostingController(rootView: SettingsView()))`): the view is what is shown.<br>attrs: presentation = detail | `app.navigates-to` | type/function/property/file → type (ios.uikit.view-controller, ios.swiftui.view) | `app.navigates-to` | `ios.uikit.navigation`, `ios.model.navigation` | defined (not present in the evaluation apps) |
| `ios.uikit.present-dialog` | `uikit:PRESENT_DIALOG` | navigation | present alert | Code in A presents a UIAlertController (or subclass B).<br>e.g. `present(UIAlertController(...), animated: true)` | `app.presents-dialog` | type/function/property/file → type/external | `app.presents-dialog` | `ios.uikit.navigation`, `ios.model.navigation` | emitted (kickstarter 29) |
| `ios.ib.segue` | `ib:SEGUE` | navigation | storyboard segue | Storyboard scene (or its class) A has a segue to scene / class B (kind show, presentation, popover, showDetail, custom, embed excluded).<br>attrs: presentation = segue; kind = storyboard segue kind; identifier = segue identifier; via = performSegue when started from code | `app.navigates-to` | resource/type → resource/type | `app.navigates-to` | `ios.ib.storyboard`, `ios.uikit.navigation` | defined (not present in the evaluation apps) |
| `ios.ib.unwind` | `ib:UNWIND` | navigation | unwind segue | Controller A performs a storyboard unwind segue (from code with performSegue(withIdentifier:), or from a control in its scene) that returns to controller B, which declares the unwind action.<br>attrs: how = unwind; identifier = segue identifier; action = unwind action selector<br>e.g. `performSegue(withIdentifier: "backFromPrint", sender: self)` | `app.navigates-back` | type/function → type | `app.navigates-back` | `ios.navigation.back` | defined (not present in the evaluation apps) |
| `ios.uikit.dismiss` | `uikit:DISMISS` | navigation | dismiss / pop | Code in A dismisses or pops a controller C (dismiss(animated:), popViewController, popToRootViewController): A itself, a controller it holds or was handed (`router.source.navigationController?.popViewController(animated:)`), or one it showed (`picker.dismiss(animated:)` in its delegate callback); B is a controller the graph knows shows C, or A itself when A showed C.<br>attrs: how = dismiss \| pop \| pop-to-root; dismissed = C, when it is not A; via = presenters: B is known to show C \| presented: A showed C and is B<br>e.g. `dismiss(animated: true)`, `navigationController?.popViewController(animated: true)` | `app.navigates-back` | type/function/property/file → type/resource | `app.navigates-back` | `ios.navigation.back` | emitted (kickstarter 39) |
| `ios.swiftui.dismiss` | `swiftui:DISMISS` | navigation | dismiss action | View A calls its dismiss environment action (@Environment(\.dismiss), presentationMode.wrappedValue.dismiss()); B is a view the graph knows shows A.<br>attrs: how = dismiss<br>e.g. `@Environment(\.dismiss) var dismiss; dismiss()` | `app.navigates-back` | type/function/property/file → type | `app.navigates-back` | `ios.navigation.back` | emitted (icecubes 33, kickstarter 4) |
| `ios.uikit.delegate-wired` | `uikit:DELEGATE_WIRED` | behavior | delegate wired | A is assigned as the delegate, data source or similar of an object of type B (`tableView.delegate = self`, `[searchBar setDelegate:self]`), so B calls back A. B may be an Apple type (UITableView) or a project type.<br>attrs: property = delegate \| dataSource \| …Delegate \| …DataSource \| searchResultsUpdater; setter = type whose code wires it, when not A<br>e.g. `tableView.dataSource = self` | `app.receives-callbacks` | type → type/external | `app.receives-callbacks` | `ios.delegate.wiring` | emitted (countries 1, icecubes 4, kickstarter 130) |
| `ios.uikit.declares-delegate` | `uikit:DECLARES_DELEGATE` | architecture | declares delegate | Project type A declares a delegate / data source property whose type is protocol B: A calls back whatever implements B.<br>attrs: property = the property name<br>e.g. `weak var delegate: ComposerDelegate?` | `app.depends-on` | type → type/external | `app.depends-on` | `ios.delegate.wiring` | emitted (kickstarter 79) |
| `ios.uses-entitlement` | `uses-entitlement:` | behavior | uses entitled identifier | Code in A names an identifier the app is entitled to (attribute `identifier`): an app group, keychain access group or iCloud container from entitlement B.<br>attrs: identifier = the identifier as written<br>e.g. `UserDefaults(suiteName: "group.net.example")` | `app.depends-on` | type/function/property/file → resource | `app.depends-on` | `ios.entitlements.usage` | emitted (icecubes 25) |
| `ios.io.network` | `io:NETWORK` | behavior | network I/O | Code in A uses a networking API B (URLSession, Alamofire, Apollo, Moya, NWConnection, web sockets).<br>attrs: facility = network<br>e.g. `URLSession.shared.dataTask(with:)` | `app.performs-io` | type/function/file → external/type | `app.performs-io` | `ios.io.facilities` | emitted (countries 10, icecubes 17, kickstarter 52) |
| `ios.io.database` | `io:DATABASE` | behavior | database I/O | Code in A uses a database API B (Core Data context / fetch requests, SwiftData ModelContext / @Query, GRDB, Realm, SQLite, FMDB).<br>attrs: facility = database; access = read \| write \| read-write<br>e.g. `try context.save()` | `app.performs-io` | type/function/file → external/type | `app.performs-io` | `ios.io.facilities` | emitted (countries 6, icecubes 17) |
| `ios.io.key-value` | `io:KEY_VALUE` | behavior | key-value store I/O | Code in A reads or writes a key-value store B (UserDefaults, @AppStorage, NSUbiquitousKeyValueStore).<br>attrs: facility = key-value; access = read \| write \| read-write<br>e.g. `UserDefaults.standard.set(x, forKey:)` | `app.performs-io` | type/function/file → external/type | `app.performs-io` | `ios.io.facilities` | emitted (icecubes 11, kickstarter 5) |
| `ios.io.keychain` | `io:KEYCHAIN` | behavior | keychain I/O | Code in A reads or writes the keychain B (SecItem* functions, keychain wrapper libraries).<br>attrs: facility = keychain; access = read \| write \| read-write<br>e.g. `SecItemCopyMatching(query, &result)` | `app.performs-io` | type/function/file → external/type | `app.performs-io` | `ios.io.facilities` | emitted (icecubes 3, kickstarter 4) |
| `ios.io.file` | `io:FILE` | behavior | file I/O | Code in A uses the file system through B (FileManager, FileHandle).<br>attrs: facility = file; access = read \| write \| read-write<br>e.g. `FileManager.default.createFile(atPath:contents:)` | `app.performs-io` | type/function/file → external/type | `app.performs-io` | `ios.io.facilities` | emitted (icecubes 3, kickstarter 1) |
| `ios.ib.embed` | `ib:EMBED` | navigation | storyboard embed | Storyboard scene A embeds scene B (embed segue, relationship segue rootViewController / viewControllers). | `app.hosts` | resource/type → resource/type | `app.hosts` | `ios.ib.storyboard` | emitted (kickstarter 8) |
| `ios.swiftui.owns-state-object` | `swiftui:OWNS_STATE_OBJECT` | architecture | owns @StateObject | View A owns ObservableObject B through @StateObject. | `app.owns-state` | type (ios.swiftui.view) → type (ios.combine.observable-object) | `app.owns-state` | `ios.swiftui.state` | emitted (kickstarter 8) |
| `ios.swiftui.state-observable` | `swiftui:STATE_OBSERVABLE` | architecture | owns @State object | View A owns @Observable object B through @State.<br>e.g. `@State private var viewModel = TimelineViewModel()` | `app.owns-state` | type (ios.swiftui.view) → type (ios.observation.observable) | `app.owns-state` | `ios.swiftui.state` | emitted (icecubes 30, kickstarter 1) |
| `ios.swiftui.observes-object` | `swiftui:OBSERVES_OBJECT` | architecture | observes @ObservedObject | View A observes state object B it does not own: an ObservableObject through @ObservedObject, an @Observable through @Bindable, a shared instance held in @State, or an @Observable held in a plain stored property (Observation tracks its reads; attrs.via = observation).<br>attrs: via = observation: a plain stored @Observable property<br>e.g. `@ObservedObject var model: Model`, `let fetcher: MediaTabFetcher (an @Observable class)` | `app.observes-state` | type (ios.swiftui.view) → type | `app.observes-state` | `ios.swiftui.state` | emitted (icecubes 5, kickstarter 6) |
| `ios.swiftui.reads-environment-object` | `swiftui:READS_ENVIRONMENT_OBJECT` | architecture | reads @EnvironmentObject | View A reads ObservableObject B from the environment. | `app.injects` | type (ios.swiftui.view) → type/external | `app.injects` | `ios.swiftui.state` | defined (not present in the evaluation apps) |
| `ios.swiftui.environment-type` | `swiftui:ENVIRONMENT_TYPE` | architecture | reads @Environment(T.self) | View A reads @Observable object B from the environment by type.<br>e.g. `@Environment(RouterPath.self) private var routerPath` | `app.injects` | type (ios.swiftui.view) → type/external | `app.injects` | `ios.swiftui.state` | emitted (icecubes 362) |
| `ios.swiftui.provides-environment` | `swiftui:PROVIDES_ENVIRONMENT` | architecture | provides environment | Code in A injects an instance of B into the environment (.environment(obj) / .environmentObject(obj)).<br>e.g. `.environment(routerPath)` | `app.provides` | type/function/property/file → type/external | `app.provides` | `ios.swiftui.state` | emitted (icecubes 41) |
| `ios.uikit.holds-view-model` | `uikit:HOLDS_VIEW_MODEL` | architecture | holds view model | View controller or UIView A stores B (a non-UI project type named *ViewModel / *Presenter / *Store, or held as `viewModel`) in a stored property it creates or receives at init.<br>attrs: through = the protocol the property is declared as, when B is its one implementation in the app<br>e.g. `private let viewModel: ProjectPageViewModelType = ProjectPageViewModel()` | `app.owns-state` | type (ios.uikit.view-controller, ios.uikit.view) → type | `app.owns-state` | `ios.uikit.composition` | emitted (kickstarter 160) |
| `ios.init-injection` | `init-injection:` | architecture | initializer injection | Type A receives B as an initializer parameter and stores it.<br>e.g. `init(interactor: CountriesInteractor)` | `app.injects` | type → type/external | `app.injects` | `ios.di.injection` | emitted (countries 14, icecubes 45, kickstarter 49) |
| `ios.tca.dependency` | `tca:DEPENDENCY` | architecture | @Dependency | Reducer A reads dependency client B through @Dependency. | `app.injects` | type → type/external | `app.injects` | `ios.di.injection` | defined (not present in the evaluation apps) |
| `ios.tca.scope` | `tca:SCOPE` | architecture | TCA scope | Reducer A composes child reducer B (Scope, ifLet, forEach, .reducer). | `app.depends-on` | type (ios.tca.reducer) → type (ios.tca.reducer) | `app.depends-on` | `ios.tca.rules` | defined (not present in the evaluation apps) |
| `ios.tca.store-of` | `tca:STORE_OF` | architecture | TCA store | View A holds a Store / StoreOf of reducer B.<br>e.g. `let store: StoreOf<GameFeature>` | `app.observes-state` | type (ios.swiftui.view) → type (ios.tca.reducer) | `app.observes-state` | `ios.tca.rules` | defined (not present in the evaluation apps) |
| `ios.swiftui.on-open-url` | `swiftui:ON_OPEN_URL` | navigation | onOpenURL | View / scene A handles opened URLs with .onOpenURL (or .onContinueUserActivity). | `app.handles-deeplink` | type/function/property/file → type/external/target | `app.handles-deeplink` | `ios.deeplink.rules` | emitted (icecubes 1) |
| `ios.uikit.open-url-delegate` | `uikit:OPEN_URL_DELEGATE` | navigation | openURL delegate | App / scene delegate A implements application(_:open:options:) / scene(_:openURLContexts:) / continue userActivity. | `app.handles-deeplink` | type/function → type/external/target | `app.handles-deeplink` | `ios.deeplink.rules` | emitted (countries 1, kickstarter 2) |
| `ios.manifest.root` | `manifest:ROOT` | navigation | Info.plist root | Target A's Info.plist names UI type or storyboard scene B as what it starts with: an NSExtensionPrincipalClass that is a view controller or view, or the main storyboard's initial scene. A non-UI principal class (a notification service, a scene delegate) is build.principal-class only.<br>attrs: slot = extension-root \| scene-root | `app.hosts` | target → type/resource | `app.hosts` | `ios.manifest.plist` | emitted (icecubes 3, kickstarter 3) |

### L3 — iOS architecture

| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |
|---|---|---|---|---|---|---|---|---|---|
| `ios.arch.navigates-via-call` | `ios:NAVIGATES_VIA_CALL` | navigation | navigates through a call | UI type, coordinator, view model or app entry A calls a function (of a coordinator, router or helper, up to two call hops away; calls inside the helper's own type do not count as hops) that pushes or presents screen B. The evidence is A's call site.<br>attrs: via = flow; hops = 1 \| 2 | `app.navigates-to` | type (app.ui, app.navigation.coordinator, app.state.holder, app.entry) → type/resource/external (app.screen, app.navigator) | `app.navigates-to` | `ios.arch.flow` | emitted (icecubes 58, kickstarter 31) |
| `ios.arch.calls` | `ios:CALLS` | behavior | role calls role | Code of project type A (methods, initializers, properties, members rolled up) calls or constructs project type B, and both carry a platform role (a framework construct or an iOS architectural role). The platform reading of source-level calls; only where no more specific platform edge links A to B.<br>e.g. `a view model calls a repository` | `app.calls` | type → type | `app.calls` | `ios.arch.dependencies` | emitted (countries 120, icecubes 363, kickstarter 1914) |
| `ios.arch.uses` | `ios:USES` | architecture | role uses role | Code of project type A references project type B (a property type, an annotation, a read or write) without calling it, and both carry a platform role. Only where no call or more specific platform edge links A to B.<br>e.g. `a screen holds a service` | `app.depends-on` | type → type | `app.depends-on` | `ios.arch.dependencies` | emitted (countries 84, icecubes 543, kickstarter 6371) |
| `ios.arch.specializes` | `ios:SPECIALIZES` | type-system | role specializes role | Project type A subclasses or conforms to project type B, and both carry a platform role (a screen built on a base screen, a service implementing a service protocol).<br>e.g. `FeedViewController: BaseListViewController` | `app.extends` | type → type | `app.extends` | `ios.arch.dependencies` | emitted (countries 16, icecubes 6, kickstarter 290) |
| `ios.arch.coordinator-starts` | `ios:COORDINATOR_STARTS` | architecture | coordinator starts | Coordinator A creates and starts child coordinator B. | `app.depends-on` | type (ios.arch.coordinator) → type (ios.arch.coordinator) | `app.depends-on` | `ios.arch.coordinators` | proposed |

### L4 — Unified application semantics

| Relationship | Written | Family | Name | Definition | Refines | Source → target (expected labels) | Unified | Classifiers | Status |
|---|---|---|---|---|---|---|---|---|---|
| `app.depends-on` | `DEPENDS_ON` | architecture | depends on | A needs B to build or run. The most general application-level dependency: every platform and unified dependency refines it, at its own level (target → target, type → type). Core source relationships (lang.*, build.*) do not: they form the source graph's own tree under lang.depends-on, and reach the unified graph only through a platform reading of them (source feeds platform feeds unified). A query for every dependency asks both roots.<br>*DEPENDS_ON exists at several abstraction levels; the endpoints' kinds say which. Query by parent to get all.*<br>axioms: transitive | — | target/module/file/type/function/property/resource → target/module/file/type/function/property/enum-case/resource/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.extends` | `EXTENDS` | type-system | specializes | A is a specialization of B: subclassing or protocol conformance. A type-system dependency.<br>*Extending a type with a Swift extension is NOT specialization: `swift.extends-type` has no unified parent.* | `app.depends-on` | type → type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.calls` | `CALLS` | behavior | calls | Code in A invokes behaviour defined by B. | `app.depends-on` | type/function/property/file → function/type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.renders` | `RENDERS` | ui | renders | A's user interface includes B's user interface (composition, embedding, hosting across UI toolkits).<br>attrs: bridge = uikit→swiftui or swiftui→uikit; via = body \| builder \| subview \| child \| cell \| root-view | `app.depends-on` | type/function/property/file (app.ui) → type/function/file/external/resource (app.ui) | (unified) | `unify.relationships` | emitted via refinements |
| `app.navigates-to` | `NAVIGATES_TO` | navigation | navigates to | Using A can take the user to screen B. The presentation attribute says how (push, modal, sheet, full-screen, popover, segue, replace). A is UI, or code that decides navigation for it: a coordinator or router, a view model that drives a router (`routerPath.navigate(to:)` in a row's view model), an app entry presenting over its scene. B is a screen, or a navigator shown as a whole (`present(navVC)` of a navigation controller holding its own root, a window root replaced by the main tab bar after login).<br>attrs: presentation = push \| modal \| sheet \| full-screen \| popover \| detail \| replace \| segue \| link; via = flow (through calls) \| parameter of F (a function that shows the controller it is handed) \| metatype (a controller class chosen from data) \| route value; presenter = parameter: the code presents on a controller it was handed, on its caller's behalf; recursive = true: the screen shows a new instance of itself (drill-down)<br>*A dialog presented by a screen is not navigation: it is `ios.uikit.present` to a dialog and unifies to app.presents-dialog.* | `app.depends-on` | type/function/property/file/resource (app.ui, app.navigation.coordinator, app.state.holder, app.entry) → type/function/file/resource/external (app.screen, app.navigator) | (unified) | `unify.relationships` | emitted via refinements |
| `app.presents-dialog` | `PRESENTS_DIALOG` | navigation | presents dialog | A shows transient dialog B (alert, confirmation, action sheet) over itself. | `app.depends-on` | type/function/property/file → type/external (app.dialog) | (unified) | `unify.relationships` | emitted via refinements |
| `app.receives-callbacks` | `RECEIVES_CALLBACKS` | behavior | receives callbacks | A is called back by B at run time through a protocol: A was made B's delegate, data source or similar (`b.delegate = a`). Like a subscription, B does not name A concretely.<br>attrs: property = the delegate property (delegate, dataSource, …); setter = the type whose code wires it, when not A itself<br>*A hidden runtime dependency: closures that follow calls miss it because B reaches A through a protocol.* | `app.depends-on` | type → type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.performs-io` | `PERFORMS_IO` | behavior | performs I/O | Code in A uses an I/O facility B: the network, a database, a key-value store, the keychain or the file system.<br>attrs: facility = network \| database \| key-value \| keychain \| file; access = read \| write \| read-write (from the calls made)<br>*Marks the I/O boundaries of a closure: a type with this edge talks to the outside world (or to disk) directly.* | `app.depends-on` | type/function/file → external/type | (unified) | `unify.relationships` | emitted via refinements |
| `app.navigates-back` | `NAVIGATES_BACK` | navigation | navigates back to | Using A can return the user to screen B: A dismisses or pops itself (B is a screen that shows A) or performs an unwind segue to B. B may be a navigator that showed A over itself (a sheet from a tab's toolbar): the user returns to the screen it shows.<br>attrs: how = dismiss \| pop \| pop-to-root \| unwind; via = presenters: B is known to show A; through = the component of B that showed A (a toolbar menu, a row): the user returns to the screen it is part of<br>*Where A goes back to is decided at run time by who showed it; B lists the screens the graph knows show A (conditional when there are several).* | `app.depends-on` | type/function/property/file/resource (app.ui) → type/resource/external (app.screen, app.navigator) | (unified) | `unify.relationships` | emitted via refinements |
| `app.hosts` | `HOSTS` | navigation | hosts | Container or scene A holds screen B as a root, tab or column.<br>attrs: slot = root \| tab \| column \| scene-root | `app.depends-on` | type/function/property/target/file/resource (app.navigator, app.entry) → type/external/resource (app.screen, app.navigator) | (unified) | `unify.relationships` | emitted via refinements |
| `app.owns-state` | `OWNS_STATE` | architecture | owns state | A creates and owns the lifetime of state holder B, or of an observable router (navigation state: `@State var routerPath = RouterPath()`). | `app.depends-on` | type/property (app.ui) → type (app.state.holder, app.navigation.coordinator) | (unified) | `unify.relationships` | emitted via refinements |
| `app.observes-state` | `OBSERVES_STATE` | architecture | observes state | A reads state holder B (or an observable router) and updates when it changes; B's lifetime is owned elsewhere. | `app.depends-on` | type/property (app.ui) → type (app.state.holder, app.navigation.coordinator) | (unified) | `unify.relationships` | emitted via refinements |
| `app.injects` | `CONSUMES` | architecture | receives injected | A receives an instance of B from outside (environment, initializer parameter, DI container) instead of creating it. | `app.depends-on` | type/property → type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.provides` | `PROVIDES` | architecture | provides | A makes an instance of B available to its descendants or dependents (environment provider, DI registration). | `app.depends-on` | type/function/property/file → type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.handles-deeplink` | `HANDLES_DEEPLINK` | navigation | handles deep link | A receives an opened URL / user activity and routes it. | — | type/function/property/file → type/resource/external/target | (unified) | `unify.relationships` | emitted via refinements |
| `app.handles-event` | `HANDLES_EVENT` | ui | handles event | UI element A (a view, a control held in a property) sends its user events to handler B (a target-action selector, a SwiftUI Button action, a storyboard action). | `app.depends-on` | type/property/function/file/resource (app.ui) → function | (unified) | `unify.relationships` | emitted via refinements |
| `app.registers-route` | `REGISTERS_ROUTE` | navigation | registers route | A declares that it can navigate to values of route B (a navigation destination registered for a route type). | `app.depends-on` | type/function/property/file → type/external (app.route) | (unified) | `unify.relationships` | emitted via refinements |
| `app.emits` | `EMITS` | behavior | emits | Code in A publishes event B (a named notification) for whoever listens. | `app.depends-on` | type/function/property/file → resource/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.subscribes` | `SUBSCRIBES` | behavior | subscribes | Code in A listens for event B (a named notification, or changes of a key-value observed property). | `app.depends-on` | type/function/property/file → resource/external/property | (unified) | `unify.relationships` | emitted via refinements |
| `app.binds` | `BINDS` | ui | binds | Code A is bound to UI object B declared elsewhere (an Interface Builder outlet). | `app.depends-on` | type → type/external | (unified) | `unify.relationships` | emitted via refinements |
| `app.persists-to` | `PERSISTS_TO` | architecture | persists to | A reads or writes persistent storage B. | `app.depends-on` | type/function → type/external | (unified) | `unify.relationships` | proposed |
| `x.corresponds-to` | `CORRESPONDS_TO` | cross-platform | corresponds to | Artifact A is the counterpart of artifact B in another workspace or on another platform: both play the same part in the app (the same screen, service, model or module), whatever each platform calls it.<br>attrs: method = human \| model \| rule \| name-match: how the correspondence was established; confidence = the asserter's own confidence that A and B correspond, 0..1 (the edge's confidence is the finding's)<br>*Symmetric in meaning, stored once, from the node of the workspace that asserts it. Not a dependency: neither side needs the other to build or run. B in another workspace is a proxy node (kind external, attrs x.workspace and x.id); merging the two graphs by global id joins the proxy to the real node.*<br>e.g. `ProfileFragment (android) corresponds to ProfileViewController (ios)`, `t:Shop/CartScreen corresponds to xw:shop-ios:t:Shop/CartViewController` | — | project/target/module/directory/file/type/function/property/enum-case/resource/external → project/target/module/directory/file/type/function/property/enum-case/resource/external | (unified) | `human.assert` | defined (not present in the evaluation apps) |
| `x.migrated-from` | `MIGRATED_FROM` | cross-platform | migrated from | A was ported from B: B is the original implementation (in another workspace or on another platform) and A its migrated counterpart.<br>*Directed: A is the newer artifact, B the original. Every migration is a correspondence: a query for x.corresponds-to matches it.*<br>e.g. `ProfileScreen.tsx (react-native) migrated from ProfileViewController (ios)` | `x.corresponds-to` | project/target/module/directory/file/type/function/property/enum-case/resource/external → project/target/module/directory/file/type/function/property/enum-case/resource/external | (unified) | `human.assert` | defined (not present in the evaluation apps) |

## Hierarchies

### Concept IS-A hierarchy

**L0 — Filesystem and build structure**

- `build.external-module`
  - `build.external-module.apple`
  - `build.external-module.package`
- `build.kind.app`
- `build.kind.app-and-sdk`
- `build.kind.sdk`
- `build.kind.tooling`
- `build.module`
- `build.project`
  - `build.project.swift-package`
  - `build.project.xcode`
- `build.target`
  - `build.target.app-extension`
    - `build.target.app-extension.intents`
    - `build.target.app-extension.messages`
    - `build.target.app-extension.notification`
    - `build.target.app-extension.share`
    - `build.target.app-extension.widget`
  - `build.target.application`
    - `build.target.app-clip`
    - `build.target.watch-app`
  - `build.target.bundle`
  - `build.target.framework`
  - `build.target.library`
  - `build.target.package`
    - `build.target.package.executable`
    - `build.target.package.library`
    - `build.target.package.macro`
    - `build.target.package.plugin`
    - `build.target.package.test`
  - `build.target.tool`
  - `build.target.ui-tests`
  - `build.target.unit-tests`
- `fs.asset`
  - `fs.asset.app-icon`
  - `fs.asset.color`
  - `fs.asset.data`
  - `fs.asset.image`
  - `fs.asset.symbol`
- `fs.data-entity`
- `fs.directory`
- `fs.entitlement`
- `fs.file`
  - `fs.config`
    - `fs.config.entitlements`
    - `fs.config.info-plist`
    - `fs.config.privacy-manifest`
    - `fs.config.storekit`
    - `fs.config.test-plan`
    - `fs.config.xcconfig`
  - `fs.manifest`
    - `fs.manifest.cocoapods`
    - `fs.manifest.package-swift`
    - `fs.manifest.pbxproj`
    - `fs.manifest.xcscheme`
  - `fs.resource`
    - `fs.resource.asset-catalog`
    - `fs.resource.coredata-model`
    - `fs.resource.font`
    - `fs.resource.intent-definition`
    - `fs.resource.media`
    - `fs.resource.storyboard`
    - `fs.resource.strings`
    - `fs.resource.xib`
  - `fs.source`
    - `fs.source.c`
    - `fs.source.cpp`
    - `fs.source.metal`
    - `fs.source.objc`
    - `fs.source.objc-header`
    - `fs.source.swift`
- `fs.generated`
- `fs.intent-definition`
- `fs.string-key`
- `fs.test-source`
- `fs.vendored`

**L1 — Language (Swift, Objective-C)**

- `objc.enum-case`
- `objc.function`
- `objc.method`
- `objc.property`
- `objc.type`
  - `objc.category`
  - `objc.class`
  - `objc.enum`
  - `objc.protocol`
  - `objc.struct`
- `swift.async`
- `swift.codable`
  - `swift.codable.decodable`
  - `swift.codable.encodable`
- `swift.creates-task`
  - `swift.creates-detached-task`
- `swift.dynamic-reference`
- `swift.enum-case`
- `swift.error`
- `swift.function`
- `swift.global-actor`
  - `swift.main-actor`
- `swift.global-actor-type`
- `swift.identifiable`
- `swift.macro-expanded`
- `swift.macro-generated`
- `swift.main-entry`
- `swift.method`
  - `swift.initializer`
- `swift.nonisolated`
- `swift.objc-exposed`
- `swift.property`
  - `swift.property.computed`
  - `swift.property.static`
  - `swift.property.stored`
  - `swift.property.wrapped`
- `swift.property-wrapper-type`
- `swift.result-builder`
- `swift.sendable`
  - `swift.sendable.unchecked`
- `swift.type`
  - `swift.actor`
  - `swift.class`
  - `swift.enum`
  - `swift.protocol`
  - `swift.struct`
  - `swift.typealias`
- `swift.unresolved`

**L2 — Framework (iOS SDK and third-party)**

- `ios.activitykit.attributes`
- `ios.appintents.entity`
- `ios.appintents.intent`
- `ios.appintents.shortcuts-provider`
- `ios.combine.observable-object`
- `ios.combine.published`
- `ios.coredata.managed-object`
- `ios.extension.principal`
- `ios.external.delegate`
  - `ios.framework.delegate`
    - `ios.uikit.delegate`
      - `ios.uikit.app-delegate`
      - `ios.uikit.scene-delegate`
  - `ios.thirdparty.delegate`
- `ios.grdb.record`
- `ios.ib.control`
- `ios.ib.nib-view`
- `ios.ib.scene`
  - `ios.ib.initial-scene`
- `ios.observation.observable`
- `ios.observation.tracked`
- `ios.realm.object`
- `ios.sirikit.intent`
- `ios.sirikit.intent-handler`
- `ios.sirikit.intent-response`
- `ios.swift-testing.suite`
- `ios.swiftdata.model`
- `ios.swiftui.app`
- `ios.swiftui.dynamic-property`
  - `ios.swiftdata.query`
  - `ios.swiftui.app-storage`
  - `ios.swiftui.bindable`
  - `ios.swiftui.binding`
  - `ios.swiftui.environment`
  - `ios.swiftui.environment-object`
  - `ios.swiftui.focus-state`
  - `ios.swiftui.namespace`
  - `ios.swiftui.observed-object`
  - `ios.swiftui.scene-storage`
  - `ios.swiftui.state`
  - `ios.swiftui.state-object`
- `ios.swiftui.environment-entry`
- `ios.swiftui.environment-key`
- `ios.swiftui.layout`
- `ios.swiftui.preference-key`
- `ios.swiftui.preview`
- `ios.swiftui.preview-provider`
- `ios.swiftui.scene`
- `ios.swiftui.shape`
- `ios.swiftui.style`
- `ios.swiftui.toolbar-content`
- `ios.swiftui.view`
  - `ios.swiftui.native-view`
  - `ios.swiftui.representable`
    - `ios.swiftui.representable.view`
    - `ios.swiftui.representable.view-controller`
- `ios.swiftui.view-builder`
  - `ios.swiftui.body`
- `ios.swiftui.view-modifier`
- `ios.tca.dependency-client`
- `ios.tca.reducer`
- `ios.texture.node`
- `ios.uikit.app-lifecycle-method`
- `ios.uikit.data-source`
- `ios.uikit.ib-action`
- `ios.uikit.ib-outlet`
- `ios.uikit.lifecycle-method`
- `ios.uikit.view`
  - `ios.uikit.view.collection-cell`
  - `ios.uikit.view.control`
  - `ios.uikit.view.scroll`
  - `ios.uikit.view.table-cell`
- `ios.uikit.view-controller`
  - `ios.swiftui.hosting-controller`
  - `ios.uikit.view-controller.alert`
  - `ios.uikit.view-controller.collection`
  - `ios.uikit.view-controller.navigation`
  - `ios.uikit.view-controller.page`
  - `ios.uikit.view-controller.split`
  - `ios.uikit.view-controller.tab-bar`
  - `ios.uikit.view-controller.table`
- `ios.widgetkit.timeline-entry`
- `ios.widgetkit.timeline-provider`
- `ios.widgetkit.widget`
- `ios.widgetkit.widget-bundle`
- `ios.xctest.case`

**L3 — iOS architecture**

- `ios.arch.container.navigation-stack`
- `ios.arch.container.pager`
- `ios.arch.container.split`
- `ios.arch.container.tabs`
- `ios.arch.coordinator`
- `ios.arch.data.model`
  - `ios.arch.data.model.dto`
  - `ios.arch.data.model.error`
- `ios.arch.di.container`
- `ios.arch.embedded-controller`
- `ios.arch.environment-state`
- `ios.arch.persistence-stack`
- `ios.arch.route`
- `ios.arch.router`
- `ios.arch.screen`
  - `ios.arch.screen.hosted-view`
  - `ios.arch.screen.storyboard-scene`
  - `ios.arch.screen.swiftui-destination`
  - `ios.arch.screen.view-controller`
  - `ios.arch.screen.wrapped-controller`
- `ios.arch.service`
  - `ios.arch.data.repository`
  - `ios.arch.data.source`
    - `ios.arch.data.source.api`
    - `ios.arch.data.source.database`
    - `ios.arch.data.source.file`
    - `ios.arch.data.source.key-value`
  - `ios.arch.service.use-case`
- `ios.arch.tca.feature`
- `ios.arch.test`
  - `ios.arch.test.mock`
- `ios.arch.test-only`
- `ios.arch.unreachable`
- `ios.arch.view-model.observable`
- `ios.arch.view-model.reactive`

**L4 — Unified application semantics**

- `app.data.model`
  - `app.data.model.dto`
  - `app.data.model.entity`
  - `app.data.model.error`
- `app.deeplink-handler`
- `app.di.container`
- `app.entry`
  - `app.entry.app`
  - `app.entry.extension`
  - `app.entry.intent`
  - `app.entry.lifecycle`
- `app.navigation-destination`
  - `app.screen`
- `app.navigation.coordinator`
- `app.root-view`
- `app.route`
- `app.service`
  - `app.data.repository`
  - `app.data.source`
    - `app.data.source.api`
    - `app.data.source.database`
    - `app.data.source.file`
    - `app.data.source.key-value`
  - `app.service.use-case`
- `app.state.holder`
  - `app.state.holder.store`
  - `app.state.holder.view-model`
- `app.test`
  - `app.test.mock`
- `app.test-only`
- `app.ui`
  - `app.component`
  - `app.dialog`
  - `app.navigator`
    - `app.navigator.pager`
    - `app.navigator.split`
    - `app.navigator.stack`
    - `app.navigator.tabs`
  - `app.preview`
  - `app.screen`
  - `app.ui.builder`
- `app.unreachable`
- `domain.feature`

Cross-layer IS-A edges (a child on a higher layer than its parent):


### Relationship refinement hierarchy

A query for a parent type matches every refinement below it.

- `app.depends-on` — depends on
  - `app.binds` — binds
    - `ios.ib.outlet` — outlet type
  - `app.calls` — calls
    - `ios.arch.calls` — role calls role
  - `app.emits` — emits
    - `ios.notification.posts` — posts notification
  - `app.extends` — specializes
    - `ios.arch.specializes` — role specializes role
  - `app.handles-event` — handles event
    - `ios.ib.action` — storyboard action
    - `ios.swiftui.button-action` — button action
    - `ios.uikit.target-action` — target-action
  - `app.hosts` — hosts
    - `ios.ib.embed` — storyboard embed
    - `ios.manifest.root` — Info.plist root
    - `ios.swiftui.scene-root` — scene root
    - `ios.swiftui.stack-root` — navigation stack root
    - `ios.swiftui.tab` — tab
    - `ios.uikit.root` — UIKit root
  - `app.injects` — receives injected
    - `ios.init-injection` — initializer injection
    - `ios.swiftui.environment-type` — reads @Environment(T.self)
    - `ios.swiftui.reads-environment-object` — reads @EnvironmentObject
    - `ios.tca.dependency` — @Dependency
  - `app.navigates-back` — navigates back to
    - `ios.ib.unwind` — unwind segue
    - `ios.swiftui.dismiss` — dismiss action
    - `ios.uikit.dismiss` — dismiss / pop
  - `app.navigates-to` — navigates to
    - `ios.arch.navigates-via-call` — navigates through a call
    - `ios.ib.segue` — storyboard segue
    - `ios.swiftui.full-screen-cover` — fullScreenCover
    - `ios.swiftui.navigation-destination` — navigationDestination
    - `ios.swiftui.navigation-link` — NavigationLink
    - `ios.swiftui.popover` — popover
    - `ios.swiftui.route-push` — pushes route value
    - `ios.swiftui.sheet` — sheet
    - `ios.uikit.present` — present
    - `ios.uikit.push` — push
    - `ios.uikit.show-detail` — show detail
  - `app.observes-state` — observes state
    - `ios.swiftui.observes-object` — observes @ObservedObject
    - `ios.tca.store-of` — TCA store
  - `app.owns-state` — owns state
    - `ios.swiftui.owns-state-object` — owns @StateObject
    - `ios.swiftui.state-observable` — owns @State object
    - `ios.uikit.holds-view-model` — holds view model
  - `app.performs-io` — performs I/O
    - `ios.io.database` — database I/O
    - `ios.io.file` — file I/O
    - `ios.io.key-value` — key-value store I/O
    - `ios.io.keychain` — keychain I/O
    - `ios.io.network` — network I/O
  - `app.persists-to` — persists to
  - `app.presents-dialog` — presents dialog
    - `ios.uikit.present-dialog` — present alert
  - `app.provides` — provides
    - `ios.swiftui.provides-environment` — provides environment
  - `app.receives-callbacks` — receives callbacks
    - `ios.uikit.delegate-wired` — delegate wired
  - `app.registers-route` — registers route
    - `ios.swiftui.registers-route` — registers route
  - `app.renders` — renders
    - `ios.swiftui.body-child` — body child
    - `ios.swiftui.hosts-root-view` — hosts SwiftUI root view
    - `ios.swiftui.wraps-uikit` — wraps UIKit
    - `ios.uikit.add-child` — embeds child controller
    - `ios.uikit.add-subview` — adds subview
    - `ios.uikit.registers-cell` — registers cell
  - `app.subscribes` — subscribes
    - `ios.kvo.observes` — observes key path
    - `ios.notification.observes` — observes notification
  - `ios.arch.coordinator-starts` — coordinator starts
  - `ios.arch.uses` — role uses role
  - `ios.tca.scope` — TCA scope
  - `ios.uikit.declares-delegate` — declares delegate
  - `ios.uses-entitlement` — uses entitled identifier
- `app.handles-deeplink` — handles deep link
  - `ios.swiftui.on-open-url` — onOpenURL
  - `ios.uikit.open-url-delegate` — openURL delegate
- `build.bundles` — bundles resource
- `build.compiles` — compiles
- `build.configured-by` — configured by
- `build.declares-target` — declares target
- `build.declares-url-scheme` — declares URL scheme
- `build.depends-on` — target depends on
  - `build.embeds` — embeds
- `build.generates` — generates
- `build.principal-class` — principal class
- `build.produces` — produces module
- `fs.contains` — contains
- `fs.declares-resource` — declares resource
- `fs.represented-by` — represented by class
- `ios.ib.custom-class` — IB custom class
- `lang.declares` — declares
- `lang.depends-on` — code depends on
  - `lang.calls` — calls function
  - `lang.implements-requirement` — implements requirement
  - `lang.imports` — imports
  - `lang.instantiates` — instantiates
  - `lang.loads-resource` — loads resource
  - `lang.overrides` — overrides
  - `lang.reads` — reads property
  - `lang.references` — references type
    - `lang.has-type` — has type
  - `lang.references-by-name` — references by name
  - `lang.specializes` — specializes (type system)
    - `lang.conforms` — conforms to
    - `lang.inherits` — inherits from
  - `lang.writes` — writes property
  - `objc.swizzles` — swizzles
  - `swift.awaits` — awaits
- `lang.exports` — exports
- `lang.has-member` — has member
- `swift.expands-to` — expands to
- `swift.extends-type` — extends (Swift extension)
- `x.corresponds-to` — corresponds to
  - `x.migrated-from` — migrated from

## Unification

Unification follows the knowledge-graph design: **annotate first** (approach A). Platform findings stay on their nodes as the authoritative record; unified findings are added to the same nodes, each with `derivedFrom` (the platform finding keys), `sourceSemantics` (the platform concept) and `platform`. A wrong mapping can be traced back and undone without re-extracting anything. Canonical concept nodes (approach B, kind `concept`) are reserved for concepts that genuinely span several artifacts.

- **Nodes** are unified by a classifier (`unify.labels`), because the mapping needs conditions: a SwiftUI `View` is not a screen unless navigation, presentation or a scene makes it one. Each rule below states its condition, what survives only as provenance, and what the unified label loses.
- **Relationships** are unified by subsumption: `ios.uikit.push` IS-A `app.navigates-to`, so no second edge is written. A query for the unified type matches the platform edge, which carries normalised attributes (`presentation=push`) and keeps its own type.
- **Multi-hop unified relationships** are derived edges with provenance. Example: a view controller calls a coordinator method that pushes a screen. The classifier `ios.arch.flow` writes `app.navigates-to` with `via=flow` and `derivedFrom` the push.
- **No equivalent.** A platform relationship that has no compatible unified meaning keeps `noUnifiedEquivalent` with the reason. A unified concept is never introduced because names are similar.
- **Confidence.** A unified claim's confidence is min(rule ceiling, best platform finding). A derived claim never exceeds its inputs, and classifiers read trusted findings only, so uncertainty propagates instead of being laundered.
- **Contradictions.** Unified labels carry `excludes` (screen vs navigator vs dialog; component vs navigator vs dialog). Reconciliation resolves them by a clear margin or keeps both as `disputed`.
- **New platforms and layers** add their own L2/L3 concepts and map them to the same `app.*` concepts with their own rules. Nothing in the unified layer is iOS-specific.

### Node unification rules

| Rule | Unified concept | From (any of) | Condition | Preserved as provenance | Lossy | Ceiling |
|---|---|---|---|---|---|---|
| `u.screen.swiftui` | `app.screen` | `ios.arch.screen.swiftui-destination` | the view is not a navigator and is not only a thin wrapper whose screen was passed to its single child | route kind (link, destination, sheet, cover, popover, tab, stack root, scene root); the presenting artifact | — | 0.95 |
| `u.screen.uikit` | `app.screen` | `ios.arch.screen.view-controller` | the controller is not a container (navigation / tab / split / page) and not an alert | presentation (push, modal, segue, root); storyboard scene id | — | 0.95 |
| `u.screen.storyboard` | `app.screen` | `ios.arch.screen.storyboard-scene` | always (the scene of a container or alert class is never labelled) | scene element and class; storyboard identifier | — | 0.95 |
| `u.screen.hosted` | `app.screen` | `ios.arch.screen.hosted-view` | the hosting controller is shown | hosting controller; bridge uikit→swiftui | — | 0.9 |
| `u.screen.wrapped` | `app.screen` | `ios.arch.screen.wrapped-controller` | the representable is a screen | representable; bridge swiftui→uikit | — | 0.85 |
| `u.component` | `app.component` | `ios.swiftui.view`, `ios.uikit.view`, `ios.arch.embedded-controller`, `ios.swiftui.representable`, `ios.texture.node`, `ios.uikit.view-controller` | no navigator or dialog finding on the artifact; a screen only when another UI type composes it into its content (not from previews or tests, and not from a parent that also navigates to or hosts it); a plain view controller only when it is embedded or held by another UI type | toolkit (SwiftUI, UIKit, Texture); embedding route | the unified label does not say which toolkit; read the L2 label | 0.9 |
| `u.component.composed` | `app.component` | `ios.swiftui.view-modifier`, `ios.swiftui.toolbar-content`, `ios.swiftui.style`, `ios.swiftui.layout` | not test or preview code | modifier, toolbar content, style or layout | a modifier wraps the content it is applied to; the unified label does not say so | 0.9 |
| `u.component.ib-control` | `app.component` | `ios.ib.control` | always | element (button, bar button item, …) and title | the control's scene is in the storyboard, not in this label | 0.95 |
| `u.ui.builder.data-source` | `app.ui.builder` | `ios.uikit.data-source` | the type is not UI itself (a controller or view being its own data source is that UI) and not test code | the data source protocol | — | 0.9 |
| `u.ui.builder` | `app.ui.builder` | `ios.swiftui.view-builder` | the member's owner is not a UI type (its UI belongs to that type), and it is not test or preview code | @ViewBuilder vs `some View`; owner (route enum, tab enum, View extension) | — | 0.9 |
| `u.nav.stack` | `app.navigator.stack` | `ios.arch.container.navigation-stack` | always | UIKit subclass vs SwiftUI NavigationStack body | — | 0.95 |
| `u.nav.tabs` | `app.navigator.tabs` | `ios.arch.container.tabs` | always | UIKit subclass vs SwiftUI TabView body | — | 0.95 |
| `u.nav.split` | `app.navigator.split` | `ios.arch.container.split` | always | — | — | 0.95 |
| `u.nav.pager` | `app.navigator.pager` | `ios.arch.container.pager` | always | — | — | 0.95 |
| `u.dialog` | `app.dialog` | `ios.uikit.view-controller.alert` | always | alert vs action sheet style is runtime, not static | — | 0.95 |
| `u.preview` | `app.preview` | `ios.swiftui.preview-provider`, `ios.swiftui.preview` | always | — | — | 0.99 |
| `u.coordinator` | `app.navigation.coordinator` | `ios.arch.coordinator`, `ios.arch.router` | the type is not UI | UIKit coordinator (imperative push/present) vs SwiftUI router (navigation state) | imperative vs state-driven navigation is only in the L3 label | 0.9 |
| `u.route` | `app.route` | `ios.arch.route` | always | the navigationDestination that consumes it | — | 0.9 |
| `u.vm.observable` | `app.state.holder.view-model` | `ios.arch.view-model.observable` | owned or observed by one UI type (or a small family of related views) | ObservableObject vs @Observable; owning wrapper | — | 0.9 |
| `u.vm.reactive` | `app.state.holder.view-model` | `ios.arch.view-model.reactive` | always | inputs/outputs protocol | — | 0.9 |
| `u.store.env` | `app.state.holder.store` | `ios.arch.environment-state` | not a router (routers unify to coordinator) | environment key / type | — | 0.85 |
| `u.store.tca` | `app.state.holder` | `ios.arch.tca.feature` | always | reducer, state, action, effects | a TCA reducer is both per-feature logic and composable state; neither view model nor store alone fits, so it unifies to the parent | 0.9 |
| `u.db` | `app.data.source.database` | `ios.arch.persistence-stack` | always | Core Data / SwiftData / GRDB / Realm | — | 0.9 |
| `u.entity` | `app.data.model.entity` | `ios.swiftdata.model`, `ios.coredata.managed-object`, `ios.grdb.record`, `ios.realm.object` | not test code | persistence framework | — | 0.95 |
| `u.entry.app` | `app.entry.app` | `ios.swiftui.app`, `ios.uikit.app-delegate` | a SwiftUI App, or an app delegate that is the @main / @UIApplicationMain entry (an extension's @main bundle or a command-line @main is not the app entry) | SwiftUI App vs UIKit app delegate lifecycle | — | 0.99 |
| `u.entry.lifecycle` | `app.entry.lifecycle` | `ios.uikit.app-delegate`, `ios.uikit.scene-delegate` | not test code | app vs scene | — | 0.99 |
| `u.entry.extension` | `app.entry.extension` | `ios.extension.principal`, `ios.widgetkit.widget-bundle`, `ios.widgetkit.widget` | always | extension point | — | 0.95 |
| `u.entry.intent` | `app.entry.intent` | `ios.appintents.intent` | not test code | — | — | 0.95 |
| `u.test` | `app.test` | `ios.xctest.case`, `ios.swift-testing.suite` | always | XCTest vs Swift Testing | — | 0.99 |
| `u.twin.ios.service` | `app.service` | `ios.arch.service` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.service.use-case` | `app.service.use-case` | `ios.arch.service.use-case` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.repository` | `app.data.repository` | `ios.arch.data.repository` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.source` | `app.data.source` | `ios.arch.data.source` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.source.api` | `app.data.source.api` | `ios.arch.data.source.api` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.source.database` | `app.data.source.database` | `ios.arch.data.source.database` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.source.key-value` | `app.data.source.key-value` | `ios.arch.data.source.key-value` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.source.file` | `app.data.source.file` | `ios.arch.data.source.file` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.model` | `app.data.model` | `ios.arch.data.model` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.model.dto` | `app.data.model.dto` | `ios.arch.data.model.dto` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.di.container` | `app.di.container` | `ios.arch.di.container` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.test` | `app.test` | `ios.arch.test` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.test.mock` | `app.test.mock` | `ios.arch.test.mock` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.data.model.error` | `app.data.model.error` | `ios.arch.data.model.error` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.test-only` | `app.test-only` | `ios.arch.test-only` | always | the ios evidence on the L3 twin | — | 1 |
| `u.twin.ios.unreachable` | `app.unreachable` | `ios.arch.unreachable` | always | the ios evidence on the L3 twin | — | 1 |

### Relationship mappings (subsumption + normalised attributes)

| Platform relationship | Unified | Normalised attributes | Compatibility |
|---|---|---|---|
| `ios.swiftui.body-child` | `app.renders` | via=body | Exact: the child view is part of the parent's rendered tree (possibly conditionally). |
| `ios.uikit.add-subview` | `app.renders` | via=subview | Exact: the subview is part of the parent's view hierarchy. |
| `ios.uikit.add-child` | `app.renders` | via=child | An embedded child controller's view is shown inside the parent: composition. Containment of lifecycle is lost in the unified view. |
| `ios.uikit.registers-cell` | `app.renders` | via=cell | Cells are rendered as list items; the number of instances is runtime. |
| `ios.swiftui.hosts-root-view` | `app.renders` | via=root-view, bridge=uikit→swiftui | A hosting controller renders its root view; the toolkit bridge is kept as an attribute. |
| `ios.swiftui.wraps-uikit` | `app.renders` | via=representable, bridge=swiftui→uikit | A representable renders the UIKit object it returns. |
| `ios.swiftui.navigation-link` | `app.navigates-to` | presentation=push | Exact: a link pushes its destination. |
| `ios.swiftui.navigation-destination` | `app.navigates-to` | presentation=push | Destination registered on a stack; the push happens when a matching value is appended. Scoped to the enclosing stack (kept as source). |
| `ios.swiftui.route-push` | `app.navigates-to` | presentation=push | Exact: the pushed route value's registered destination is shown. |
| `ios.swiftui.sheet` | `app.navigates-to` | presentation=sheet | Modal presentation in a new context; a sheet usually starts its own stack. |
| `ios.swiftui.full-screen-cover` | `app.navigates-to` | presentation=full-screen | Modal presentation covering the screen. |
| `ios.swiftui.popover` | `app.navigates-to` | presentation=popover | Popover; a sheet on compact width. |
| `ios.uikit.push` | `app.navigates-to` | presentation=push | Exact. |
| `ios.uikit.present` | `app.navigates-to` | presentation=modal | Modal presentation. Alerts are excluded (ios.uikit.present-dialog). |
| `ios.uikit.show-detail` | `app.navigates-to` | presentation=detail | Split-view detail replacement. |
| `ios.ib.segue` | `app.navigates-to` | presentation=segue | Declared navigation; the segue kind is kept. Embed and relationship segues are hosting, not navigation. |
| `ios.uikit.present-dialog` | `app.presents-dialog` | — | Alerts are transient windows, not screens. |
| `ios.swiftui.scene-root` | `app.hosts` | slot=scene-root | A scene shows its root view. |
| `ios.swiftui.tab` | `app.hosts` | slot=tab | Tabs are siblings hosted by a container, not pushes. |
| `ios.swiftui.stack-root` | `app.hosts` | slot=root | A stack shows its root. |
| `ios.uikit.root` | `app.hosts` | slot=root | Root assignment replaces the window / stack content. |
| `ios.ib.embed` | `app.hosts` | — | Embed / relationship segues define containment. |
| `ios.swiftui.owns-state-object` | `app.owns-state` | — | Exact: lifetime tied to the view. |
| `ios.swiftui.state-observable` | `app.owns-state` | — | Exact (iOS 17 Observation). |
| `ios.uikit.holds-view-model` | `app.owns-state` | — | The controller's stored property holds the object for its lifetime. |
| `ios.swiftui.observes-object` | `app.observes-state` | — | Observed, owned elsewhere. |
| `ios.tca.store-of` | `app.observes-state` | — | The view observes the store's state. |
| `ios.swiftui.reads-environment-object` | `app.injects` | — | Received from the nearest ancestor that provides it: position-dependent. |
| `ios.swiftui.environment-type` | `app.injects` | — | As environment-object, for @Observable types. |
| `ios.init-injection` | `app.injects` | — | Constructor injection. |
| `ios.tca.dependency` | `app.injects` | — | Dependency-key injection. |
| `ios.swiftui.provides-environment` | `app.provides` | — | Provider side of environment injection. |
| `ios.swiftui.on-open-url` | `app.handles-deeplink` | — | In-app URL handling; the OS registration is build.declares-url-scheme. |
| `ios.uikit.open-url-delegate` | `app.handles-deeplink` | — | Delegate-based URL handling. |

### Platform relationships with no unified equivalent

| Relationship | Why not |
|---|---|
| `fs.contains` | physical containment carries no application meaning |
| `build.declares-target` | build structure |
| `build.compiles` | membership, not dependency (a file does not depend on its target) |
| `build.bundles` | membership |
| `build.produces` | identity of a build product |
| `build.configured-by` | configuration binding |
| `build.declares-url-scheme` | OS registration; the in-app half is app.handles-deeplink |
| `build.generates` | build-time code generation |
| `lang.declares` | physical location of a declaration |
| `lang.has-member` | structural containment |
| `swift.extends-type` | adding members to a type is not specialization; the conformances it adds are separate lang.conforms edges |
| `swift.expands-to` | compile-time code generation: the generated code has no application meaning of its own; its conformances and references are ordinary edges |
| `ios.ib.custom-class` | identity binding between a nib object and its class; the class carries the semantics |

### The same relationship at several levels of abstraction

| Unified type | Refinements (level) |
|---|---|
| `app.depends-on` | `ios.swiftui.body-child` (L2), `ios.uikit.add-subview` (L2), `ios.uikit.add-child` (L2), `ios.uikit.registers-cell` (L2), `ios.swiftui.hosts-root-view` (L2), `ios.swiftui.wraps-uikit` (L2), `ios.ib.outlet` (L2), `ios.uikit.target-action` (L2), `ios.swiftui.button-action` (L2), `ios.ib.action` (L2), `ios.swiftui.registers-route` (L2), `ios.notification.posts` (L2), `ios.notification.observes` (L2), `ios.kvo.observes` (L2), `ios.swiftui.scene-root` (L2), `ios.swiftui.tab` (L2), `ios.swiftui.stack-root` (L2), `ios.uikit.root` (L2), `ios.swiftui.navigation-link` (L2), `ios.swiftui.navigation-destination` (L2), `ios.swiftui.route-push` (L2), `ios.swiftui.sheet` (L2), `ios.swiftui.full-screen-cover` (L2), `ios.swiftui.popover` (L2), `ios.uikit.push` (L2), `ios.uikit.present` (L2), `ios.uikit.show-detail` (L2), `ios.uikit.present-dialog` (L2), `ios.ib.segue` (L2), `ios.ib.unwind` (L2), `ios.uikit.dismiss` (L2), `ios.swiftui.dismiss` (L2), `ios.uikit.delegate-wired` (L2), `ios.uikit.declares-delegate` (L2), `ios.uses-entitlement` (L2), `ios.io.network` (L2), `ios.io.database` (L2), `ios.io.key-value` (L2), `ios.io.keychain` (L2), `ios.io.file` (L2), `ios.ib.embed` (L2), `ios.swiftui.owns-state-object` (L2), `ios.swiftui.state-observable` (L2), `ios.swiftui.observes-object` (L2), `ios.swiftui.reads-environment-object` (L2), `ios.swiftui.environment-type` (L2), `ios.swiftui.provides-environment` (L2), `ios.uikit.holds-view-model` (L2), `ios.init-injection` (L2), `ios.tca.dependency` (L2), `ios.tca.scope` (L2), `ios.tca.store-of` (L2), `ios.manifest.root` (L2), `ios.arch.navigates-via-call` (L3), `ios.arch.calls` (L3), `ios.arch.uses` (L3), `ios.arch.specializes` (L3), `ios.arch.coordinator-starts` (L3) |
| `app.extends` | `ios.arch.specializes` (L3) |
| `app.calls` | `ios.arch.calls` (L3) |
| `app.renders` | `ios.swiftui.body-child` (L2), `ios.uikit.add-subview` (L2), `ios.uikit.add-child` (L2), `ios.uikit.registers-cell` (L2), `ios.swiftui.hosts-root-view` (L2), `ios.swiftui.wraps-uikit` (L2) |
| `app.navigates-to` | `ios.swiftui.navigation-link` (L2), `ios.swiftui.navigation-destination` (L2), `ios.swiftui.route-push` (L2), `ios.swiftui.sheet` (L2), `ios.swiftui.full-screen-cover` (L2), `ios.swiftui.popover` (L2), `ios.uikit.push` (L2), `ios.uikit.present` (L2), `ios.uikit.show-detail` (L2), `ios.ib.segue` (L2), `ios.arch.navigates-via-call` (L3) |
| `app.presents-dialog` | `ios.uikit.present-dialog` (L2) |
| `app.receives-callbacks` | `ios.uikit.delegate-wired` (L2) |
| `app.performs-io` | `ios.io.network` (L2), `ios.io.database` (L2), `ios.io.key-value` (L2), `ios.io.keychain` (L2), `ios.io.file` (L2) |
| `app.navigates-back` | `ios.ib.unwind` (L2), `ios.uikit.dismiss` (L2), `ios.swiftui.dismiss` (L2) |
| `app.hosts` | `ios.swiftui.scene-root` (L2), `ios.swiftui.tab` (L2), `ios.swiftui.stack-root` (L2), `ios.uikit.root` (L2), `ios.ib.embed` (L2), `ios.manifest.root` (L2) |
| `app.owns-state` | `ios.swiftui.owns-state-object` (L2), `ios.swiftui.state-observable` (L2), `ios.uikit.holds-view-model` (L2) |
| `app.observes-state` | `ios.swiftui.observes-object` (L2), `ios.tca.store-of` (L2) |
| `app.injects` | `ios.swiftui.reads-environment-object` (L2), `ios.swiftui.environment-type` (L2), `ios.init-injection` (L2), `ios.tca.dependency` (L2) |
| `app.provides` | `ios.swiftui.provides-environment` (L2) |
| `app.handles-deeplink` | `ios.swiftui.on-open-url` (L2), `ios.uikit.open-url-delegate` (L2) |
| `app.handles-event` | `ios.uikit.target-action` (L2), `ios.swiftui.button-action` (L2), `ios.ib.action` (L2) |
| `app.registers-route` | `ios.swiftui.registers-route` (L2) |
| `app.emits` | `ios.notification.posts` (L2) |
| `app.subscribes` | `ios.notification.observes` (L2), `ios.kvo.observes` (L2) |
| `app.binds` | `ios.ib.outlet` (L2) |
