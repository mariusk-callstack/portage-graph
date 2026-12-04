// Model navigation votes (classifier `ios.model.navigation`): where a navigation call the rules could not resolve
// goes. The rules type a call's argument statically; they cannot follow a controller built a few lines up behind a
// container (`navigationController.present(UINavigationController(rootViewController: setupUI))`), handed through a
// signal. A language model reads the enclosing code and picks the target from a closed list of candidate types, or says
// "unknown". Back calls (dismiss, pop) are not asked: where the user returns is whoever showed the screen at run time,
// which the back classifier derives from the forward edges; it runs after this one, so every forward edge found here
// also gives it a presenter.
//
// Same contract as role votes (llm/role-votes.ts): `portage-graph votes --navigation` asks offline and writes
// `.portage/model-nav-votes.json`; a build reads only that file and emits an edge when all three votes name the same
// candidate and the excerpt the model saw is unchanged. Candidates come from the graph (screens named in the enclosing
// type), so an answer is always an existing node of the kind the
// relationship requires (a view controller for UIKit, a view for SwiftUI).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import type { Classifier } from "../classifiers/contract.js";
import type { NodeRegistry } from "../model/nodes.js";
import type { MaterialNode, WorkspaceGraph } from "../graph/workspace-graph.js";
import { answerSettings, type ChatMessage, type LlmClient } from "./apex.js";
import { relationshipDescendants } from "../ontology/index.js";

export const NAV_PROMPT_VERSION = "nav@3";
export const NAV_VOTES = 3;
const MAX_EXCERPT = 60;
const MAX_CANDIDATES = 15;
const TRUSTED = new Set(["agreed", "single", "resolved"]);
const VENDORED = /(^|\/)(\.build|Pods|Carthage|SourcePackages|checkouts|DerivedData|Vendor|vendor|ThirdParty|third_party)\//;

/** One kind of navigation call: how it reads in the source and the edge it makes. */
interface SiteKind { id: string; lang: "swift" | "objc"; re: RegExp; relation: string; attrs: Record<string, string>; target: "uikit" | "swiftui"; question: string }
const FORWARD_Q = "Which candidate type is the screen this call shows?";
export const SITE_KINDS: SiteKind[] = [
  { id: "push", lang: "swift", re: /\bpushViewController\s*\(/, relation: "ios.uikit.push", attrs: { presentation: "push" }, target: "uikit", question: FORWARD_Q },
  { id: "show", lang: "swift", re: /(?:^|[^\w.]|\.)show\s*\([^()\n]*sender\s*:/, relation: "ios.uikit.push", attrs: { presentation: "push" }, target: "uikit", question: FORWARD_Q },
  { id: "show-detail", lang: "swift", re: /\bshowDetailViewController\s*\(/, relation: "ios.uikit.show-detail", attrs: { presentation: "detail" }, target: "uikit", question: FORWARD_Q },
  { id: "present", lang: "swift", re: /(?:^|[^\w.]|\.)present\s*\(/, relation: "ios.uikit.present", attrs: { presentation: "modal" }, target: "uikit", question: FORWARD_Q },
  { id: "sheet", lang: "swift", re: /\.sheet\s*\(/, relation: "ios.swiftui.sheet", attrs: { presentation: "sheet" }, target: "swiftui", question: FORWARD_Q },
  { id: "full-screen", lang: "swift", re: /\.fullScreenCover\s*\(/, relation: "ios.swiftui.full-screen-cover", attrs: { presentation: "full-screen" }, target: "swiftui", question: FORWARD_Q },
  { id: "popover", lang: "swift", re: /\.popover\s*\(/, relation: "ios.swiftui.popover", attrs: { presentation: "popover" }, target: "swiftui", question: FORWARD_Q },
  { id: "link", lang: "swift", re: /\bNavigationLink\s*[({]/, relation: "ios.swiftui.navigation-link", attrs: { presentation: "push" }, target: "swiftui", question: FORWARD_Q },
  { id: "destination", lang: "swift", re: /\.navigationDestination\s*\(/, relation: "ios.swiftui.navigation-destination", attrs: { presentation: "push" }, target: "swiftui", question: FORWARD_Q },
  { id: "push", lang: "objc", re: /\bpushViewController\s*:/, relation: "ios.uikit.push", attrs: { presentation: "push" }, target: "uikit", question: FORWARD_Q },
  { id: "present", lang: "objc", re: /\bpresentViewController\s*:/, relation: "ios.uikit.present", attrs: { presentation: "modal" }, target: "uikit", question: FORWARD_Q },
  { id: "show-detail", lang: "objc", re: /\bshowDetailViewController\s*:/, relation: "ios.uikit.show-detail", attrs: { presentation: "detail" }, target: "uikit", question: FORWARD_Q },
  { id: "show", lang: "objc", re: /\bshowViewController\s*:/, relation: "ios.uikit.push", attrs: { presentation: "push" }, target: "uikit", question: FORWARD_Q },
];
/** Every relationship this step may emit (catalog emissions; the back classifier reads them). */
export const NAV_RELATIONS = [...new Set([...SITE_KINDS.map((k) => k.relation), "ios.uikit.present-dialog"])];
/** Navigation containers (stacks, tabs, splits) and hosting wrappers: they show a root, never are the screen shown. */
const CONTAINER_LABELS = ["ios.uikit.view-controller.navigation", "ios.uikit.view-controller.tab-bar", "ios.uikit.view-controller.split"];
// and the base class: a declared type (`UIViewController`) says nothing about the screen shown
const CONTAINER_EXTERNAL = /^(UIViewController|UINavigationController|UITabBarController|UISplitViewController|UIHostingController|UIPageViewController)$/;
const kindById = (lang: string, id: string) => SITE_KINDS.find((k) => k.lang === lang && k.id === id);

export interface NavCandidate { name: string; id: string }
export interface NavEntry {
  /** `<file>:<line>:<kind>` */
  site: string;
  file: string;
  line: number;
  lang: "swift" | "objc";
  kind: string;
  /** The enclosing member (or type) the edge starts from. */
  source: string;
  /** The excerpt the model saw (lines of `file`) and its hash (prompt included). */
  from: number;
  to: number;
  hash: string;
  candidates: NavCandidate[];
  votes: string[];
  model: string;
  reasoningEffort: string;
  temperature: number;
  at: string;
}
export interface NavCache { format: "portage-graph/model-nav-votes/1"; prompt: string; entries: NavEntry[] }
export const NAV_VOTES_FILE = (root: string) => join(root, ".portage", "model-nav-votes.json");

export function loadNavVotes(root: string): NavCache | undefined {
  const p = NAV_VOTES_FILE(root);
  if (!existsSync(p)) return undefined;
  try { const c = JSON.parse(readFileSync(p, "utf8")) as NavCache; return c.format === "portage-graph/model-nav-votes/1" && Array.isArray(c.entries) ? c : undefined; } catch { return undefined; }
}
export function saveNavVotes(root: string, c: NavCache) {
  mkdirSync(join(root, ".portage"), { recursive: true });
  c.entries.sort((a, b) => a.site.localeCompare(b.site));
  writeFileSync(NAV_VOTES_FILE(root), JSON.stringify(c, null, 1) + "\n");
}

export function navSystemPrompt(): string {
  return [
    "You read iOS code (Swift / Objective-C) and resolve one navigation call per item: the line marked `◀ SITE`.",
    "Each item asks one question and lists candidate types. Answer with one candidate name exactly as listed, or",
    "\"unknown\" when the code shown does not determine it (the target is a parameter, comes from a caller, a",
    "factory or a value you cannot see, or several candidates are equally possible). Never guess from names alone:",
    "the answer must follow from the code shown.",
    "The answer is the screen the call shows (push, present, show, sheet, fullScreenCover, popover, NavigationLink,",
    "navigationDestination). A container built around it (`UINavigationController(rootViewController: x)`, a hosting controller",
    "around a view) shows its root: answer the root's type.",
    "A NavigationLink's destination is its `destination:` argument (or the view it builds for its value); the label",
    "(the trailing closure or `label:` content shown in the list) is never the destination.",
    "A sheet / fullScreenCover / popover shows the view built in its content closure.",
    "Answer with one JSON object and nothing else: {\"answers\": {\"<item id>\": \"<candidate name or unknown>\", ...}}.",
  ].join("\n");
}
let digest: string | undefined;
const promptDigest = () => (digest ??= createHash("sha256").update(`${NAV_PROMPT_VERSION}\n${navSystemPrompt()}`).digest("hex"));

/** Lines `from..to` of a file with the site line marked, and the hash of what the model sees (prompt included). */
export function navExcerpt(root: string, file: string, from: number, to: number, site: number): { text: string; hash: string } | undefined {
  let lines: string[];
  try { lines = readFileSync(join(root, file), "utf8").split("\n"); } catch { return undefined; }
  if (site > lines.length || to > lines.length) return undefined;
  const text = lines.slice(from - 1, to).map((l, i) => (from + i === site ? `${l}    // ◀ SITE` : l)).join("\n");
  return { text, hash: createHash("sha256").update(`${promptDigest()}\n${text}`).digest("hex").slice(0, 16) };
}

const word = (name: string) => new RegExp(`(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`);
const trustedLabel = (n: MaterialNode | undefined, l: string) => !!n?.labels.some((x) => x.label === l && TRUSTED.has(x.status));
const ownerType = (id: string) => (/^[fpe]:/.test(id) && id.includes("#") ? `t:${id.slice(2, id.indexOf("#"))}` : id);
const simple = (n: MaterialNode) => (n.qname ?? n.name).split(".").pop()!;

export interface NavSite { file: string; line: number; lang: "swift" | "objc"; kind: SiteKind; source: MaterialNode; owner: MaterialNode | undefined; from: number; to: number; candidates: NavCandidate[] }

/** Sites the claims already resolve: `file:line` of every affirmed navigation, dialog or back edge claim. */
export async function coveredSites(claimsFile: string): Promise<Set<string>> {
  // dialogs too: an alert the rules already saw presented is not an open site
  const types = new Set([...relationshipDescendants("app.navigates-to"), ...relationshipDescendants("app.navigates-back"), ...relationshipDescendants("app.presents-dialog")]);
  const out = new Set<string>();
  if (!existsSync(claimsFile)) return out;
  const rl = createInterface({ input: createReadStream(claimsFile), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"affirm"') || !line.includes('"edge"')) continue;
    const c = (JSON.parse(line) as { c?: { polarity: string; fact: { kind: string; type?: string }; evidence: { file?: string; line?: number }[] } }).c;
    if (!c || c.polarity !== "affirm" || c.fact.kind !== "edge" || !types.has(c.fact.type!)) continue;
    for (const e of c.evidence) if (e.file && e.line) out.add(`${e.file}:${e.line}`);
  }
  return out;
}

/**
 * Navigation call sites in project code (not test, preview or vendored code) with no navigation claim, each
 * with its enclosing member, an excerpt range and the candidate targets the graph offers. Sites with no candidate are
 * left out: the model would have nothing to choose from.
 */
export function navSites(root: string, graph: WorkspaceGraph, covered: Set<string>): NavSite[] {
  const nodes = graph.nodes();
  const byFile = new Map<string, MaterialNode[]>();
  for (const n of nodes) if (n.file && n.line && (n.kind === "function" || n.kind === "property" || n.kind === "type")) (byFile.get(n.file) ?? byFile.set(n.file, []).get(n.file)!).push(n);
  // containers are never the answer: the screen shown is their root (PG-096 precision audit: nav@2 named the container
  // when the root was not listed)
  const container = (n: MaterialNode) => CONTAINER_LABELS.some((l) => trustedLabel(n, l));
  const vcs = nodes.filter((n) => n.kind === "type" && trustedLabel(n, "ios.uikit.view-controller") && !container(n) && !n.id.startsWith("x"));
  const views = nodes.filter((n) => n.kind === "type" && trustedLabel(n, "ios.swiftui.view") && !n.id.startsWith("x"));
  const extVcs = nodes.filter((n) => n.kind === "external" && /Controller$/.test(n.name) && !CONTAINER_EXTERNAL.test(n.name));
    const out: NavSite[] = [];
  for (const f of nodes) {
    if (f.kind !== "file" || !f.file || VENDORED.test(f.file)) continue;
    const lang = trustedLabel(f, "fs.source.swift") ? "swift" : trustedLabel(f, "fs.source.objc") ? "objc" : undefined;
    if (!lang || trustedLabel(f, "fs.test-source") || f.labels.some((l) => l.label === "app.test" || l.label === "app.preview")) continue;
    let lines: string[];
    try { lines = readFileSync(join(root, f.file), "utf8").split("\n"); } catch { continue; }
    const decls = byFile.get(f.file) ?? [];
    lines.forEach((raw, i) => {
      const lineNo = i + 1;
      const l = raw.replace(/\/\/.*$/, "");
      if (!l.trim() || /\bfunc\s/.test(l) || /^\s*(\*|\/\*)/.test(l) || /(case|=)\s*\.(sheet|popover|fullScreenCover|present|push)\s*\(/.test(l)) return;
      const kind = SITE_KINDS.find((k) => k.lang === lang && k.re.test(l));
      if (!kind || covered.has(`${f.file}:${lineNo}`)) return;
      // a NavigationLink is asked only in its destination forms (`destination:`, a title then the destination closure,
      // a leading destination closure); in the value forms (`NavigationLink(value: v) { label }`, route-value
      // initialisers such as `NavigationLink(.thread(t)) { label }`) the closure is the label and the destination is
      // decided elsewhere (navigationDestination, which the rules read)
      if (kind.id === "link" && /\bNavigationLink\s*\(\s*(value\s*:|\.)/.test(l)) return;
      const enclosing = decls.filter((d) => d.line! <= lineNo && (d.endLine ?? d.line!) >= lineNo).sort((a, b) => (a.endLine! - a.line!) - (b.endLine! - b.line!));
      const member = enclosing.find((d) => d.kind !== "type");
      const owner = enclosing.find((d) => d.kind === "type") ?? (member ? graph.node(ownerType(member.id)) : undefined);
      const source = member ?? owner;
      if (!source || owner?.labels.some((x) => (x.label === "app.test" || x.label === "app.preview") && TRUSTED.has(x.status))) return;
      // the excerpt: the enclosing member, or a window of it around the site
      const span = member ? [member.line!, member.endLine ?? member.line!] : [Math.max(1, lineNo - 20), Math.min(lines.length, lineNo + 20)];
      let from = span[0]!, to = Math.min(span[1]!, lines.length);
      if (to - from + 1 > MAX_EXCERPT) { from = Math.max(from, lineNo - MAX_EXCERPT / 2); to = Math.min(to, from + MAX_EXCERPT - 1); }
      // the text the candidates are named in: the enclosing type's declaration (properties, factories) and the excerpt
      const typeText = owner?.line ? lines.slice(owner.line - 1, owner.endLine ?? owner.line).join("\n") : lines.slice(from - 1, to).join("\n");
      const named = (pool: MaterialNode[]) => pool.filter((n) => n.id !== owner?.id && word(simple(n)).test(typeText));
      let cands: MaterialNode[];
      if (kind.target === "uikit") cands = [...named(vcs), ...extVcs.filter((n) => word(n.name).test(lines.slice(from - 1, to).join("\n")))];
      else cands = named(views);
      const seen = new Set<string>();
      const list: NavCandidate[] = [];
      for (const n of cands) {
        if (seen.has(n.id) || list.length >= MAX_CANDIDATES) continue;
        seen.add(n.id);
        const base = n.kind === "external" ? n.name : n.qname ?? n.name;
        const name = list.some((c) => c.name === base) ? `${base} (${n.id})` : base;
        list.push({ name, id: n.id });
      }
      if (!list.length) return;
      out.push({ file: f.file!, line: lineNo, lang, kind, source, owner, from, to, candidates: list });
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const a = [...xs];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

function navCard(site: NavSite, text: string, ref: string): string {
  return [`### ${ref}`, `call: ${site.kind.id} (${site.lang}) in ${site.owner ? (site.owner.qname ?? site.owner.name) : site.file}`, `question: ${site.kind.question}`,
    `candidates: ${site.candidates.map((c) => c.name).join(" | ")}`, "```" + site.lang, text, "```"].join("\n");
}

export function parseNavAnswers(content: string): Map<string, string> {
  const m = new Map<string, string>();
  try {
    const a = (JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")) as { answers?: Record<string, unknown> }).answers;
    if (a && typeof a === "object") for (const [k, v] of Object.entries(a)) if (typeof v === "string") m.set(k, v.trim());
  } catch { /* an unreadable reply abstains */ }
  return m;
}

export interface NavVoteRun { sites: number; asked: number; reused: number; calls: number; failedCalls: number }

export async function runNavVotes(root: string, graph: WorkspaceGraph, claimsFile: string, client: LlmClient,
  opts: { max?: number; batch?: number; parallel?: number; log?: (m: string) => void } = {}): Promise<NavVoteRun & { cache: NavCache }> {
  const log = opts.log ?? (() => {});
  const settings = answerSettings(client.cfg);
  const prev = loadNavVotes(root);
  const old = new Map((prev?.prompt === NAV_PROMPT_VERSION ? prev.entries : []).map((e) => [e.site, e]));
  const sites = navSites(root, graph, await coveredSites(claimsFile));
  const cache: NavCache = { format: "portage-graph/model-nav-votes/1", prompt: NAV_PROMPT_VERSION, entries: [] };
  const run: NavVoteRun = { sites: sites.length, asked: 0, reused: 0, calls: 0, failedCalls: 0 };
  const todo: { s: NavSite; text: string; hash: string }[] = [];
  const key = (s: NavSite) => `${s.file}:${s.line}:${s.kind.id}`;
  for (const s of sites.slice(0, opts.max ?? 2000)) {
    const ex = navExcerpt(root, s.file, s.from, s.to, s.line);
    if (!ex) continue;
    const o = old.get(key(s));
    const sameCands = o && o.candidates.map((c) => c.id).join("|") === s.candidates.map((c) => c.id).join("|");
    if (o && sameCands && o.hash === ex.hash && o.model === settings.model && o.reasoningEffort === settings.reasoningEffort && o.temperature === settings.temperature && o.votes.length >= NAV_VOTES) { cache.entries.push(o); run.reused++; continue; }
    todo.push({ s, ...ex });
  }
  const size = opts.batch ?? 8;
  const batches: (typeof todo)[] = [];
  for (let i = 0; i < todo.length; i += size) batches.push(todo.slice(i, i + size));
  const system = navSystemPrompt();
  let next = 0, done = 0;
  const worker = async () => {
    for (let b = next++; b < batches.length; b = next++) {
      const items = batches[b]!;
      const refs = items.map((_, i) => `S${i + 1}`);
      const votes: string[][] = items.map(() => []);
      for (let v = 0; v < NAV_VOTES; v++) {
        const order = shuffled(items.map((_, i) => i), 7 + v);
        const user = order.map((i) => navCard(items[i]!.s, items[i]!.text, refs[i]!)).join("\n\n");
        const msgs: ChatMessage[] = [{ role: "system", content: system }, { role: "user", content: `Items (ids ${refs.join(", ")}):\n\n${user}` }];
        run.calls++;
        let answers = new Map<string, string>();
        try { answers = parseNavAnswers((await client.chat(msgs, 7 + v)).content); } catch (e) {
          if ((e as Error).constructor.name === "LlmFatalError") throw e;
          run.failedCalls++; log(`  batch ${b + 1} vote ${v + 1} failed: ${(e as Error).message}`);
        }
        items.forEach((_, i) => votes[i]!.push(answers.get(refs[i]!) ?? "abstain"));
      }
      const at = new Date().toISOString();
      items.forEach(({ s, hash }, i) => {
        cache.entries.push({ site: key(s), file: s.file, line: s.line, lang: s.lang, kind: s.kind.id, source: s.source.id, from: s.from, to: s.to, hash, candidates: s.candidates, votes: votes[i]!, ...settings, at });
        run.asked++;
      });
      done++;
      if (done % 5 === 0 || done === batches.length) { log(`  ${done}/${batches.length} batches`); saveNavVotes(root, cache); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.parallel ?? 4, batches.length) }, worker));
  saveNavVotes(root, cache);
  return { ...run, cache };
}

/** The candidate all votes name (none abstained, none "unknown"). */
export function navUnanimous(e: Pick<NavEntry, "votes" | "candidates">): NavCandidate | undefined {
  if (e.votes.length < NAV_VOTES || e.votes.some((v) => v !== e.votes[0])) return undefined;
  return e.candidates.find((c) => c.name === e.votes[0]);
}

export interface NavApplication { emitted: number; unknown: number; split: number; stale: number; missingNode: number; wrongKind: number }

/** The build's `ios.model.navigation` classifier: reads the cache only. */
export function modelNavigationClassifier<F>(root: string, cache: NavCache, nodes: NodeRegistry, stats: NavApplication, log: (m: string) => void = () => {}): Classifier<F> {
  return {
    id: "ios.model.navigation",
    after: ["ios.uikit.navigation", "ios.swiftui.navigation", "ios.rule.framework-supertypes"],
    // everything that reads navigation edges sees these too (back derives presenters from them)
    before: ["ios.swiftui.composition", "ios.navigation.back", "ios.arch.containers", "ios.arch.screens", "ios.arch.coordinators", "ios.arch.flow"],
    run(ctx) {
      if (cache.prompt !== NAV_PROMPT_VERSION) { log(`model navigation votes: cache is for prompt ${cache.prompt}, this build reads ${NAV_PROMPT_VERSION}; ignored (run portage-graph votes --navigation)`); return; }
      for (const e of cache.entries) {
        const kind = kindById(e.lang, e.kind);
        if (!kind) { stats.wrongKind++; continue; }
        const ex = navExcerpt(root, e.file, e.from, e.to, e.line);
        if (!ex || ex.hash !== e.hash) { stats.stale++; continue; }
        if (e.votes.length >= NAV_VOTES && e.votes.every((v) => v === "unknown")) { stats.unknown++; continue; }
        const c = navUnanimous(e);
        if (!c) { stats.split++; continue; }
        if (!nodes.has(e.source) || !nodes.has(c.id)) { stats.missingNode++; continue; }
        // the target must be what the relationship requires (a controller for UIKit, a view for SwiftUI)
        const ext = nodes.get(c.id)?.kind === "external";
        const ok = kind.target === "uikit" ? ext || ctx.hasLabel(c.id, "ios.uikit.view-controller") : ctx.hasLabel(c.id, "ios.swiftui.view");
        if (!ok) { stats.wrongKind++; continue; }
        // an alert is a dialog, not a screen: the call presents a dialog (as the rules record it)
        const alert = kind.target === "uikit" && (ctx.hasLabel(c.id, "ios.uikit.view-controller.alert") || (ext && nodes.get(c.id)?.name === "UIAlertController"));
        const relation = alert && (kind.relation === "ios.uikit.present" || kind.relation === "ios.uikit.show-detail") ? "ios.uikit.present-dialog" : kind.relation;
        if (alert && relation === kind.relation) { stats.wrongKind++; continue; }
        ctx.edge(e.source, relation, c.id, 0.8, [{ file: e.file, line: e.line, construct: "model votes", note: `${e.model} ${e.votes.length}/${e.votes.length} unanimous (${cache.prompt}, reasoning ${e.reasoningEffort})` }],
          { basis: "inference", attrs: alert ? { via: "model" } : { ...kind.attrs, via: "model" } });
        stats.emitted++;
      }
      log(`model navigation votes: ${stats.emitted} edge(s), ${stats.unknown} unknown, ${stats.split} split, ${stats.stale} stale, ${stats.wrongKind} of the wrong kind, ${stats.missingNode} for missing nodes`);
    },
  };
}
