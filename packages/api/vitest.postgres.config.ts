/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// Postgres-backed contract config (TIR-2135): unlike vitest.config.ts this
// does NOT pin a SQLite DATABASE_URL - the URL comes from the environment so
// the same tests can run against a real Postgres service in CI. Prisma
// `contains` is case-sensitive on Postgres but insensitive on SQLite, so only
// a Postgres run proves the airport search contract.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      MOCK_REDIS: "1",
      ADMIN_API_KEY: "dev-admin-key-local-only",
    },
    include: ["tests/**/*.postgres-contract.test.ts"],
  },
});
