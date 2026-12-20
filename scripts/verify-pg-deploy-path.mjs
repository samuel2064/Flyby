/**
 * Canonical Postgres deploy-path gate (TIR-2399).
 *
 * CI proves the Postgres contract with `prisma db push` against
 * packages/api/prisma/schema.postgres.prisma, while the Render preDeploy
 * (render.yaml, rootDir packages/api) runs
 *   npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma
 * against packages/api/prisma/deploy/migrations. This script makes CI prove
 * the EXACT deployed path on a disposable database:
 *
 *   1. Parity guard: `prisma migrate diff` between the two Postgres schema
 *      files must produce zero diff (--exit-code). Any deliberate mismatch
 *      between schema.postgres.prisma and deploy/schema.postgres.prisma fails.
 *   2. Migration guard: `prisma migrate diff --from-migrations
 *      packages/api/prisma/deploy/migrations --to-schema-datamodel
 *      packages/api/prisma/deploy/schema.postgres.prisma` against a disposable
 *      shadow database must also be empty - the checked-in migrations must
 *      produce exactly the deploy schema.
 *   3. Render-command check: render.yaml's preDeployCommand must still be the
 *      canonical `prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma`.
 *   4. Clean migration + table check: runs the exact canonical
 *      `prisma migrate deploy --schema packages/api/prisma/deploy/schema.postgres.prisma`
 *      against DATABASE_URL, requires exit 0, and asserts the canonical
 *      @@map tables and every deploy migration in _prisma_migrations exist.
 *
 * Read-only with respect to production/staging: it only ever touches the
 * database named by --database-url / DATABASE_URL (CI points it at a
 * disposable postgres service container).
 *
 * Usage:
 *   node scripts/verify-pg-deploy-path.mjs --database-url postgresql://flyby:flyby@localhost:5432/flyby_test
 *
 * Exit 0 = canonical path proven; non-zero = drift or migration failure.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const repoRoot = process.cwd();
const CI_SCHEMA = "packages/api/prisma/schema.postgres.prisma";
const DEPLOY_SCHEMA = "packages/api/prisma/deploy/schema.postgres.prisma";

const EXPECTED_TABLES = [
  "users",
  "airports",
  "checkpoints",
  "wait_times",
  "report_flags",
  "notification_subscriptions",
  "notification_logs",
  "notification_preferences",
];

function parseArgs(argv) {
  const arg = (flag, dflt) => {
    const i = argv.indexOf(flag);
    if (i < 0) return dflt;
    const v = argv[i + 1];
    return v !== undefined && !v.startsWith("--") ? v : dflt;
  };
  return { databaseUrl: arg("--database-url", process.env.DATABASE_URL || "") };
}

const PRISMA_CLI = join(repoRoot, "node_modules", "prisma", "build", "index.js");
let prismaEnv = null;

function prisma(args, { allowFailure = false } = {}) {
  try {
    const out = execFileSync(process.execPath, [PRISMA_CLI, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: prismaEnv ? { ...process.env, ...prismaEnv } : process.env,
    });
    return { code: 0, out };
  } catch (err) {
    if (!allowFailure) {
      process.stderr.write(String(err.stdout || ""));
      process.stderr.write(String(err.stderr || ""));
    }
    return { code: err.status ?? 1, out: String(err.stdout || "") + String(err.stderr || "") };
  }
}

function fail(step, detail) {
  console.error(`FAIL [${step}] ${detail}`);
  process.exit(1);
}

const { databaseUrl } = parseArgs(process.argv.slice(2));
if (!databaseUrl) {
  fail("args", "--database-url (or DATABASE_URL) is required; refusing to run against an unspecified database");
}
if (/onrender\.com|railway\.app|amazonaws\.com/i.test(databaseUrl)) {
  fail("safety", "DATABASE_URL looks like a hosted production/staging database; this gate must only run against a disposable database");
}
prismaEnv = { DATABASE_URL: databaseUrl };

console.log("== TIR-2399 canonical Postgres deploy-path gate ==");
console.log(`database: ${databaseUrl.replace(/:\/\/[^@]*@/, "://***@")}`);

// ── 1. Parity guard: the two Postgres schema paths must be mechanically equivalent ──
console.log("\n[1/5] schema parity guard (prisma migrate diff, --exit-code)");
const parity = prisma([
  "migrate", "diff",
  "--from-schema-datamodel", CI_SCHEMA,
  "--to-schema-datamodel", DEPLOY_SCHEMA,
  "--exit-code",
], { allowFailure: true });
if (parity.code !== 0) {
  fail("parity", `schema.postgres.prisma and deploy/schema.postgres.prisma have drifted (exit ${parity.code}):\n${parity.out}`);
}
console.log("OK: zero diff between CI schema and deploy schema");

// ── 2. Migration guard: checked-in deploy migrations must produce exactly the deploy schema ──
console.log("\n[2/5] migration guard (migrations vs deploy schema, shadow database)");
const shadowDb = `${databaseUrl.split("/").pop().split("?")[0]}_tir2399_shadow`;
const shadowUrl = databaseUrl.replace(/\/[^/?]+(\?|$)/, `/${shadowDb}$1`);
{
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  await admin.query(`drop database if exists "${shadowDb}"`);
  await admin.query(`create database "${shadowDb}"`);
  await admin.end();
}
const migDiff = prisma([
  "migrate", "diff",
  "--from-migrations", "packages/api/prisma/deploy/migrations",
  "--to-schema-datamodel", DEPLOY_SCHEMA,
  "--shadow-database-url", shadowUrl,
  "--exit-code",
], { allowFailure: true });
{
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  await admin.query(`drop database if exists "${shadowDb}" with (force)`).catch(async () => {
    await admin.query(`drop database if exists "${shadowDb}"`);
  });
  await admin.end();
}
if (migDiff.code !== 0) {
  fail("migration-diff", `deploy migrations do not reproduce deploy/schema.postgres.prisma (exit ${migDiff.code}):\n${migDiff.out}`);
}
console.log("OK: deploy migrations produce exactly the deploy schema");

// ── 3. Render preDeploy must still be the canonical command ──
console.log("\n[3/5] render.yaml preDeployCommand pins the canonical path");
const renderYaml = readFileSync(join(repoRoot, "render.yaml"), "utf8");
const preDeploy = (renderYaml.match(/preDeployCommand:\s*(.+)/) || [])[1] || "";
const canonical = "npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma";
if (!preDeploy.includes(canonical)) {
  fail("render", `render.yaml preDeployCommand no longer runs the canonical deploy migration: ${preDeploy.trim()}`);
}
console.log(`OK: ${canonical}`);

// ── 4. Exact canonical migration from a clean database ──
console.log("\n[4/5] prisma migrate deploy --schema packages/api/prisma/deploy/schema.postgres.prisma");
const migrate = prisma(
  ["migrate", "deploy", "--schema", DEPLOY_SCHEMA],
  { allowFailure: true },
);
process.stdout.write(migrate.out);
if (migrate.code !== 0) {
  fail("migrate", `canonical migrate deploy exited ${migrate.code}`);
}
console.log("OK: clean migrate deploy exited 0");

// ── 5. Canonical tables + applied migrations ──
console.log("\n[5/5] verifying canonical tables and _prisma_migrations");
const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  const tables = new Set(
    (await client.query("select table_name from information_schema.tables where table_schema = 'public'"))
      .rows.map((r) => r.table_name),
  );
  const missing = EXPECTED_TABLES.filter((t) => !tables.has(t));
  if (missing.length > 0) {
    fail("tables", `canonical tables missing after migrate deploy: ${missing.join(", ")}`);
  }
  const applied = new Set(
    (await client.query("select migration_name from _prisma_migrations where finished_at is not null"))
      .rows.map((r) => r.migration_name),
  );
  const deployMigrationsDir = join(repoRoot, "packages/api/prisma/deploy/migrations");
  const { readdirSync } = await import("node:fs");
  const expectedMigrations = readdirSync(deployMigrationsDir).filter((d) => !d.endsWith(".toml"));
  const unapplied = expectedMigrations.filter((m) => !applied.has(m));
  if (unapplied.length > 0) {
    fail("migrations", `deploy migrations not applied: ${unapplied.join(", ")}`);
  }
  console.log(`OK: tables [${EXPECTED_TABLES.join(", ")}] present`);
  console.log(`OK: migrations applied [${expectedMigrations.join(", ")}]`);
  console.log("\nPASS: CI now proves the exact Render migrate-deploy path and schema parity");
} finally {
  await client.end();
}
