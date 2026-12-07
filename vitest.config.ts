import { defineConfig } from "vitest/config";
// strict: data a build would drop and report (a malformed node, a claim about an unknown node) throws in tests
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 120_000, env: { PORTAGE_GRAPH_STRICT: "1" } } });
