err=[]
def sub(p,reps,imp='../../abl.js'):
    s=open(p).read()
    for a,b in reps:
        if s.count(a)!=1: err.append((p,s.count(a),a[:70])); continue
        s=s.replace(a,b)
    open(p,'w').write(f'import {{ off }} from "{imp}";\n'+s)
A='src/ios/classifiers/'
sub(A+'framework.ts',[
('if (layer === "L2.framework") for (const d of thirdPartyDelegates','if (layer === "L2.framework" && !off("third")) for (const d of thirdPartyDelegates'),
('      const ds = thirdPartyDelegates(ctx, t.id);','      const ds = off("third") || off("delegmeth") ? [] : thirdPartyDelegates(ctx, t.id);'),
('const direct = r.path.length <= 1;','const direct = off("inhimport") || r.path.length <= 1;')])
sub('src/ios/frameworks.ts',[
('if (/Delegate$/.test(name) && APPLE_PREFIX.test(name)) return','if (/Delegate$/.test(name) && APPLE_PREFIX.test(name) && !(off("prefix") && /^(CP|NFC|RP|NI|HM|IC|TK|GC|MX)/.test(name))) return'),
('  if (t) return t;','  if (t && !(off("sdkvc") && /^(PKPaymentAuthorizationViewController|PKAdd\\w+|EKEvent\\w+|EKCalendarChooser|MPMediaPickerController|GKGameCenterViewController|VNDocumentCameraViewController|INUI\\w+)$/.test(name))) return t;')],'../abl.js')
sub('src/ios/symbols.ts',[('else if (prev.module === "_" &&','else if (!off("extmod") && prev.module === "_" &&')],'../abl.js')
sub('src/ios/project/project.ts',[('.sort((a, b) => Number(OTHER_PLATFORM_TARGET','.sort((a, b) => off("module") ? PRODUCT_RANK(a) - PRODUCT_RANK(b) || a.name.localeCompare(b.name) : Number(OTHER_PLATFORM_TARGET')])
sub(A+'language.ts',[
('if (!matched.has(t.id)) continue;','if (!off("localdeny") && !matched.has(t.id)) continue;'),
('?? extensionAt(ctx.facts, file, o.line)','?? (off("extat") ? undefined : extensionAt(ctx.facts, file, o.line))'),
('if (named) continue;','if (named && !off("denynamed")) continue;')])
sub(A+'ui.ts',[
('if (!hits.size) for (const r of f.refs) {','if (!hits.size && !off("staticfactory")) for (const r of f.refs) {'),
('if (m.decl.k === "func") {\n    const p = text','if (m.decl.k === "func" && !off("retguard")) {\n    const p = text'),
('if (!t && type !== "ios.uikit.root") {','if (!t && type !== "ios.uikit.root" && !off("sysscreen")) {'),
('        if (!t) {\n          const vs =','        if (!t && !off("valueflow")) {\n          const vs ='),
('        else if (!t) for (const [id, c] of flowTargets','        else if (!t && !off("valueflow")) for (const [id, c] of flowTargets'),
('const helpers = presenterHelpers(facts);','const helpers = off("helpers") ? new Map<string, { index: number; type: string }>() : presenterHelpers(facts);'),
('      if (isVC(ctx, t.id)) {\n        for (const s of t.inherits)','      if (off("genhost") ? ctx.hasLabel(t.id, "ios.swiftui.hosting-controller") : isVC(ctx, t.id)) {\n        for (const s of t.inherits)'),
('if (!p?.args[0]) continue;','if (!p?.args[0] || off("genhost") && p.base !== "UIHostingController") continue;'),
('if (t && t.t.id !== src) ctx.edge(src, "ios.uikit.add-child"','if (t && t.t.id !== src && (!off("addchild") || isVC(ctx, src))) ctx.edge(src, "ios.uikit.add-child"'),
('...(s.d >= 0 &&','...(!off("overlay") && s.d >= 0 &&')])
p=A+'ui.ts'; s=open(p).read()
assert s.count('s.args.some((x) => x.label === "direction") ?')==2
s=s.replace('s.args.some((x) => x.label === "direction") ?','!off("pageslot") && s.args.some((x) => x.label === "direction") ?').replace('new Set(["UIHostingController", "UIViewController",','new Set([...(off("hostsys") ? [] : ["UIHostingController"]), "UIViewController",'); open(p,'w').write(s)
sub(A+'architecture.ts',[
('inTests(ctx, t) || bases.has(t.id)) continue;','inTests(ctx, t) || bases.has(t.id) || off("fallback") && builtByUI.has(t.id)) continue;'),
('for (const f of ctx.edges("ios.swiftui.hosts-root-view", { from: t.id })) mark(obj(f), "ios.arch.screen.hosted-view", 0.6','if (!off("hostmark")) for (const f of ctx.edges("ios.swiftui.hosts-root-view", { from: t.id })) mark(obj(f), "ios.arch.screen.hosted-view", 0.6'),
('if (isVM(t.id) && !named) {','if (!off("vmcoord") && isVM(t.id) && !named) {'),
('else if (named && buildsVC.has','else if (!off("buildcoord") && named && buildsVC.has'),
('return !!r && routeTypes.has(r.id) && (','return !!r && routeTypes.has(r.id) && (off("route") || '),
('(named || holdsOnly)) ||','(named || off("di") || holdsOnly)) ||'),
('const parent = outer(t);','const parent = off("digroup") ? t.parent : outer(t);'),
('group && props.length >= 1 &&','!off("digroup") && group && props.length >= 1 &&'),
('if (/(Interactor|UseCase)$/.test(t.name) && t.declKind !== "enum")','if (/(Interactor|UseCase)$/.test(t.name) && (off("usecase") || t.declKind !== "enum"))'),
('&& !facts.testFiles.has(ctx.nodes.get(subj(f))?.file ?? "")) mark(','&& (off("testroot") || !facts.testFiles.has(ctx.nodes.get(subj(f))?.file ?? ""))) mark('),
('if (r && !r.external && r.id !== m.owner && isVC(ctx, r.id)) held.add(r.id);','if (r && !r.external && r.id !== m.owner && isVC(ctx, r.id) && !(off("heldarray") && el)) held.add(r.id);'),
('if (c && isVC(ctx, c) && !held.has(c)) mark','if (c && isVC(ctx, c) && (off("initialscene") || !held.has(c))) mark'),
('if (observable(t.id) && !isRouterLike && new Set(own','if (!off("shared") && observable(t.id) && !isRouterLike && new Set(own'),
('|^[A-Z]{2,}(Mock|Stub|Fake|Spy)[A-Z]/.test(t.name);','/.test(t.name) || !off("mockregex") && /^[A-Z]{2,}(Mock|Stub|Fake|Spy)[A-Z]/.test(t.name);'),
('if (double && !mockName','if (!off("mockshape") && double && !mockName')])
sub(A+'containment.ts',[
('      if (!isVC(ctx, t.id) || shown(t.id)) continue;','      if (off("counter") || !isVC(ctx, t.id) || shown(t.id)) continue;'),
('else if (has(t.id, "page")) deny','else if (!off("pagedeny") && has(t.id, "page")) deny'),
('if (/Builder$/.test(t.name)','if (!off("builder") && /Builder$/.test(t.name)'),
('if (sdk) deny','if (sdk && !off("sdkservice")) deny'),
('for (const f of hosts) for','if (!off("hostfacet")) for (const f of hosts) for')])
# if-let bindings: the extractor drops them when asked
p='swift/swiftsyntax-extract/Sources/swiftsyntax-extract/main.swift'; s=open(p).read()
a='guard let id = n.pattern.as(IdentifierPatternSyntax.self) else { return .visitChildren }\n    var bd'; assert s.count(a)==1
print('err',err)
