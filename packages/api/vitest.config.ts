/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import { resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      DATABASE_URL: `file:${resolve(__dirname, "prisma/prisma/dev.db")}?connection_limit=1&pool_timeout=60`,
      MOCK_REDIS: "1",
      // Dev-only admin key so the moderation compat suites run without a local
      // packages/api/.env (CI checkouts have none). Not a secret: the same
      // value is asserted literally inside tests/deploy-compat-qa.test.ts.
      ADMIN_API_KEY: "dev-admin-key-local-only",
      // The suite posts from one address, so the per-IP report ceiling would
      // throttle unrelated tests. The ceiling itself is covered by
      // tests/report-abuse-ceiling.test.ts, which lowers it per test.
      REPORT_IP_RATE_LIMIT: "100000",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "json-summary"],
      reportsDirectory: "./test-output/coverage",
      thresholds: {
        statements: 70,
        branches: 70,
        functions: 70,
        lines: 70,
      },
    },
  },
});