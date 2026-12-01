// Token budgets for everything an agent reads (the context projection of the knowledge-graph design: the graph lives in
// the harness, the model's context holds only a selected, budgeted projection of it).
//
// Counting. No tokenizer of the current Claude models is public, so the budget is kept with a conservative estimate
// that is an upper bound of the public tokenizers in practice. Measured on 1,512 strings cut from this library's own
// answers (context Markdown and the MCP tools' JSON on four corpus apps), against o200k_base, cl100k_base and the
// public Anthropic tokenizer, taking the largest of the three per string:
//   - characters / 4 (the earlier rule) under-counts 899 of the 957 strings of 50+ tokens, by up to 40%: the "hard"
//     budget of a 1,000-token context really used up to 1,310 tokens (identifiers, paths and punctuation are dense);
//   - this estimate under-counts none of them (lowest ratio 1.065, median 1.27; Markdown and JSON alike).
// The estimate splits text into letter runs (camelCase pieces), digit runs, ASCII punctuation runs, newlines and other
// symbols: letters cost one token per 6, digits and punctuation one per 3, a newline one, another symbol two; times
// 1.15. Joining pieces with "\n" adds exactly one token per newline (no piece spans a newline), so a rendering's cost
// is the sum of its lines' costs plus its newlines: budgets are filled line by line without re-counting the text.
//
// An exact counter can be passed instead (`Tokenizer`), e.g. a model provider's token-counting endpoint; budget
// fitting then re-checks the whole rendering with it.

/** Counts the tokens of a string. */
export type Tokenizer = (s: string) => number;

const PIECE = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+|\n| {2,}| |[!-/:-@[-`{-~]+|[^\sA-Za-z0-9]/g;
const MARGIN = 1.15;

function raw(s: string): number {
  let t = 0;
  for (const m of s.matchAll(PIECE)) {
    const x = m[0], c = x.charCodeAt(0);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) t += Math.ceil(x.length / 6);
    else if (c >= 48 && c <= 57) t += Math.ceil(x.length / 3);
    else if (c === 32) t += x.length > 1 ? 1 : 0;
    else if (c === 10) t += 1;
    else t += c < 128 ? Math.ceil(x.length / 3) : 2;
  }
  return t;
}

/** The conservative token estimate (see the header): an upper bound of the public tokenizers on this library's output. */
export const estimateTokens: Tokenizer = (s) => Math.ceil(raw(s) * MARGIN);

/** The cost of lines joined by "\n", from their separate costs (exact for the estimate: newline pieces are additive). */
export function joinedCost(lineCosts: number[]): number {
  if (!lineCosts.length) return 0;
  let r = lineCosts.length - 1;
  for (const c of lineCosts) r += c;
  return Math.ceil(r * MARGIN);
}
/** Raw (pre-margin) cost of one line, for `joinedCost`. */
export const lineCost = raw;

/** What was left out of an answer to keep it within its budget. */
export interface Truncation { budget: number; tokens: number; note?: string; /** per list: how many items were left out */ omitted?: Record<string, number>; /** pass as `offset` to get the next items */ nextOffset?: number }

const getPath = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);
function setPath(o: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [k, ...rest] = path.split(".");
  if (!rest.length) return { ...o, [k!]: value };
  return { ...o, [k!]: setPath({ ...((o[k!] as Record<string, unknown>) ?? {}) }, rest.join("."), value) };
}

/**
 * Cut the lists of a JSON answer so that its serialization fits `budget` tokens. Every list named in `lists` (a key or
 * a dotted path such as `delta.nodes.added`) is cut to at most n items (n the largest that fits; shorter lists stay
 * whole), after skipping `offset` items of each, so all lists keep their first items rather than one list taking the
 * whole budget. The answer gains `truncated` when anything was left out or skipped. When even n = 0 does not fit (the
 * non-list part is over the budget), the lists are emptied and `truncated.tokens` says how large the answer still is.
 */
export function fitJson<T extends Record<string, unknown>>(answer: T, lists: string[], budget: number, opts: { offset?: number; count?: Tokenizer } = {}): T & { truncated?: Truncation } {
  const count = opts.count ?? estimateTokens, offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const full = new Map<string, unknown[]>();
  for (const p of lists) { const v = getPath(answer, p); if (Array.isArray(v)) full.set(p, v.slice(offset)); }
  const longest = Math.max(0, ...[...full.values()].map((v) => v.length));
  const cut = (n: number): T & { truncated?: Truncation } => {
    let out: Record<string, unknown> = { ...answer };
    const omitted: Record<string, number> = {};
    for (const [p, v] of full) { out = setPath(out, p, v.slice(0, n)); if (v.length > n) omitted[p] = v.length - n; }
    if (Object.keys(omitted).length || offset) {
      const t: Truncation = { budget, tokens: 0, omitted, ...(Object.keys(omitted).length ? { nextOffset: offset + n } : {}) };
      out.truncated = t;
      t.tokens = count(JSON.stringify(out)); // twice: the reported size includes its own digits
      t.tokens = count(JSON.stringify(out));
    }
    return out as T & { truncated?: Truncation };
  };
  const fits = (n: number) => count(JSON.stringify(cut(n))) <= budget;
  if (fits(longest)) return cut(longest);
  if (!fits(0)) {
    // even without any list items the answer is over the budget: answer with what was left out and how large it is,
    // so the budget still holds (raise it to see the answer)
    const all = cut(0), size = count(JSON.stringify(all));
    const omitted = Object.fromEntries([...full].map(([p, v]) => [p, v.length]));
    const rev = "revision" in answer ? { revision: answer.revision } : {};
    // the most informative note that fits, down to the bare size
    for (const t of [{ budget, tokens: size, omitted, note: `the answer without its lists is ${size} tokens: raise the budget` }, { budget, tokens: size, omitted }, { budget, tokens: size }]) {
      const o = { ...rev, truncated: t };
      if (count(JSON.stringify(o)) <= budget) return o as unknown as T & { truncated?: Truncation };
    }
    return { truncated: { budget, tokens: size } } as unknown as T & { truncated?: Truncation };
  }
  // the largest n that fits: the size grows with n (each list gains an item or stays the same), so binary search
  let lo = 0, hi = longest;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(mid)) lo = mid; else hi = mid - 1; }
  return cut(lo);
}
