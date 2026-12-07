import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import sdkTypes from "./sdk/sdk-types.json" with { type: "json" };
// Framework knowledge as data: external (SDK and third-party) types, their module, whether they are classes or
// protocols, and the ontology concepts a project type gets by reaching them in its supertype closure. The compiler
// index does not contain the SDK's own hierarchy, so the table carries the parts that matter (UITableView is a
// UIScrollView is a UIView). Extend with a user table (`PortageConfig.frameworks`) for app-private UI frameworks.

export interface ExternalType {
  module: string;
  kind: "class" | "protocol" | "struct";
  /** Concepts implied for a project type that reaches this type. */
  concepts: string[];
  /** Further external supertypes (for the closure). */
  supers?: string[];
  /** Only when this module is imported by the file (ambiguous names such as `Object`, `Reducer`, `Record`). */
  requiresImport?: string[];
}

const T: Record<string, ExternalType> = {};
const add = (names: string[], t: ExternalType) => { for (const n of names) T[n] = t; };
const cls = (module: string, concepts: string[], supers?: string[]): ExternalType => ({ module, kind: "class", concepts, ...(supers ? { supers } : {}) });
const proto = (module: string, concepts: string[], supers?: string[]): ExternalType => ({ module, kind: "protocol", concepts, ...(supers ? { supers } : {}) });

// ---- SwiftUI ----
add(["View"], proto("SwiftUI", ["ios.swiftui.view"]));
add(["ViewModifier"], proto("SwiftUI", ["ios.swiftui.view-modifier"]));
add(["ToolbarContent"], proto("SwiftUI", ["ios.swiftui.toolbar-content"]));
add(["CustomizableToolbarContent"], proto("SwiftUI", ["ios.swiftui.toolbar-content"], ["ToolbarContent"]));
add(["ButtonStyle", "PrimitiveButtonStyle", "LabelStyle", "ToggleStyle", "ProgressViewStyle", "TextFieldStyle", "MenuStyle", "GaugeStyle", "DatePickerStyle",
  "PickerStyle", "GroupBoxStyle", "LabeledContentStyle", "NavigationSplitViewStyle", "TabViewStyle", "ListStyle", "IndexViewStyle", "DisclosureGroupStyle",
  "ControlGroupStyle", "FormStyle", "TableStyle", "NavigationViewStyle", "MenuButtonStyle", "ContentUnavailableViewStyle", "TextEditorStyle"], proto("SwiftUI", ["ios.swiftui.style"]));
add(["Shape", "InsettableShape"], proto("SwiftUI", ["ios.swiftui.shape"], ["View"]));
add(["Layout", "AnyLayout"], proto("SwiftUI", ["ios.swiftui.layout"]));
add(["App"], proto("SwiftUI", ["ios.swiftui.app"]));
add(["Scene"], proto("SwiftUI", ["ios.swiftui.scene"]));
add(["EnvironmentKey"], proto("SwiftUI", ["ios.swiftui.environment-key"]));
add(["PreferenceKey"], proto("SwiftUI", ["ios.swiftui.preference-key"]));
add(["UIViewRepresentable"], proto("SwiftUI", ["ios.swiftui.representable.view"], ["View"]));
add(["UIViewControllerRepresentable"], proto("SwiftUI", ["ios.swiftui.representable.view-controller"], ["View"]));
add(["PreviewProvider"], proto("SwiftUI", ["ios.swiftui.preview-provider"]));
add(["UIHostingController"], cls("SwiftUI", ["ios.swiftui.hosting-controller"], ["UIViewController"]));
add(["DynamicProperty"], proto("SwiftUI", []));
// ---- UIKit controllers ----
add(["UIViewController"], cls("UIKit", ["ios.uikit.view-controller"], ["UIResponder"]));
add(["UITableViewController"], cls("UIKit", ["ios.uikit.view-controller.table"], ["UIViewController"]));
add(["UICollectionViewController"], cls("UIKit", ["ios.uikit.view-controller.collection"], ["UIViewController"]));
add(["UINavigationController", "UIImagePickerController", "UIVideoEditorController"], cls("UIKit", ["ios.uikit.view-controller.navigation"], ["UIViewController"]));
add(["UITabBarController"], cls("UIKit", ["ios.uikit.view-controller.tab-bar"], ["UIViewController"]));
add(["UISplitViewController"], cls("UIKit", ["ios.uikit.view-controller.split"], ["UIViewController"]));
add(["UIPageViewController"], cls("UIKit", ["ios.uikit.view-controller.page"], ["UIViewController"]));
add(["UIAlertController"], cls("UIKit", ["ios.uikit.view-controller.alert"], ["UIViewController"]));
add(["UIActivityViewController", "UISearchController", "UIDocumentPickerViewController", "UIDocumentBrowserViewController", "UIReferenceLibraryViewController",
  "UIInputViewController", "UIFontPickerViewController", "UIColorPickerViewController", "UICloudSharingController", "UIPrinterPickerController"], cls("UIKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["SFSafariViewController"], cls("SafariServices", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["MFMailComposeViewController", "MFMessageComposeViewController"], cls("MessageUI", ["ios.uikit.view-controller.navigation"], ["UINavigationController"]));
add(["AVPlayerViewController"], cls("AVKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["PHPickerViewController"], cls("PhotosUI", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["QLPreviewController"], cls("QuickLook", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["CNContactViewController", "CNContactPickerViewController"], cls("ContactsUI", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["SKStoreProductViewController"], cls("StoreKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["PKPaymentAuthorizationViewController", "PKAddPassesViewController", "PKAddPaymentPassViewController"], cls("PassKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["EKEventEditViewController"], cls("EventKitUI", ["ios.uikit.view-controller.navigation"], ["UINavigationController"]));
add(["EKEventViewController", "EKCalendarChooser"], cls("EventKitUI", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["MPMediaPickerController"], cls("MediaPlayer", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["GKGameCenterViewController"], cls("GameKit", ["ios.uikit.view-controller.navigation"], ["UINavigationController"]));
add(["VNDocumentCameraViewController"], cls("VisionKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["INUIAddVoiceShortcutViewController", "INUIEditVoiceShortcutViewController"], cls("IntentsUI", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["INIntent"], cls("Intents", ["ios.sirikit.intent"]));
add(["INIntentResponse"], cls("Intents", ["ios.sirikit.intent-response"]));
add(["ASDKViewController"], cls("AsyncDisplayKit", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["SLComposeServiceViewController"], cls("Social", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["MSMessagesAppViewController"], cls("Messages", ["ios.uikit.view-controller"], ["UIViewController"]));
add(["WKInterfaceController"], cls("WatchKit", [], []));
// ---- UIKit views ----
add(["UIView"], cls("UIKit", ["ios.uikit.view"], ["UIResponder"]));
add(["UITableViewCell"], cls("UIKit", ["ios.uikit.view.table-cell"], ["UIView"]));
add(["UICollectionViewCell", "UICollectionViewListCell"], cls("UIKit", ["ios.uikit.view.collection-cell"], ["UIView"]));
add(["UICollectionReusableView"], cls("UIKit", ["ios.uikit.view"], ["UIView"]));
add(["UIControl", "UIButton", "UISwitch", "UISlider", "UISegmentedControl", "UITextField", "UIStepper", "UIDatePicker", "UIPageControl", "UIColorWell", "UISearchTextField"], cls("UIKit", ["ios.uikit.view.control"], ["UIView"]));
add(["UIScrollView", "UITableView", "UICollectionView", "UITextView"], cls("UIKit", ["ios.uikit.view.scroll"], ["UIView"]));
add(["UILabel", "UIImageView", "UIStackView", "UIVisualEffectView", "UIActivityIndicatorView", "UIProgressView", "UITableViewHeaderFooterView", "UINavigationBar",
  "UIToolbar", "UITabBar", "UISearchBar", "UIPickerView", "UIInputView", "UIWindow", "UIContentUnavailableView", "UIListContentView", "UIPopoverBackgroundView"], cls("UIKit", ["ios.uikit.view"], ["UIView"]));
add(["WKWebView"], cls("WebKit", ["ios.uikit.view"], ["UIView"]));
add(["MKMapView", "MKAnnotationView", "MKMarkerAnnotationView", "MKOverlayRenderer"], cls("MapKit", ["ios.uikit.view"], ["UIView"]));
add(["PKCanvasView"], cls("PencilKit", ["ios.uikit.view.scroll"], ["UIView"]));
add(["ARSCNView", "SCNView", "SKView", "MTKView", "GLKView", "PDFView", "AVRoutePickerView", "LPLinkView"], cls("UIKit", ["ios.uikit.view"], ["UIView"]));
add(["UIResponder"], cls("UIKit", []));
// ---- lifecycle ----
add(["UIApplicationDelegate"], proto("UIKit", ["ios.uikit.app-delegate"]));
add(["UIWindowSceneDelegate", "UISceneDelegate"], proto("UIKit", ["ios.uikit.scene-delegate"]));
// ---- Combine / Observation ----
add(["ObservableObject"], proto("Combine", ["ios.combine.observable-object"]));
add(["Observable"], { module: "Observation", kind: "protocol", concepts: ["ios.observation.observable"], requiresImport: ["Observation", "SwiftUI"] });
// ---- data ----
add(["NSManagedObject"], cls("CoreData", ["ios.coredata.managed-object"], ["NSObject"]));
add(["FetchableRecord", "PersistableRecord", "MutablePersistableRecord", "TableRecord", "EncodableRecord"], { module: "GRDB", kind: "protocol", concepts: ["ios.grdb.record"], requiresImport: ["GRDB"] });
add(["Record"], { module: "GRDB", kind: "class", concepts: ["ios.grdb.record"], requiresImport: ["GRDB"] });
add(["Object", "EmbeddedObject"], { module: "RealmSwift", kind: "class", concepts: ["ios.realm.object"], requiresImport: ["RealmSwift"] });
// ---- TCA ----
add(["Reducer", "ReducerProtocol"], { module: "ComposableArchitecture", kind: "protocol", concepts: ["ios.tca.reducer"], requiresImport: ["ComposableArchitecture"] });
add(["DependencyKey", "TestDependencyKey"], { module: "Dependencies", kind: "protocol", concepts: ["ios.tca.dependency-client"], requiresImport: ["ComposableArchitecture", "Dependencies"] });
// ---- extensions, intents, widgets ----
add(["Widget"], proto("WidgetKit", ["ios.widgetkit.widget"]));
add(["WidgetBundle"], proto("WidgetKit", ["ios.widgetkit.widget-bundle"]));
add(["TimelineProvider", "AppIntentTimelineProvider", "IntentTimelineProvider"], proto("WidgetKit", ["ios.widgetkit.timeline-provider"]));
add(["TimelineEntry"], proto("WidgetKit", ["ios.widgetkit.timeline-entry"]));
add(["ActivityAttributes"], proto("ActivityKit", ["ios.activitykit.attributes"]));
add(["AppIntent", "AudioPlaybackIntent", "ForegroundContinuableIntent", "LiveActivityIntent", "SetValueIntent", "OpenIntent", "WidgetConfigurationIntent",
  "ControlConfigurationIntent", "AudioRecordingIntent", "CameraCaptureIntent", "SystemIntent", "ProgressReportingIntent", "DeleteIntent", "ShowInAppSearchResultsIntent"], proto("AppIntents", ["ios.appintents.intent"]));
add(["AppEntity", "AppEnum", "TransientAppEntity"], proto("AppIntents", ["ios.appintents.entity"]));
add(["AppShortcutsProvider"], proto("AppIntents", ["ios.appintents.shortcuts-provider"]));
add(["NSExtensionRequestHandling"], proto("Foundation", ["ios.extension.principal"]));
add(["UNNotificationServiceExtension"], cls("UserNotifications", ["ios.extension.principal"], ["NSObject"]));
add(["UNNotificationContentExtension"], proto("UserNotificationsUI", ["ios.extension.principal"]));
// ---- tests ----
add(["XCTestCase"], cls("XCTest", ["ios.xctest.case"], ["NSObject"]));
// ---- Texture ----
add(["ASDisplayNode", "ASCellNode", "ASControlNode", "ASTextNode", "ASTextNode2", "ASImageNode", "ASNetworkImageNode", "ASButtonNode", "ASEditableTextNode",
  "ASScrollNode", "ASTableNode", "ASCollectionNode", "ASPagerNode", "ASVideoNode", "ASMapNode"], cls("AsyncDisplayKit", ["ios.texture.node"]));
// ---- standard library / Foundation ----
add(["Codable"], proto("Swift", ["swift.codable.decodable", "swift.codable.encodable"], ["Decodable", "Encodable"]));
add(["Decodable"], proto("Swift", ["swift.codable.decodable"]));
add(["Encodable"], proto("Swift", ["swift.codable.encodable"]));
add(["Error"], proto("Swift", ["swift.error"]));
add(["LocalizedError", "CustomNSError", "RecoverableError"], proto("Foundation", ["swift.error"], ["Error"]));
add(["Identifiable"], proto("Swift", ["swift.identifiable"]));
add(["Sendable"], proto("Swift", ["swift.sendable"]));
add(["NSObject"], cls("ObjectiveC", ["swift.objc-exposed"]));
add(["Hashable", "Equatable", "Comparable", "CaseIterable", "CustomStringConvertible", "CustomDebugStringConvertible", "RawRepresentable", "Collection", "Sequence",
  "ExpressibleByStringLiteral", "ExpressibleByIntegerLiteral", "OptionSet", "AnyObject", "Actor", "Copyable"], proto("Swift", []));
add(["NSCoding", "NSSecureCoding", "NSCopying"], proto("Foundation", []));

/** UIKit / Foundation delegate protocols (the narrow ios.uikit.delegate reading). */
const UIKIT_FOUNDATION_DELEGATE = /^(UI|NS|URLSession|XMLParser|FileManager|Stream|Port|NetService)\w*Delegate$/;
/** Apple framework prefixes used for the *Delegate / *DataSource conformance rule. */
const APPLE_PREFIX = /^(UI|NS|WK|MK|CL|AV|SK|PH|UN|MF|SF|CN|AS|QL|GK|CB|EK|MC|WC|PK|AR|SC|VN|CK|HK|IN|EA|NE|MP|CX|PDF|LP|SL|CA|CI|CT|GLK|MTK|URLSession|XMLParser|NSFetchedResults|NSURLConnection|NetService|Stream|Port|NSCache|NSKeyedUnarchiver|NSKeyedArchiver)/;

/** Apple delegate protocols without a framework prefix (SwiftUI). */
const APPLE_UNPREFIXED_DELEGATES = new Set(["DropDelegate"]);

/** Concepts implied by an external type name (with the file's imports for ambiguous names). */
/**
 * A Swift framework class the Objective-C runtime knows by an explicit `@objc(<Module><Name>)` name (RealmSwift's
 * `@objc(RealmSwiftObject) open class Object`): the compiler index names the base class by that runtime name, the
 * source by its Swift name. Returns the Swift name and its table entry when the runtime name is a table module followed
 * by a type the table places in that module (PG-087; Bark 1, Nextcloud 40 Realm models).
 */
export function objcRuntimeAlias(name: string): { name: string; type: ExternalType } | undefined {
  if (T[name]) return undefined;
  for (let i = 1; i < name.length - 1; i++) {
    const rest = name.slice(i), t = T[rest];
    if (t && t.module === name.slice(0, i) && /^[A-Z]/.test(rest)) return { name: rest, type: t };
  }
  return undefined;
}

export function externalType(name: string, imports?: ReadonlySet<string>): ExternalType | undefined {
  const t = T[name];
  if (t?.requiresImport && imports && !t.requiresImport.some((m) => imports.has(m))) return undefined;
  if (t) return t;
  if (APPLE_UNPREFIXED_DELEGATES.has(name)) return { module: "SwiftUI", kind: "protocol", concepts: ["ios.framework.delegate"] };
  if (UIKIT_FOUNDATION_DELEGATE.test(name)) return { module: guessModule(name), kind: "protocol", concepts: ["ios.uikit.delegate"] };
  if (/Delegate$/.test(name) && APPLE_PREFIX.test(name)) return { module: guessModule(name), kind: "protocol", concepts: ["ios.framework.delegate"] };
  if (/DataSource(Prefetching)?$/.test(name) && APPLE_PREFIX.test(name)) return { module: guessModule(name), kind: "protocol", concepts: ["ios.uikit.data-source"] };
  return undefined;
}

const SDK = (sdkTypes as { types: Record<string, string[][]> }).types;
const SDK_KIND: Record<string, ExternalType["kind"]> = { c: "class", p: "protocol", s: "struct", e: "struct" };
/**
 * What the iOS SDK itself declares under a name (generated from the compiler's symbol graphs, src/ios/sdk/): its module,
 * kind and direct supertypes. A name several modules declare is decided by the file's imports, or not at all. It adds
 * no concepts: those stay in the table above, and the closure reaches them through the SDK's own hierarchy
 * (ASCredentialProviderViewController → UIViewController). PG-101.
 */
export function sdkType(name: string, imports?: ReadonlySet<string>): ExternalType | undefined {
  const xs = SDK[name];
  if (!xs?.length) return undefined;
  const pick = xs.length === 1 ? xs[0] : imports ? (xs.filter((x) => imports.has(x[0]!)).length === 1 ? xs.find((x) => imports.has(x[0]!)) : undefined) : undefined;
  if (!pick) return undefined;
  const [module, k, ...supers] = pick as [string, string, ...string[]];
  return { module, kind: SDK_KIND[k] ?? "struct", concepts: [], ...(supers.length ? { supers } : {}) };
}
/** The table's entry, else what the SDK declares: for facts about an external type (module, kind, supertypes), not for whether to keep it. */
export function knownExternal(name: string, imports?: ReadonlySet<string>): ExternalType | undefined {
  const t = externalType(name, imports);
  if (t) { if (t.supers) return t; const s = sdkType(name, imports); return s?.supers && s.module === t.module ? { ...t, supers: s.supers } : t; }
  return sdkType(name, imports);
}

export function guessModule(name: string): string {
  if (/^UI|^NS(?!Managed)/.test(name)) return name.startsWith("NS") ? "Foundation" : "UIKit";
  if (name.startsWith("WK")) return "WebKit";
  if (name.startsWith("MK")) return "MapKit";
  if (name.startsWith("CL")) return "CoreLocation";
  if (name.startsWith("AV")) return "AVFoundation";
  if (name.startsWith("UN")) return "UserNotifications";
  if (name.startsWith("SK")) return "StoreKit";
  if (name.startsWith("PH")) return "Photos";
  if (name.startsWith("MF")) return "MessageUI";
  if (name.startsWith("SF")) return "SafariServices";
  if (name.startsWith("AS")) return name.startsWith("ASAuthorization") || name.startsWith("ASWeb") ? "AuthenticationServices" : "AsyncDisplayKit";
  return "_";
}

/** Apple SDK modules (L0 build.external-module.apple). */
export const APPLE_MODULES = new Set(["SwiftUI", "SwiftUICore", "UIKit", "Foundation", "Combine", "Observation", "SwiftData", "CoreData", "WidgetKit", "ActivityKit",
  "AppIntents", "Intents", "IntentsUI", "UserNotifications", "UserNotificationsUI", "AVFoundation", "AVKit", "Photos", "PhotosUI", "MapKit", "CoreLocation",
  "WebKit", "SafariServices", "StoreKit", "MessageUI", "Contacts", "ContactsUI", "CoreImage", "CoreGraphics", "QuartzCore", "CoreText", "CoreML", "Vision",
  "VisionKit", "ARKit", "RealityKit", "SceneKit", "SpriteKit", "GameKit", "GameplayKit", "Metal", "MetalKit", "HealthKit", "HomeKit", "CloudKit",
  "AuthenticationServices", "LocalAuthentication", "Security", "CryptoKit", "Network", "OSLog", "os", "os.log", "Darwin", "Dispatch", "Swift", "ObjectiveC",
  "XCTest", "Testing", "Charts", "PassKit", "EventKit", "EventKitUI", "CoreMotion", "CoreBluetooth", "CoreHaptics", "CoreSpotlight", "MobileCoreServices",
  "UniformTypeIdentifiers", "LinkPresentation", "QuickLook", "QuickLookThumbnailing", "PDFKit", "PencilKit", "Accelerate", "AudioToolbox", "MediaPlayer",
  "BackgroundTasks", "CallKit", "NaturalLanguage", "Speech", "SystemConfiguration", "TipKit", "StoreKitTest", "MusicKit", "ShazamKit", "TabularData",
  "RegexBuilder", "Social", "Messages", "WatchConnectivity", "ImageIO", "CoreServices", "CoreFoundation", "CoreVideo", "CoreMedia", "CoreAudio", "Accessibility",
  "GroupActivities", "DeveloperToolsSupport", "Translation", "FoundationModels", "_Concurrency", "Synchronization", "simd", "zlib", "Compression"]);

let sdkModules: Set<string> | undefined;
/** Modules the iOS SDK ships (its frameworks, Swift modules and the clang modules apps import), read once from the
 *  installed SDK; empty when Xcode is not there, and the table above still applies. */
// Swift toolchain modules for platforms a cross-platform package also builds for (`#if canImport(Glibc)`), and the SDK's
// C module maps: not third-party
const TOOLCHAIN_MODULES = ["CommonCrypto", "libkern", "os", "sqlite3", "SQLite3", "MachO", "Darwin", "zlib", "libxml2", "Glibc", "Musl", "Bionic", "Android", "WinSDK", "ucrt", "WASILibc", "CRT", "FoundationNetworking", "FoundationXML", "FoundationEssentials", "Dispatch", "CDispatch"];
function readSdkModules(): Set<string> {
  const out = new Set(TOOLCHAIN_MODULES);
  // every Apple platform's SDK: a multi-platform target imports AppKit, WatchKit or CoreWLAN behind #if os(...)
  for (const name of ["iphonesimulator", "macosx", "watchsimulator", "appletvsimulator", "xrsimulator"]) {
    try {
      const sdk = spawnSync("xcrun", ["--sdk", name, "--show-sdk-path"], { encoding: "utf8", timeout: 20_000 }).stdout.trim();
      if (!sdk) continue;
      for (const [dir, ext] of [["System/Library/Frameworks", ".framework"], ["System/Library/SubFrameworks", ".framework"], ["usr/lib/swift", ".swiftmodule"]] as const) {
        try { for (const e of readdirSync(join(sdk, dir))) if (e.endsWith(ext)) out.add(e.slice(0, -ext.length)); } catch { /* not in this SDK */ }
      }
    } catch { /* no Xcode, or not this platform */ }
  }
  return out;
}
/** Whether a module is Apple's: the table, else the installed SDK. */
export function isAppleModule(m: string): boolean {
  if (APPLE_MODULES.has(m)) return true;
  sdkModules ??= readSdkModules();
  return sdkModules.has(m);
}

/** Data APIs (for data-source roles), by the external names a type references. */
export const DATA_API = {
  api: new Set(["URLSession", "URLSessionDataTask", "URLRequest", "AF", "Session", "Alamofire", "ApolloClient", "ApolloClientProtocol", "NetworkTransport", "RequestChainNetworkTransport", "Moya", "MoyaProvider", "HTTPClient", "WebSocketTask", "URLSessionWebSocketTask", "NWConnection",
    // Objective-C spellings Swift does not rename, and Objective-C networking libraries
    "NSURLConnection", "NSMutableURLRequest", "AFHTTPSessionManager", "AFURLSessionManager", "AFHTTPRequestOperationManager", "AFHTTPRequestOperation", "SRWebSocket"]),
  database: new Set(["NSPersistentContainer", "NSPersistentCloudKitContainer", "NSManagedObjectContext", "NSFetchRequest", "ModelContainer", "ModelContext", "DatabaseQueue", "DatabasePool", "Realm", "Connection", "FMDatabase", "NSPersistentStoreCoordinator",
    "FMDatabaseQueue", "FMDatabasePool", "RLMRealm", "YapDatabase", "YapDatabaseConnection", "sqlite3_open", "sqlite3_open_v2", "sqlite3_exec", "sqlite3_prepare_v2", "sqlite3_prepare", "sqlite3_step"]),
  keyValue: new Set(["UserDefaults", "NSUbiquitousKeyValueStore", "KeychainSwift", "Keychain", "SecItemAdd", "SecItemCopyMatching", "SecItemUpdate", "SecItemDelete", "KeychainWrapper", "Valet",
    "SAMKeychain", "SSKeychain", "UICKeyChainStore", "KeychainItemWrapper"]),
  file: new Set(["FileManager", "FileHandle", "InputStream", "OutputStream"]),
  stack: new Set(["NSPersistentContainer", "NSPersistentCloudKitContainer", "ModelContainer", "DatabaseQueue", "DatabasePool", "NSPersistentStoreCoordinator"]),
};
