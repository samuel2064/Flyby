import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Render blueprint contract test (TIR-339 / M2).
 *
 * render.yaml is the Option-A staging deploy definition the DevOps lane
 * imports into Render. A YAML parser is not part of the JS toolchain here,
 * so the invariants are asserted on the hand-authored text — the point is to
 * catch regressions in the deploy contract (missing devDeps guard, secrets
 * pattern, SPA/service-worker rules, MOCK_REDIS leakage), not YAML syntax.
 */

const blueprint = readFileSync(join(__dirname, "..", "..", "render.yaml"), "utf8");

describe("render.yaml staging blueprint (TIR-339 M2)", () => {
  it("defines the staging service pair", () => {
    expect(blueprint).toMatch(/^(\s*)- type: web/m);
    expect(blueprint).toContain("name: flyby-api-staging");
    expect(blueprint).toContain("name: flyby-web-staging");
    // No prod cutover in this file: prod flips only via M4 with QA sign-off.
    expect(blueprint).not.toMatch(/name:\s*flyby-api\s*$/m);
    expect(blueprint).not.toMatch(/name:\s*flyby-web\s*$/m);
  });

  it("api service boots the monorepo with the documented commands", () => {
    expect(blueprint).toContain("rootDir: packages/api");
    expect(blueprint).toContain("healthCheckPath: /api/health");
    expect(blueprint).toContain("npx prisma generate --schema prisma/deploy/schema.postgres.prisma");
    expect(blueprint).toContain(
      "npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts",
    );
    // A deploy must never wipe the rows migrate:deploy-data imported from prod
    // and must never inject synthetic wait times into the candidate that has
    // to mirror prod (TIR-339 S2 parity gate).
    expect(blueprint).toContain("npx tsx prisma/seed.ts --catalog-only");
    expect(blueprint).not.toMatch(/preDeployCommand:.*seed\.ts\s*$/m);
    expect(blueprint).toContain("startCommand: node dist/server.js");
  });

  it("build commands keep devDependencies despite NODE_ENV=production", () => {
    // NODE_ENV=production at build time makes npm skip devDeps, which carry
    // prisma/tsx/tsc. Both services must force --include=dev.
    const buildCommands = blueprint.match(/buildCommand: .*/g) ?? [];
    expect(buildCommands.length).toBe(2);
    for (const cmd of buildCommands) {
      expect(cmd).toContain("--include=dev");
    }
  });

  it("secrets follow the dashboard pattern, never baked into git", () => {
    // Match with flexible whitespace (handles CRLF and varying indentation)
    expect(blueprint).toMatch(/-\s+key: ADMIN_API_KEY\s+generateValue: true/);
    // DATABASE_URL is never a literal in git. TIR-803 replaced the by-name
    // `fromDatabase:` reference with a board-pasted `sync: false` value: the
    // Render workspace cannot host a second Postgres, so the live staging
    // service keeps the connection string it already runs on.
    expect(blueprint).toMatch(/-\s+key: DATABASE_URL\s+sync: false/);
    expect(blueprint).not.toMatch(/-\s+key: DATABASE_URL\s+value:/);
    for (const key of ["REDIS_URL", "VITE_API_BASE_URL"]) {
      expect(blueprint).toMatch(new RegExp(`-\\s+key: ${key}\\s+sync: false`));
    }
  });

  it("never deploys with MOCK_REDIS set", () => {
    expect(blueprint).not.toMatch(/key:\s*MOCK_REDIS/);
  });

  it("stays on the $0 plan and never deploys unattended", () => {
    expect(blueprint).toContain("plan: free");
    expect(blueprint).not.toMatch(/plan:\s*(starter|standard|pro|paid)/);
    expect(blueprint).not.toContain("autoDeploy: true");
    expect(blueprint.match(/autoDeploy:\s*false/g) ?? []).toHaveLength(2);
  });

it("web service serves the built PWA with SPA fallback and worker no-cache", () => {
    expect(blueprint).toContain("rootDir: packages/web");
    expect(blueprint).toContain("staticPublishPath: dist");
    // Match the actual format with flexible whitespace (handles CRLF)
    expect(blueprint).toMatch(/-\s+type: rewrite\s+source: \/\*\s+destination: \/index\.html/);
    // The service worker must revalidate every load or updates never land.
    expect(blueprint).toMatch(/path: \/sw\.js\s+name: Cache-Control\s+value: no-cache/);
    expect(blueprint).toMatch(/path: \/assets\/\*\s+name: Cache-Control\s+value: public, max-age=31536000, immutable/);
  });
});
