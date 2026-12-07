// L0: filesystem and build structure. Everything here is decidable from paths, file contents of manifests and
// project files, without reading Swift. Deterministic, exact where a manifest says it.
import type { Concept } from "../types.js";

const fs = (id: string, name: string, definition: string, exts: string, extra: Partial<Concept> = {}): Concept => ({
  id, layer: "L0.filesystem", scope: "ios", name, definition, appliesTo: ["file"], parents: ["fs.file"],
  detection: [{ method: "filesystem", reliability: "exact", how: `file extension ${exts}` }],
  classifiers: ["ios.fs.files"], examples: [], ...extra,
});

const target = (id: string, name: string, productType: string, parent = "build.target", extra: Partial<Concept> = {}): Concept => ({
  id, layer: "L0.filesystem", scope: "ios", name,
  definition: `A target whose product type is ${productType}.`,
  appliesTo: ["target"], parents: [parent],
  detection: [{ method: "manifest", reliability: "exact", how: `PBXNativeTarget.productType = com.apple.product-type.${productType}` }],
  classifiers: ["ios.manifest.xcodeproj"], examples: [], ...extra,
});

export const L0_CONCEPTS: Concept[] = [
  // ---- files and folders -----------------------------------------------------------------------------
  {
    id: "fs.directory", layer: "L0.filesystem", scope: "core", name: "Directory", definition: "A folder in the workspace.",
    appliesTo: ["directory"], parents: [], detection: [{ method: "filesystem", reliability: "exact", how: "directory entry" }],
    classifiers: ["ios.fs.files"], examples: ["Packages/Env/Sources/Env/"],
  },
  {
    id: "fs.file", layer: "L0.filesystem", scope: "core", name: "File", definition: "A file in the workspace that the analysis read or recorded.",
    appliesTo: ["file"], parents: [], detection: [{ method: "filesystem", reliability: "exact", how: "file entry" }],
    classifiers: ["ios.fs.files"], examples: [],
  },
  fs("fs.source", "Source file", "A file of program source compiled into some product.", ".swift .m .mm .h", { parents: ["fs.file"] }),
  fs("fs.source.swift", "Swift source", "A Swift source file.", ".swift", { parents: ["fs.source"], examples: ["IceCubesApp/App/Main/AppView.swift"] }),
  fs("fs.source.objc", "Objective-C implementation", "An Objective-C or Objective-C++ implementation file.", ".m .mm", { parents: ["fs.source"] }),
  fs("fs.source.objc-header", "C-family header", "A C / C++ / Objective-C header.", ".h .hh .hpp .hxx", { parents: ["fs.source"] }),
  fs("fs.source.c", "C source", "A C implementation file.", ".c", { parents: ["fs.source"] }),
  fs("fs.source.cpp", "C++ source", "A C++ implementation file.", ".cc .cpp .cxx", { parents: ["fs.source"] }),
  fs("fs.source.metal", "Metal shader", "A Metal shading-language source.", ".metal", { parents: ["fs.source"] }),
  fs("fs.resource", "Resource file", "A non-source file bundled into a product.", "(various)", { parents: ["fs.file"] }),
  fs("fs.resource.storyboard", "Storyboard", "An Interface Builder storyboard.", ".storyboard", { parents: ["fs.resource"], examples: ["Kickstarter-iOS/Features/.../Main.storyboard"] }),
  fs("fs.resource.xib", "XIB", "An Interface Builder nib source.", ".xib", { parents: ["fs.resource"] }),
  fs("fs.resource.asset-catalog", "Asset catalog", "An .xcassets catalog of images, colours, data and app icons.", ".xcassets (bundle)", { parents: ["fs.resource"] }),
  fs("fs.resource.strings", "Localized strings", "A localization table (.strings, .stringsdict) or string catalog (.xcstrings).", ".strings .stringsdict .xcstrings", { parents: ["fs.resource"] }),
  fs("fs.resource.coredata-model", "Core Data model", "A Core Data managed object model bundle.", ".xcdatamodeld (bundle)", { parents: ["fs.resource"] }),
  // ---- what resource files declare (resource nodes) ----
  fs("fs.asset", "Asset", "An entry of an asset catalog: an image, colour, app icon, symbol or data set.", ".imageset .colorset .appiconset .symbolset .dataset inside .xcassets", { appliesTo: ["resource"], parents: [], classifiers: ["ios.resources.contents"] }),
  fs("fs.asset.image", "Image set", "An image set in an asset catalog.", ".imageset", { appliesTo: ["resource"], parents: ["fs.asset"], classifiers: ["ios.resources.contents"] }),
  fs("fs.asset.color", "Color set", "A named colour in an asset catalog.", ".colorset", { appliesTo: ["resource"], parents: ["fs.asset"], classifiers: ["ios.resources.contents"] }),
  fs("fs.asset.app-icon", "App icon set", "An app icon set in an asset catalog.", ".appiconset / .iconset", { appliesTo: ["resource"], parents: ["fs.asset"], classifiers: ["ios.resources.contents"] }),
  fs("fs.asset.symbol", "Symbol set", "A custom SF Symbol in an asset catalog.", ".symbolset", { appliesTo: ["resource"], parents: ["fs.asset"], classifiers: ["ios.resources.contents"] }),
  fs("fs.asset.data", "Data set", "A data asset in an asset catalog.", ".dataset", { appliesTo: ["resource"], parents: ["fs.asset"], classifiers: ["ios.resources.contents"] }),
  fs("fs.string-key", "Localized string key", "A key of a localization table, one node per table across languages (attribute `languages`).", "keys of .strings / .stringsdict / .xcstrings", { appliesTo: ["resource"], parents: [], classifiers: ["ios.resources.contents"] }),
  fs("fs.data-entity", "Data model entity", "An entity declared in a Core Data model.", "<entity> in .xcdatamodel/contents", { appliesTo: ["resource"], parents: [], classifiers: ["ios.resources.contents"] }),
  fs("fs.resource.font", "Font", "A bundled font.", ".ttf .otf", { parents: ["fs.resource"] }),
  fs("fs.resource.media", "Media", "A bundled image, sound, video or JSON fixture outside an asset catalog.", ".png .jpg .pdf .json .mp3 .mp4 .lottie", { parents: ["fs.resource"] }),
  fs("fs.config", "Build configuration file", "A file that configures how a product is built or what it is entitled to.", "(various)", { parents: ["fs.file"] }),
  fs("fs.config.info-plist", "Info.plist", "A bundle Info.plist (the product's declared identity, entry points and capabilities).", "Info.plist or a plist referenced by INFOPLIST_FILE", { parents: ["fs.config"] }),
  fs("fs.config.entitlements", "Entitlements", "A code-signing entitlements plist.", ".entitlements", { parents: ["fs.config"] }),
  fs("fs.config.xcconfig", "Build settings file", "An .xcconfig build-settings file.", ".xcconfig", { parents: ["fs.config"] }),
  fs("fs.config.privacy-manifest", "Privacy manifest", "A PrivacyInfo.xcprivacy privacy manifest.", ".xcprivacy", { parents: ["fs.config"] }),
  fs("fs.config.storekit", "StoreKit configuration", "A StoreKit testing configuration.", ".storekit", { parents: ["fs.config"] }),
  fs("fs.resource.intent-definition", "Intent definition", "A SiriKit intent definition (custom intents, types and enums Xcode generates code for).", ".intentdefinition", { parents: ["fs.resource"] }),
  fs("fs.entitlement", "Entitlement", "One key of an entitlements file: a capability or entitled identifier (app group, keychain group, associated domain, push, iCloud).", "keys of .entitlements", { appliesTo: ["resource"], parents: [], classifiers: ["ios.resources.contents"], detection: [{ method: "manifest", reliability: "exact", how: "plist keys of an .entitlements file" }] }),
  fs("fs.intent-definition", "Intent definition entry", "A custom intent, type or enum declared in an .intentdefinition file.", "INIntents / INTypes / INEnums", { appliesTo: ["resource"], parents: [], classifiers: ["ios.resources.contents"], detection: [{ method: "manifest", reliability: "exact", how: "entries of an .intentdefinition plist" }] }),
  fs("fs.config.test-plan", "Test plan", "An Xcode test plan.", ".xctestplan", { parents: ["fs.config"] }),
  fs("fs.manifest", "Project manifest", "A file that declares projects, targets or dependencies.", "(various)", { parents: ["fs.file"] }),
  fs("fs.manifest.pbxproj", "Xcode project file", "The project.pbxproj inside an .xcodeproj.", "project.pbxproj", { parents: ["fs.manifest"] }),
  fs("fs.manifest.package-swift", "Swift package manifest", "A Package.swift manifest.", "Package.swift", { parents: ["fs.manifest"] }),
  fs("fs.manifest.cocoapods", "CocoaPods manifest", "A Podfile or podspec.", "Podfile *.podspec *.podspec.json", { parents: ["fs.manifest"] }),
  fs("fs.manifest.xcscheme", "Scheme", "An Xcode scheme.", ".xcscheme", { parents: ["fs.manifest"] }),
  {
    id: "fs.generated", layer: "L0.filesystem", scope: "core", name: "Generated source",
    definition: "Source produced by a generator (SwiftGen, Sourcery, SwiftProtobuf / protoc, gRPC, Apollo, R.swift, Needle, Mockolo, Core Data codegen, gyb / ERB templates run by a script) rather than written by hand; on a type, a type whose declaration is in such a file. Attributes: `generator` (swiftgen | sourcery | swift-protobuf | protobuf | grpc | apollo | rswift | needle | mockolo | coredata | gyb | erb | remodel | swift-header | unknown) and `how` (header | path | build-phase).",
    appliesTo: ["file", "type"], parents: [],
    detection: [
      { method: "text", reliability: "high", how: "the generator's signature in the file's header comments (\"Generated using SwiftGen\", \"Generated by the protocol buffer compiler\", \"@generated\" with import Apollo); a generic \"DO NOT EDIT\" / \"autogenerated\" banner gives generator unknown" },
      { method: "manifest", reliability: "high", how: "an output path of a pbxproj shell-script build phase that runs a known generator (swiftgen, sourcery, rswift, needle, mockolo, protoc, Apollo codegen)" },
      { method: "filesystem", reliability: "medium", how: "a generator's file name (*.pb.swift, *.pbobjc.m, *.grpc.swift, *.graphql.swift, R.generated.swift, NeedleGenerated.swift, +CoreDataProperties) or folder (Generated/, Protos/)" },
    ],
    classifiers: ["ios.fs.generated"], examples: ["Library/GraphAPI/*.graphql.swift (Apollo, Kickstarter)", "L10n/Generated/L10n.swift (generator swiftgen)", "GPBType.pbobjc.m (generator protobuf)"],
    notes: "Generated code is not migrated by hand; its edges are real but its roles are not the engineer's design: role classifiers skip generated types, except that the value types of wire-format generators (protobuf, gRPC, Apollo) are transport data models. Scaffolding from templates or one-off converters (Clean Swift Xcode templates, JSONExport) is edited by hand afterwards and is not generated code.",
  },
  {
    id: "fs.test-source", layer: "L0.filesystem", scope: "core", name: "Test source",
    definition: "A source file compiled only into test bundles, or (when no target claims it) living in a test folder or named *Tests / *Spec.",
    appliesTo: ["file"], parents: [],
    detection: [
      { method: "manifest", reliability: "exact", how: "every target that compiles the file is a unit- or UI-test bundle / SwiftPM test target" },
      { method: "naming", reliability: "high", how: "unclaimed file under *Tests/, UITests/, Tests/ or named *Tests.swift / *Spec.swift" },
    ],
    classifiers: ["ios.fs.test-paths"], examples: ["KsApi/KsApiTests/...Tests.swift"],
  },
  {
    id: "fs.vendored", layer: "L0.filesystem", scope: "core", name: "Vendored third-party source",
    definition: "Third-party source checked into the repository (Pods/, Carthage/Checkouts, vendor/, third_party/).",
    appliesTo: ["file", "directory"], parents: [],
    detection: [{ method: "filesystem", reliability: "high", how: "path segment Pods/, Carthage/, Vendor(ed)?/, third[_-]?party/, External/" }],
    classifiers: ["ios.fs.files"], examples: [],
  },

  // ---- projects, targets, modules ---------------------------------------------------------------------
  {
    id: "build.project", layer: "L0.filesystem", scope: "core", name: "Project", definition: "A unit that declares targets: an Xcode project, a Swift package or a podspec.",
    appliesTo: ["project"], parents: [], detection: [{ method: "manifest", reliability: "exact", how: "project.pbxproj / Package.swift / podspec present" }],
    classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [],
  },
  {
    id: "build.project.xcode", layer: "L0.filesystem", scope: "ios", name: "Xcode project", definition: "An .xcodeproj.",
    appliesTo: ["project"], parents: ["build.project"], detection: [{ method: "manifest", reliability: "exact", how: "an .xcodeproj with a project.pbxproj" }],
    classifiers: ["ios.manifest.xcodeproj"], examples: ["CountriesSwiftUI.xcodeproj"],
  },
  {
    id: "build.project.swift-package", layer: "L0.filesystem", scope: "ios", name: "Swift package", definition: "A directory with a Package.swift.",
    appliesTo: ["project"], parents: ["build.project"], detection: [{ method: "manifest", reliability: "exact", how: "Package.swift, read as text (never executed)" }],
    classifiers: ["ios.manifest.swiftpm"], examples: ["IceCubes Packages/Env"],
  },
  {
    id: "build.target", layer: "L0.filesystem", scope: "core", name: "Target", definition: "A buildable unit that compiles sources into a product.",
    appliesTo: ["target"], parents: [], detection: [{ method: "manifest", reliability: "exact", how: "PBXNativeTarget or Package.swift .target/.executableTarget/.testTarget/.macro/.plugin" }],
    classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: [],
  },
  target("build.target.application", "Application target", "application", "build.target", { examples: ["IceCubesApp"] }),
  target("build.target.app-clip", "App Clip target", "application.on-demand-install-capable", "build.target.application"),
  target("build.target.watch-app", "Watch app target", "application.watchapp2 / watchapp2-container", "build.target.application"),
  target("build.target.app-extension", "App extension target", "app-extension*", "build.target", {
    detection: [
      { method: "manifest", reliability: "exact", how: "productType com.apple.product-type.app-extension* / extensionkit-extension" },
      { method: "manifest", reliability: "exact", how: "the extension point is NSExtension.NSExtensionPointIdentifier in its Info.plist (widget, share, notification-service, ...)" },
    ],
    examples: ["IceCubesShareExtension", "IceCubesAppWidgetsExtension"],
  }),
  target("build.target.app-extension.widget", "Widget extension", "app-extension (com.apple.widgetkit-extension)", "build.target.app-extension"),
  target("build.target.app-extension.share", "Share / action extension", "app-extension (com.apple.share-services / ui-services)", "build.target.app-extension"),
  target("build.target.app-extension.notification", "Notification extension", "app-extension (usernotifications.service / .content-extension)", "build.target.app-extension"),
  target("build.target.app-extension.intents", "Intents extension", "app-extension (com.apple.intents-service / intents-ui-service / appintents-extension)", "build.target.app-extension"),
  target("build.target.app-extension.messages", "iMessage extension", "app-extension.messages / messages-sticker-pack", "build.target.app-extension"),
  target("build.target.framework", "Framework target", "framework / framework.static", "build.target"),
  target("build.target.library", "Library target", "library.static / library.dynamic", "build.target"),
  target("build.target.bundle", "Resource bundle target", "bundle", "build.target"),
  target("build.target.unit-tests", "Unit test bundle", "bundle.unit-test", "build.target"),
  target("build.target.ui-tests", "UI test bundle", "bundle.ui-testing", "build.target"),
  target("build.target.tool", "Command-line tool", "tool", "build.target"),
  {
    id: "build.target.package", layer: "L0.filesystem", scope: "ios", name: "Swift package target", definition: "A target declared in a Package.swift.",
    appliesTo: ["target"], parents: ["build.target"], detection: [{ method: "manifest", reliability: "exact", how: "Package.swift target declaration (read as text)" }],
    classifiers: ["ios.manifest.swiftpm"], examples: [".target(name: \"Env\")"],
  },
  { id: "build.target.package.library", layer: "L0.filesystem", scope: "ios", name: "Package library target", definition: "A regular (library) package target.", appliesTo: ["target"], parents: ["build.target.package"], detection: [{ method: "manifest", reliability: "exact", how: ".target(...)" }], classifiers: ["ios.manifest.swiftpm"], examples: [] },
  { id: "build.target.package.executable", layer: "L0.filesystem", scope: "ios", name: "Package executable target", definition: "An executable package target.", appliesTo: ["target"], parents: ["build.target.package"], detection: [{ method: "manifest", reliability: "exact", how: ".executableTarget(...)" }], classifiers: ["ios.manifest.swiftpm"], examples: [] },
  { id: "build.target.package.test", layer: "L0.filesystem", scope: "ios", name: "Package test target", definition: "A package test target.", appliesTo: ["target"], parents: ["build.target.package"], detection: [{ method: "manifest", reliability: "exact", how: ".testTarget(...)" }], classifiers: ["ios.manifest.swiftpm"], examples: [] },
  { id: "build.target.package.macro", layer: "L0.filesystem", scope: "ios", name: "Package macro target", definition: "A Swift macro implementation target.", appliesTo: ["target"], parents: ["build.target.package"], detection: [{ method: "manifest", reliability: "exact", how: ".macro(...)" }], classifiers: ["ios.manifest.swiftpm"], examples: [] },
  { id: "build.target.package.plugin", layer: "L0.filesystem", scope: "ios", name: "Package plugin target", definition: "A SwiftPM build or command plugin.", appliesTo: ["target"], parents: ["build.target.package"], detection: [{ method: "manifest", reliability: "exact", how: ".plugin(...)" }], classifiers: ["ios.manifest.swiftpm"], examples: [] },
  {
    id: "build.module", layer: "L0.filesystem", scope: "core", name: "Module", definition: "A Swift or Clang module produced by a target: the name `import` uses and the namespace of its symbols.",
    appliesTo: ["module"], parents: [], detection: [{ method: "manifest", reliability: "exact", how: "PRODUCT_MODULE_NAME, else the target name with non-identifier characters as _" }],
    classifiers: ["ios.manifest.xcodeproj", "ios.manifest.swiftpm"], examples: ["module:Env"],
  },
  {
    id: "build.external-module", layer: "L0.filesystem", scope: "core", name: "External module", definition: "A module imported but not built from workspace sources: an Apple SDK framework or a fetched dependency.",
    appliesTo: ["external"], parents: [], detection: [{ method: "syntax", reliability: "exact", how: "an `import X` with no workspace target producing X" }],
    classifiers: ["ios.manifest.xcodeproj"], examples: ["SwiftUI", "Alamofire"],
  },
  {
    id: "build.external-module.apple", layer: "L0.filesystem", scope: "ios", name: "Apple SDK module", definition: "A module shipped in an Apple SDK (iOS, or another Apple platform a multi-platform target also builds for: AppKit, WatchKit) or with the Swift toolchain (Glibc, FoundationNetworking behind #if canImport).",
    appliesTo: ["external"], parents: ["build.external-module"], detection: [{ method: "rule", reliability: "high", how: "name in the SDK module list (SwiftUI, UIKit, Foundation, Combine, ...)" }],
    classifiers: ["ios.manifest.xcodeproj"], examples: ["UIKit"],
  },
  {
    id: "build.external-module.package", layer: "L0.filesystem", scope: "ios", name: "Third-party module", definition: "A module from a fetched dependency (SwiftPM remote package, CocoaPods, Carthage). When a lockfile pins it, the node carries build.package, build.package-manager, build.version (build.versions when lockfiles disagree; build.revision for a branch pin), build.source and build.purl.",
    appliesTo: ["external"], parents: ["build.external-module"], detection: [{ method: "manifest", reliability: "high", how: "listed in Package.resolved / XCRemoteSwiftPackageReference / Podfile, or not an SDK module" }],
    classifiers: ["ios.manifest.xcodeproj"], examples: ["ComposableArchitecture"],
  },

  // ---- workspace-level deliverable kind ----------------------------------------------------------------
  {
    id: "build.kind.app", layer: "L0.filesystem", scope: "core", name: "App project", definition: "The workspace ships one or more apps and publishes no library.",
    appliesTo: ["workspace"], parents: [], excludes: ["build.kind.sdk", "build.kind.app-and-sdk", "build.kind.tooling"],
    detection: [{ method: "manifest", reliability: "high", how: "a shipped application target; no podspec, XCFramework script or root package library product" }],
    classifiers: ["ios.project.kind"], examples: ["IceCubes", "Kickstarter"],
    notes: "Decides how a migration is planned: an app goes feature by feature; an SDK goes by its public API.",
  },
  {
    id: "build.kind.sdk", layer: "L0.filesystem", scope: "core", name: "SDK project", definition: "The workspace ships libraries (package products, frameworks, pods, XCFrameworks); apps in it are samples.",
    appliesTo: ["workspace"], parents: [], excludes: ["build.kind.app", "build.kind.app-and-sdk", "build.kind.tooling"],
    detection: [{ method: "manifest", reliability: "high", how: "shipped library deliverables and no shipped app (sample apps excluded)" }],
    classifiers: ["ios.project.kind"], examples: ["Alamofire", "SDWebImage"],
  },
  {
    id: "build.kind.app-and-sdk", layer: "L0.filesystem", scope: "core", name: "App and SDK project", definition: "The workspace ships both an app and a published library.",
    appliesTo: ["workspace"], parents: [], excludes: ["build.kind.app", "build.kind.sdk", "build.kind.tooling"],
    detection: [{ method: "manifest", reliability: "medium", how: "both a shipped app and a published library" }],
    classifiers: ["ios.project.kind"], examples: [],
  },
  {
    id: "build.kind.tooling", layer: "L0.filesystem", scope: "core", name: "Tooling project", definition: "The workspace ships only macros, plugins or command-line tools.",
    appliesTo: ["workspace"], parents: [], excludes: ["build.kind.app", "build.kind.sdk", "build.kind.app-and-sdk"],
    detection: [{ method: "manifest", reliability: "high", how: "only macro / plugin / tool products" }],
    classifiers: ["ios.project.kind"], examples: [],
  },
];
