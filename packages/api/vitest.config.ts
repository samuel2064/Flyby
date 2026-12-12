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
      // An externally provided DATABASE_URL (e.g. the Postgres contract job,
      // TIR-2135) wins; otherwise pin the absolute SQLite file as before.
      DATABASE_URL: process.env.DATABASE_URL ?? `file:${resolve(__dirname, "prisma/prisma/dev.db")}?connection_limit=1&pool_timeout=60`,
      MOCK_REDIS: "1",
      // Dev-only admin key so the moderation compat suites run without a local
      // packages/api/.env (CI checkouts have none). Not a secret: the same
      // value is asserted literally inside tests/deploy-compat-qa.test.ts.
      ADMIN_API_KEY: "dev-admin-key-local-only",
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