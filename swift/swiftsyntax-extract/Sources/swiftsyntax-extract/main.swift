// swiftsyntax-extract v2 — scope-aware syntactic facts for Portage Graph.
//
// Reads Swift files with Apple's swift-syntax (the compiler's own parser): no type checking, no build. Differences
// from v1 that matter for accuracy:
//   * every reference is attributed to its innermost enclosing type- or member-level declaration by the parser, not
//     by line ranges, and carries line:col so it can be joined exactly with compiler-index occurrences;
//   * every reference knows its REGION: rendered view-builder content, a navigation destination (`.sheet { X }`,
//     `NavigationLink(destination: X)`), an action closure (`Button { }`, `.task { }`), or a label;
//   * constructions carry their builder PATH (enclosing constructions: NavigationStack › List) and whether they are
//     conditional (inside if / switch / ?:);
//   * navigation, presentation, composition and injection call sites carry structured arguments (constructions,
//     identifiers, calls, casts, `X.self`), and local bindings (`let vc = X()`) are recorded per declaration.
//
// usage: swiftsyntax-extract <root>  < file list on stdin  → NDJSON, one line per file, input order
import Foundation
import SwiftParser
import SwiftSyntax

// ---------------------------------------------------------------------------------------------------------------
struct Attr: Encodable { var n: String; var a: String? }
struct Param: Encodable { var l: String?; var n: String; var t: String? }
struct Init: Encodable { var k: String; var n: String?; var q: String? }
struct Decl: Encodable {
  var i: Int
  var k: String
  var n: String
  var q: String
  var p: Int
  var l: Int
  var el: Int
  var inh: [String]? = nil
  var attrs: [Attr]? = nil
  var mods: [String]? = nil
  var t: String? = nil
  var `init`: Init? = nil
  /// The initializer's text, kept only for values that name an event (a Notification.Name).
  var iv: String? = nil
  var computed: Bool? = nil
  var hasInit: Bool? = nil
  var params: [Param]? = nil
  var sig: String? = nil
  var ret: String? = nil
  var gen: String? = nil
  var whereClause: String? = nil
  var bodyRoot: String? = nil
  /// The function or initializer is declared `async`.
  var async: Bool? = nil
}
struct Ref: Encodable {
  var d: Int
  var n: String
  var k: String // type | construct | call | mcall | static | expr | member | prop
  var l: Int
  var c: Int
  var q: String? = nil // qualifier text (Module / Outer type / base identifier)
  var r: String? = nil // region: nil = plain code; "render"; "nav:<callee>@l:c"; "action"; "label"
  var path: [String]? = nil
  var cond: Bool? = nil
  var lbl: String? = nil // argument labels for calls: "for:animated:"
  var pp: Bool? = nil // inside an #if clause: the compiler may not have built it, so the index can be silent
  var arg: Bool? = nil // inside a parenthesized argument of the innermost call in `path` (not its trailing closures)
  var aw: Bool? = nil // a call inside an `await` expression of the same statement (not of a nested closure)
  var cl: Bool? = nil // an awaited call written inside a closure (which may run on another actor than its declaration)
}
struct Arg: Encodable {
  var label: String?
  var text: String
  var ctors: [String]? = nil
  var ident: String? = nil
  var call: String? = nil
  var callBase: String? = nil
  var cast: String? = nil
  var typeSelf: String? = nil
  var closure: Bool? = nil
  var ch: [Step]? = nil
}
struct Site: Encodable {
  var d: Int
  var callee: String
  var base: String?
  var l: Int
  var c: Int
  var args: [Arg]
  var r: String? = nil
}
struct Binding: Encodable {
  var d: Int; var n: String; var l: Int; var e: Int; var ctor: String? = nil; var ctorQ: String? = nil; var call: String? = nil; var callBase: String? = nil; var t: String? = nil; var cast: String? = nil
  /// `let x = store.read { tx in Y.load(tx) }`: what the trailing closure returns (its single expression), as a
  /// binding of its own, for when the call itself says nothing about the type (a generic `read<T>`).
  var inner: [Binding]? = nil
  /// The initializer's text, kept only for values that name an event (a Notification.Name).
  var v: String? = nil
  /// The initializer as a value chain, when it is more than a plain construction (see Step).
  var ch: [Step]? = nil
}

/// One step of a value chain, the def-use form of an expression: a root (`id` local / parameter, `self`, `type`, a
/// construction `ctor`, a free or implicit-self `call`, a closure `clo`, an immediately run closure `run`), then member
/// steps (`prop`, `call`, `fnref` for an unapplied function such as `X.make(for:)` or `UINavigationController.init`),
/// `cast` (as / as? / as!) and `alt` (alternatives of a ternary, `??`, if / switch, an array's elements). Calls keep
/// their arguments (`a`, labels in `lb`) and trailing closure (`cl`, an index into `clos`).
struct Step: Encodable { var k: String; var n: String? = nil; var a: [[Step]]? = nil; var lb: [String]? = nil; var cl: Int? = nil; var t: String? = nil }
/// A closure: its lines, its parameter names (`$0`… for anonymous ones it uses), the call it is handed to and that
/// call's receiver chain (`on`), and the chains of the values it returns.
struct Clo: Encodable { var d: Int; var l: Int; var el: Int; var ps: [String]? = nil; var call: String? = nil; var on: [Step]? = nil; var rets: [[Step]]? = nil }
/// A function value handed to a construction (`SettingsViewModel(SettingsViewController.viewController(for:))`,
/// `Coordinator(make: { X() })`): argument position, label and chain, so an initializer parameter can be followed to it.
struct FArg: Encodable { var d: Int; var l: Int; var n: String; var i: Int; var lb: String? = nil; var ch: [Step] }

/// Initializer text worth keeping: a notification name (`Notification.Name("x")`, `.didLogin`, `UIApplication.didBecomeActiveNotification`).
func eventNameText(_ text: String, type: String?) -> String? {
  let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
  // a plain string literal: a name constant something else may build a notification name from
  if t.count <= 160, t.hasPrefix("\""), t.hasSuffix("\""), !t.contains("\\(") { return t }
  if t.contains("Notification") || t.contains(".Name(") || (type ?? "").contains("Notification") || (type ?? "").hasSuffix(".Name") { return String(t.prefix(160)) }
  return nil
}
/// Where a value goes: returned by a declaration (`ret`), assigned to a name (`set`), or put in an array with a name (`add`).
struct Flow: Encodable { var d: Int; var k: String; var n: String? = nil; var l: Int; var v: Arg; var ch: [Step]? = nil }
struct Import: Encodable { var m: String; var l: Int; var testable: Bool? = nil }
struct Macro: Encodable { var n: String; var l: Int; var d: Int }
struct FileOut: Encodable {
  var file: String
  var loc: Int
  var errors: Bool = false
  var head: String = ""
  var imports: [Import] = []
  var decls: [Decl] = []
  var refs: [Ref] = []
  var sites: [Site] = []
  var bindings: [Binding] = []
  var flows: [Flow] = []
  var clos: [Clo] = []
  var fargs: [FArg] = []
  var macros: [Macro] = []
  /// Conditionally executed code: [startLine, startCol, endLine, endCol, flags] per kind; flags bit 0 = the span starts
  /// at the first token of its start line, bit 1 = it ends at the last token of its end line (so whole lines are covered).
  var cs: [String: [[Int]]] = [:]
}

// ---------------------------------------------------------------------------------------------------------------
let navDestCallees: Set<String> = [".navigationDestination", ".sheet", ".fullScreenCover", ".popover", ".inspector"]
let actionCallees: Set<String> = ["Button", ".onAppear", ".onDisappear", ".task", ".onTapGesture", ".onLongPressGesture", ".onChange", ".onReceive",
  ".onSubmit", ".refreshable", ".onDelete", ".onMove", "Task", "withAnimation", ".async", ".asyncAfter", ".sink", ".map", ".flatMap", ".filter",
  ".compactMap", ".forEach", ".onOpenURL", ".onContinueUserActivity", ".perform", ".receive", ".handleEvents", ".then", ".done", ".catch",
  ".observeValues", ".observe", ".subscribe", ".bind", ".drive", ".addAction", ".addTarget", "UIAction", ".onEnded", ".onKeyPress", ".dropDestination",
  ".onDrop", ".onHover", ".animation", ".transaction", "DispatchQueue", ".main", ".sync", ".run", ".send", ".reduce", ".sorted", ".first", ".contains",
  ".removeAll", ".append", ".performBatchUpdates", ".animate", "UIView.animate", ".present", ".dismiss", ".pushViewController"]
/// Calls recorded as structured sites (UIKit / SwiftUI navigation, composition, state, injection, TCA).
let siteCallees: Set<String> = [
  ".pushViewController", ".present", ".show", ".showDetailViewController", ".setViewControllers", ".addChild", ".addSubview", ".addArrangedSubview",
  ".insertSubview", ".insertArrangedSubview", ".register", ".instantiateViewController", ".performSegue", ".instantiateInitialViewController",
  "UINavigationController", "UIHostingController", "UITabBarController", "UISplitViewController", "UIPageViewController", ".setViewController",
  ".environment", ".environmentObject", ".onOpenURL", ".onContinueUserActivity", "Scope", ".ifLet", ".forEach", ".navigationDestination", ".sheet",
  ".fullScreenCover", ".popover", ".inspector", "NavigationLink", "NavigationStack", ".setRootViewController", ".embed", ".push", ".presentModally",
  ".setRoot", ".showViewController", ".pushOrPresent", ".presentViewController", ".rootViewController", "UIAlertController", ".dequeueReusableCell",
  ".dequeueReusableSupplementaryView", ".dequeueReusableHeaderFooterView", ".route", ".navigate", ".open", ".coordinate", ".start", ".presentSheet",
  ".presentFullScreen", "AnyView", ".makeUIViewController", "WindowGroup", ".modelContainer",
  // a TabView's style decides tabs or pages
  ".tabViewStyle",
  // back navigation: UIKit dismiss / pop, SwiftUI's dismiss action
  ".dismiss", ".popViewController", ".popToRootViewController", ".popToViewController",
  // reached by a runtime name (reflection, selectors, key-value coding, nibs) and resources looked up by name
  "NSClassFromString", "NSSelectorFromString", ".perform", ".responds", ".value", ".setValue", "Mirror", "UINib", ".loadNibNamed",
  "UIImage", "UIColor", "Image", "Color", "NSLocalizedString",
  // UI events (target-action, SwiftUI Button actions) and NotificationCenter
  ".addTarget", "UIBarButtonItem", "UITapGestureRecognizer", "UILongPressGestureRecognizer", "UIPanGestureRecognizer", "UISwipeGestureRecognizer",
  "UIPinchGestureRecognizer", "UIRotationGestureRecognizer", "UIScreenEdgePanGestureRecognizer", "UIHoverGestureRecognizer", "CADisplayLink", "UIKeyCommand",
  "UICommand", "Button", ".post", ".addObserver", ".publisher", ".notifications",
  // key-value observing, selectors performed later (timers, threads), method swizzling through the Objective-C runtime
  ".observe", ".performSelector", ".scheduledTimer", "Timer", "Thread", ".detachNewThreadSelector",
  ".method_exchangeImplementations", ".class_replaceMethod", ".method_setImplementation", ".class_getInstanceMethod", ".class_getClassMethod",
  // unstructured and child tasks
  "Task", ".detached", ".addTask", ".addTaskUnlessCancelled", ".addDiscardingTask",
]
let siteRegex = try! NSRegularExpression(pattern: "^\\.(push|present|show|navigate|route|open|display|go|start|embed|setRoot)[A-Z_]?", options: [])
let containerCallees: Set<String> = ["NavigationStack", "NavigationView", "NavigationSplitView", "TabView", "WindowGroup", "Window", "DocumentGroup", "Tab", "Settings", "MenuBarExtra"]
let moduleQualifiers: Set<String> = ["SwiftUI", "UIKit", "MapKit", "Foundation", "Combine", "SwiftData", "CoreData", "WidgetKit"]

func isUpper(_ s: String) -> Bool { s.first.map { $0.isUppercase } ?? false }

final class Extractor: SyntaxVisitor {
  var out: FileOut
  let conv: SourceLocationConverter
  /// Stack of (decl index, qualified type path for children).
  var declStack: [Int] = []
  var typePath: [String] = []
  var siteSeen = Set<String>()

  init(_ out: FileOut, _ conv: SourceLocationConverter) {
    self.out = out
    self.conv = conv
    super.init(viewMode: .sourceAccurate)
  }

  func pos(_ n: some SyntaxProtocol) -> (Int, Int) {
    let l = conv.location(for: n.positionAfterSkippingLeadingTrivia)
    return (l.line, l.column)
  }
  func endLine(_ n: some SyntaxProtocol) -> Int { conv.location(for: n.endPositionBeforeTrailingTrivia).line }
  var curDecl: Int { declStack.last ?? -1 }
  /// The last line where a local binding is visible: the end of the block, closure or case that declares it
  /// (for `if let` / `while let`, the body it guards).
  func scopeEnd(_ n: some SyntaxProtocol) -> Int {
    let condition = n.is(OptionalBindingConditionSyntax.self)
    var p = n.parent
    while let x = p {
      if condition, let i = x.as(IfExprSyntax.self) { return endLine(i.body) }
      if condition, let w = x.as(WhileStmtSyntax.self) { return endLine(w.body) }
      if x.is(CodeBlockSyntax.self) || x.is(ClosureExprSyntax.self) || x.is(SwitchCaseSyntax.self) || x.is(AccessorBlockSyntax.self) || x.is(SourceFileSyntax.self) { return endLine(x) }
      p = x.parent
    }
    return Int(Int32.max)
  }

  func attrs(_ a: AttributeListSyntax) -> [Attr]? {
    let r: [Attr] = a.compactMap { el in
      guard let at = el.as(AttributeSyntax.self) else { return nil }
      var arg = at.arguments?.trimmedDescription
      if let s = arg, s.count > 120 { arg = String(s.prefix(120)) }
      return Attr(n: at.attributeName.trimmedDescription, a: arg)
    }
    return r.isEmpty ? nil : r
  }
  func mods(_ m: DeclModifierListSyntax) -> [String]? {
    let r = m.map { $0.trimmedDescription }
    return r.isEmpty ? nil : r
  }
  func inh(_ c: InheritanceClauseSyntax?) -> [String]? {
    guard let c else { return nil }
    let r = c.inheritedTypes.map { $0.type.trimmedDescription }
    return r.isEmpty ? nil : r
  }

  @discardableResult
  func addDecl(_ k: String, _ name: String, _ node: some SyntaxProtocol, _ fill: (inout Decl) -> Void = { _ in }) -> Int {
    let (l, _) = pos(node)
    let q = (typePath + [name]).joined(separator: ".")
    var d = Decl(i: out.decls.count, k: k, n: name, q: q, p: curDecl, l: l, el: endLine(node))
    fill(&d)
    out.decls.append(d)
    return d.i
  }

  // ---- types ----
  func pushType(_ k: String, _ name: String, _ node: some DeclSyntaxProtocol, _ inhC: InheritanceClauseSyntax?, _ a: AttributeListSyntax, _ m: DeclModifierListSyntax, _ gen: GenericParameterClauseSyntax?) {
    let i = addDecl(k, name, node) { d in
      d.inh = self.inh(inhC); d.attrs = self.attrs(a); d.mods = self.mods(m)
      d.gen = gen?.trimmedDescription
    }
    declStack.append(i)
    typePath.append(name)
    // inheritance clause names are references of the type itself
    if let inhC { for t in inhC.inheritedTypes { typeRefs(t.type, region: nil) } }
  }
  func popType() { declStack.removeLast(); typePath.removeLast() }

  override func visit(_ n: ClassDeclSyntax) -> SyntaxVisitorContinueKind { pushType("class", n.name.text, n, n.inheritanceClause, n.attributes, n.modifiers, n.genericParameterClause); return .visitChildren }
  override func visitPost(_ n: ClassDeclSyntax) { popType() }
  override func visit(_ n: StructDeclSyntax) -> SyntaxVisitorContinueKind { pushType("struct", n.name.text, n, n.inheritanceClause, n.attributes, n.modifiers, n.genericParameterClause); return .visitChildren }
  override func visitPost(_ n: StructDeclSyntax) { popType() }
  override func visit(_ n: EnumDeclSyntax) -> SyntaxVisitorContinueKind { pushType("enum", n.name.text, n, n.inheritanceClause, n.attributes, n.modifiers, n.genericParameterClause); return .visitChildren }
  override func visitPost(_ n: EnumDeclSyntax) { popType() }
  override func visit(_ n: ActorDeclSyntax) -> SyntaxVisitorContinueKind { pushType("actor", n.name.text, n, n.inheritanceClause, n.attributes, n.modifiers, n.genericParameterClause); return .visitChildren }
  override func visitPost(_ n: ActorDeclSyntax) { popType() }
  override func visit(_ n: ProtocolDeclSyntax) -> SyntaxVisitorContinueKind { pushType("protocol", n.name.text, n, n.inheritanceClause, n.attributes, n.modifiers, nil); return .visitChildren }
  override func visitPost(_ n: ProtocolDeclSyntax) { popType() }

  override func visit(_ n: ExtensionDeclSyntax) -> SyntaxVisitorContinueKind {
    let ext = n.extendedType.trimmedDescription
    // an extension's members are qualified by the extended type, not by the enclosing scope
    let saved = typePath
    let i = addDecl("extension", ext, n) { d in
      d.q = ext; d.inh = self.inh(n.inheritanceClause); d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers)
      d.whereClause = n.genericWhereClause?.trimmedDescription
    }
    declStack.append(i)
    typePath = [ext]
    typeRefs(n.extendedType, region: nil)
    if let c = n.inheritanceClause { for t in c.inheritedTypes { typeRefs(t.type, region: nil) } }
    savedPaths.append(saved)
    return .visitChildren
  }
  var savedPaths: [[String]] = []
  override func visitPost(_ n: ExtensionDeclSyntax) { declStack.removeLast(); typePath = savedPaths.removeLast() }

  override func visit(_ n: TypeAliasDeclSyntax) -> SyntaxVisitorContinueKind {
    let i = addDecl("typealias", n.name.text, n) { d in d.t = n.initializer.value.trimmedDescription; d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers) }
    declStack.append(i)
    return .visitChildren
  }
  override func visitPost(_ n: TypeAliasDeclSyntax) { declStack.removeLast() }

  override func visit(_ n: AssociatedTypeDeclSyntax) -> SyntaxVisitorContinueKind { .skipChildren }

  // ---- members ----
  /// Only type-level and top-level declarations become decls; locals inside bodies are bindings.
  func atMemberLevel(_ n: some SyntaxProtocol) -> Bool {
    var p = n.parent
    while let x = p {
      if x.is(MemberBlockSyntax.self) || x.is(SourceFileSyntax.self) { return true }
      if x.is(CodeBlockSyntax.self) || x.is(ClosureExprSyntax.self) || x.is(AccessorBlockSyntax.self) { return false }
      p = x.parent
    }
    return false
  }

  func params(_ c: FunctionParameterClauseSyntax) -> [Param] {
    c.parameters.map { p in
      let label = p.firstName.text == "_" ? nil : p.firstName.text
      return Param(l: label, n: (p.secondName ?? p.firstName).text, t: p.type.trimmedDescription)
    }
  }
  func sig(_ name: String, _ ps: [Param]) -> String { "\(name)(\(ps.map { ($0.l ?? "_") + ":" }.joined()))" }

  var funcDepth: [Bool] = []
  override func visit(_ n: FunctionDeclSyntax) -> SyntaxVisitorContinueKind {
    guard atMemberLevel(n) else {
      // a function nested in a member: its parameters are typed locals of its body
      if let body = n.body {
        let (bl, _) = pos(body), el = conv.location(for: body.endPositionBeforeTrailingTrivia).line
        for p in n.signature.parameterClause.parameters {
          var bd = Binding(d: curDecl, n: (p.secondName ?? p.firstName).text, l: bl, e: el)
          bd.t = p.type.trimmedDescription
          out.bindings.append(bd)
        }
      }
      funcDepth.append(false); return .visitChildren
    }
    let ps = params(n.signature.parameterClause)
    let i = addDecl("func", n.name.text, n) { d in
      d.params = ps.isEmpty ? nil : ps; d.sig = self.sig(n.name.text, ps); d.ret = n.signature.returnClause?.type.trimmedDescription
      d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers); d.gen = n.genericParameterClause?.trimmedDescription
      if n.signature.effectSpecifiers?.asyncSpecifier != nil { d.async = true }
      d.whereClause = n.genericWhereClause?.trimmedDescription
    }
    declStack.append(i); funcDepth.append(true)
    for p in n.signature.parameterClause.parameters { typeRefs(p.type, region: nil) }
    if let r = n.signature.returnClause { typeRefs(r.type, region: nil) }
    return .visitChildren
  }
  override func visitPost(_ n: FunctionDeclSyntax) { if funcDepth.removeLast() { declStack.removeLast() } }

  override func visit(_ n: InitializerDeclSyntax) -> SyntaxVisitorContinueKind {
    let ps = params(n.signature.parameterClause)
    let i = addDecl("init", "init", n) { d in
      d.params = ps.isEmpty ? nil : ps; d.sig = self.sig("init", ps); d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers)
      d.gen = n.genericParameterClause?.trimmedDescription; d.whereClause = n.genericWhereClause?.trimmedDescription
      if n.signature.effectSpecifiers?.asyncSpecifier != nil { d.async = true }
    }
    declStack.append(i)
    for p in n.signature.parameterClause.parameters { typeRefs(p.type, region: nil) }
    return .visitChildren
  }
  override func visitPost(_ n: InitializerDeclSyntax) { declStack.removeLast() }
  override func visit(_ n: DeinitializerDeclSyntax) -> SyntaxVisitorContinueKind { let i = addDecl("deinit", "deinit", n); declStack.append(i); return .visitChildren }
  override func visitPost(_ n: DeinitializerDeclSyntax) { declStack.removeLast() }
  override func visit(_ n: SubscriptDeclSyntax) -> SyntaxVisitorContinueKind {
    let ps = params(n.parameterClause)
    let i = addDecl("subscript", "subscript", n) { d in d.params = ps.isEmpty ? nil : ps; d.ret = n.returnClause.type.trimmedDescription; d.sig = self.sig("subscript", ps); d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers) }
    declStack.append(i); return .visitChildren
  }
  override func visitPost(_ n: SubscriptDeclSyntax) { declStack.removeLast() }

  override func visit(_ n: EnumCaseDeclSyntax) -> SyntaxVisitorContinueKind {
    for e in n.elements {
      addDecl("case", e.name.text, e) { d in
        d.attrs = self.attrs(n.attributes); d.mods = self.mods(n.modifiers)
        if let pc = e.parameterClause { d.params = pc.parameters.map { Param(l: $0.firstName?.text, n: $0.firstName?.text ?? "_", t: $0.type.trimmedDescription) } }
        // a string raw value (`case didChange = "WMFDidChange"`): the value a name built from `.rawValue` has
        if let rv = e.rawValue?.value, rv.is(StringLiteralExprSyntax.self) { d.iv = String(rv.trimmedDescription.prefix(160)) }
      }
      if let pc = e.parameterClause { for p in pc.parameters { typeRefs(p.type, region: nil) } }
    }
    return .skipChildren
  }

  /// `if let x = e` / `guard let x = e as? T`: a local binding like `let x = e` (the cast names the type).
  override func visit(_ n: OptionalBindingConditionSyntax) -> SyntaxVisitorContinueKind {
    guard let id = n.pattern.as(IdentifierPatternSyntax.self) else { return .visitChildren }
    var bd = Binding(d: curDecl, n: id.identifier.text, l: pos(n).0, e: scopeEnd(n))
    bd.t = n.typeAnnotation?.type.trimmedDescription
    guard let v = n.initializer?.value else { return .visitChildren } // `if let x {` shorthand rebinds x: keep its earlier binding
    describeValue(v, into: &bd)
    bd.ch = useful(chain(v))
    out.bindings.append(bd)
    return .visitChildren
  }

  var varDepth: [Bool] = []
  override func visit(_ n: VariableDeclSyntax) -> SyntaxVisitorContinueKind {
    guard atMemberLevel(n) else {
      // a local binding: record what it holds
      for b in n.bindings {
        guard let id = b.pattern.as(IdentifierPatternSyntax.self) else { continue }
        var bd = Binding(d: curDecl, n: id.identifier.text, l: pos(n).0, e: scopeEnd(n))
        bd.t = b.typeAnnotation?.type.trimmedDescription
        if let v = b.initializer?.value { bd.v = eventNameText(v.trimmedDescription, type: bd.t); describeValue(v, into: &bd); bd.ch = useful(chain(v)); if v.is(ArrayExprSyntax.self) { recordFlow("add", id.identifier.text, v) } else if v.is(IfExprSyntax.self) || v.is(SwitchExprSyntax.self) || v.is(TernaryExprSyntax.self) { recordFlow("set", id.identifier.text, v) } }
        out.bindings.append(bd)
      }
      varDepth.append(false)
      return .visitChildren
    }
    let a = attrs(n.attributes)
    var first = -1
    for b in n.bindings {
      guard let id = b.pattern.as(IdentifierPatternSyntax.self) else { continue }
      var computed = false
      if let ab = b.accessorBlock {
        switch ab.accessors {
        case .getter: computed = true
        case .accessors(let list): computed = list.contains { ["get", "_read", "unsafeAddress"].contains($0.accessorSpecifier.text) }
        }
      }
      var ini: Init? = nil
      if let v = b.initializer?.value { ini = initOf(v) }
      var bodyRoot: String? = nil
      if id.identifier.text == "body", computed, let ab = b.accessorBlock, case .getter(let items) = ab.accessors, let f = items.first, case .expr(let e) = f.item {
        bodyRoot = rootCall(e)
      }
      let i = addDecl("var", id.identifier.text, n) { d in
        d.attrs = a; d.mods = self.mods(n.modifiers); d.t = b.typeAnnotation?.type.trimmedDescription; d.`init` = ini
        d.computed = computed ? true : nil; d.bodyRoot = bodyRoot
        if let v = b.initializer?.value { d.iv = eventNameText(v.trimmedDescription, type: b.typeAnnotation?.type.trimmedDescription) }
        d.hasInit = b.initializer != nil ? true : nil
        if n.bindingSpecifier.text == "let" { d.mods = (d.mods ?? []) + ["let"] }
      }
      if first < 0 { first = i }
      if let t = b.typeAnnotation?.type { declStack.append(i); typeRefs(t, region: nil); declStack.removeLast() }
    }
    if first >= 0 { declStack.append(first); varDepth.append(true) } else { varDepth.append(false) }
    return .visitChildren
  }
  override func visitPost(_ n: VariableDeclSyntax) { if varDepth.removeLast() { declStack.removeLast() } }

  /// What a stored property's initializer builds: `X()`, `X.shared`, `X.make()`, `foo()`.
  func initOf(_ v: ExprSyntax) -> Init? {
    var e = v
    if let t = e.as(TryExprSyntax.self) { e = t.expression }
    if let f = e.as(FunctionCallExprSyntax.self) {
      let callee = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
      if let d = callee.as(DeclReferenceExprSyntax.self) { return Init(k: isUpper(d.baseName.text) ? "construct" : "call", n: d.baseName.text) }
      if let m = callee.as(MemberAccessExprSyntax.self) {
        if let b = m.base?.as(DeclReferenceExprSyntax.self), isUpper(b.baseName.text) {
          if isUpper(m.declName.baseName.text) { return Init(k: "construct", n: m.declName.baseName.text, q: b.baseName.text) }
          return Init(k: "static", n: m.declName.baseName.text, q: b.baseName.text)
        }
        if m.base == nil { return Init(k: "implicit", n: m.declName.baseName.text) }
        return Init(k: "mcall", n: m.declName.baseName.text, q: m.base?.trimmedDescription)
      }
      if let cl = callee.as(ClosureExprSyntax.self) { _ = cl; return Init(k: "closure") }
    }
    if let m = e.as(MemberAccessExprSyntax.self), let b = m.base?.as(DeclReferenceExprSyntax.self), isUpper(b.baseName.text) { return Init(k: "static", n: m.declName.baseName.text, q: b.baseName.text) }
    if e.is(StringLiteralExprSyntax.self) || e.is(IntegerLiteralExprSyntax.self) || e.is(BooleanLiteralExprSyntax.self) || e.is(FloatLiteralExprSyntax.self) || e.is(ArrayExprSyntax.self) || e.is(DictionaryExprSyntax.self) { return Init(k: "literal") }
    return nil
  }

  func describeValue(_ v: ExprSyntax, into b: inout Binding) {
    var e = v
    if let t = e.as(TryExprSyntax.self) { e = t.expression }
    if let a = e.as(AwaitExprSyntax.self) { e = a.expression }
    if let s = e.as(SequenceExprSyntax.self) {
      let els = Array(s.elements)
      if els.count >= 3, els[1].is(UnresolvedAsExprSyntax.self), let te = els[2].as(TypeExprSyntax.self) { b.cast = te.type.trimmedDescription.replacingOccurrences(of: "?", with: "").replacingOccurrences(of: "!", with: ""); e = els[0] }
      else if els.count >= 3, els[1].is(BinaryOperatorExprSyntax.self) { e = els[0] } // `X.instantiate() |> \.a .~ b`, `a ?? b`
    }
    if let a = e.as(AsExprSyntax.self) { b.cast = a.type.trimmedDescription; e = a.expression }
    if let o = e.as(OptionalChainingExprSyntax.self) { e = o.expression }
    if let f = e.as(ForceUnwrapExprSyntax.self) { e = f.expression }
    if let i = initOf(e) {
      if i.k == "construct" { b.ctor = i.n; b.ctorQ = i.q }
      else if i.k == "static" || i.k == "call" || i.k == "mcall" || i.k == "implicit" { b.call = i.n; b.callBase = i.q }
    }
    if let d = e.as(DeclReferenceExprSyntax.self), !isUpper(d.baseName.text) { b.call = nil; b.callBase = "=" + d.baseName.text }
    // `self.prop`: an alias of the property
    if let m = e.as(MemberAccessExprSyntax.self), let base = m.base?.as(DeclReferenceExprSyntax.self), base.baseName.text == "self" { b.call = nil; b.callBase = "=" + m.declName.baseName.text }
    // a call whose trailing closure is one expression: that expression is a candidate for the value
    if let f = e.as(FunctionCallExprSyntax.self), let tc = f.trailingClosure, tc.statements.count == 1, let item = tc.statements.first?.item {
      var inner: ExprSyntax? = nil
      if case .expr(let x) = item { inner = x }
      else if case .stmt(let st) = item, let r = st.as(ReturnStmtSyntax.self) { inner = r.expression }
      if let x = inner {
        var ib = Binding(d: b.d, n: b.n, l: b.l, e: b.e)
        describeValue(x, into: &ib)
        if ib.ctor != nil || ib.call != nil || ib.cast != nil { b.inner = [ib] }
      }
    }
  }

  /// The call a SwiftUI body starts with, looking through modifier chains.
  func rootCall(_ e: ExprSyntax) -> String? {
    var cur = e
    for _ in 0..<64 {
      if let f = cur.as(FunctionCallExprSyntax.self) {
        let c = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
        if let d = c.as(DeclReferenceExprSyntax.self) { return d.baseName.text }
        if let m = c.as(MemberAccessExprSyntax.self), let b = m.base {
          if let bd = b.as(DeclReferenceExprSyntax.self), moduleQualifiers.contains(bd.baseName.text) { return m.declName.baseName.text }
          cur = b; continue
        }
        return nil
      }
      if let m = cur.as(MemberAccessExprSyntax.self), let b = m.base { cur = b; continue }
      if let d = cur.as(DeclReferenceExprSyntax.self) { return d.baseName.text }
      return nil
    }
    return nil
  }

  // ---- value chains (def-use) ----
  var cloIdx: [SyntaxIdentifier: Int] = [:]
  /// A chain worth keeping: more than a bare name or an argument-free construction (those the binding fields say).
  func useful(_ c: [Step]?) -> [Step]? {
    guard let c, let f = c.first else { return nil }
    if c.count >= 2 || ["call", "alt", "clo", "run", "fnref"].contains(f.k) || (f.k == "ctor" && f.a != nil) { return c }
    return nil
  }
  func stripOpt(_ t: String) -> String { t.replacingOccurrences(of: "?", with: "").replacingOccurrences(of: "!", with: "") }
  func alt(_ es: [ExprSyntax], _ depth: Int) -> [Step]? {
    let cs = es.prefix(8).compactMap { chain($0, depth + 1) }
    return cs.isEmpty ? nil : [Step(k: "alt", a: cs)]
  }
  func branchValue(_ items: CodeBlockItemListSyntax) -> ExprSyntax? {
    guard items.count == 1, let item = items.first?.item else { return nil }
    if let e = item.as(ExprSyntax.self) { return e }
    if let st = item.as(ExpressionStmtSyntax.self) { return st.expression }
    return nil
  }
  func chain(_ e0: ExprSyntax, _ depth: Int = 0) -> [Step]? {
    if depth > 6 { return nil }
    var e = e0
    while true {
      if let t = e.as(TryExprSyntax.self) { e = t.expression; continue }
      if let a = e.as(AwaitExprSyntax.self) { e = a.expression; continue }
      if let o = e.as(OptionalChainingExprSyntax.self) { e = o.expression; continue }
      if let f = e.as(ForceUnwrapExprSyntax.self) { e = f.expression; continue }
      if let p = e.as(TupleExprSyntax.self), p.elements.count == 1, let x = p.elements.first, x.label == nil { e = x.expression; continue }
      break
    }
    if let s = e.as(SequenceExprSyntax.self) {
      let els = Array(s.elements)
      if els.count == 3, els[1].is(UnresolvedAsExprSyntax.self), let te = els[2].as(TypeExprSyntax.self), var c = chain(els[0], depth) { c.append(Step(k: "cast", t: stripOpt(te.type.trimmedDescription))); return c }
      if els.count == 3, let op = els[1].as(BinaryOperatorExprSyntax.self), op.operator.text == "??" { return alt([els[0], els[2]], depth) }
      // `c ? a : b`, `x == 0 ? a : b` (unfolded: the ternary binds loosest, so its operands are the last two elements)
      if els.count >= 3, let t = els[els.count - 2].as(UnresolvedTernaryExprSyntax.self) { return alt([t.thenExpression, els[els.count - 1]], depth) }
      // `a ?? b ?? c`
      if els.count >= 3, els.count % 2 == 1, (1..<els.count).filter({ $0 % 2 == 1 }).allSatisfy({ els[$0].as(BinaryOperatorExprSyntax.self)?.operator.text == "??" }) {
        return alt(stride(from: 0, to: els.count, by: 2).map { els[$0] }, depth)
      }
      // `X.instantiate() |> \.a .~ b`: a pipe that configures its left side and passes it on
      if els.count >= 3, let op = els[1].as(BinaryOperatorExprSyntax.self), op.operator.text == "|>" { return chain(els[0], depth) }
      return nil
    }
    if let t = e.as(TernaryExprSyntax.self) { return alt([t.thenExpression, t.elseExpression], depth) }
    if let a = e.as(AsExprSyntax.self), var c = chain(a.expression, depth) { c.append(Step(k: "cast", t: stripOpt(a.type.trimmedDescription))); return c }
    if let d = e.as(DeclReferenceExprSyntax.self) {
      let n = d.baseName.text
      if n == "self" { return [Step(k: "self")] }
      if d.argumentNames != nil { return [Step(k: "fnref", n: n)] }
      return [Step(k: isUpper(n) ? "type" : "id", n: n)]
    }
    if let m = e.as(MemberAccessExprSyntax.self) {
      let n = m.declName.baseName.text
      guard let b = m.base else { return nil } // `.case`: an implicit member names no value here
      if let bd = b.as(DeclReferenceExprSyntax.self), moduleQualifiers.contains(bd.baseName.text) { return isUpper(n) ? [Step(k: "type", n: n)] : nil }
      guard var c = chain(b, depth) else { return nil }
      if n == "self" { return nil } // a metatype
      if m.declName.argumentNames != nil || n == "init" { c.append(Step(k: "fnref", n: n)) }
      else if isUpper(n), c.count == 1, c[0].k == "type" { c[0].n = c[0].n! + "." + n }
      else { c.append(Step(k: "prop", n: n)) }
      return c.count > 16 ? nil : c
    }
    if let f = e.as(FunctionCallExprSyntax.self) {
      let callee = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
      var args: [[Step]] = [], lbs: [String] = []
      for a in f.arguments.prefix(4) { args.append(chain(a.expression, depth + 1) ?? []); lbs.append(a.label?.text ?? "_") }
      var step = Step(k: "call")
      if args.contains(where: { !$0.isEmpty }) { step.a = args; if lbs.contains(where: { $0 != "_" }) { step.lb = lbs } }
      if let tc = f.trailingClosure { step.cl = closure(tc) }
      if let d = callee.as(DeclReferenceExprSyntax.self) {
        step.n = d.baseName.text
        if isUpper(d.baseName.text) { step.k = "ctor" }
        return [step]
      }
      if let m = callee.as(MemberAccessExprSyntax.self) {
        let n = m.declName.baseName.text
        step.n = n
        guard let b = m.base else { return nil }
        if let bd = b.as(DeclReferenceExprSyntax.self), moduleQualifiers.contains(bd.baseName.text) { if isUpper(n) { step.k = "ctor"; return [step] }; return nil }
        guard var c = chain(b, depth) else { return nil }
        if c.count == 1, c[0].k == "type", isUpper(n) || n == "init" { step.k = "ctor"; step.n = isUpper(n) ? c[0].n! + "." + n : c[0].n; return [step] }
        c.append(step)
        return c.count > 16 ? nil : c
      }
      if let cl = callee.as(ClosureExprSyntax.self) { return [Step(k: "run", cl: closure(cl))] }
      return nil
    }
    if let c = e.as(ClosureExprSyntax.self) { return [Step(k: "clo", cl: closure(c))] }
    if let arr = e.as(ArrayExprSyntax.self) { return alt(arr.elements.map { $0.expression }, depth) }
    if let x = e.as(IfExprSyntax.self) {
      var es: [ExprSyntax] = []
      var cur: IfExprSyntax? = x
      while let c = cur {
        if let v = branchValue(c.body.statements) { es.append(v) }
        switch c.elseBody {
        case .ifExpr(let n)?: cur = n
        case .codeBlock(let b)?: if let v = branchValue(b.statements) { es.append(v) }; cur = nil
        default: cur = nil
        }
      }
      return alt(es, depth)
    }
    if let x = e.as(SwitchExprSyntax.self) {
      return alt(x.cases.compactMap { $0.as(SwitchCaseSyntax.self).flatMap { branchValue($0.statements) } }, depth)
    }
    return nil
  }
  /// The call a closure is handed to (as its trailing closure or an argument).
  func callTaking(_ c: ClosureExprSyntax) -> FunctionCallExprSyntax? {
    if let f = c.parent?.as(FunctionCallExprSyntax.self), f.trailingClosure?.id == c.id { return f }
    if let le = c.parent?.as(LabeledExprSyntax.self), let f = le.parent?.parent?.as(FunctionCallExprSyntax.self) { return f }
    if let mt = c.parent?.as(MultipleTrailingClosureElementSyntax.self), let f = mt.parent?.parent?.as(FunctionCallExprSyntax.self) { return f }
    return nil
  }
  func closure(_ c: ClosureExprSyntax) -> Int {
    if let i = cloIdx[c.id] { return i }
    let i = out.clos.count
    cloIdx[c.id] = i
    out.clos.append(Clo(d: curDecl, l: pos(c).0, el: endLine(c)))
    var ps: [String] = []
    if let sig = c.signature, let pc = sig.parameterClause {
      switch pc {
      case .simpleInput(let list): ps = list.map { $0.name.text }
      case .parameterClause(let p): ps = p.parameters.map { ($0.secondName ?? $0.firstName).text }
      }
    } else {
      // anonymous parameters it uses directly (not those of closures inside it)
      final class Anon: SyntaxVisitor {
        var top = -1
        override func visit(_ n: ClosureExprSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
        override func visit(_ n: DeclReferenceExprSyntax) -> SyntaxVisitorContinueKind {
          let t = n.baseName.text
          if t.hasPrefix("$"), let k = Int(t.dropFirst()) { top = max(top, k) }
          return .visitChildren
        }
      }
      let v = Anon(viewMode: .sourceAccurate)
      v.walk(c.statements)
      if v.top >= 0 { ps = (0...min(v.top, 5)).map { "$\($0)" } }
    }
    var on: [Step]? = nil
    var call: String? = nil
    if let f = callTaking(c) {
      call = calleeName(f)
      if let m = (f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression).as(MemberAccessExprSyntax.self), let b = m.base { on = chain(b) }
    }
    var rets: [[Step]] = []
    if let v = branchValue(c.statements), let ch = chain(v) { rets.append(ch) }
    else {
      final class Rets: SyntaxVisitor {
        var found: [ExprSyntax] = []
        override func visit(_ n: ClosureExprSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
        override func visit(_ n: FunctionDeclSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
        override func visit(_ n: ReturnStmtSyntax) -> SyntaxVisitorContinueKind { if let e = n.expression { found.append(e) }; return .skipChildren }
      }
      let v = Rets(viewMode: .sourceAccurate)
      v.walk(c.statements)
      for e in v.found.prefix(6) { if let ch = chain(e) { rets.append(ch) } }
    }
    if !ps.isEmpty { out.clos[i].ps = ps }
    out.clos[i].call = call
    out.clos[i].on = on
    if !rets.isEmpty { out.clos[i].rets = rets }
    return i
  }
  override func visit(_ n: ClosureExprSyntax) -> SyntaxVisitorContinueKind {
    if curDecl >= 0 { _ = closure(n) }
    return .visitChildren
  }
  /// Function values handed to a construction: unapplied functions (`X.make(for:)`, `make(for:)`, `X.make`) and
  /// parenthesized closures that return a value.
  func recordFunctionArgs(_ n: FunctionCallExprSyntax) {
    guard let name = calleeName(n), isUpper(name) else { return }
    for (i, a) in n.arguments.enumerated() {
      var e = a.expression
      if let t = e.as(TupleExprSyntax.self), t.elements.count == 1, let x = t.elements.first { e = x.expression }
      var fn = false
      if let d = e.as(DeclReferenceExprSyntax.self) { fn = d.argumentNames != nil }
      else if let m = e.as(MemberAccessExprSyntax.self) { fn = m.declName.argumentNames != nil || (m.base?.as(DeclReferenceExprSyntax.self).map { isUpper($0.baseName.text) } == true && !isUpper(m.declName.baseName.text)) }
      else if let c = e.as(ClosureExprSyntax.self) { fn = out.clos[closure(c)].rets != nil }
      guard fn, let ch = chain(e) else { continue }
      out.fargs.append(FArg(d: curDecl, l: pos(a).0, n: name, i: i, lb: a.label?.text, ch: ch))
    }
  }

  // ---- imports, macros ----
  override func visit(_ n: ImportDeclSyntax) -> SyntaxVisitorContinueKind {
    let testable = n.attributes.contains { $0.as(AttributeSyntax.self)?.attributeName.trimmedDescription == "testable" }
    out.imports.append(Import(m: n.path.map { $0.name.text }.joined(separator: "."), l: pos(n).0, testable: testable ? true : nil))
    return .skipChildren
  }
  override func visit(_ n: MacroExpansionDeclSyntax) -> SyntaxVisitorContinueKind { out.macros.append(Macro(n: n.macroName.text, l: pos(n).0, d: curDecl)); return .visitChildren }
  override func visit(_ n: MacroExpansionExprSyntax) -> SyntaxVisitorContinueKind { out.macros.append(Macro(n: n.macroName.text, l: pos(n).0, d: curDecl)); return .visitChildren }

  // ---- region / path / conditional of a node inside a declaration ----
  struct Context { var region: String?; var path: [String]; var cond: Bool; var arg: Bool = false }

  /// Where a call is reported: the member name for `base.member(...)` (a modifier chain starts many lines earlier).
  func callPos(_ f: FunctionCallExprSyntax) -> (Int, Int) {
    let c = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
    if let m = c.as(MemberAccessExprSyntax.self) { return pos(m.declName) }
    return pos(f)
  }

  func calleeName(_ f: FunctionCallExprSyntax) -> String? {
    let c = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
    // a bare lowercase call is an implicit-self method (`navigationDestination(for:)` inside `extension View`,
    // `present(vc, animated:)` inside a view controller) or a free function: name it like a method call
    if let d = c.as(DeclReferenceExprSyntax.self) { return isUpper(d.baseName.text) ? d.baseName.text : "." + d.baseName.text }
    if let m = c.as(MemberAccessExprSyntax.self) {
      if let b = m.base?.as(DeclReferenceExprSyntax.self), moduleQualifiers.contains(b.baseName.text) { return m.declName.baseName.text }
      if let b = m.base?.as(DeclReferenceExprSyntax.self), isUpper(b.baseName.text), isUpper(m.declName.baseName.text) { return m.declName.baseName.text }
      if let b = m.base?.as(DeclReferenceExprSyntax.self), b.baseName.text == "UIView", m.declName.baseName.text == "animate" { return "UIView.animate" }
      return "." + m.declName.baseName.text
    }
    return nil
  }

  /// Walk from a node up to its declaration boundary, collecting the enclosing constructions, the region and conditionality.
  func context(_ node: Syntax) -> Context {
    var path: [String] = []
    var inArg: Bool? = nil // for the innermost call recorded in path
    var region: String? = nil
    var cond = false
    var child = node
    var prev = node // the node below `child`: an argument (LabeledExpr) sits under LabeledExprList under the call
    var p = node.parent
    while let x = p {
      if x.is(MemberBlockSyntax.self) || x.is(SourceFileSyntax.self) || x.is(FunctionDeclSyntax.self) && atMemberLevel(x) || x.is(InitializerDeclSyntax.self) || x.is(PatternBindingSyntax.self) && atMemberLevel(x) { break }
      if x.is(IfExprSyntax.self) || x.is(SwitchCaseSyntax.self) || x.is(TernaryExprSyntax.self) || x.is(GuardStmtSyntax.self) { cond = true }
      if let f = x.as(FunctionCallExprSyntax.self), let name = calleeName(f) {
        // is `child` an argument / trailing closure of f (not its callee)? Arguments and additional trailing closures
        // are one level below their list node, so compare the element under the list.
        let el = (child.is(LabeledExprListSyntax.self) || child.is(MultipleTrailingClosureElementListSyntax.self)) ? prev : child
        let inArgs = f.arguments.contains { $0.id == el.id } || f.trailingClosure?.id == child.id || f.additionalTrailingClosures.contains { $0.id == el.id }
        if inArgs {
          // constructions and modifiers whose arguments contain the node: NavigationStack › List, .sheet2, .overlay
          if isUpper(name) || name.hasPrefix(".") {
            path.append(name)
            if inArg == nil { inArg = f.arguments.contains { $0.id == el.id } }
          }
          if region == nil {
            var label: String? = nil
            if let a = f.arguments.first(where: { $0.id == el.id }) { label = a.label?.text }
            if let a = f.additionalTrailingClosures.first(where: { $0.id == el.id }) { label = a.label.text }
            let isTrailing = f.trailingClosure?.id == child.id
            let (fl, fc) = callPos(f)
            if name == "NavigationLink" {
              if label == "destination" || (isTrailing && f.additionalTrailingClosures.contains { $0.label.text == "label" }) { region = "nav:NavigationLink@\(fl):\(fc)" }
              else { region = "label" }
            } else if name == "NavigationStack" && label == "destination" {
              // `NavigationStack(path:) { root } destination: { store in … }` (TCA stacks): the destination closure builds
              // the pushed screens, not the root
              region = "nav:NavigationStack@\(fl):\(fc)"
            } else if navDestCallees.contains(name) {
              if label == nil || label == "content" || label == "destination" { region = "nav:\(name)@\(fl):\(fc)" }
              else { region = "action" }
            } else if name == "Button" {
              let hasLabelClosure = f.additionalTrailingClosures.contains { $0.label.text == "label" } || f.arguments.contains { $0.label?.text == "action" }
              if label == "action" || (isTrailing && (f.additionalTrailingClosures.contains { $0.label.text == "label" } || !f.arguments.isEmpty && !f.arguments.contains { $0.label?.text == "action" })) { region = "action" }
              else if label == "label" || (isTrailing && hasLabelClosure) { region = "label" }
            } else if actionCallees.contains(name) {
              region = "action"
            }
          }
        }
      }
      prev = child
      child = x
      p = x.parent
    }
    return Context(region: region, path: path.reversed(), cond: cond, arg: inArg ?? false)
  }

  // ---- references ----
  func inIfConfig(_ n: some SyntaxProtocol) -> Bool {
    var p = n.parent
    while let x = p { if x.is(IfConfigClauseSyntax.self) { return true }; p = x.parent }
    return false
  }

  /// Inside an `await` of the same statement: the nearest await ancestor before a closure, a declaration or a statement boundary.
  func inAwait(_ node: Syntax) -> Bool {
    var p = node.parent
    while let x = p {
      if x.is(AwaitExprSyntax.self) { return true }
      if x.is(ClosureExprSyntax.self) || x.is(CodeBlockItemSyntax.self) || x.is(MemberBlockItemSyntax.self) || x.is(FunctionDeclSyntax.self) { return false }
      p = x.parent
    }
    return false
  }
  /// Inside a closure of the enclosing declaration.
  func inClosure(_ node: Syntax) -> Bool {
    var p = node.parent
    while let x = p {
      if x.is(ClosureExprSyntax.self) { return true }
      if x.is(FunctionDeclSyntax.self) || x.is(InitializerDeclSyntax.self) || x.is(AccessorDeclSyntax.self) || x.is(VariableDeclSyntax.self) || x.is(MemberBlockItemSyntax.self) { return false }
      p = x.parent
    }
    return false
  }
  func addRef(_ name: String, _ kind: String, _ node: some SyntaxProtocol, q: String? = nil, lbl: String? = nil, withContext: Bool = false) {
    let (l, c) = pos(node)
    var r = Ref(d: curDecl, n: name, k: kind, l: l, c: c, q: q, lbl: lbl)
    if inIfConfig(node) { r.pp = true }
    if (kind == "call" || kind == "mcall" || kind == "static" || kind == "construct") && inAwait(Syntax(node)) { r.aw = true; if inClosure(Syntax(node)) { r.cl = true } }
    if withContext || kind == "construct" || kind == "call" || kind == "mcall" || kind == "static" {
      let ctx = context(Syntax(node))
      r.r = ctx.region
      r.path = ctx.path.isEmpty ? nil : ctx.path
      r.cond = ctx.cond ? true : nil
      if ctx.arg { r.arg = true }
    }
    out.refs.append(r)
  }

  func typeRefs(_ t: TypeSyntax, region: String?) {
    // walk a type expression: IdentifierType / MemberType / generic args / optionals / arrays / some / any
    final class TV: SyntaxVisitor {
      var found: [(String, String?, Syntax)] = []
      override func visit(_ n: IdentifierTypeSyntax) -> SyntaxVisitorContinueKind {
        if n.parent?.as(MemberTypeSyntax.self)?.baseType.id != n.id { found.append((n.name.text, nil, Syntax(n))) }
        return .visitChildren
      }
      override func visit(_ n: MemberTypeSyntax) -> SyntaxVisitorContinueKind { found.append((n.name.text, n.baseType.trimmedDescription, Syntax(n))); return .visitChildren }
    }
    let v = TV(viewMode: .sourceAccurate)
    v.walk(t)
    for (n, q, node) in v.found { addRef(n, "type", node, q: q) }
  }

  var typeVisitedInDecl = Set<SyntaxIdentifier>()
  override func visit(_ n: TypeAnnotationSyntax) -> SyntaxVisitorContinueKind {
    // member-level annotations were added with their decl; locals (let x: Foo) are refs of the enclosing decl
    if !atMemberLevel(n) { typeRefs(n.type, region: nil) }
    return .skipChildren
  }
  override func visit(_ n: AsExprSyntax) -> SyntaxVisitorContinueKind { typeRefs(n.type, region: nil); return .visitChildren }
  override func visit(_ n: TypeExprSyntax) -> SyntaxVisitorContinueKind { typeRefs(n.type, region: nil); return .skipChildren }
  override func visit(_ n: IsExprSyntax) -> SyntaxVisitorContinueKind { typeRefs(n.type, region: nil); return .visitChildren }
  override func visit(_ n: GenericArgumentClauseSyntax) -> SyntaxVisitorContinueKind {
    if n.parent?.is(GenericSpecializationExprSyntax.self) == true { for a in n.arguments { if case .type(let t) = a.argument { typeRefs(t, region: nil) } } }
    return .skipChildren
  }
  override func visit(_ n: ClosureSignatureSyntax) -> SyntaxVisitorContinueKind {
    if case .parameterClause(let pc) = n.parameterClause { for p in pc.parameters { if let t = p.type { typeRefs(t, region: nil) } } }
    if let r = n.returnClause { typeRefs(r.type, region: nil) }
    return .skipChildren
  }
  override func visit(_ n: AttributeSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
  override func visit(_ n: InheritanceClauseSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
  override func visit(_ n: GenericParameterClauseSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
  override func visit(_ n: FunctionSignatureSyntax) -> SyntaxVisitorContinueKind { .skipChildren }
  override func visit(_ n: GenericWhereClauseSyntax) -> SyntaxVisitorContinueKind { .skipChildren }

  func argLabels(_ f: FunctionCallExprSyntax) -> String? {
    var s = f.arguments.map { ($0.label?.text ?? "_") + ":" }.joined()
    if f.trailingClosure != nil && f.arguments.isEmpty { s += "" }
    return s.isEmpty ? nil : s
  }

  override func visit(_ n: FunctionCallExprSyntax) -> SyntaxVisitorContinueKind {
    let callee = n.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? n.calledExpression
    let lbl = argLabels(n)
    if let d = callee.as(DeclReferenceExprSyntax.self) {
      if isUpper(d.baseName.text) { addRef(d.baseName.text, "construct", d, lbl: lbl) } else { addRef(d.baseName.text, "call", d, lbl: lbl) }
    } else if let m = callee.as(MemberAccessExprSyntax.self) {
      let member = m.declName.baseName.text
      if let b = m.base?.as(DeclReferenceExprSyntax.self) {
        let bn = b.baseName.text
        if moduleQualifiers.contains(bn) && isUpper(member) { addRef(member, "construct", m.declName, q: bn, lbl: lbl) }
        else if isUpper(bn) && isUpper(member) { addRef(member, "construct", m.declName, q: bn, lbl: lbl) } // Outer.Inner(...)
        else if isUpper(bn) { addRef(member, "static", m.declName, q: bn, lbl: lbl) } // Type.factory(...)
        else if bn == "self" || bn == "super" { addRef(member, "call", m.declName, q: bn, lbl: lbl) }
        else { addRef(member, "mcall", m.declName, q: bn, lbl: lbl) }
      } else if m.base == nil {
        addRef(member, "mcall", m.declName, q: ".", lbl: lbl) // implicit member: .init / .make / .sheet modifiers on implicit self
      } else if let inner = m.base?.as(MemberAccessExprSyntax.self), inner.base?.as(DeclReferenceExprSyntax.self)?.baseName.text == "self" {
        addRef(member, "mcall", m.declName, q: inner.declName.baseName.text, lbl: lbl)
      } else {
        addRef(member, "mcall", m.declName, q: m.base.map { String($0.trimmedDescription.prefix(60)) }, lbl: lbl)
      }
    }
    recordSite(n)
    recordFunctionArgs(n)
    if let m = n.calledExpression.as(MemberAccessExprSyntax.self), ["append", "insert"].contains(m.declName.baseName.text), let v = n.arguments.first?.expression {
      if let b = m.base?.as(DeclReferenceExprSyntax.self) { recordFlow("add", b.baseName.text, v) }
      else if let b = m.base?.as(MemberAccessExprSyntax.self), b.base?.as(DeclReferenceExprSyntax.self)?.baseName.text == "self" { recordFlow("add", b.declName.baseName.text, v) }
    }
    return .visitChildren
  }

  /// True when `e` is the root of a modifier chain that is a whole statement / return value / closure body item:
  /// `var body: some View { content }`, `WindowGroup { appDelegate.rootView }`, `return header.padding()`.
  func isStatementRoot(_ e: some SyntaxProtocol) -> Bool {
    var cur = Syntax(e)
    for _ in 0..<40 {
      guard let p = cur.parent else { return false }
      if let m = p.as(MemberAccessExprSyntax.self), m.base?.id == cur.id { cur = p; continue }
      if let f = p.as(FunctionCallExprSyntax.self), f.calledExpression.id == cur.id { cur = p; continue }
      if p.is(CodeBlockItemSyntax.self) || p.is(ReturnStmtSyntax.self) { return true }
      return false
    }
    return false
  }

  /// A property used as UI content: `content`, `self.header`, `appDelegate.rootView`, recorded with its context when it
  /// sits in a builder position (inside a container / destination, or as a statement root).
  func propRef(_ name: String, base: String?, _ node: some SyntaxProtocol) {
    let ctx = context(Syntax(node))
    if ctx.path.isEmpty && ctx.region == nil && !isStatementRoot(node) { return }
    let (l, c) = pos(node)
    out.refs.append(Ref(d: curDecl, n: name, k: "prop", l: l, c: c, q: base, r: ctx.region, path: ctx.path.isEmpty ? nil : ctx.path, cond: ctx.cond ? true : nil, arg: ctx.arg ? true : nil))
  }

  override func visit(_ n: DeclReferenceExprSyntax) -> SyntaxVisitorContinueKind {
    let name = n.baseName.text
    if !isUpper(name) {
      // bare property use (implicit self), not a callee, not a member name, not a closure parameter like $0
      let isMemberName = n.parent?.as(MemberAccessExprSyntax.self)?.declName.id == n.id
      let isBase = n.parent?.as(MemberAccessExprSyntax.self)?.base?.id == n.id
      let isCallee = n.parent?.as(FunctionCallExprSyntax.self)?.calledExpression.id == n.id
      if !isMemberName && !isBase && !isCallee && name != "self" && name != "super" && !name.hasPrefix("$") && curDecl >= 0 { propRef(name, base: nil, n) }
      return .visitChildren
    }
    // callee of a call is recorded by the call; `Foo` in `Foo.bar` is a static qualifier
    if let f = n.parent?.as(FunctionCallExprSyntax.self), f.calledExpression.id == n.id { return .visitChildren }
    if let g = n.parent?.as(GenericSpecializationExprSyntax.self), g.parent?.as(FunctionCallExprSyntax.self)?.calledExpression.id == g.id { return .visitChildren }
    if let m = n.parent?.as(MemberAccessExprSyntax.self), m.base?.id == n.id {
      if moduleQualifiers.contains(name) { return .visitChildren }
      let member = m.declName.baseName.text
      if let f = m.parent?.as(FunctionCallExprSyntax.self), f.calledExpression.id == m.id { return .visitChildren }
      addRef(name, "expr", n, q: nil)
      if member == "self" { return .visitChildren }
      addRef(member, "member", m.declName, q: name)
      return .visitChildren
    }
    addRef(name, "expr", n)
    return .visitChildren
  }

  override func visit(_ n: MemberAccessExprSyntax) -> SyntaxVisitorContinueKind {
    let member = n.declName.baseName.text
    guard !isUpper(member), curDecl >= 0 else { return .visitChildren }
    if let f = n.parent?.as(FunctionCallExprSyntax.self), f.calledExpression.id == n.id { return .visitChildren }
    if let b = n.base?.as(DeclReferenceExprSyntax.self), !isUpper(b.baseName.text) {
      propRef(member, base: b.baseName.text, n)
    }
    return .visitChildren
  }

  // assignments: `window.rootViewController = X()`, `viewControllers = [...]`
  override func visit(_ n: SequenceExprSyntax) -> SyntaxVisitorContinueKind {
    let els = Array(n.elements)
    if els.count >= 3, els[1].is(AssignmentExprSyntax.self) {
      var target: String? = nil
      var base: String? = nil
      if let m = els[0].as(MemberAccessExprSyntax.self) { target = m.declName.baseName.text; base = m.base?.trimmedDescription }
      else if let d = els[0].as(DeclReferenceExprSyntax.self) { target = d.baseName.text }
      if let t = target, base == nil || base == "self" {
        // `x = c ? a : b` (unfolded: [x, =, c, ?a, b]): both branches are assigned
        if els.count == 5, let te = els[3].as(UnresolvedTernaryExprSyntax.self) { recordFlow("set", t, te.thenExpression); recordFlow("set", t, ExprSyntax(els[4])) }
        else { recordFlow(els[2].is(ArrayExprSyntax.self) ? "add" : "set", t, ExprSyntax(els[2])) }
      }
      // delegate wiring: `tableView.delegate = self`, `searchController.searchResultsUpdater = self`
      let wiring = { (t: String) in t == "delegate" || t == "dataSource" || t.hasSuffix("Delegate") || t.hasSuffix("DataSource") || t == "searchResultsUpdater" }
      if let t = target, ["rootViewController", "viewControllers", "rootView", "contentViewController", "detailViewController", "presentedViewController", "windowLevel"].contains(t) || wiring(t) {
        let (l, c) = pos(n)
        let key = "=\(t)@\(l):\(c)"
        if siteSeen.insert(key).inserted { out.sites.append(Site(d: curDecl, callee: "=" + t, base: base, l: l, c: c, args: [describeArg(nil, ExprSyntax(els[2]))], r: context(Syntax(n)).region)) }
      } else if let t = target, isImplicitMember(ExprSyntax(els[2])) {
        // a route value set on navigation state: `router.presentedSheet = .addAccount`, `route = .detail(id: x)`
        let (l, c) = pos(n)
        let key = "=\(t)@\(l):\(c)"
        if siteSeen.insert(key).inserted { out.sites.append(Site(d: curDecl, callee: "=" + t, base: base, l: l, c: c, args: [describeArg(nil, ExprSyntax(els[2]))], r: context(Syntax(n)).region)) }
      }
    }
    return .visitChildren
  }

  /// `.case` or `.case(args)`: an enum value written with an implicit type (a member access with no base).
  func isImplicitMember(_ v: ExprSyntax) -> Bool {
    if let m = v.as(MemberAccessExprSyntax.self) { return m.base == nil && !isUpper(m.declName.baseName.text) }
    if let f = v.as(FunctionCallExprSyntax.self), let m = f.calledExpression.as(MemberAccessExprSyntax.self) { return m.base == nil && !isUpper(m.declName.baseName.text) }
    return false
  }

  func recordFlow(_ kind: String, _ name: String?, _ v: ExprSyntax) {
    if let arr = v.as(ArrayExprSyntax.self) { for el in arr.elements { recordFlow(kind == "ret" ? "ret" : "add", name, el.expression) }; return }
    if let f = v.as(IfExprSyntax.self) {
      for b in [f.body] { if b.statements.count == 1, let e = b.statements.first?.item.as(ExprSyntax.self) { recordFlow(kind, name, e) } }
      if case .codeBlock(let b)? = f.elseBody, b.statements.count == 1, let e = b.statements.first?.item.as(ExprSyntax.self) { recordFlow(kind, name, e) }
      if case .ifExpr(let x)? = f.elseBody { recordFlow(kind, name, ExprSyntax(x)) }
      return
    }
    if let s = v.as(SwitchExprSyntax.self) {
      for c in s.cases { if let k = c.as(SwitchCaseSyntax.self), k.statements.count == 1, let e = k.statements.first?.item.as(ExprSyntax.self) { recordFlow(kind, name, e) } }
      return
    }
    let a = describeArg(nil, v)
    let ch = useful(chain(v))
    if a.ident == nil && a.call == nil && a.cast == nil && (a.ctors ?? []).isEmpty && ch == nil { return }
    out.flows.append(Flow(d: curDecl, k: kind, n: name, l: pos(v).0, v: a, ch: ch))
  }

  /// A return belongs to the enclosing declaration unless a closure or a local function is in between.
  override func visit(_ n: ReturnStmtSyntax) -> SyntaxVisitorContinueKind {
    if let e = n.expression {
      var p = n.parent
      while let x = p { if x.is(ClosureExprSyntax.self) { return .visitChildren }; if x.is(FunctionDeclSyntax.self) || x.is(AccessorDeclSyntax.self) || x.is(AccessorBlockSyntax.self) { break }; p = x.parent }
      recordFlow("ret", nil, e)
    }
    return .visitChildren
  }

  /// A single-expression body returns that expression.
  override func visit(_ n: CodeBlockItemSyntax) -> SyntaxVisitorContinueKind {
    if let e = n.item.as(ExprSyntax.self), let list = n.parent?.as(CodeBlockItemListSyntax.self), list.count == 1, let holder = list.parent {
      if holder.is(AccessorBlockSyntax.self) || holder.is(CodeBlockSyntax.self) && (holder.parent?.is(FunctionDeclSyntax.self) == true || holder.parent?.is(AccessorDeclSyntax.self) == true) { recordFlow("ret", nil, e) }
    }
    return .visitChildren
  }

  func describeArg(_ label: String?, _ e0: ExprSyntax) -> Arg {
    var a = Arg(label: label, text: String(e0.trimmedDescription.prefix(100)))
    var e = e0
    if let t = e.as(TryExprSyntax.self) { e = t.expression }
    if let aw = e.as(AwaitExprSyntax.self) { e = aw.expression }
    if let s = e.as(SequenceExprSyntax.self) {
      let els = Array(s.elements)
      if els.count >= 3, els[1].is(UnresolvedAsExprSyntax.self), let te = els[2].as(TypeExprSyntax.self) { a.cast = te.type.trimmedDescription; e = els[0] }
      else if els.count >= 3, els[1].is(BinaryOperatorExprSyntax.self) { e = els[0] }
    }
    if let ase = e.as(AsExprSyntax.self) { a.cast = ase.type.trimmedDescription; e = ase.expression }
    if let o = e.as(OptionalChainingExprSyntax.self) { e = o.expression }
    if let f = e.as(ForceUnwrapExprSyntax.self) { e = f.expression }
    if let d = e.as(DeclReferenceExprSyntax.self) { if !isUpper(d.baseName.text) { a.ident = d.baseName.text } }
    if let m = e.as(MemberAccessExprSyntax.self) {
      if let b = m.base?.as(DeclReferenceExprSyntax.self), b.baseName.text == "self" { a.ident = m.declName.baseName.text }
      else if m.declName.baseName.text == "self", let b = m.base { a.typeSelf = b.trimmedDescription }
      else if let b = m.base?.as(DeclReferenceExprSyntax.self), isUpper(b.baseName.text) { a.call = m.declName.baseName.text; a.callBase = b.baseName.text }
    }
    if let f = e.as(FunctionCallExprSyntax.self) {
      let c = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
      if let d = c.as(DeclReferenceExprSyntax.self), !isUpper(d.baseName.text) { a.call = d.baseName.text }
      if let m = c.as(MemberAccessExprSyntax.self), !isUpper(m.declName.baseName.text) {
        a.call = m.declName.baseName.text
        a.callBase = m.base.map { String($0.trimmedDescription.prefix(60)) } ?? "."
      }
    }
    if e.is(ClosureExprSyntax.self) { a.closure = true }
    // alternatives (`c ? A() : B()`, `x ?? Y()`): kept as a chain so each one is followed
    if let ch = chain(e0), ch.first?.k == "alt" { a.ch = ch }
    // constructions anywhere inside the argument (closures included), outermost first
    final class CV: SyntaxVisitor {
      var names: [String] = []
      override func visit(_ n: FunctionCallExprSyntax) -> SyntaxVisitorContinueKind {
        let c = n.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? n.calledExpression
        if let d = c.as(DeclReferenceExprSyntax.self), isUpper(d.baseName.text) { names.append(d.baseName.text) }
        else if let m = c.as(MemberAccessExprSyntax.self), isUpper(m.declName.baseName.text), let b = m.base?.as(DeclReferenceExprSyntax.self) { names.append(moduleQualifiers.contains(b.baseName.text) ? m.declName.baseName.text : "\(b.baseName.text).\(m.declName.baseName.text)") }
        return .visitChildren
      }
    }
    let cv = CV(viewMode: .sourceAccurate)
    cv.walk(e0)
    if !cv.names.isEmpty { a.ctors = Array(cv.names.prefix(12)) }
    return a
  }

  func recordSite(_ n: FunctionCallExprSyntax) {
    guard let name = calleeName(n) else { return }
    // any container built around a root (project UINavigationController / UIHostingController subclasses included)
    let wrapsRoot = n.arguments.contains { ["rootViewController", "rootView"].contains($0.label?.text ?? "") }
    let localized = name == "String" && n.arguments.first?.label?.text == "localized"
    // a labeled metatype argument (`DemoItem(name:, controllerClass: X.self)`): pools of classes chosen from data
    let typeSelfArg = n.arguments.contains { $0.label != nil && $0.expression.trimmedDescription.hasSuffix(".self") }
    // a route value handed to navigation state: `path.append(.settings)`, `coordinator.handle(.detail(id))`. The receiver is
    // a plain property path, so modifier chains (`Text(x).font(.headline)`) are not recorded
    var routeValue = false
    if name.hasPrefix("."), let m = n.calledExpression.as(MemberAccessExprSyntax.self), let b = m.base?.trimmedDescription,
       b.range(of: "^(self\\.)?[a-z_][A-Za-z0-9_]*(\\.[a-z_][A-Za-z0-9_]*)*$", options: .regularExpression) != nil {
      routeValue = n.arguments.contains { isImplicitMember($0.expression) }
    }
    let ok = wrapsRoot || localized || typeSelfArg || routeValue || siteCallees.contains(name) || siteRegex.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil
    guard ok else { return }
    let (l, c) = callPos(n)
    var base: String? = nil
    if let m = (n.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? n.calledExpression).as(MemberAccessExprSyntax.self) { base = m.base.map { String($0.trimmedDescription.prefix(60)) } }
    var args = n.arguments.map { describeArg($0.label?.text, $0.expression) }
    if let tc = n.trailingClosure { args.append(describeArg("{}", ExprSyntax(tc))) }
    for t in n.additionalTrailingClosures { args.append(describeArg("{\(t.label.text)}", ExprSyntax(t.closure))) }
    out.sites.append(Site(d: curDecl, callee: name, base: base, l: l, c: c, args: args, r: context(Syntax(n)).region))
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Conditionally executed code. Code inside these spans does not run every time its enclosing code runs, so a
// relationship seen only there MAY happen. Kinds: if / case / ternary / guard-else / after-exit (the rest of a block
// after a guard or an early-exit if) / loop / short-circuit (right of && || ??) / optional-chain / pp (#if clause) /
// event (a closure run on a user or system event: Button action, .onAppear, .sheet content, .sink, UIAction) /
// iteration (a closure run per element: ForEach, .map, List(data)). Two kinds mean "cannot tell": closure (a closure
// handed to a function whose behaviour is unknown, a stored closure, a local function) and callback (completion).
let eventClosureCallees: Set<String> = [".onAppear", ".onDisappear", ".task", ".onTapGesture", ".onLongPressGesture", ".onChange", ".onReceive",
  ".onSubmit", ".refreshable", ".onDelete", ".onMove", ".onOpenURL", ".onContinueUserActivity", ".sink", ".handleEvents", ".then", ".done", ".catch",
  ".observeValues", ".observe", ".subscribe", ".bind", ".drive", ".addAction", "UIAction", ".onEnded", ".onKeyPress", ".dropDestination", ".onDrop",
  ".onHover", ".swipeActions", ".contextMenu", ".alert", ".confirmationDialog", ".sheet", ".fullScreenCover", ".popover", ".inspector",
  ".navigationDestination", ".onDismiss", ".addObserver", ".publisher", ".onReceiveValue", "Timer", ".scheduledTimer"]
let iterationClosureCallees: Set<String> = ["ForEach", ".map", ".compactMap", ".flatMap", ".filter", ".forEach", ".reduce", ".sorted", ".first", ".last",
  ".contains", ".allSatisfy", ".removeAll", ".min", ".max", ".firstIndex", ".lastIndex", ".drop", ".prefix", ".partition", ".split", "OutlineGroup", "Table"]
let runClosureCallees: Set<String> = ["withAnimation", "Task", ".async", ".asyncAfter", ".sync", "autoreleasepool", ".perform", ".performAndWait", ".run",
  ".transaction", ".animation", ".animate", "UIView.animate", ".performBatchUpdates", ".withLock", ".synchronized", ".performWithoutAnimation",
  "withTaskGroup", "withThrowingTaskGroup", "withCheckedContinuation", "withCheckedThrowingContinuation", ".addTask", "MainActor.run", ".write", ".read"]

final class CondSpans: SyntaxVisitor {
  let conv: SourceLocationConverter
  var spans: [String: [[Int]]] = [:]
  var lineFirst: [Int: Int] = [:]
  var lineLast: [Int: Int] = [:]
  init(_ conv: SourceLocationConverter, _ tree: SourceFileSyntax) {
    self.conv = conv
    super.init(viewMode: .sourceAccurate)
    for t in tree.tokens(viewMode: .sourceAccurate) where t.tokenKind != .endOfFile {
      let a = conv.location(for: t.positionAfterSkippingLeadingTrivia), b = conv.location(for: t.endPositionBeforeTrailingTrivia)
      if lineFirst[a.line] == nil || a.column < lineFirst[a.line]! { lineFirst[a.line] = a.column }
      if lineLast[b.line] == nil || b.column > lineLast[b.line]! { lineLast[b.line] = b.column }
    }
  }
  func add(_ kind: String, _ start: AbsolutePosition, _ end: AbsolutePosition) {
    let a = conv.location(for: start), b = conv.location(for: end)
    guard (a.line, a.column) < (b.line, b.column) else { return }
    let f = (a.column <= (lineFirst[a.line] ?? Int.max) ? 1 : 0) | (b.column >= (lineLast[b.line] ?? 0) ? 2 : 0)
    spans[kind, default: []].append([a.line, a.column, b.line, b.column, f])
  }
  func add(_ kind: String, _ n: some SyntaxProtocol) { add(kind, n.positionAfterSkippingLeadingTrivia, n.endPositionBeforeTrailingTrivia) }

  static func callee(_ f: FunctionCallExprSyntax) -> String? {
    let c = f.calledExpression.as(GenericSpecializationExprSyntax.self)?.expression ?? f.calledExpression
    if let d = c.as(DeclReferenceExprSyntax.self) { return isUpper(d.baseName.text) || ["withAnimation", "autoreleasepool", "withTaskGroup", "withThrowingTaskGroup", "withCheckedContinuation", "withCheckedThrowingContinuation"].contains(d.baseName.text) ? d.baseName.text : "." + d.baseName.text } // a bare lowercase call is an implicit-self method: `sheet(item:)` in a View extension
    if let m = c.as(MemberAccessExprSyntax.self) {
      if let b = m.base?.as(DeclReferenceExprSyntax.self), b.baseName.text == "UIView", m.declName.baseName.text == "animate" { return "UIView.animate" }
      if let b = m.base?.as(DeclReferenceExprSyntax.self), b.baseName.text == "MainActor", m.declName.baseName.text == "run" { return "MainActor.run" }
      if let b = m.base?.as(DeclReferenceExprSyntax.self), isUpper(b.baseName.text), isUpper(m.declName.baseName.text) { return m.declName.baseName.text }
      return "." + m.declName.baseName.text
    }
    return nil
  }

  /// A block that always leaves its enclosing scope: its last statement returns, throws, breaks or continues.
  func exits(_ b: CodeBlockSyntax) -> Bool {
    guard let last = b.statements.last?.item else { return false }
    if last.is(ReturnStmtSyntax.self) || last.is(ThrowStmtSyntax.self) || last.is(BreakStmtSyntax.self) || last.is(ContinueStmtSyntax.self) { return true }
    if let e = last.as(ExpressionStmtSyntax.self)?.expression ?? last.as(ExprSyntax.self), let call = e.as(FunctionCallExprSyntax.self),
       let n = CondSpans.callee(call), [".fatalError", ".preconditionFailure"].contains(n) { return true }
    return false
  }
  /// The statements after `stmt` in its block run only when `stmt` did not leave it.
  func afterExit(_ stmt: some SyntaxProtocol) {
    guard let item = stmt.parent?.as(CodeBlockItemSyntax.self) ?? stmt.parent?.parent?.as(CodeBlockItemSyntax.self),
          let list = item.parent?.as(CodeBlockItemListSyntax.self) else { return }
    var seen = false
    var first: CodeBlockItemSyntax? = nil
    for x in list { if seen { first = x; break }; if x.id == item.id { seen = true } }
    if let first, let last = list.last { add("after-exit", first.positionAfterSkippingLeadingTrivia, last.endPositionBeforeTrailingTrivia) }
  }

  override func visit(_ n: IfExprSyntax) -> SyntaxVisitorContinueKind {
    add("if", n.body)
    if let e = n.elseBody { add("if", e) }
    if n.elseBody == nil, exits(n.body) { afterExit(n) }
    return .visitChildren
  }
  override func visit(_ n: GuardStmtSyntax) -> SyntaxVisitorContinueKind { add("guard-else", n.body); afterExit(n); return .visitChildren }
  override func visit(_ n: SwitchCaseSyntax) -> SyntaxVisitorContinueKind { add("case", n.statements); return .visitChildren }
  override func visit(_ n: TernaryExprSyntax) -> SyntaxVisitorContinueKind { add("ternary", n.thenExpression); add("ternary", n.elseExpression); return .visitChildren }
  override func visit(_ n: ForStmtSyntax) -> SyntaxVisitorContinueKind { add("loop", n.body); return .visitChildren }
  override func visit(_ n: WhileStmtSyntax) -> SyntaxVisitorContinueKind { add("loop", n.body); return .visitChildren }
  override func visit(_ n: IfConfigClauseSyntax) -> SyntaxVisitorContinueKind { if let e = n.elements { add("pp", e) }; return .visitChildren }
  override func visit(_ n: InfixOperatorExprSyntax) -> SyntaxVisitorContinueKind {
    if let op = n.operator.as(BinaryOperatorExprSyntax.self), ["&&", "||", "??"].contains(op.operator.text) { add("short-circuit", n.rightOperand) }
    return .visitChildren
  }
  override func visit(_ n: SequenceExprSyntax) -> SyntaxVisitorContinueKind {
    // unfolded operator sequences: everything right of the first && || ?? is evaluated only sometimes
    let els = Array(n.elements)
    if let i = els.firstIndex(where: { $0.as(BinaryOperatorExprSyntax.self).map { ["&&", "||", "??"].contains($0.operator.text) } ?? false }), i + 1 < els.count {
      add("short-circuit", els[i + 1].positionAfterSkippingLeadingTrivia, els.last!.endPositionBeforeTrailingTrivia)
    }
    return .visitChildren
  }
  override func visit(_ n: OptionalChainingExprSyntax) -> SyntaxVisitorContinueKind {
    // `a?.b(c)`: everything after the `?` in the postfix chain runs only when `a` is not nil
    var top = Syntax(n)
    while let p = top.parent {
      if let m = p.as(MemberAccessExprSyntax.self), m.base?.id == top.id { top = p; continue }
      if let f = p.as(FunctionCallExprSyntax.self), f.calledExpression.id == top.id { top = p; continue }
      if let s = p.as(SubscriptCallExprSyntax.self), s.calledExpression.id == top.id { top = p; continue }
      if p.is(OptionalChainingExprSyntax.self) || p.is(ForceUnwrapExprSyntax.self) || p.is(PostfixOperatorExprSyntax.self) { top = p; continue }
      break
    }
    if top.id != n.id { add("optional-chain", n.questionMark.endPositionBeforeTrailingTrivia, top.endPositionBeforeTrailingTrivia) }
    return .visitChildren
  }
  override func visit(_ n: FunctionDeclSyntax) -> SyntaxVisitorContinueKind {
    // a local function runs only when called
    if let b = n.body, n.parent?.parent?.is(CodeBlockItemListSyntax.self) == true { add("closure", b) }
    return .visitChildren
  }
  override func visit(_ n: ClosureExprSyntax) -> SyntaxVisitorContinueKind {
    if let k = closureKind(n) { add(k, n) }
    return .visitChildren
  }

  /// How a closure runs relative to the code that writes it; nil = every time (immediately invoked, a view builder).
  func closureKind(_ n: ClosureExprSyntax) -> String? {
    guard let p = n.parent else { return "closure" }
    if let f = p.as(FunctionCallExprSyntax.self), f.calledExpression.id == n.id { return nil } // { ... }()
    var call: FunctionCallExprSyntax? = nil
    var label: String? = nil
    var trailing = false
    if let f = p.as(FunctionCallExprSyntax.self), f.trailingClosure?.id == n.id { call = f; trailing = true }
    else if let a = p.as(LabeledExprSyntax.self), let f = a.parent?.parent?.as(FunctionCallExprSyntax.self) { call = f; label = a.label?.text }
    else if let a = p.as(MultipleTrailingClosureElementSyntax.self), let f = a.parent?.parent?.as(FunctionCallExprSyntax.self) { call = f; label = a.label.text }
    guard let f = call, let name = CondSpans.callee(f) else { return "closure" }
    let argLabels = Set(f.arguments.compactMap { $0.label?.text })
    let extraLabels = Set(f.additionalTrailingClosures.map { $0.label.text })
    if let l = label {
      if l == "label" || l == "content" && !eventClosureCallees.contains(name) { return iterationClosureCallees.contains(name) ? "iteration" : nil }
      if ["action", "handler", "onDismiss", "onTap", "perform", "primaryAction"].contains(l) { return "event" }
      if l == "destination" { return "event" }
      if l.hasPrefix("completion") || l == "onCompletion" || l == "onFailure" || l == "onSuccess" { return "callback" }
    }
    if name == "Button" || name == "NavigationLink" {
      if trailing {
        let isLabel = name == "Button" ? (argLabels.contains("action") && !extraLabels.contains("label")) : (argLabels.contains("value") || argLabels.contains("destination"))
        return isLabel ? nil : "event"
      }
      return nil
    }
    if eventClosureCallees.contains(name) { return "event" }
    if iterationClosureCallees.contains(name) { return "iteration" }
    if name == "List" && f.arguments.first.map({ $0.label == nil }) == true { return "iteration" }
    if runClosureCallees.contains(name) { return nil }
    if isUpper(name) { return nil } // a type's initializer: SwiftUI view builders, containers
    return "closure"
  }
}

// ---------------------------------------------------------------------------------------------------------------
final class Slots: @unchecked Sendable {
  private var lines: [Data]
  private let lock = NSLock()
  init(_ n: Int) { lines = Array(repeating: Data(), count: n) }
  func set(_ i: Int, _ d: Data) { lock.lock(); lines[i] = d; lock.unlock() }
  var all: [Data] { lock.lock(); defer { lock.unlock() }; return lines }
}

let argv = CommandLine.arguments.dropFirst()
guard let root = argv.first else { FileHandle.standardError.write("usage: swiftsyntax-extract <root> < files\n".data(using: .utf8)!); exit(2) }
var files: [String] = []
while let line = readLine() { if !line.isEmpty { files.append(line) } }
let t0 = Date()
let stdoutH = FileHandle.standardOutput
let chunk = 128
var start = 0
while start < files.count {
  let part = Array(files[start..<min(start + chunk, files.count)])
  let slots = Slots(part.count)
  DispatchQueue.concurrentPerform(iterations: part.count) { i in
    autoreleasepool {
      let path = part[i]
      let rel = path.hasPrefix(root + "/") ? String(path.dropFirst(root.count + 1)) : path
      var line: Data
      if let data = FileManager.default.contents(atPath: path), let src = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
        let tree = Parser.parse(source: src)
        let conv = SourceLocationConverter(fileName: rel, tree: tree)
        var fo = FileOut(file: rel, loc: src.utf8.reduce(0) { $1 == 10 ? $0 + 1 : $0 } + 1)
        fo.head = String(src.prefix(600))
        let v = Extractor(fo, conv)
        v.walk(tree)
        v.out.errors = tree.hasError
        let cs = CondSpans(conv, tree)
        cs.walk(tree)
        v.out.cs = cs.spans
        let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
        line = (try? enc.encode(v.out)) ?? Data("{\"file\":\"\(rel)\",\"failed\":true}".utf8)
      } else {
        line = Data("{\"file\":\"\(rel)\",\"failed\":true}".utf8)
      }
      line.append(0x0A)
      slots.set(i, line)
    }
  }
  for d in slots.all { stdoutH.write(d) }
  start += chunk
}
FileHandle.standardError.write(String(format: "swiftsyntax-extract: %d files in %.0f ms\n", files.count, Date().timeIntervalSince(t0) * 1000).data(using: .utf8)!)
