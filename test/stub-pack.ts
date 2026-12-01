// A test-only second platform pack, proving the pack boundary: everything platform-specific a build needs comes from
// the pack (vocabulary, unification rules, classifier catalog entries, language, structure namespace, analyzer). It is
// registered only by the tests that import it, so the shipped PlatformId union does not grow a platform with no real
// analyzer ("stub" is cast where a PlatformId is expected).
//
// The "platform": StubScript files (*.stub) in a folder holding stub.json. Each file declares one class, a screen or a
// test (`class Home screen`), and a screen may open another (`opens Detail`).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { Classifier } from "../src/classifiers/contract.js";
import type { PlatformOntology } from "../src/ontology/index.js";
import type { PlatformId } from "../src/ontology/types.js";
import type { PlatformPack } from "../src/platform/pack.js";

export const STUB = "stub" as PlatformId;

interface StubClass { id: string; name: string; file: string; line: number; role: "screen" | "test" | undefined; opens: { name: string; line: number }[] }
export interface StubFacts { module: string; classes: StubClass[] }

const NONE = { facts: [], labels: [], relationships: [] };

export const STUB_ONTOLOGY: PlatformOntology = {
  platform: STUB,
  concepts: [
    {
      id: "stubscript.class", layer: "L1.language", scope: STUB, name: "Class (StubScript)", appliesTo: ["type"], parents: [],
      definition: "A class declared by a `class <Name>` line in a .stub file.",
      detection: [{ method: "syntax", reliability: "exact", how: "a `class <Name>` line" }], classifiers: ["stub.parse"], examples: ["class Home screen"],
      notes: "Language-level: says nothing about what the class is for.",
    },
    {
      id: "stub.testing.case", layer: "L2.framework", scope: STUB, name: "Stub test case", appliesTo: ["type"], parents: [],
      definition: "A StubScript class declared with the `test` role: the stub test framework runs it.",
      detection: [{ method: "syntax", reliability: "exact", how: "`class <Name> test`" }], classifiers: ["stub.parse"], examples: ["class HomeTest test"],
      notes: "Unifies to app.test, so the shared views treat it as test code.",
    },
    {
      id: "stub.arch.screen", layer: "L3.architecture", scope: STUB, name: "Screen", appliesTo: ["type"], parents: [],
      definition: "A StubScript class declared with the `screen` role, which the stub runtime shows full-screen.",
      detection: [{ method: "rule", reliability: "high", how: "`class <Name> screen`" }], classifiers: ["stub.arch"], examples: ["class Home screen"],
      notes: "Usage evidence by declaration: the stub runtime only shows classes declared as screens.",
    },
  ],
  relationships: [
    {
      id: "stub.arch.opens", layer: "L3.architecture", scope: STUB, name: "opens", parent: "app.navigates-to",
      definition: "Screen A opens screen B: an `opens <B>` line in A's file.",
      source: { kinds: ["type"], expectLabels: ["stub.arch.screen"] }, target: { kinds: ["type"], expectLabels: ["stub.arch.screen"] },
      attrs: { presentation: "push" }, classifiers: ["stub.arch"], examples: ["opens Detail"], notes: "Always a push in the stub runtime.",
    },
  ],
  unification: [
    { id: "u.stub.screen", target: "app.screen", from: ["stub.arch.screen"], condition: "always", preserved: [], ceiling: 0.95 },
    { id: "u.stub.test", target: "app.test", from: ["stub.testing.case"], condition: "always", preserved: [], ceiling: 0.99 },
  ],
  mappings: [{ platform: "stub.arch.opens", unified: "app.navigates-to", attrs: { presentation: "push" }, compatibility: "Exact: opening is a push." }],
  classifiers: [
    {
      id: "stub.parse", name: "StubScript declarations", purpose: "Classes and their declared roles.", layers: ["L1.language", "L2.framework"], scope: STUB, target: "node",
      method: "syntax", group: "stub-syntax", inputs: { ...NONE, facts: [".stub files"] }, strategy: "AST", alternatives: [], reliability: "exact", limitations: [], status: "implemented",
    },
    {
      id: "stub.arch", name: "StubScript screens", purpose: "Screens and what they open.", layers: ["L3.architecture"], scope: STUB, target: "both",
      method: "rule", group: "stub-rules", inputs: { ...NONE, facts: [".stub files"] }, strategy: "framework-rules", alternatives: [], reliability: "high", limitations: [], status: "implemented",
    },
  ],
};

function extract(root: string): StubFacts {
  const module = basename(root), classes: StubClass[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".stub")) {
        let cur: StubClass | undefined;
        readFileSync(join(root, rel), "utf8").split("\n").forEach((text, i) => {
          const c = /^class (\w+)(?: (screen|test))?/.exec(text), o = /^opens (\w+)/.exec(text);
          if (c) classes.push(cur = { id: `t:${module}/${c[1]}`, name: c[1]!, file: rel, line: i + 1, role: c[2] as StubClass["role"], opens: [] });
          else if (o && cur) cur.opens.push({ name: o[1]!, line: i + 1 });
        });
      }
    }
  };
  walk("");
  return { module, classes };
}

const parse: Classifier<StubFacts> = {
  id: "stub.parse",
  run(ctx) {
    for (const c of ctx.facts.classes) {
      const ev = [{ file: c.file, line: c.line, construct: `class ${c.name}` }];
      ctx.label(c.id, "stubscript.class", 1, ev);
      if (c.role === "test") ctx.label(c.id, "stub.testing.case", 1, ev);
    }
  },
};
const arch: Classifier<StubFacts> = {
  id: "stub.arch",
  run(ctx) {
    const byName = new Map(ctx.facts.classes.map((c) => [c.name, c]));
    for (const c of ctx.facts.classes) {
      if (c.role === "screen") ctx.label(c.id, "stub.arch.screen", 0.95, [{ file: c.file, line: c.line, construct: `class ${c.name} screen` }]);
      for (const o of c.opens) { const t = byName.get(o.name); if (t) ctx.edge(c.id, "stub.arch.opens", t.id, 0.95, [{ file: c.file, line: o.line, construct: `opens ${o.name}` }], { attrs: { presentation: "push" } }); }
    }
  },
};

export const stubPack: PlatformPack<StubFacts> = {
  id: STUB,
  name: "Stub (test-only)",
  languages: ["stubscript"],
  structure: ["stubscript"],
  ontology: STUB_ONTOLOGY,
  detect: (root) => (existsSync(join(root, "stub.json")) ? { pack: STUB, evidence: ["stub.json"] } : undefined),
  async extract(root, { nodes }) {
    const facts = extract(root);
    for (const file of [...new Set(facts.classes.map((c) => c.file))]) nodes.add({ id: `file:${file}`, kind: "file", name: basename(file), file, language: "stubscript" });
    for (const c of facts.classes) nodes.add({ id: c.id, kind: "type", name: c.name, qname: c.name, module: facts.module, file: c.file, line: c.line, language: "stubscript", declKind: "class" });
    return facts;
  },
  classifiers: [parse, arch],
};
