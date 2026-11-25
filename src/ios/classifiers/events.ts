// UI events and notifications: which method handles a UI element's events (target-action, SwiftUI Button actions,
// @IBAction methods), and who posts and observes each NotificationCenter name. Both are relationship families of the
// design (UI: handles events; behavior: emits, subscribes) that a port has to preserve.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import type { IosFacts } from "../extract.js";
import type { MemberSym, TypeSym } from "../symbols.js";
import type { SArg, SSite } from "../syntax/types.js";
import { attrNames, findMember, ownerTypeOf, sourceOf, typeOfIdent } from "./language.js";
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
    for (const [file, f] of facts.files) {
      // @IBAction methods: the type's interface sends events to them
      for (const d of f.decls) {
        if (d.k !== "func" || !attrNames(d).has("IBAction")) continue;
        const m = sym.declNode.get(`${file}#${d.i}`);
        const member = m ? sym.memberById.get(m) : undefined;
        if (member?.owner && isUIType(member.owner)) ctx.edge(member.owner, "ios.ib.action", member.id, 0.95, [ev(file, d.l, "@IBAction", d.n)]);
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
    const node = (n: { name: string; system: boolean }) => {
      const id = ids.resource("NotificationCenter", n.name);
      if (!ctx.nodes.has(id)) ctx.nodes.add({ id, kind: "resource", name: n.name, attrs: { "ios.notification": n.name, ...(n.system ? { "ios.system": true } : {}) } });
      return id;
    };
    const fromCenter = (s: SSite) => /NotificationCenter|notificationCenter/.test(s.base ?? "") || !s.base;
    for (const [file, f] of facts.files) for (const s of f.sites) {
      const src = sourceOf(facts, file, s.d);
      let type: string | undefined, arg: SArg | undefined;
      if (s.callee === ".post" && fromCenter(s)) { type = "ios.notification.posts"; arg = s.args.find((a) => a.label === "name") ?? s.args.find((a) => !a.label && /Notification|\.\w+$/.test(a.text)); }
      else if (s.callee === ".addObserver" && fromCenter(s)) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "name" || a.label === "forName"); }
      else if (s.callee === ".publisher" && /NotificationCenter|notificationCenter/.test(s.base ?? "")) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "for"); }
      else if (s.callee === ".notifications" && /NotificationCenter|notificationCenter/.test(s.base ?? "")) { type = "ios.notification.observes"; arg = s.args.find((a) => a.label === "named"); }
      if (!type || !arg) continue;
      const n = notificationName(arg.text);
      if (!n) continue; // a name held in a variable: not resolved here
      ctx.edge(src, type, node(n), 0.9, [ev(file, s, `${s.callee}(${arg.label ?? "_"}:)`, n.name)]);
    }
  },
};
