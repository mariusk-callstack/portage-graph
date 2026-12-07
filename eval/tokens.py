# Count the answers written by eval/budget.ts with real tokenizers and report any over its budget.
#   python3 eval/tokens.py <answers.jsonl>
# Needs `pip install tiktoken` (o200k_base, cl100k_base). For the public Anthropic tokenizer as well, set
# ANTHROPIC_TOKENIZER_DIR to a directory where `npm i @anthropic-ai/tokenizer@0.0.4` was run (counted through node).
import collections, json, os, subprocess, sys, tempfile
import tiktoken

rows = [json.loads(l) for l in open(sys.argv[1])]
enc = [tiktoken.get_encoding("o200k_base"), tiktoken.get_encoding("cl100k_base")]
counts = [[len(e.encode(r["text"])) for e in enc] for r in rows]
d = os.environ.get("ANTHROPIC_TOKENIZER_DIR")
if d:
    with tempfile.TemporaryDirectory() as t:
        json.dump([r["text"] for r in rows], open(os.path.join(t, "in.json"), "w"))
        js = "const {countTokens}=require('@anthropic-ai/tokenizer');const fs=require('fs');fs.writeFileSync(process.argv[2],JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1],'utf8')).map(s=>countTokens(s))))"
        subprocess.run(["node", "-e", js, os.path.join(t, "in.json"), os.path.join(t, "out.json")], cwd=d, check=True)
        for c, a in zip(counts, json.load(open(os.path.join(t, "out.json")))): c.append(a)
over = 0; use = collections.defaultdict(list)
for r, c in zip(rows, counts):
    real = max(c)
    if real > r["budget"]: over += 1; print("OVER", r["graph"], r["tool"], r["budget"], real)
    use[r["tool"]].append(real / r["budget"])
print(f"answers {len(rows)}, tokenizers {len(counts[0])}, over budget by a real tokenizer: {over}")
for k, v in sorted(use.items()): print(f"  {k:11} budget used: mean {sum(v) / len(v):.2f}, max {max(v):.2f}")
