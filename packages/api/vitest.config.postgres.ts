/// <reference types="vitest" />
import { defineConfig } from "vitest/config";

// Postgres variant of vitest.config.ts (TIR-2135): unlike the SQLite config,
// this does NOT pin DATABASE_URL — the CI job supplies a real Postgres URL via
// the process environment so provider-dependent behaviour (Prisma `contains`
// is case-sensitive on Postgres, case-insensitive on SQLite) is proven
// against the same engine staging/production run.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      MOCK_REDIS: "1",
      // Dev-only admin key so the moderation compat suites run without a local
      // packages/api/.env (CI checkouts have none). Not a secret: the same
      // value is asserted literally inside tests/deploy-compat-qa.test.ts.
      ADMIN_API_KEY: "dev-admin-key-local-only",
    },
  },
});
