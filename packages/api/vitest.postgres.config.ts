/// <reference types="vitest" />
import { defineConfig } from "vitest/config";

// Postgres-backed contract config (TIR-2135).
//
// The default API suite runs on SQLite, where Prisma `contains` is
// case-INsensitive; on Postgres (staging/prod) `contains` is case-SENSITIVE.
// That provider difference shipped a broken airport search (PR #174): every
// realistic traveler query returned no airports in staging/prod while CI
// stayed green. This config runs the same contract against a real Postgres
// (CI job `test-api-postgres`) so a case-sensitive SQL filter fails the build
// instead of shipping.
//
// Nothing is pinned here: DATABASE_URL comes from the environment (the CI
// service URL), and the include pattern keeps these contracts out of the
// SQLite suite, which pins its own database.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? "",
      MOCK_REDIS: "1",
      // Dev-only admin key so any admin-gated route in the contract works
      // without a local packages/api/.env (CI checkouts have none).
      ADMIN_API_KEY: "dev-admin-key-local-only",
    },
    include: ["tests/**/*.postgres-contract.ts"],
  },
});
