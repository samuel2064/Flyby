import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Contract test for the v2 staging Blueprint (TIR-339 / M2, TIR-2194).
 *
 * render.staging-v2.yaml is the file the board imports to stand up the
 * monorepo candidate on a NEW staging URL pair. The invariants that matter
 * are the ones whose violation breaks the $0/month budget or the parity
 * proof:
 *
 *  - it must declare the v2 service names, because a Blueprint that declares
 *    the existing `flyby-api-staging` / `flyby-web-staging` names fails on
 *    the duplicate and would touch QA's reference surface;
 *  - it must NOT declare a database, because a second Postgres needs a paid
 *    plan (TIR-803) and the existing staging database is healthy;
 *  - it must not bake secrets into git and must not deploy unattended.
 */

const blueprint = readFileSync(join(__dirname, "..", "..", "render.staging-v2.yaml"), "utf8");
// The declarations only: the header explains the rules in prose, and the prose
// names the forbidden constructs, so the invariant checks run on the YAML body
// without its comments.
const declarations = blueprint
  .split("\n")
  .filter((line) => !line.trim().startsWith("#"))
  .join("\n");

describe("render.staging-v2.yaml (TIR-2194)", () => {
  it("declares the v2 staging pair and nothing else", () => {
    expect(blueprint).toContain("name: flyby-api-staging-v2");
    expect(blueprint).toContain("name: flyby-web-staging-v2");
    // The existing staging services stay untouched as the QA reference
    // surface - this file must not redeclare them.
    expect(blueprint).not.toMatch(/name:\s*flyby-api-staging\s*$/m);
    expect(blueprint).not.toMatch(/name:\s*flyby-web-staging\s*$/m);
    // No production cutover in this file: prod flips only at M4.
    expect(blueprint).not.toMatch(/name:\s*flyby-api\s*$/m);
    expect(blueprint).not.toMatch(/name:\s*flyby-web\s*$/m);
  });

  it("never provisions a database", () => {
    // $0/month: this workspace allows one active free Postgres and a second
    // instance needs a paid plan with a payment method (TIR-803). The v2 pair
    // reuses the existing staging database instead.
    expect(declarations).not.toMatch(/^\s*databases:/m);
    expect(declarations).not.toContain("fromDatabase");
    expect(declarations).not.toMatch(/flyby-db-staging/);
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
    const buildCommands = blueprint.match(/buildCommand: .*/g) ?? [];
    expect(buildCommands.length).toBe(2);
    for (const cmd of buildCommands) {
      expect(cmd).toContain("--include=dev");
    }
  });

  it("keeps secrets in the dashboard", () => {
    expect(blueprint).toMatch(/-\s+key: ADMIN_API_KEY\s+generateValue: true/);
    expect(blueprint).toMatch(/-\s+key: DATABASE_URL\s+sync: false/);
    expect(blueprint).not.toMatch(/-\s+key: DATABASE_URL\s+value:/);
    expect(blueprint).toMatch(/-\s+key: REDIS_URL\s+sync: false/);
    // The web API base is not a secret: it is written literally so the board
    // cannot paste it wrong, and it points at the v2 API.
    expect(blueprint).toMatch(
      /-\s+key: VITE_API_BASE_URL\s+value: https:\/\/flyby-api-staging-v2\.onrender\.com/,
    );
  });

  it("never deploys with MOCK_REDIS set", () => {
    expect(blueprint).not.toMatch(/key:\s*MOCK_REDIS/);
  });

  it("keeps sessions and push working across a cold start", () => {
    // Without a stable JWT_SECRET the API signs with a random secret on every
    // process start, so each free-tier cold start invalidates every token it
    // issued. The service this pair replaces has one.
    expect(blueprint).toMatch(/-\s+key: JWT_SECRET\s+generateValue: true/);
    // Without the keypair the API generates ephemeral keys per process: the PWA
    // subscribes to one key and the next cold start serves another, so push
    // silently stops. The values are pasted from the live staging service and
    // never written into git.
    expect(blueprint).toMatch(/-\s+key: VAPID_PUBLIC_KEY\s+sync: false/);
    expect(blueprint).toMatch(/-\s+key: VAPID_PRIVATE_KEY\s+sync: false/);
    expect(blueprint).not.toMatch(/-\s+key: VAPID_PRIVATE_KEY\s+value:/);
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
    expect(blueprint).toMatch(/-\s+type: rewrite\s+source: \/\*\s+destination: \/index\.html/);
    expect(blueprint).toMatch(/path: \/sw\.js\s+name: Cache-Control\s+value: no-cache/);
    expect(blueprint).toMatch(
      /path: \/assets\/\*\s+name: Cache-Control\s+value: public, max-age=31536000, immutable/,
    );
  });
});
