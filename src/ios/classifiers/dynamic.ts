// What static analysis cannot settle stays visible instead of being guessed. Code that reaches classes, selectors,
// keys, nibs or resources by runtime names is marked (swift.dynamic-reference); a literal name is linked to what it
// names; type names the index cannot explain are marked unresolved, with the reason.
import type { Classifier, ClassifierContext } from "../../classifiers/contract.js";
import { ids } from "../../model/nodes.js";
import type { SFile } from "../syntax/types.js";
import { ensureExternal, stringTable, type IosFacts } from "../extract.js";
import { ev } from "./structure.js";
import { sourceOf } from "./language.js";

type Ctx = ClassifierContext<IosFacts>;
const KEYWORDS = new Set(["Self", "Any", "AnyObject", "Never", "Type", "Protocol"]);
/** Generic parameters visible in a declaration: its own and its enclosing declarations' (`<T: View, Value>`). */
function genericParams(f: SFile, d: number): Set<string> {
  const out = new Set<string>();
  for (let i = d; i >= 0; i = f.decls[i]?.p ?? -1) {
    const g = f.decls[i]?.gen;
    if (g) for (const m of g.matchAll(/(?:^|[<,])\s*(?:each\s+)?([A-Z]\w*)/g)) out.add(m[1]!);
    if (f.decls[i]!.p === i) break;
  }
  return out;
}
/** A name fixed in the source: a string literal, or `String(describing: X.self)` (the type's name). */
const literal = (text: string | undefined) => (text ? /^"((?:[^"\\]|\\.)*)"$/.exec(text.trim())?.[1] ?? /^String\(describing:\s*([A-Z]\w*)\.self\)$/.exec(text.trim())?.[1] : undefined);

export const dynamicReferences: Classifier<IosFacts> = {
  id: "swift.dynamic-references",
  after: ["swift.syntax.decls", "swift.index.symbols", "swift.index.references", "swift.syntax.references", "ios.resources.contents", "ios.fs.files"],
  run(ctx: Ctx) {
    const facts = ctx.facts;
    const { sym, resources } = facts;
    const assets = new Map<string, string[]>();
    for (const a of resources.assets) (assets.get(a.name) ?? assets.set(a.name, []).get(a.name)!).push(ids.resource(a.catalog, a.name));
    const keys = new Map<string, string[]>();
    for (const s of resources.strings) { const id = ids.resource(stringTable(s.file), s.key); const l = keys.get(s.key) ?? keys.set(s.key, []).get(s.key)!; if (!l.includes(id)) l.push(id); }
    const nibs = new Map(facts.project.files.filter((f) => f.endsWith(".xib")).map((f) => [f.split("/").pop()!.replace(/\.xib$/, ""), ids.file(f)]));
    const typesByName = (n: string) => sym.types.filter((t) => t.name === n || t.q === n || `${t.module}.${t.q}` === n);

    for (const [file, f] of facts.files) for (const s of f.sites) {
      const a0 = s.args[0];
      const lbl = a0?.label;
      let kind: string | undefined, name: string | undefined, targets: string[] = [], rel = "lang.loads-resource";
      switch (s.callee) {
        case "NSClassFromString": kind = "class by name"; name = literal(a0?.text); targets = name ? typesByName(name).map((t) => t.id) : []; rel = "lang.references-by-name"; break;
        case "NSSelectorFromString": kind = "selector by name"; name = literal(a0?.text); break;
        case ".perform": case ".responds": {
          // NSObject perform(_:with:afterDelay:on:) / responds(to:) with a selector that is not a #selector literal
          // (context.perform { } and request performers are not selector calls)
          const sel = s.callee === ".responds" ? lbl === "to" : !!a0 && !a0.closure && !a0.label && (s.args.some((x) => ["with", "afterDelay", "on", "onThread", "waitUntilDone"].includes(x.label ?? "")) || /Selector/.test(a0.text));
          if (sel && a0 && !/^#selector/.test(a0.text)) { kind = "selector by name"; name = literal(/NSSelectorFromString\((.*)\)/.exec(a0.text)?.[1]); }
          break;
        }
        case ".value": case ".setValue": { const k = s.args.find((x) => x.label === "forKey" || x.label === "forKeyPath"); if (k) { kind = "key-value coding"; name = literal(k.text); } break; }
        case "Mirror": if (lbl === "reflecting") kind = "reflection"; break;
        case "UINib": case ".loadNibNamed": { const n = s.args.find((x) => x.label === "nibName") ?? (s.callee === ".loadNibNamed" ? a0 : undefined); if (n) { kind = "nib by name"; name = literal(n.text); const t = name ? nibs.get(name) : undefined; targets = t ? [t] : []; } break; }
        case "UIImage": case "UIColor": if (lbl === "named") { kind = "asset by name"; name = literal(a0!.text); targets = name ? assets.get(name) ?? [] : []; } break;
        case "Image": case "Color": if (a0 && (!lbl || lbl === "decorative") && !a0.closure) { kind = "asset by name"; name = literal(a0.text); targets = name ? assets.get(name) ?? [] : []; } break;
        case "NSLocalizedString": if (a0 && !lbl) { kind = "localized key"; name = literal(a0.text); targets = name ? keys.get(name) ?? [] : []; } break;
        case "String": if (lbl === "localized") { kind = "localized key"; name = literal(a0!.text); targets = name ? keys.get(name) ?? [] : []; } break;
      }
      if (!kind) continue;
      const src = sourceOf(facts, file, s.d);
      if (!ctx.nodes.has(src)) continue;
      const resolved = targets.length > 0;
      const e = [ev(file, s.l, `${s.callee}(${a0?.text ?? ""})`.slice(0, 120))];
      for (const t of targets) ctx.edge(src, rel, t, targets.length > 1 ? 0.8 : 0.95, e, { ...(targets.length > 1 ? { attrs: { ambiguous: "true" } } : {}) });
      // what stays unknown: a computed name, or a literal that names nothing in the workspace
      if (!resolved) ctx.label(src, "swift.dynamic-reference", 1, e, { attrs: { kind, ...(name !== undefined ? { name } : {}), resolved: false } });
    }

    // type names the index cannot explain
    if (!facts.index) return;
    const seen = new Map<string, { reason: string; n: number; file: string; line: number }>();
    const declared = new Set(sym.types.map((t) => t.name));
    for (const [file, f] of facts.files) {
      if (!sym.indexedFiles.has(file) || facts.generatedFiles.has(file)) continue;
      for (const r of f.refs) {
        if (r.pp || !(r.k === "type" || r.k === "construct" || r.k === "static") || !/^[A-Z]/.test(r.n) || r.q && !/^[A-Z]/.test(r.q)) continue;
        if (KEYWORDS.has(r.n) || genericParams(f, r.d).has(r.k === "static" ? r.q! : r.n)) continue;
        if (r.k === "static" && !r.q) continue;
        const v = sym.indexVerdict(file, r.l, r.c);
        // only positive evidence: the compiler resolved the name to a workspace module, yet no workspace file declares it.
        // Index silence ("none") is a gap of the index at that position (patterns, generic clauses), not missing code.
        if (v !== "outside-workspace") continue;
        const name = r.k === "static" ? r.q! : r.n;
        if (declared.has(name)) continue; // a workspace file declares it: a file shared by several targets, indexed under another module
        const cur = seen.get(name) ?? seen.set(name, { reason: "declared in a workspace module outside the workspace files (generated at build time)", n: 0, file, line: r.l }).get(name)!;
        cur.n++;
      }
    }
    for (const [name, x] of seen) {
      const id = ensureExternal(ctx.nodes, sym, sym.externalId(name));
      ctx.label(id, "swift.unresolved", 1, [ev(x.file, x.line, name, x.reason)], { attrs: { reason: x.reason, uses: x.n } });
    }
  },
};
