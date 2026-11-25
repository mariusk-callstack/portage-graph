# Mechanical truth for the iOS ontology round: an independent text scan of Swift sources, Objective-C headers,
# storyboards and project files. It shares no code with Portage Graph. Run with `python3 -I truth/scan.py <root> <slug> <out.json>`.
#
# What it computes per repo: every concrete Swift type (class, struct, enum, actor) with its module-free qualified name
# (Outer.Inner) and file, its declared supertypes (inheritance clause + extensions), a transitive closure over
# project-declared supertypes (Swift, plus Objective-C @interface classes), and from that the mechanical concepts of SPEC.md.
# Properties: @IBOutlet and @Entry. Storyboard scenes with customClass. File-type concepts.
import os, re, sys, json, hashlib, subprocess, collections, time

SKIP_DIRS = {".git", ".portage", ".build", "DerivedData", "Pods", "node_modules", "SourcePackages", ".swiftpm", "Carthage", "xcuserdata"}

# ---------------------------------------------------------------- Swift lexing: blank comments and string literals (keep newlines)
def strip_swift(s):
    out = []; i = 0; n = len(s)
    def blank(a, b):
        out.append(re.sub(r"[^\n]", " ", s[a:b]))
    while i < n:
        c = s[i]
        if c == "/" and i + 1 < n and s[i + 1] == "/":
            j = s.find("\n", i); j = n if j < 0 else j; blank(i, j); i = j; continue
        if c == "/" and i + 1 < n and s[i + 1] == "*":
            depth = 1; j = i + 2
            while j < n and depth:
                if s.startswith("/*", j): depth += 1; j += 2
                elif s.startswith("*/", j): depth -= 1; j += 2
                else: j += 1
            blank(i, j); i = j; continue
        if c == '"' or (c == "#" and re.match(r'#+"', s[i:i + 8])):
            # raw string delimiter
            m = re.match(r'(#*)("""|")', s[i:i + 12]); hashes = m.group(1); q = m.group(2)
            close = q + hashes; j = i + len(hashes) + len(q)
            out.append(s[i:j])
            start = j
            while j < n:
                if s.startswith(close, j): break
                if s[j] == "\\" and not hashes:
                    if j + 1 < n and s[j + 1] == "(":  # interpolation: skip balanced parens (strings inside are rare enough)
                        depth = 0; k = j + 1
                        while k < n:
                            if s[k] == "(": depth += 1
                            elif s[k] == ")":
                                depth -= 1
                                if depth == 0: break
                            elif s[k] == "\n" and q == '"': break
                            k += 1
                        j = k + 1; continue
                    j += 2; continue
                if q == '"' and s[j] == "\n": break  # unterminated single-line string: stop at end of line
                j += 1
            blank(start, j); out.append(s[j:j + len(close)] if s.startswith(close, j) else ""); i = j + (len(close) if s.startswith(close, j) else 0); continue
        out.append(c); i += 1
    return "".join(out)

TOK = re.compile(r"@?[A-Za-z_][A-Za-z_0-9]*|[{}()<>\[\]:,;=&.~?!]|->|\S")
MODIFIERS = {"public", "private", "fileprivate", "internal", "open", "final", "indirect", "nonisolated", "package", "distributed",
             "static", "override", "required", "convenience", "lazy", "weak", "unowned", "dynamic", "mutating", "nonmutating", "optional", "isolated", "consuming", "borrowing", "unsafe"}
TYPE_KW = {"class", "struct", "enum", "protocol", "actor", "extension"}

def parse_swift(text):
    """Returns (decls, extensions, aliases, props) with offsets on the stripped text."""
    toks = [(m.group(0), m.start(), m.end()) for m in TOK.finditer(text)]
    decls, exts, aliases, props = [], [], [], []
    stack = []  # entries: dict(kind='type'|'other', qual=..., rec=...)
    pending = []  # attributes seen since the last ordinary token
    i = 0; n = len(toks)
    def scope_qual():
        for e in reversed(stack):
            if e["kind"] == "type": return e["qual"], e
        return "", None
    while i < n:
        t, a, b = toks[i]
        if t.startswith("@") and len(t) > 1:
            name = t[1:]
            j = i + 1
            # qualified attribute (@Observation.Observable)
            while j + 1 < n and toks[j][0] == "." and toks[j][1] == toks[j - 1][2]: name = toks[j + 1][0]; j += 2
            if j < n and toks[j][0] == "(" and toks[j][1] == toks[j - 1][2]:
                depth = 0
                while j < n:
                    if toks[j][0] == "(": depth += 1
                    elif toks[j][0] == ")":
                        depth -= 1
                        if depth == 0: j += 1; break
                    j += 1
            pending.append(name); i = j; continue
        if t in MODIFIERS:
            if i + 3 < n and toks[i + 1][0] == "(" and toks[i + 2][0] in ("set", "get") and toks[i + 3][0] == ")": i += 4
            else: i += 1
            continue
        if t in TYPE_KW and i + 1 < n and re.match(r"[A-Za-z_]", toks[i + 1][0]) and toks[i + 1][0] not in ("func", "var", "let", "subscript", "init", "deinit", "case", "typealias", "in", "where", "is", "as") and toks[i + 1][0] not in MODIFIERS and not (i > 0 and toks[i - 1][0] in (".", "import")):
            kind = t
            j = i + 1; name = toks[j][0]; j += 1
            while j + 1 < n and toks[j][0] == "." and re.match(r"[A-Za-z_]", toks[j + 1][0]): name += "." + toks[j + 1][0]; j += 2
            # generic params
            if j < n and toks[j][0] == "<":
                depth = 0
                while j < n:
                    if toks[j][0] == "<": depth += 1
                    elif toks[j][0] == ">":
                        depth -= 1
                        if depth == 0: j += 1; break
                    elif toks[j][0] in ("{", ";"): break
                    j += 1
            supers = []
            ok = True
            if j < n and toks[j][0] == ":":
                j += 1; cur = []; depth = 0
                while j < n:
                    tt = toks[j][0]
                    if tt in ("<", "("): depth += 1
                    elif tt in (">", ")"): depth -= 1
                    elif depth <= 0 and tt in ("{", "where", ";"): break
                    elif depth <= 0 and tt == "}": ok = False; break
                    if depth <= 0 and tt == ",": supers.append(cur); cur = []
                    else: cur.append(tt)
                    j += 1
                if cur: supers.append(cur)
            # skip a where clause up to the brace
            k = j; depth = 0
            while k < n and toks[k][0] != "{":
                if toks[k][0] in (";", "}", "import", "func", "var", "let", "return", "case", "struct", "enum", "extension", "actor", "typealias", "init"): ok = False; break
                k += 1
            if not ok or k >= n: pending = []; i = j; continue
            sup_names = []
            for parts in supers:
                # parts is a token list of one inheritance item: drop generics, attributes, ~Copyable, `any`; split &
                item = []; depth = 0
                for tt in parts:
                    if tt in ("<", "("): depth += 1; continue
                    if tt in (">", ")"): depth -= 1; continue
                    if depth > 0: continue
                    item.append(tt)
                s = " ".join(item)
                for comp in s.split("&"):
                    comp = re.sub(r"@\w+", "", comp).replace(" ", "").replace("any", "", 1) if comp.strip().startswith("any ") else re.sub(r"@\w+", "", comp).replace(" ", "")
                    if not comp or comp.startswith("~") or comp in ("class",): continue
                    if re.match(r"^[A-Za-z_][\w.]*$", comp): sup_names.append(comp)
            parent_qual, parent_e = scope_qual()
            body_open = toks[k][1]
            if kind == "extension":
                rec = {"target": name, "supers": sup_names, "attrs": list(pending), "off": a, "body": body_open, "scope": parent_qual}
                exts.append(rec)
                stack.append({"kind": "type", "qual": name if not parent_qual else parent_qual + "." + name, "rec": rec, "ext": True})
            else:
                qual = name if not parent_qual else parent_qual + "." + name
                rec = {"kind": kind, "qual": qual, "simple": name.split(".")[-1], "parent": parent_qual, "supers": sup_names, "attrs": list(pending), "off": a, "body": body_open, "tests": 0}
                decls.append(rec)
                stack.append({"kind": "type", "qual": qual, "rec": rec, "ext": False})
            pending = []; i = k + 1; continue
        if t == "typealias" and i + 2 < n:
            name = toks[i + 1][0]; j = i + 2
            if j < n and toks[j][0] == "<":
                depth = 0
                while j < n:
                    if toks[j][0] == "<": depth += 1
                    elif toks[j][0] == ">":
                        depth -= 1
                        if depth == 0: j += 1; break
                    j += 1
            if j < n and toks[j][0] == "=":
                j += 1; target = []; depth = 0
                while j < n and toks[j][1] < len(text):
                    tt = toks[j][0]
                    if tt == "<": depth += 1
                    elif tt == ">": depth -= 1
                    elif depth == 0 and (tt in ("{", "}", ";") or text.count("\n", toks[j - 1][2], toks[j][1]) > 0): break
                    if depth == 0 and tt not in ("<", ">"): target.append(tt)
                    j += 1
                pq, _ = scope_qual()
                comps = [c for c in "".join(target).replace("any", "").split("&") if re.match(r"^[A-Za-z_][\w.]*$", c)]
                aliases.append({"qual": name if not pq else pq + "." + name, "simple": name, "parent": pq, "targets": comps, "off": a})
                i = j; pending = []; continue
        if t in ("var", "let") and i + 1 < n:
            pq, e = scope_qual()
            if e is not None and ("IBOutlet" in pending or "Entry" in pending):
                pname = toks[i + 1][0]
                if re.match(r"^[A-Za-z_]\w*$", pname):
                    props.append({"owner": pq, "name": pname, "attrs": list(pending), "off": a, "inExt": e["ext"], "extTarget": e["rec"].get("target") if e["ext"] else None})
            pending = []; i += 1; continue
        if t == "func":
            pq, e = scope_qual()
            if e is not None and "Test" in pending and not e["ext"]:
                e["rec"]["tests"] += 1
            elif e is not None and "Test" in pending and e["ext"]:
                e["rec"].setdefault("tests", 0); e["rec"]["tests"] += 1
            pending = []; i += 1; continue
        if t == "{": stack.append({"kind": "other"}); pending = []; i += 1; continue
        if t == "}":
            if stack:
                e = stack.pop()
                if e["kind"] == "type": e["rec"]["end"] = a
            pending = []; i += 1; continue
        if t in ("main",):
            i += 1; continue
        pending = []; i += 1
    return decls, exts, aliases, props

IMPORT = re.compile(r"^\s*(?:@\w+(?:\([^)]*\))?\s+)*import\s+(?:class |struct |enum |protocol |func |typealias |var |let )?([\w]+)", re.M)
OBJC_PROTOCOL = re.compile(r"@protocol\s+(\w+)\b(?!\s*[;,])")  # a declaration; not `@protocol X;` / `@protocol A, B;` / `@protocol(X)`
OBJC_IFACE = re.compile(r"@interface\s+(\w+)\s*(?:<[^>]*>)?\s*:\s*(\w+)(?:\s*<([^>]*)>)?")

# ---------------------------------------------------------------- framework knowledge (public API facts, not project facts)
FW_PARENT = {}
def fw(parent, *children):
    for c in children: FW_PARENT[c] = parent
fw("UIViewController", "UINavigationController", "UITabBarController", "UITableViewController", "UICollectionViewController", "UIPageViewController",
   "UISplitViewController", "UIHostingController", "UIAlertController", "UISearchController", "UIDocumentPickerViewController", "UIActivityViewController",
   "UIInputViewController", "UIDocumentBrowserViewController", "UIFontPickerViewController", "UIColorPickerViewController", "UIReferenceLibraryViewController",
   "UICloudSharingController", "SFSafariViewController", "AVPlayerViewController", "QLPreviewController", "PHPickerViewController", "CNContactViewController",
   "CNContactPickerViewController", "EKEventViewController", "ASDKViewController", "ASViewController", "SKStoreProductViewController", "VNDocumentCameraViewController",
   "PKAddPassesViewController", "UIDocumentViewController", "UIActivityViewController", "SLComposeServiceViewController", "MSMessagesAppViewController", "UIHostingController")
fw("UINavigationController", "UIImagePickerController", "UIVideoEditorController", "MFMailComposeViewController", "MFMessageComposeViewController", "EKEventEditViewController", "GKGameCenterViewController")
fw("UIView", "UIControl", "UIScrollView", "UITableViewCell", "UICollectionReusableView", "UITableViewHeaderFooterView", "UILabel", "UIImageView", "UIStackView",
   "UIVisualEffectView", "UIActivityIndicatorView", "UIProgressView", "UINavigationBar", "UIToolbar", "UITabBar", "UISearchBar", "UIWindow", "UIInputView",
   "UIPickerView", "UIPopoverBackgroundView", "MKMapView", "MKAnnotationView", "WKWebView", "SKView", "SCNView", "MTKView", "ARView", "GLKView", "PDFView", "LPLinkView",
   "UIListContentView", "UIContentUnavailableView", "PHLivePhotoView", "AVRoutePickerView", "UIBackgroundConfiguration")
fw("UIControl", "UIButton", "UISwitch", "UISlider", "UISegmentedControl", "UITextField", "UIStepper", "UIPageControl", "UIDatePicker", "UIColorWell", "UIRefreshControl", "ASAuthorizationAppleIDButton")
fw("UIButton", "PKPaymentButton")
fw("UITextField", "UISearchTextField")
fw("UIScrollView", "UITableView", "UICollectionView", "UITextView", "PKCanvasView")
fw("UICollectionReusableView", "UICollectionViewCell")
fw("UICollectionViewCell", "UICollectionViewListCell")
fw("MKAnnotationView", "MKMarkerAnnotationView", "MKPinAnnotationView")
fw("SCNView", "ARSCNView")
fw("ASDisplayNode", "ASCellNode", "ASTextNode", "ASTextNode2", "ASImageNode", "ASControlNode", "ASScrollNode", "ASTableNode", "ASCollectionNode", "ASEditableTextNode", "ASVideoPlayerNode")
fw("ASImageNode", "ASNetworkImageNode", "ASMapNode")
fw("ASNetworkImageNode", "ASMultiplexImageNode", "ASVideoNode")
fw("ASControlNode", "ASButtonNode")
fw("ASCollectionNode", "ASPagerNode")
fw("ASCellNode", "ASTextCellNode")
fw("XCTestCase", "FBSnapshotTestCase", "QuickSpec", "KIFTestCase")
fw("UITableViewDataSource", "UITableViewDiffableDataSource")
fw("UICollectionViewDataSource", "UICollectionViewDiffableDataSource")

SWIFTUI_STYLES = {"ButtonStyle", "PrimitiveButtonStyle", "LabelStyle", "ToggleStyle", "TextFieldStyle", "ProgressViewStyle", "GaugeStyle", "MenuStyle",
                  "GroupBoxStyle", "DisclosureGroupStyle", "ControlGroupStyle", "NavigationSplitViewStyle", "LabeledContentStyle", "PickerStyle", "ListStyle",
                  "TabViewStyle", "DatePickerStyle", "IndexViewStyle", "FormStyle", "TableStyle", "MenuButtonStyle", "WindowStyle", "ShapeStyle", "SignInWithAppleButtonStyle"}
SWIFTUI_SHAPES = {"Shape", "InsettableShape", "Layout"}
GRDB_PROTOCOLS = {"FetchableRecord", "PersistableRecord", "MutablePersistableRecord", "TableRecord", "EncodableRecord", "BaseMutablePersistableRecord"}

def concepts_for(d, names, file_imports, tca_project_reducer):
    """names: framework-visible ancestor names (unresolved in project Swift, ObjC-declared, plus framework chain)."""
    c = set(); k = d["kind"]; attrs = set(d["attrs"])
    if k == "protocol": return c  # truth is about concrete types only
    def has(*xs): return any(x in names for x in xs)
    if has("View"): c.add("ui.swiftui")
    if has("ViewModifier"): c.add("ui.swiftui.modifier")
    if names & SWIFTUI_STYLES or names & SWIFTUI_SHAPES: c.add("ui.swiftui.style")
    if names & SWIFTUI_STYLES: c.add("ui.swiftui.style~style-only")
    if has("App") and ("main" in attrs or "SwiftUI" in file_imports): c.add("ios.swiftui.app")
    if has("Scene") and "SwiftUI" in file_imports: c.add("ios.swiftui.scene")
    if has("EnvironmentKey"): c.add("ios.swiftui.environment-key")
    if has("PreferenceKey"): c.add("ios.swiftui.preference-key")
    if has("UIViewRepresentable", "UIViewControllerRepresentable", "NSViewRepresentable", "NSViewControllerRepresentable"): c.add("ios.uikit.representable")
    if has("UIViewController"): c.add("ios.uikit.view-controller")
    for root, cid in (("UINavigationController", "navigation"), ("UITabBarController", "tab-bar"), ("UITableViewController", "table"),
                      ("UICollectionViewController", "collection"), ("UIPageViewController", "page"), ("UISplitViewController", "split")):
        if has(root): c.add("ios.uikit.view-controller." + cid)
    if has("UIHostingController"): c.add("ios.uikit.hosting-controller")
    if has("UIView"): c.add("ios.uikit.view")
    for root, cid in (("UITableViewCell", "table-cell"), ("UICollectionViewCell", "collection-cell"), ("UIControl", "control"), ("UIScrollView", "scroll")):
        if has(root): c.add("ios.uikit.view." + cid)
    if has("UIApplicationDelegate"): c.add("ios.uikit.app-delegate")
    if has("UIWindowSceneDelegate", "UISceneDelegate"): c.add("ios.uikit.scene-delegate")
    if any(re.match(r"^(UI|NS|URLSession|XMLParser|FileManager|Stream|Port|NetService)\w*Delegate$", x) for x in names): c.add("ios.uikit.delegate")
    if any(x.endswith("Delegate") for x in names): c.add("ios.uikit.delegate~any-external")
    if any(re.match(r"^(UI|NS)\w*DataSource(Prefetching)?$", x) for x in names): c.add("ios.uikit.data-source")
    if any(x.endswith("DataSource") or x.endswith("DataSourcePrefetching") for x in names): c.add("ios.uikit.data-source~any-external")
    if has("ASDisplayNode"): c.add("ios.texture.node")
    if has("ObservableObject"): c.add("ios.combine.observable-object")
    if "Observable" in attrs: c.add("ios.observation.observable")
    if k == "actor": c.add("swift.actor")
    if "MainActor" in attrs: c.add("swift.isolation.main-actor")
    if has("Codable", "Decodable", "Encodable"): c.add("swift.codable")
    if "Model" in attrs and "SwiftData" in file_imports: c.add("ios.swiftdata.model")
    if has("NSManagedObject"): c.add("ios.coredata.entity")
    if names & GRDB_PROTOCOLS or (has("Record") and "GRDB" in file_imports): c.add("ios.grdb.record")
    if "Reducer" in attrs or (has("Reducer", "ReducerProtocol") and ("ComposableArchitecture" in file_imports or tca_project_reducer)): c.add("ios.tca.reducer")
    if "DependencyClient" in attrs: c.add("ios.tca.dependency-client")
    if has("XCTestCase"): c.add("ios.xctest.case")
    if "Suite" in attrs or d.get("tests", 0) > 0: c.add("ios.swift-testing.suite")
    return c

FILE_CONCEPTS = [
    ("resource.asset-catalog", lambda p, isdir: isdir and p.endswith(".xcassets")),
    ("resource.strings", lambda p, isdir: not isdir and p.endswith((".strings", ".stringsdict", ".xcstrings"))),
    ("resource.storyboard", lambda p, isdir: not isdir and p.endswith(".storyboard")),
    ("resource.xib", lambda p, isdir: not isdir and p.endswith(".xib")),
    ("resource.shader", lambda p, isdir: not isdir and p.endswith(".metal")),
    ("build.info-plist", lambda p, isdir: not isdir and re.search(r"(^|/|[-_ ])Info\.plist$", p) is not None),
    ("build.entitlements", lambda p, isdir: not isdir and p.endswith(".entitlements")),
    ("build.xcconfig", lambda p, isdir: not isdir and p.endswith(".xcconfig")),
    ("build.storekit", lambda p, isdir: not isdir and p.endswith(".storekit")),
    ("build.test-plan", lambda p, isdir: not isdir and p.endswith(".xctestplan")),
    ("ios.coredata.model", lambda p, isdir: isdir and p.endswith(".xcdatamodeld")),
]
LEAF_DIRS = (".xcassets", ".xcdatamodeld", ".storyboardc", ".xcodeproj", ".xcworkspace", ".playground", ".bundle", ".framework", ".xcframework")

SCENE = re.compile(r"<scene\b[^>]*sceneID=\"([^\"]+)\"[^>]*>(.*?)</scene>", re.S)
CTRL = re.compile(r"<(\w*(?:[cC]ontroller))\b([^>]*)>")
ATTR_RE = lambda k: re.compile(k + r"=\"([^\"]*)\"")

def main(root, slug, out_path):
    t0 = time.time()
    root = os.path.abspath(root)
    swift, objc, sbs, xibs, file_items = [], [], [], [], collections.defaultdict(list)
    infoplist_refs = set()
    for dp, dn, fn in os.walk(root):
        rel_dp = os.path.relpath(dp, root)
        dn[:] = sorted(d for d in dn if d not in SKIP_DIRS and not (d == "Checkouts" and dp.endswith("Carthage")))
        keep = []
        for d in dn:
            rp = os.path.normpath(os.path.join(rel_dp, d))
            for cid, f in FILE_CONCEPTS:
                if f(rp, True): file_items[cid].append(rp)
            if not d.endswith(LEAF_DIRS): keep.append(d)
        dn[:] = keep
        for f in sorted(fn):
            rp = os.path.normpath(os.path.join(rel_dp, f))
            for cid, fc in FILE_CONCEPTS:
                if fc(rp, False): file_items[cid].append(rp)
            if f.endswith(".swift"): swift.append(rp)
            elif f.endswith((".h", ".m", ".mm")): objc.append(rp)
            elif f.endswith(".storyboard"): sbs.append(rp)
            elif f.endswith(".xib"): xibs.append(rp)
            elif f == "project.pbxproj" or f.endswith(".xcconfig"):
                try: txt = open(os.path.join(dp, f), encoding="utf8", errors="ignore").read()
                except Exception: continue
                base = os.path.dirname(dp) if f == "project.pbxproj" else dp  # pbxproj lives in X.xcodeproj/; SRCROOT is its parent
                for m in re.finditer(r"INFOPLIST_FILE\s*=\s*\"?([^\";\n]+)\"?", txt):
                    v = m.group(1).strip().replace("$(SRCROOT)/", "").replace("${SRCROOT}/", "").replace("$(PROJECT_DIR)/", "")
                    if "$" in v: continue
                    cand = os.path.normpath(os.path.join(os.path.relpath(base, root), v))
                    if os.path.isfile(os.path.join(root, cand)): infoplist_refs.add(cand)
    for p in sorted(infoplist_refs):
        if p not in file_items["build.info-plist"]: file_items["build.info-plist"].append(p)

    # ---- Swift
    all_decls, all_exts, all_aliases, all_props = [], [], [], []
    file_imports = {}
    for rp in swift:
        try: src = open(os.path.join(root, rp), encoding="utf8", errors="ignore").read()
        except Exception: continue
        imports = set(IMPORT.findall(src)); file_imports[rp] = imports
        st = strip_swift(src)
        nl = [m.start() for m in re.finditer("\n", st)]
        import bisect
        line = lambda off: bisect.bisect_right(nl, off - 1) + 1
        d, e, al, pr = parse_swift(st)
        for x in d: x["file"] = rp; x["line"] = line(x["off"]); x["endLine"] = line(x.get("end", x["body"])); all_decls.append(x)
        for x in e: x["file"] = rp; x["line"] = line(x["off"]); x["endLine"] = line(x.get("end", x["body"])); all_exts.append(x)
        for x in al: x["file"] = rp; all_aliases.append(x)
        for x in pr: x["file"] = rp; x["line"] = line(x["off"]); all_props.append(x)
        # DependencyKey conformers named *Key: the client is the declared type of liveValue/testValue
        for x in d + e:
            if any(s.split(".")[-1] in ("DependencyKey", "TestDependencyKey") for s in x["supers"]):
                body = st[x["body"]:x.get("end", x["body"])]
                m = re.search(r"static\s+(?:let|var)\s+(?:liveValue|testValue|previewValue)\s*:\s*([A-Z]\w*)", body) or re.search(r"static\s+(?:let|var)\s+(?:liveValue|testValue|previewValue)\s*=\s*([A-Z]\w*)\s*\(", body)
                x["depClient"] = m.group(1) if m else None

    # ---- Objective-C @interface (closure only; ObjC types are not truth items this round)
    objc_super = collections.defaultdict(set)
    objc_protocols = set()  # Objective-C protocols the project declares: project names, not framework ones
    for rp in objc:
        try: src = open(os.path.join(root, rp), encoding="utf8", errors="ignore").read()
        except Exception: continue
        src = re.sub(r"/\*.*?\*/", " ", src, flags=re.S); src = re.sub(r"//[^\n]*", " ", src)
        for m in OBJC_PROTOCOL.finditer(src): objc_protocols.add(m.group(1))
        for m in OBJC_IFACE.finditer(src):
            objc_super[m.group(1)].add(m.group(2))
            for p in (m.group(3) or "").split(","):
                if p.strip(): objc_super[m.group(1)].add(p.strip())

    # ---- resolution
    by_simple = collections.defaultdict(list)
    for i, d in enumerate(all_decls): by_simple[d["simple"]].append(i)
    alias_by_simple = collections.defaultdict(list)
    for a in all_aliases: alias_by_simple[a["simple"]].append(a)
    ext_supers = collections.defaultdict(list)  # decl index -> [(super, ext scope)]
    ext_attrs = collections.defaultdict(set)
    def modkey(f):
        """Approximate module of a file: the path up to Sources/<X> (SPM) or its first two directories."""
        p = f.split("/")
        for k in range(len(p) - 1):
            if p[k] == "Sources" and k + 1 < len(p) - 1: return "/".join(p[:k + 2])
        return "/".join(p[:2]) if len(p) > 2 else p[0]
    def resolve(name, ctx_qual, ctx_file=None):
        """Project decl indices a type name refers to from inside ctx_qual in ctx_file (lexical approximation).
        Nested candidates only count from the same file or the same approximate module; among several top-level candidates
        the ones in the same approximate module win."""
        parts = name.split(".")
        cands = [i for i in by_simple.get(parts[-1], []) if all_decls[i]["qual"] == name or all_decls[i]["qual"].endswith("." + name)]
        if not cands: return []
        mk = modkey(ctx_file) if ctx_file else None
        def near(i): return ctx_file is None or all_decls[i]["file"] == ctx_file or modkey(all_decls[i]["file"]) == mk
        if len(parts) > 1:
            n2 = [i for i in cands if near(i)]
            return n2 or cands
        scoped = [i for i in cands if all_decls[i]["parent"] == "" or ((ctx_qual == all_decls[i]["parent"] or ctx_qual.startswith(all_decls[i]["parent"] + ".")) and near(i))]
        if not scoped: return []
        best = max(len(all_decls[i]["parent"]) for i in scoped)
        scoped = [i for i in scoped if len(all_decls[i]["parent"]) == best]
        n2 = [i for i in scoped if near(i)]
        return n2 or scoped
    for e in all_exts:
        tgt = resolve(e["target"], e["scope"], e["file"])
        for i in tgt:
            for s in e["supers"]: ext_supers[i].append(s)
            if e.get("depClient") is None and any(s.split(".")[-1] in ("DependencyKey", "TestDependencyKey") for s in e["supers"]) and not all_decls[i]["simple"].endswith("Key"):
                all_decls[i]["isDepClient"] = True
            for p in e["attrs"]: ext_attrs[i].add(p)
        if e.get("depClient"):
            for i in by_simple.get(e["depClient"], []): all_decls[i]["isDepClient"] = True
    for d in all_decls:
        if any(s.split(".")[-1] in ("DependencyKey", "TestDependencyKey") for s in d["supers"]):
            if d.get("depClient"):
                for i in by_simple.get(d["depClient"], []): all_decls[i]["isDepClient"] = True
            elif not d["simple"].endswith("Key"): d["isDepClient"] = True

    memo = {}
    def ancestors(i, seen=None):
        """(framework-visible names, project ancestor quals, tca_project_reducer)"""
        if i in memo: return memo[i]
        seen = seen or set()
        if i in seen: return (set(), set(), False)
        seen = seen | {i}
        d = all_decls[i]; names, quals, tca = set(), set(), False
        work = list(d["supers"]) + ext_supers.get(i, [])
        expanded = set()
        while work:
            s = work.pop()
            if s in expanded: continue
            expanded.add(s)
            simple = s.split(".")[-1]
            r = resolve(s, d["qual"], d["file"]) if not (len(s.split(".")) > 1 and s.split(".")[0] in ("SwiftUI", "UIKit", "Foundation", "Combine", "Observation", "XCTest", "CoreData", "GRDB", "AppKit", "ComposableArchitecture", "Dependencies", "Swift")) else []
            r = [x for x in r if x != i]
            if r:
                for x in r:
                    quals.add(all_decls[x]["qual"])
                    if simple in ("Reducer", "ReducerProtocol") and all_decls[x]["kind"] == "protocol": tca = True; names.add(simple)
                    n2, q2, t2 = ancestors(x, seen); names |= n2; quals |= q2; tca = tca or t2
                continue
            al = [a for a in alias_by_simple.get(simple, []) if (a["qual"] == s or a["qual"].endswith("." + s)) and
                  (a["parent"] == "" and (a["file"] == d["file"] or modkey(a["file"]) == modkey(d["file"]) or len(s.split(".")) > 1)
                   or ((d["qual"] == a["parent"] or d["qual"].startswith(a["parent"] + ".")) and modkey(a["file"]) == modkey(d["file"])))]
            if al:
                for a in al: work.extend(a["targets"])
                continue
            # framework / ObjC name
            stack2 = [simple]
            while stack2:
                x = stack2.pop()
                if x in names or x in quals: continue
                if x in objc_protocols: quals.add(x); continue  # a project Objective-C protocol
                names.add(x)
                if x in FW_PARENT: stack2.append(FW_PARENT[x])
                for y in objc_super.get(x, ()): stack2.append(y)
        res = (names, quals, tca)
        if len(seen) == 1: memo[i] = res
        return res

    types = []
    counts = collections.Counter()
    for i, d in enumerate(all_decls):
        names, quals, tca = ancestors(i)
        c = concepts_for(d, names, file_imports.get(d["file"], set()), tca)
        if d.get("isDepClient") and d["kind"] != "protocol": c.add("ios.tca.dependency-client")
        for x in c: counts[x] += 1
        types.append({"q": d["qual"], "file": d["file"], "line": d["line"], "endLine": d["endLine"], "kind": d["kind"], "attrs": d["attrs"],
                      "supers": d["supers"] + ext_supers.get(i, []), "projectAncestors": sorted(quals), "fwAncestors": sorted(names), "concepts": sorted(c)})

    props = []
    for p in all_props:
        owner = p["owner"]
        if "IBOutlet" in p["attrs"]:
            props.append({"q": owner + "." + p["name"], "file": p["file"], "line": p["line"], "concepts": ["ios.ib.outlet"]}); counts["ios.ib.outlet"] += 1
        if "Entry" in p["attrs"]:
            props.append({"q": owner + "." + p["name"], "file": p["file"], "line": p["line"], "concepts": ["ios.swiftui.environment-key~entry"]}); counts["ios.swiftui.environment-key~entry"] += 1

    # ---- storyboards
    scenes = []
    decl_by_simple_top = collections.defaultdict(list)
    for t in types: decl_by_simple_top[t["q"]].append(t)
    for rp in sbs:
        try: x = open(os.path.join(root, rp), encoding="utf8", errors="ignore").read()
        except Exception: continue
        for m in SCENE.finditer(x):
            body = m.group(2)
            cm = CTRL.search(body)
            if not cm: continue
            cc = ATTR_RE("customClass").search(cm.group(2)); mod = ATTR_RE("customModule").search(cm.group(2))
            item = {"storyboard": rp, "sceneID": m.group(1), "element": cm.group(1), "customClass": cc.group(1) if cc else None, "customModule": mod.group(1) if mod else None}
            if cc:
                item["types"] = [{"q": t["q"], "file": t["file"]} for t in decl_by_simple_top.get(cc.group(1), [])]
            scenes.append(item)
    sb_types = {}
    for s in scenes:
        for t in s.get("types", []): sb_types[(t["file"], t["q"])] = True
    for t in types:
        if (t["file"], t["q"]) in sb_types: t["concepts"] = sorted(set(t["concepts"]) | {"ios.storyboard.scene"}); counts["ios.storyboard.scene"] += 1

    for cid, lst in file_items.items(): counts[cid] = len(lst)
    try: commit = subprocess.run(["git", "-C", root, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    except Exception: commit = None
    out = {"app": slug, "root": root, "commit": commit, "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "method": "mechanical text scan (truth/scan.py), independent of Portage Graph",
           "scanner_sha256": hashlib.sha256(open(__file__, "rb").read()).hexdigest(),
           "swiftFiles": swift, "counts": dict(sorted(counts.items())),
           "storyboardScenes": scenes, "scenesWithoutCustomClass": sum(1 for s in scenes if not s["customClass"]),
           "files": {k: sorted(v) for k, v in sorted(file_items.items())},
           "types": types, "properties": props, "seconds": round(time.time() - t0, 1)}
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    json.dump(out, open(out_path, "w"), indent=None, separators=(",", ":"))
    print(slug, f"{len(swift)} swift, {len(types)} types, {len(props)} props, {len(scenes)} scenes, {out['seconds']}s")
    print("  " + " ".join(f"{k}={v}" for k, v in sorted(counts.items())))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3])
