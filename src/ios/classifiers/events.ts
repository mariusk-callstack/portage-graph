// UI events and notifications: which method handles a UI element's events (target-action, SwiftUI Button actions,
// @IBAction methods), and who posts and observes each NotificationCenter name. Both are relationship families of the
// design (UI: handles events; behavior: emits, subscribes) that a port has to preserve.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import type { IosFacts } from "../extract.js";
import type { MemberSym, TypeSym } from "../symbols.js";
import type { SArg, SSite } from "../syntax/types.js";
import { attrNames, findMember, localBinding, ownerTypeOf, sourceOf, typeOfIdent } from "./language.js";
import { externalType, guessModule, knownExternal } from "../frameworks.js";
import { has, ROLE } from "../index/indexstore.js";
import { objcSites, swiftNameOf } from "./objc-index.js";
import { ev } from "./structure.js";

type Ctx = ClassifierContext<IosFacts>;

/** `#selector(save)`, `#selector(Self.save(_:))`, `#selector(ProfileVC.didTap(sender:))` → name and labels. */
export function parseSelector(text: string): { type?: string; name: string; labels?: string } | undefined {
  const m = /#selector\(\s*(?:(?:getter|setter):\s*)?(?:([A-Z][\w.]*)\.)?(?:self\.)?([a-zA-Z_]\w*)(\([^)]*\))?\s*\)/.exec(text);
  if (!m) return undefined;
  return { ...(m[1] && m[1] !== "Self" ? { type: m[1] } : {}), name: m[2]!, ...(m[3] ? { labels: m[3].slice(1, -1) } : {}) };
}

const TARGET_ACTION_INITS = new Set(["UIBarButtonItem", "UITapGestureRecognizer", "UILongPressGestureRecognizer", "UIPanGestureRecognizer", "UISwipeGestureRecognizer", "UIPinchGestureRecognizer", "UIRotationGestureRecognizer", "UIScreenEdgePanGestureRecognizer", "UIHoverGestureRecognizer", "CADisplayLink", "UIKeyCommand", "UICommand"]);

export const uiEvents: Classifier<IosFacts> = {
  id: "ios.ui.events",
  after: ["ios.rule.framework-supertypes", "swift.index.references"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    const isUIType = (id: string) => ["ios.uikit.view-controller", "ios.uikit.view", "ios.swiftui.view"].some((l) => ctx.hasLabel(id, l));
    // the method a selector names on a type (or its supertypes)
    const handler = (owner: TypeSym | undefined, sel: { type?: string; name: string; labels?: string }, file: string, d: number): MemberSym | undefined => {
      let t = owner;
      if (sel.type) { const r = sym.resolveTypeText(sel.type, file, d); t = r && !r.external ? sym.typeById.get(r.id) : undefined; }
      if (!t) return undefined;
      return findMember(facts, t, sel.name, sel.labels !== undefined ? sel.labels.replace(/\s+/g, "") : undefined, ["func"]) ?? findMember(facts, t, sel.name, undefined, ["func"]);
    };
    // the object a target argument names: self, a property, a local
    const targetType = (a: SArg | undefined, file: string, s: SSite, owner: TypeSym | undefined): TypeSym | undefined => {
      if (!a || a.text.trim() === "self" || a.ident === "self") return owner;
      if (a.ident) return typeOfIdent(facts, file, s.d, a.ident, s.l);
      return undefined;
    };
    // storyboard / xib actions: the control that sends the event, the method that receives it
    const wired = new Set<string>();
    for (const doc of facts.ib) {
      const findClass = (name: string | undefined) => (name ? sym.ibClass(name, doc.file) : undefined);
      const classOf = new Map<string, string>(); // IB object id → its custom class
      for (const s of doc.scenes) if (s.customClass) classOf.set(s.id, s.customClass);
      for (const v of doc.customViews) classOf.set(v.id, v.customClass);
      for (const p of doc.placeholders) if (p.customClass) classOf.set(p.id, p.customClass);
      const firstResponder = new Set(doc.placeholders.filter((p) => p.role === "IBFirstResponder").map((p) => p.id));
      for (const a of doc.actions) {
        if (firstResponder.has(a.destination)) continue; // sent up the responder chain: the receiver is decided at run time
        const owner = findClass(classOf.get(a.destination));
        if (!owner) continue;
        // `save:` → save(_:); `didTapWithSender:` → didTap(sender:); `cancel` → cancel()
        const sel = a.selector.replace(/:$/, "");
        const base = sel.split(":")[0]!;
        const withArg = /^(\w+?)With([A-Z]\w*)$/.exec(base);
        const m = findMember(facts, owner, base, a.selector.includes(":") ? "_:" : "", ["func"]) ?? findMember(facts, owner, base, undefined, ["func"])
          ?? (withArg ? findMember(facts, owner, withArg[1]!, `${withArg[2]![0]!.toLowerCase()}${withArg[2]!.slice(1)}:`, ["func"]) : undefined);
        if (!m) continue;
        // the control: the outlet property that holds it, else the control element itself
        const outlet = doc.outlets.find((o) => o.destination === a.control && findClass(classOf.get(o.owner)));
        const outletOwner = outlet ? findClass(classOf.get(outlet.owner)) : undefined;
        const prop = outlet && outletOwner ? findMember(facts, outletOwner, outlet.property, undefined, ["var"]) : undefined;
        let source = prop?.id;
        if (!source) {
          source = ids.resource(doc.file, a.control);
          if (!ctx.nodes.has(source)) ctx.nodes.add({ id: source, kind: "resource", name: a.title ?? `${a.element} ${a.control}`, file: doc.file, attrs: { "ib.element": a.element, ...(a.title ? { "ib.title": a.title } : {}) } });
          // a control of the scene's content: UI, as its outlet property would be (PG-130)
          ctx.label(source, "ios.ib.control", 1, [ev(doc.file, undefined, `<${a.element}${a.title ? ` "${a.title}"` : ""}>`, a.selector)]);
        }
        wired.add(m.id);
        ctx.edge(source, "ios.ib.action", m.id, 0.97, [ev(doc.file, undefined, `<${a.element}${a.title ? ` "${a.title}"` : ""}> action ${a.selector}${a.event ? ` on ${a.event}` : ""}`, owner.name)]);
      }
    }
    for (const [file, f] of facts.files) {
      // @IBAction methods not found wired in any storyboard / xib: the type's interface sends events to them
      for (const d of f.decls) {
        if (d.k !== "func" || !attrNames(d).has("IBAction")) continue;
        const m = sym.declNode.get(`${file}#${d.i}`);
        const member = m ? sym.memberById.get(m) : undefined;
        if (member?.owner && isUIType(member.owner) && !wired.has(member.id)) ctx.edge(member.owner, "ios.ib.action", member.id, 0.9, [ev(file, d.l, "@IBAction (wiring not found in a storyboard or xib)", d.n)]);
      }
      for (const s of f.sites) {
        const owner = ownerTypeOf(facts, file, s.d);
        // control.addTarget(self, action: #selector(save), for: .touchUpInside)
        if (s.callee === ".addTarget") {
          const sel = s.args.map((a) => parseSelector(a.text)).find(Boolean);
          if (!sel) continue;
          const tgt = targetType(s.args.find((a) => !a.label || a.label === "_" || a.label === "target"), file, s, owner);
          const m = handler(tgt, sel, file, s.d);
          if (!m || !owner) continue;
          // the element: a stored property of the owner (`saveButton.addTarget`), else the owner itself
          const recv = s.base?.replace(/^self\./, "").replace(/[?!]$/, "");
          const prop = recv && /^[a-z_]\w*$/.test(recv) ? findMember(facts, owner, recv, undefined, ["var"]) : undefined;
          ctx.edge(prop?.id ?? owner.id, "ios.uikit.target-action", m.id, 0.92, [ev(file, s, "addTarget(_:action:for:)", `${recv ?? "self"} → ${sel.name}`)]);
          continue;
        }
        // UIBarButtonItem(…, target: self, action: #selector(x)), UITapGestureRecognizer(target:action:)
        if (TARGET_ACTION_INITS.has(s.callee)) {
          const sel = s.args.filter((a) => a.label === "action" || a.label === "selector").map((a) => parseSelector(a.text)).find(Boolean);
          if (!sel || !owner) continue;
          const m = handler(targetType(s.args.find((a) => a.label === "target"), file, s, owner), sel, file, s.d);
          if (m) ctx.edge(owner.id, "ios.uikit.target-action", m.id, 0.9, [ev(file, s, `${s.callee}(target:action:)`, sel.name)]);
          continue;
        }
        // SwiftUI Button("Save", action: save) / Button(action: viewModel.save): a method reference, not a closure
        if (s.callee === "Button") {
          const a = s.args.find((x) => x.label === "action" && !x.closure);
          if (!a || !owner) continue;
          const text = a.text.trim();
          const mm = /^(?:self\.)?([a-z_]\w*)$/.exec(text) ?? /^(?:self\.)?([a-z_]\w*)\.([a-z_]\w*)$/.exec(text);
          if (!mm) continue;
          const [t, name] = mm[2] ? [typeOfIdent(facts, file, s.d, mm[1]!, s.l), mm[2]] : [owner, mm[1]!];
          const m = t ? findMember(facts, t, name, undefined, ["func"]) : undefined;
          if (m) ctx.edge(owner.id, "ios.swiftui.button-action", m.id, 0.92, [ev(file, s, "Button(action:)", text)]);
        }
      }
    }
  },
};

/** The notification a name argument denotes: `.didLogin`, `Notification.Name("X")`, `UIApplication.didBecomeActiveNotification`. */
export function notificationName(text: string): { name: string; system: boolean } | undefined {
  const t = text.trim();
  let m = /^(?:Notification|NSNotification)\.Name\(\s*(?:rawValue:\s*)?"([^"]+)"\s*\)$/.exec(t) ?? /^\.init\(\s*(?:rawValue:\s*)?"([^"]+)"\s*\)$/.exec(t);
  if (m) return { name: m[1]!, system: false };
  m = /^(?:(?:Notification|NSNotification)\.Name)?\.([a-zA-Z_]\w*)$/.exec(t);
  if (m) return { name: m[1]!, system: false };
  m = /^([A-Z]\w*)\.([a-zA-Z_]\w*Notification)$/.exec(t);
  if (m) return { name: `${m[1]}.${m[2]}`, system: /^(UI|NS|AV|MP|CL|UN|WK)/.test(m[1]!) };
  return undefined;
}

export const notifications: Classifier<IosFacts> = {
  id: "ios.notifications",
  after: ["swift.syntax.decls"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym } = facts;
    // At run time a notification is its raw name. Names declared as constants resolve to it: members of
    // `extension Notification.Name` / `extension NSNotification`, constants of project types (`WMFNSNotification.x =
    // Notification.Name(WMFNotificationName.x.rawValue)`), string raw values of enum cases, locals and properties.
    type Decl = { iv: string; file: string; d: number; l: number };
    const extMember = new Map<string, Decl>(); // `Notification.Name.didLogin`, `NSNotification.didLogin` → its initializer
    for (const [file, f] of facts.files) for (const d of f.decls) {
      if ((d.k !== "var" && d.k !== "case") || !d.iv) continue;
      const parent = d.p >= 0 ? f.decls[d.p] : undefined;
      if (parent?.k === "extension") extMember.set(`${parent.n.replace(/^Foundation\./, "")}.${d.n}`, { iv: d.iv, file, d: d.i, l: d.l });
    }
    const unquote = (t: string) => /^"([^"\\]*)"$/.exec(t.trim())?.[1];
    // the declaration a qualified name `T.m` means: a member of a project type, or of a project extension of any type
    const qualifiedDecl = (base0: string, m: string, file: string, d: number): Decl | undefined => {
      const self = /^Self(\.|$)/.test(base0) ? ownerTypeOf(facts, file, d) : undefined; // `Self.x`: the enclosing type
      const base = self ? base0.replace(/^Self/, self.q) : base0;
      const r = self && base === self.q ? { id: self.id, external: false } : sym.resolveTypeText(base, file, d);
      const ty = r && !r.external ? sym.typeById.get(r.id) : undefined;
      const declOf = (mem: MemberSym | undefined): Decl | undefined => (mem?.decl.iv ? { iv: mem.decl.iv, file: mem.file, d: mem.decl.i, l: mem.decl.l } : undefined);
      const direct = declOf(ty ? findMember(facts, ty, m, undefined, ["var", "case"]) : undefined);
      if (direct) return direct;
      const ext = extMember.get(`${base.replace(/^Foundation\./, "")}.${m}`);
      if (ext) return ext;
      // declared in a module the call site does not resolve it from: the one project type of that qualified name with the member
      const cands = sym.types.filter((t) => t.q === base || t.q.endsWith(`.${base}`)).map((t) => declOf(findMember(facts, t, m, undefined, ["var", "case"]))).filter((x): x is Decl => !!x);
      return cands.length === 1 ? cands[0] : cands.length > 1 && cands.every((c) => c.iv === cands[0]!.iv) ? cands[0] : undefined;
    };
    const identDecl = (ident: string, file: string, d: number, line: number): Decl | undefined => {
      const b = localBinding(facts.files.get(file)!, d, ident, line);
      if (b?.v) return { iv: b.v, file, d, l: b.l };
      const owner = ownerTypeOf(facts, file, d);
      const m = owner ? findMember(facts, owner, ident, undefined, ["var"]) : undefined;
      return m?.decl.iv ? { iv: m.decl.iv, file: m.file, d: m.decl.i, l: m.decl.l } : undefined;
    };
    /** The string an expression has: a literal, a constant, an enum case's raw value (`X.y.rawValue`). */
    const stringOf = (text: string, file: string, d: number, line: number, depth = 0): string | undefined => {
      const t = text.trim().replace(/\.rawValue$/, "");
      const lit = unquote(t);
      if (lit !== undefined) return lit;
      if (depth > 4) return undefined;
      const q = /^([A-Z][\w.]*)\.([a-zA-Z_]\w*)$/.exec(t);
      const decl = q ? qualifiedDecl(q[1]!, q[2]!, file, d) : /^(?:self\.)?[a-zA-Z_]\w*$/.test(t) ? identDecl(t.replace(/^self\./, ""), file, d, line) : undefined;
      if (decl) return stringOf(decl.iv, decl.file, decl.d, decl.l, depth + 1);
      // a case of a String enum without an explicit raw value: its raw value is its name
      if (q && /\.rawValue$/.test(text.trim())) {
        const r = sym.resolveTypeText(q[1]!, file, d);
        const cands = (r && !r.external ? [sym.typeById.get(r.id)!] : sym.types.filter((x) => x.q === q[1] || x.q.endsWith(`.${q[1]}`))).filter((x) => x?.declKind === "enum" && x.inherits.some((i) => /^(Swift\.)?String$/.test(i.text)));
        if (cands.some((x) => findMember(facts, x, q[2]!, undefined, ["case"]))) return q[2]!;
      }
      return undefined;
    };
    /** The notification an expression names. */
    const resolveText = (text: string, file: string, d: number, line: number, depth = 0): { name: string; system: boolean } | undefined => {
      const t = text.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/,?\s*\)$/, ")").trim();
      // a Notification object built in place: its name
      const object = /^(?:Notification|\.init)\(\s*name:\s*([^,)]+)/.exec(t.replace(/\s+/g, " "));
      if (object) return resolveText(object[1]!, file, d, line, depth + 1);
      const built = /^(?:(?:Notification|NSNotification)\.Name|\.init)\(\s*(?:rawValue:\s*)?(.+?)\s*\)$/.exec(t);
      if (built) {
        const raw = stringOf(built[1]!, file, d, line, depth);
        if (raw !== undefined) return { name: raw, system: false };
        // built from a global string constant declared outside Swift (an Objective-C `NSString *const`): its value
        // when the workspace defines it, else named by the constant
        const c = built[1]!.trim();
        if (/^[A-Za-z_]\w+$/.test(c) && facts.objcStrings.get(c) !== undefined && !identDecl(c, file, d, line)) return { name: facts.objcStrings.get(c)!, system: false };
        return /^[A-Z]\w+$/.test(c) && !identDecl(c, file, d, line) ? { name: c, system: false } : undefined;
      }
      if (depth > 4) return undefined;
      const member = /^(?:((?:Notification|NSNotification)\.Name|NSNotification|Notification))?\.([a-zA-Z_]\w*)$/.exec(t);
      if (member) {
        const decl = extMember.get(`${member[1] ?? "Notification.Name"}.${member[2]}`) ?? extMember.get(`NSNotification.Name.${member[2]}`) ?? extMember.get(`Notification.Name.${member[2]}`);
        if (decl) return resolveText(decl.iv, decl.file, decl.d, decl.l, depth + 1) ?? { name: member[2]!, system: false };
        if (!member[1] || /Name$/.test(member[1])) return { name: member[2]!, system: false }; // a Notification.Name member declared outside the workspace
      }
      const sys = notificationName(t);
      if (sys && sys.system) return sys;
      const q = /^([A-Z][\w.]*)\.([a-zA-Z_]\w*)$/.exec(t);
      if (q) { const decl = qualifiedDecl(q[1]!, q[2]!, file, d); if (decl) return resolveText(decl.iv, decl.file, decl.d, decl.l, depth + 1); if (sys) return sys; }
      const ident = /^(?:self\.)?([a-zA-Z_]\w*)$/.exec(t)?.[1];
      if (ident) {
        const decl = identDecl(ident, file, d, line);
        if (decl) return resolveText(decl.iv, decl.file, decl.d, decl.l, depth + 1);
        if (facts.objcStrings.get(ident) !== undefined) return { name: facts.objcStrings.get(ident)!, system: false }; // an Objective-C NSString constant of the workspace
        if (/^[A-Z]\w*Notification$/.test(ident)) return { name: ident, system: !sym.types.some((x) => x.name === ident) }; // a global name constant (Objective-C, an SDK)
      }
      return undefined;
    };
    const node = (n: { name: string; system: boolean }) => {
      const id = ids.resource("NotificationCenter", n.name);
      if (!ctx.nodes.has(id)) ctx.nodes.add({ id, kind: "resource", name: n.name, attrs: { "ios.notification": n.name, ...(n.system ? { "ios.system": true } : {}) } });
      return id;
    };
    const fromCenter = (s: SSite) => /NotificationCenter|notificationCenter/.test(s.base ?? "") || !s.base;
    // system notifications Swift names `UIApplication.didBecomeActiveNotification`, Objective-C `UIApplicationDidBecomeActiveNotification`
    const swiftSystem = new Map<string, string>();
    const objcKey = (swiftName: string) => { const m = /^(\w+)\.(\w+Notification)$/.exec(swiftName); if (!m) return undefined; const t = m[1] === "UIResponder" && m[2]!.startsWith("keyboard") ? "UI" : m[1]!; return t + m[2]![0]!.toUpperCase() + m[2]!.slice(1); };
    for (const [file, f] of facts.files) for (const s of f.sites) {
      const src = sourceOf(facts, file, s.d);
      let type: string | undefined, arg: SArg | undefined;
      if (s.callee === ".post" && fromCenter(s)) { type = "ios.notification.posts"; arg = s.args.find((a) => a.label === "name") ?? s.args.find((a) => !a.label || a.label === "_"); }
      else if (s.callee === ".addObserver" && fromCenter(s)) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "name" || a.label === "forName"); }
      else if (s.callee === ".publisher" && /NotificationCenter|notificationCenter/.test(s.base ?? "")) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "for"); }
      else if (s.callee === ".notifications" && /NotificationCenter|notificationCenter/.test(s.base ?? "")) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "named"); }
      if (!type || !arg || arg.text.trim() === "nil") continue;
      const n = resolveText(arg.text, file, s.d, s.l);
      if (n) {
        if (n.system) { const k = objcKey(n.name); if (k) swiftSystem.set(k, n.name); }
        ctx.edge(src, type, node(n), 0.9, [ev(file, s, `${s.callee}(${arg.label ?? "_"}:)`, n.name)]);
        continue;
      }
      // a name only known at run time (a parameter, a computed value): an explicit unknown, not a guess
      ctx.label(src, "swift.dynamic-reference", 1, [ev(file, s, `${s.callee}(${arg.label ?? "_"}:) with a name known only at run time`, arg.text)], { attrs: { kind: type === "ios.notification.posts" ? "notification posted" : "notification observed", name: arg.text.slice(0, 80), resolved: false } });
    }
    // Objective-C: `[[NSNotificationCenter defaultCenter] postNotificationName:kX object:nil]`, `addObserver:selector:name:object:`,
    // `addObserverForName:object:queue:usingBlock:`. A constant means its value when the workspace defines it.
    const { source } = objcSites(facts);
    for (const s of facts.objcRuntime) {
      if ((s.kind !== "post" && s.kind !== "observe") || !s.name || s.name.text === "nil") continue;
      const src = source(s);
      if (!ctx.nodes.has(src)) continue;
      const type = s.kind === "post" ? "ios.notification.posts" : "ios.notification.observes";
      const id = s.name.ident;
      const n = s.name.literal !== undefined ? { name: s.name.literal, system: false }
        : id && facts.objcStrings.get(id) !== undefined ? { name: facts.objcStrings.get(id)!, system: false }
        // a constant the workspace declares without a readable value is named by the constant (as Swift does)
        : id && facts.objcStrings.has(id) ? { name: id, system: false }
        : id && SYSTEM_OBJC_NOTIFICATION.test(id) ? { name: swiftSystem.get(id) ?? id, system: true }
        // a capitalised name ending in Notification is a constant of a library (as Swift reads it); a parameter or local is not
        : id && /^[A-Z]\w*Notification$/.test(id) ? { name: id, system: false } : undefined;
      if (n) { ctx.edge(src, type, node(n), 0.9, [ev(s.file, s.line, s.construct, n.name)]); continue; }
      ctx.label(src, "swift.dynamic-reference", 1, [ev(s.file, s.line, `${s.construct} with a name known only at run time`, s.name.text)], { attrs: { kind: s.kind === "post" ? "notification posted" : "notification observed", name: s.name.text.slice(0, 80), resolved: false } });
    }
    keyValueObserving(ctx);
  },
};

/** An SDK class's property as an external node (`x:UIKit/UIScrollView.contentSize`). */
function externalProperty(ctx: Ctx, cls: string, name: string): string {
  const mod = knownExternal(cls)?.module ?? knownExternal(swiftNameOf(cls))?.module ?? guessModule(cls);
  const id = ids.external(mod, `${swiftNameOf(cls)}.${name}`);
  if (!ctx.nodes.has(id)) ctx.nodes.add({ id, kind: "external", name: `${swiftNameOf(cls)}.${name}`, module: mod, declKind: "var" });
  return id;
}
/**
 * Key-value observing: code that observes a property of an object by key path (`obj.observe(\.status)`,
 * `addObserver(_:forKeyPath:options:context:)`, `[obj addObserver:self forKeyPath:@"status" …]`). The key path is
 * resolved on the observed object's declared class (project property, or SDK property by name); a receiver or key
 * known only at run time is an explicit unknown.
 */
function keyValueObserving(ctx: Ctx) {
  const facts = ctx.facts;
  const { sym } = facts;
  const unknown = (src: string, e: ReturnType<typeof ev>, key: string) => ctx.label(src, "swift.dynamic-reference", 1, [e], { attrs: { kind: "key-value observing", name: key.slice(0, 80), resolved: false } });
  /** The property an index occurrence at this line names (a key path component the compiler resolved). */
  const indexed = (file: string, line: number, col: number, name: string): string | undefined => {
    const o = facts.index?.byFile.get(file)?.find((x) => x.line === line && x.col > col && x.name === name && /Property$/.test(x.kind) && has(x.roles, ROLE.reference));
    if (!o) return undefined;
    const n = sym.nodeOfUsr(o.usr);
    if (n && ctx.nodes.get(n)?.kind === "property") return n;
    const c = /^c:objc\(cs\)(\w+)\(py\)(\w+)$/.exec(o.usr); // an Objective-C SDK property: its class is in the USR
    return c ? externalProperty(ctx, c[1]!, c[2]!) : undefined;
  };
  for (const [file, f] of facts.files) for (const s of f.sites) {
    let keyText: string | undefined;
    if (s.callee === ".observe" && s.args[0] && /^\\/.test(s.args[0].text.trim())) keyText = s.args[0].text.trim();
    else if (s.callee === ".addObserver") keyText = s.args.find((a) => a.label === "forKeyPath")?.text.trim();
    if (!keyText) continue;
    const src = sourceOf(facts, file, s.d);
    if (!ctx.nodes.has(src)) continue;
    // `\.status`, `\Monitor.status`, `#keyPath(Monitor.status)`, `#keyPath(status)`, "status"
    const kp = /^\\(?:([A-Z][\w.]*))?\.([a-zA-Z_]\w*)/.exec(keyText) ?? /^#keyPath\(\s*(?:([A-Z][\w]*)\.)?([a-zA-Z_]\w*)/.exec(keyText) ?? /^"()([a-zA-Z_]\w*)(?:\.[\w.]*)?"$/.exec(keyText);
    const e = ev(file, s, s.callee === ".observe" ? "observe(_:options:changeHandler:)" : "addObserver(_:forKeyPath:options:context:)", keyText.slice(0, 80));
    if (!kp) { unknown(src, e, keyText); continue; }
    const recv = s.base?.trim().replace(/^self\./, "");
    let t: TypeSym | undefined;
    if (kp[1]) { const r = sym.resolveTypeText(kp[1], file, s.d); t = r && !r.external ? sym.typeById.get(r.id) : undefined; }
    else if (!recv || recv === "self") t = ownerTypeOf(facts, file, s.d);
    else if (/^[a-z_]\w*$/.test(recv)) t = typeOfIdent(facts, file, s.d, recv, s.l);
    const m = t ? findMember(facts, t, kp[2]!, undefined, ["var"]) : undefined;
    const target = m?.id ?? indexed(file, s.l, s.c, kp[2]!);
    if (target && ctx.nodes.has(target)) ctx.edge(src, "ios.kvo.observes", target, 0.9, [e], { attrs: { keyPath: keyText.replace(/^"|"$/g, "").slice(0, 80) } });
    else unknown(src, e, keyText);
  }
  // Objective-C: [obj addObserver:self forKeyPath:@"status" options:… context:…]
  const objc = objcSites(facts);
  const objcProp = new Map<string, string>();
  for (const m of sym.objcMembers) if (m.kind === "var") objcProp.set(`${m.ownerQ}|${m.name}`, m.id);
  for (const s of facts.objcRuntime) {
    if (s.kind !== "kvo" || !s.name) continue;
    const src = objc.source(s);
    if (!ctx.nodes.has(src)) continue;
    const e = ev(s.file, s.line, s.construct, s.name.text.slice(0, 80));
    const key = s.name.literal ?? (s.name.ident && facts.objcStrings.get(s.name.ident));
    const first = key ? /^([a-zA-Z_]\w*)/.exec(key)?.[1] : undefined;
    const cls = s.receiverType;
    if (!first || !cls) { unknown(src, e, s.name.text); continue; }
    // the class or a project superclass declares it (Objective-C), or a Swift class of the workspace
    let target: string | undefined;
    for (let c: string | undefined = cls, n = 0; c && !target && n < 12; n++) {
      target = objcProp.get(`${c}|${first}`);
      const tid = objc.unique(c);
      const ty = tid ? sym.typeById.get(tid) : undefined;
      if (!target && ty?.language === "swift") target = findMember(facts, ty, first, undefined, ["var"])?.id;
      // an SDK class observed directly: its property by name (not when a project class merely inherits from one)
      if (!ty) { if (!target && n === 0 && /^(UI|NS|AV|WK|MK|CA|PH|SK)[A-Z]/.test(c)) target = externalProperty(ctx, c, first); break; }
      c = ty.inherits.find((i) => /^[A-Z]\w*$/.test(i.text))?.text;
    }
    if (target && ctx.nodes.has(target)) ctx.edge(src, "ios.kvo.observes", target, 0.9, [e], { attrs: { keyPath: key!.slice(0, 80) } });
    else unknown(src, e, s.name.text);
  }
}
/** An SDK notification constant (`UIApplicationDidBecomeActiveNotification`, `NSManagedObjectContextDidSaveNotification`). */
const SYSTEM_OBJC_NOTIFICATION = /^(UI|NS|AV|MP|CL|UN|WK|SK|GK|CK|EK|PH|CN|MK|AS|WC|CB|CT|HK|MF|SF)[A-Z]\w*Notification$/;
