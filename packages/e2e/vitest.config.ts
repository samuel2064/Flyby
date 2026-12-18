import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Config + harness regression tests — Playwright specs run via `npm run e2e`.
    // live-web-smoke.test.ts covers the browser smoke harness
    // (scripts/live-web-smoke.mjs).
    //
    // live-smoke.test.ts (the API smoke harness) is deliberately NOT collected
    // yet: it drifted away from scripts/live-smoke.mjs while it was orphaned
    // (its fixture returns a fixed waitMinutes while the harness sends a
    // random one, so the read-after-write row can only match by luck, and it
    // still expects a latency row to be skipped after a 429 that did produce a
    // latency sample). Fixing that harness/test pair belongs to the API lane
    // that owns scripts/live-smoke.mjs; collecting it here would turn the
    // shared test run red for reasons unrelated to this change.
    include: [
      "e2eDb.test.ts",
      "playwright.config.test.ts",
      "render-blueprint.test.ts",
      "render-blueprint-v2.test.ts",
      "staging-verify.test.ts",
      "live-web-smoke.test.ts",
      "cutover-rehearsal-tree.test.ts",
    ],
  },
});
