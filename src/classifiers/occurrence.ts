// Where code runs only sometimes. A platform's syntax extractor reports spans of conditionally executed code per file
// (for Swift: CondSpans in swiftsyntax-extract) in one language-neutral format; this answers, for one evidence site,
// whether it runs every time its enclosing code runs. Static analysis can only ever say "may" or "whenever the
// enclosing code runs": it never proves a run-time event.

/** One file's spans by kind: [startLine, startCol, endLine, endCol, flags]; flags bit 0 = starts at the line's first
 *  token, bit 1 = ends at its last token. */
export interface SpanFile { file: string; failed?: boolean; cs?: Record<string, number[][]> }

/** Span kinds after which nothing can be decided (the closure may run any number of times, including never). */
const UNDECIDABLE = new Set(["closure", "callback"]);

export interface Occurrence { cond?: boolean; under?: string }
type Span = [kind: string, sl: number, sc: number, el: number, ec: number, flags: number];

export class OccurrenceIndex {
  private byFile = new Map<string, Span[]>();
  private byLine = new Map<string, Map<number, Span[]>>();
  constructor(files: Iterable<SpanFile>) {
    for (const f of files) {
      if (f.failed || !f.cs) continue;
      const spans: Span[] = [];
      for (const [k, list] of Object.entries(f.cs)) for (const s of list) spans.push([k, s[0]!, s[1]!, s[2]!, s[3]!, s[4]!]);
      this.byFile.set(f.file, spans);
    }
  }
  private lineSpans(file: string, line: number): Span[] {
    let m = this.byLine.get(file);
    if (!m) {
      m = new Map();
      for (const s of this.byFile.get(file) ?? []) for (let l = s[1]; l <= s[3]; l++) (m.get(l) ?? m.set(l, []).get(l)!).push(s);
      this.byLine.set(file, m);
    }
    return m.get(line) ?? [];
  }

  /** undefined: no control-flow facts for this file (not Swift, or not parsed). */
  at(file: string, line: number, col?: number): Occurrence | undefined {
    if (!this.byFile.has(file)) return undefined;
    const spans = this.lineSpans(file, line);
    if (!spans.length) return { cond: false };
    const size = (s: Span) => (s[3] - s[1]) * 10000 + (s[4] - s[2]);
    const covering: Span[] = [];
    let partial = false;
    for (const s of spans) {
      const inside = col !== undefined
        ? (line > s[1] || col >= s[2]) && (line < s[3] || col < s[4])
        : (line > s[1] || (s[5] & 1) === 1) && (line < s[3] || (s[5] & 2) === 2);
      if (inside) covering.push(s);
      else if (col === undefined) partial = true;
    }
    const known = covering.filter((s) => !UNDECIDABLE.has(s[0])).sort((a, b) => size(a) - size(b));
    if (known.length) return { cond: true, under: known[0]![0] };
    const open = covering.filter((s) => UNDECIDABLE.has(s[0])).sort((a, b) => size(a) - size(b));
    if (open.length) return { under: open[0]![0] };
    if (partial) return { under: "partial-line" };
    return { cond: false };
  }
}
