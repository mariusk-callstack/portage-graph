// Model role votes (classifier `model.roles`): a language model (Apex, thinking off) names the architectural role of
// project types the rules left without one, and confirms role findings that rest on one independent classifier group
// (the review queue). It patches gaps without costing reproducibility:
//
// - `portage-graph votes` (offline, explicit) asks the model and writes `.portage/model-votes.json`: per type, the
//   excerpt's hash, the votes and the model settings. Answers already cached for the same excerpt, prompt and settings
//   are reused, never asked again.
// - A build never calls the model. `model.roles` reads only that file: an entry counts when its excerpt is unchanged
//   (hash) and all its votes agree on one role ("none" is a vote for no role). A changed type's entry is stale and
//   ignored until it is asked again. Same code + same cache file = same graph; no cache file = the graph without it.
//
// Votes are blind: the card holds the type's source and compiler facts (supertypes, who uses it), never the rules'
// labels, so the model is a separate correlation group ("llm"). Each of the 3 votes sees the batch in another order with
// another seed. Only unanimous votes are emitted, calibrated at the measured accuracy of unanimous Apex role votes
// (reconcile/calibration.ts); majority votes (right 39–51% in research) are kept in the cache for review and never
// emitted. A type that already has a role is confirmed (the vote names that role or an ancestor of it) or refined (a
// role below it: data model → persistent entity); a vote for another role is counted as a disagreement and listed by
// the command, not emitted.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { concept, conceptAncestors } from "../ontology/index.js";
import { MODEL_ROLE_CHOICES } from "../ontology/concepts/l3-l4-architecture.js";
import type { Classifier } from "../classifiers/contract.js";
import type { NodeRegistry, GraphNode } from "../model/nodes.js";
import type { WorkspaceGraph, MaterialNode } from "../graph/workspace-graph.js";
import { answerSettings, type ChatMessage, type LlmClient } from "./apex.js";

/** Bump when the prompt, the role list or the card format changes: cached answers of another version are not used. */
export const PROMPT_VERSION = "roles@3";
export const VOTES = 3;
/** The roles a vote may name (unified L4 vocabulary; definitions are the ontology's). */
export const ROLE_CHOICES = MODEL_ROLE_CHOICES;
/** Labels that count as "this type already has a role" (the choices and their ancestors). */
const ROLE_FAMILY = new Set<string>(ROLE_CHOICES.flatMap((r) => conceptAncestors(r)));
/** Labels that put a type out of scope (test, preview code). */
const OUT_OF_SCOPE = new Set(["app.test", "app.test.mock", "app.preview"]);
/** A type the rules call an entry (the app, a widget the system renders, an intent) is that entry; its role is not asked
 * (bark's RecentMessagesWidget was voted a screen: the screen is the view it hosts). */
const isEntry = (label: string) => label === "app.entry" || conceptAncestors(label).includes("app.entry");
const VOTED_KINDS = new Set(["class", "struct", "enum", "actor"]);
const VENDORED = /(^|\/)(\.build|Pods|Carthage|SourcePackages|checkouts|DerivedData|Vendor|vendor|ThirdParty|third_party)\//;
const MAX_LINES = 80;
const TRUSTED = new Set(["agreed", "single", "resolved"]);

export interface VoteEntry {
  node: string;
  file: string;
  line: number;
  endLine: number;
  /** sha256 (16 hex) of the prompt (version, role definitions) and the excerpt the model saw. */
  hash: string;
  /** Why it was asked: no role yet ("open") or a single-group role finding in the review queue ("confirm"). */
  reason: "open" | "confirm";
  votes: string[];
  model: string;
  reasoningEffort: string;
  temperature: number;
  at: string;
}
export interface VoteCache { format: "portage-graph/model-votes/1"; prompt: string; entries: VoteEntry[] }

export const VOTES_FILE = (root: string) => join(root, ".portage", "model-votes.json");

export function loadVotes(root: string): VoteCache | undefined {
  const p = VOTES_FILE(root);
  if (!existsSync(p)) return undefined;
  try {
    const c = JSON.parse(readFileSync(p, "utf8")) as VoteCache;
    return c.format === "portage-graph/model-votes/1" && Array.isArray(c.entries) ? c : undefined;
  } catch { return undefined; }
}
export function saveVotes(root: string, c: VoteCache) {
  mkdirSync(join(root, ".portage"), { recursive: true });
  c.entries.sort((a, b) => a.node.localeCompare(b.node));
  writeFileSync(VOTES_FILE(root), JSON.stringify(c, null, 1) + "\n");
}

/** The declaration's source lines the model sees (at most MAX_LINES), and their hash; undefined when unreadable. */
export function excerptOf(root: string, n: Pick<GraphNode, "file" | "line" | "endLine">): { text: string; line: number; endLine: number; hash: string } | undefined {
  if (!n.file || !n.line) return undefined;
  let lines: string[];
  try { lines = readFileSync(join(root, n.file), "utf8").split("\n"); } catch { return undefined; }
  const line = n.line, endLine = Math.min(n.endLine && n.endLine >= line ? n.endLine : line + MAX_LINES - 1, line + MAX_LINES - 1, lines.length);
  const text = lines.slice(line - 1, endLine).join("\n");
  return { text, line, endLine, hash: createHash("sha256").update(`${promptDigest()}\n${text}`).digest("hex").slice(0, 16) };
}

/** The type a member id belongs to (`f:M/Outer.T#x` → `t:M/Outer.T`), or the id itself for a type. */
const ownerType = (id: string) => (/^[fpe]:/.test(id) && id.includes("#") ? `t:${id.slice(2, id.indexOf("#"))}` : id);
const shortName = (id: string) => id.slice(id.lastIndexOf("/") + 1).replace(/@.*$/, "");

export interface Candidate { node: MaterialNode; reason: "open" | "confirm"; degree: number }

/**
 * Who to ask, highest trusted degree first: project types (class / struct / enum / actor, not vendored, not macro
 * expansions, not test or preview code) with no trusted role, and the types of role findings in the review queue.
 */
export function candidates(graph: WorkspaceGraph, review: { fact: { kind: string; subject: string; label?: string } }[] = []): Candidate[] {
  const confirm = new Set(review.filter((r) => r.fact.kind === "label" && r.fact.label && ROLE_FAMILY.has(r.fact.label)).map((r) => r.fact.subject));
  const out: Candidate[] = [];
  for (const n of graph.ofKind("type")) {
    if (!n.file || !n.line || n.id.startsWith("x") || VENDORED.test(n.file) || !VOTED_KINDS.has(n.declKind ?? "")) continue;
    // macro expansions (#Preview, @Model's helper types) are not written by anyone: their role is the macro's
    if (n.attrs?.["swift.generated"] || n.labels.some((l) => l.label === "swift.macro-generated")) continue;
    const trusted = n.labels.filter((l) => TRUSTED.has(l.status));
    if (trusted.some((l) => OUT_OF_SCOPE.has(l.label) || isEntry(l.label))) continue;
    const fileTest = graph.node(`file:${n.file}`)?.labels.some((l) => l.label === "fs.test-source" || l.label === "app.test");
    if (fileTest) continue;
    const hasRole = trusted.some((l) => ROLE_FAMILY.has(l.label));
    if (hasRole && !confirm.has(n.id)) continue;
    const degree = graph.inEdges(n.id).filter((e) => TRUSTED.has(e.status)).length + graph.outEdges(n.id).filter((e) => TRUSTED.has(e.status)).length;
    out.push({ node: n, reason: hasRole ? "confirm" : "open", degree });
  }
  // confirmations first (few, high impact), then open types by degree; ties by id for a stable order
  return out.sort((a, b) => (a.reason === b.reason ? 0 : a.reason === "confirm" ? -1 : 1) || b.degree - a.degree || a.node.id.localeCompare(b.node.id));
}

/** One card: compiler facts and the source excerpt. No labels: votes must stay independent of the rules. */
export function card(graph: WorkspaceGraph, n: MaterialNode, excerpt: string, ref: string): string {
  const supers = graph.outEdges(n.id).filter((e) => e.type === "lang.inherits" || e.type === "lang.conforms").map((e) => shortName(e.target));
  const users = [...new Set(graph.inEdges(n.id).map((e) => ownerType(e.source)).filter((s) => s !== n.id && s.startsWith("t:")))].sort().slice(0, 8).map(shortName);
  const lang = n.language === "objc" ? "objc" : "swift";
  return [`### ${ref}`, `name: ${n.qname ?? n.name} (${n.declKind}${n.module ? `, module ${n.module}` : ""})`, `file: ${n.file}`,
    ...(supers.length ? [`supertypes: ${[...new Set(supers)].sort().join(", ")}`] : []), ...(users.length ? [`used by: ${users.join(", ")}`] : []),
    "```" + lang, excerpt, "```"].join("\n");
}

let digest: string | undefined;
/** The prompt version and the system prompt (role definitions included): editing a definition invalidates the answers. */
const promptDigest = () => (digest ??= createHash("sha256").update(`${PROMPT_VERSION}\n${systemPrompt()}`).digest("hex"));

export function systemPrompt(): string {
  const roles = ROLE_CHOICES.map((r) => `- ${r}: ${concept(r)?.definition ?? ""}`).join("\n");
  return [
    "You classify the types of an iOS app (Swift / Objective-C) by architectural role.",
    "For each type choose exactly one role id from the list, or \"none\" when no role fits (helpers, extensions of",
    "utilities, constants, formatters, small option enums, UI state values, protocols' witnesses). Prefer the most",
    "specific role that the code shows; judge from the code and the facts given, not from the name alone.",
    "Judge what the type itself is, not what it builds: a factory or descriptor that creates a view or a service does",
    "not take the role of what it creates.",
    "", "Roles:", roles, "- none: no role above fits.", "",
    "Answer with one JSON object and nothing else: {\"answers\": {\"<type id>\": \"<role id or none>\", ...}} with one",
    "entry for every type id given.",
  ].join("\n");
}

/** A deterministic permutation (vote i sees the batch in its own order). */
function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const a = [...xs];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

const VALID = new Set<string>([...ROLE_CHOICES, "none"]);
export function parseAnswers(content: string): Map<string, string> {
  const m = new Map<string, string>();
  let o: unknown;
  try { o = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return m; }
  const a = (o as { answers?: unknown })?.answers;
  if (a && typeof a === "object") for (const [k, v] of Object.entries(a as Record<string, unknown>)) if (typeof v === "string") m.set(k, VALID.has(v) ? v : "abstain");
  return m;
}

export interface VoteRun { asked: number; reused: number; stale: number; calls: number; failedCalls: number }

/**
 * Ask the model about up to `max` candidates (cached answers for the same excerpt, prompt and settings are reused) and
 * write the cache. Batches of `batch` cards, VOTES votes per batch, `parallel` requests at a time.
 */
export async function runVotes(root: string, graph: WorkspaceGraph, review: Parameters<typeof candidates>[1], client: LlmClient,
  opts: { max?: number; batch?: number; parallel?: number; log?: (m: string) => void } = {}): Promise<VoteRun & { cache: VoteCache }> {
  const log = opts.log ?? (() => {});
  const settings = answerSettings(client.cfg);
  const prev = loadVotes(root);
  const cache: VoteCache = { format: "portage-graph/model-votes/1", prompt: PROMPT_VERSION, entries: [] };
  const old = new Map((prev?.prompt === PROMPT_VERSION ? prev.entries : []).map((e) => [e.node, e]));
  const run: VoteRun = { asked: 0, reused: 0, stale: 0, calls: 0, failedCalls: 0 };
  const todo: { c: Candidate; ex: NonNullable<ReturnType<typeof excerptOf>> }[] = [];
  const all = candidates(graph, review);
  for (const c of all.slice(0, opts.max ?? 400)) {
    const ex = excerptOf(root, c.node);
    if (!ex) continue;
    const o = old.get(c.node.id);
    if (o && o.hash === ex.hash && o.model === settings.model && o.reasoningEffort === settings.reasoningEffort && o.temperature === settings.temperature && o.votes.length >= VOTES) { cache.entries.push({ ...o, reason: c.reason }); run.reused++; old.delete(c.node.id); continue; }
    if (o) run.stale++;
    todo.push({ c, ex });
  }
  // answers for candidates beyond --max stay (a smaller --max must not forget them); answers for types that are no
  // longer candidates (given a role by the rules since, removed, out of scope) are dropped
  const still = new Set(all.map((c) => c.node.id));
  for (const o of old.values()) if (still.has(o.node)) cache.entries.push(o);
  const size = opts.batch ?? 10;
  const batches: (typeof todo)[] = [];
  for (let i = 0; i < todo.length; i += size) batches.push(todo.slice(i, i + size));
  const system = systemPrompt();
  let next = 0, done = 0;
  const worker = async () => {
    for (let b = next++; b < batches.length; b = next++) {
      const items = batches[b]!;
      const refs = items.map((_, i) => `T${i + 1}`);
      const votes: string[][] = items.map(() => []);
      for (let v = 0; v < VOTES; v++) {
        const order = shuffled(items.map((_, i) => i), 7 + v);
        const user = order.map((i) => card(graph, items[i]!.c.node, items[i]!.ex.text, refs[i]!)).join("\n\n");
        const msgs: ChatMessage[] = [{ role: "system", content: system }, { role: "user", content: `Types (ids ${refs.join(", ")}):\n\n${user}` }];
        run.calls++;
        let answers = new Map<string, string>();
        try { answers = parseAnswers((await client.chat(msgs, 7 + v)).content); } catch (e) {
          if ((e as Error).constructor.name === "LlmFatalError") throw e;
          run.failedCalls++; log(`  batch ${b + 1} vote ${v + 1} failed: ${(e as Error).message}`);
        }
        items.forEach((_, i) => votes[i]!.push(answers.get(refs[i]!) ?? "abstain"));
      }
      const at = new Date().toISOString();
      items.forEach(({ c, ex }, i) => {
        cache.entries.push({ node: c.node.id, file: c.node.file!, line: ex.line, endLine: ex.endLine, hash: ex.hash, reason: c.reason, votes: votes[i]!, ...settings, at });
        run.asked++;
      });
      done++;
      if (done % 5 === 0 || done === batches.length) { log(`  ${done}/${batches.length} batches`); saveVotes(root, cache); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.parallel ?? 4, batches.length) }, worker));
  saveVotes(root, cache);
  return { ...run, cache };
}

/** The single role all votes name, when they agree on one (and none abstained). */
export function unanimous(votes: readonly string[]): string | undefined {
  if (votes.length < VOTES || votes.some((v) => v !== votes[0])) return undefined;
  return votes[0] === "abstain" ? undefined : votes[0];
}

export interface VoteApplication { applied: number; confirmed: number; /** a more specific role in the branch the rules gave (data model → persistent entity) */ refined: number; noRole: number; disagreed: number; split: number; stale: number; unknown: number }

/**
 * The build's `model.roles` classifier: reads the cache only. Emits a role for a type without one, or confirms the
 * role a type has, when the votes are unanimous and the excerpt is unchanged.
 */
export function modelRolesClassifier<F>(root: string, cache: VoteCache, nodes: NodeRegistry, stats: VoteApplication, log: (m: string) => void = () => {}): Classifier<F> {
  return {
    id: "model.roles",
    after: ["unify.labels", "unify.reach"],
    run(ctx) {
      if (cache.prompt !== PROMPT_VERSION) { log(`model votes: cache is for prompt ${cache.prompt}, this build reads ${PROMPT_VERSION}; ignored (run portage-graph votes)`); return; }
      for (const e of cache.entries) {
        const n = nodes.get(e.node);
        if (!n) { stats.unknown++; continue; }
        const ex = excerptOf(root, n);
        if (!ex || ex.hash !== e.hash) { stats.stale++; continue; }
        const role = unanimous(e.votes);
        if (!role) { stats.split++; continue; }
        if (role === "none") { stats.noRole++; continue; }
        if (ctx.labels(n.id).some((f) => f.fact.kind === "label" && isEntry(f.fact.label))) { stats.disagreed++; continue; }
        const held = ctx.labels(n.id).filter((f) => f.fact.kind === "label" && ROLE_FAMILY.has(f.fact.label)).map((f) => (f.fact as { label: string }).label);
        // a vote naming the held role or an ancestor confirms it; one naming a role below it (the rules say data model,
        // the model says persistent entity) refines it; any other role disagrees
        const refines = held.length > 0 && !held.some((h) => conceptAncestors(h).includes(role)) && held.some((h) => conceptAncestors(role).includes(h));
        if (held.length && !refines && !held.some((h) => conceptAncestors(h).includes(role))) { stats.disagreed++; continue; }
        ctx.label(n.id, role, 0.9, [{ file: n.file!, line: ex.line, endLine: ex.endLine, construct: "model votes", note: `${e.model} ${e.votes.length}/${e.votes.length} unanimous (${cache.prompt}, reasoning ${e.reasoningEffort})` }], { basis: "inference", attrs: { model: e.model, prompt: cache.prompt } });
        if (refines) stats.refined++; else if (held.length) stats.confirmed++; else stats.applied++;
      }
      log(`model votes: ${stats.applied} role(s) added, ${stats.confirmed} confirmed, ${stats.refined} refined, ${stats.noRole} voted no role, ${stats.disagreed} disagreeing with the rules (not emitted), ${stats.split} split (not emitted), ${stats.stale} stale (code changed since the votes)${stats.unknown ? `, ${stats.unknown} for unknown nodes` : ""}`);
    },
  };
}
