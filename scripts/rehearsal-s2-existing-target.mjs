/**
 * TIR-803: data-parity copy into the EXISTING staging database.
 *
 * The M2 parity copy was gated on a fresh Render Postgres slot (the workspace
 * cannot host a second database: one free database per workspace, paid plans
 * need a payment method). This rehearsal proves the gate is unnecessary:
 * the database the live staging service already uses can be turned into the
 * parity target, because `prisma/seed.ts --reset --catalog-only` empties
 * every data table and leaves nothing but the airport/checkpoint catalog.
 *
 * It runs the real code against a real Postgres:
 *
 *   1. a "deploy" database with the real prod deploy schema and prod-shaped
 *      rows (the fixtures of rehearsal-s2-migration.mjs);
 *   2. an "existing" target database: the monorepo Postgres schema, the real
 *      seed's synthetic rows (what the live staging database holds today)
 *      plus a stale push subscription, a notification preference and a user
 *      that collide with the prod rows - the leftovers that would silently
 *      swallow the prod rows, because every migration write is
 *      INSERT ... ON CONFLICT DO NOTHING;
 *   3. the real `prisma/seed.ts --reset --catalog-only` on that target, then
 *      the real migration command;
 *   4. the same migration into a FRESH target (schema + catalog only);
 *   5. the two targets are compared table by table and per airport - the
 *      reused database has to end up exactly like the fresh one.
 *
 * Usage:
 *   node scripts/rehearsal-s2-existing-target.mjs --pg-url <postgres admin url>
 *
 *   --pg-url     connection string of a Postgres server the script may create
 *                databases on (the admin database, e.g.
 *                postgresql://postgres:postgres@127.0.0.1:5432/postgres)
 *   --report     path of the JSON evidence file
 *   --keep       keep the three throwaway databases
 *
 * Exit 0 = rehearsal passed, 1 = a check failed, 2 = no --pg-url given.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { DEPLOY_DDL, DEPLOY_SEED, seedCatalogSql, targetDdl } from "./rehearsal-s2-migration.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const API_DIR = join(ROOT, "packages", "api");
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const PRISMA_CLI = join(ROOT, "node_modules", "prisma", "build", "index.js");

const SOURCE_DB = "tir339_s2_src";
const EXISTING_DB = "tir339_s2_existing";
const FRESH_DB = "tir339_s2_fresh";

/**
 * The leftovers a used staging database can carry. They collide with the prod
 * rows on purpose: the migration writes with ON CONFLICT DO NOTHING, so a
 * stale row does not raise an error - it silently swallows the prod row and
 * the parity gate fails on a count mismatch.
 */
const STALE_ROWS = `
INSERT INTO users (id, email, "passwordHash", "displayName", "isPremium", created_at, updated_at)
VALUES ('stale-user-1', 'traveler@example.com', 'stale', 'Stale Traveler', false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
INSERT INTO notification_subscriptions (id, endpoint, keys, "airportId", "userId", "createdAt")
SELECT 'stale-sub-1', 'https://fcm.googleapis.com/fcm/send/stale', '{"p256dh":"BK_stale","auth":"auth_stale"}', a.id, 'stale-user-1', CURRENT_TIMESTAMP
FROM airports a WHERE a.code = 'JFK';
INSERT INTO notification_preferences (id, "userId", "dndEnabled", "dndStartHour", "dndEndHour", "thresholdMinutes", "spikePercent", "leaveNowPercent", "rateLimitMinutes", "createdAt", "updatedAt")
VALUES ('stale-pref-1', 'user-owner-001', true, 22, 6, 30, 100, 150, 60, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
`;

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: options.env ?? process.env,
      cwd: options.cwd,
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (options.allowFailure || code === 0) {
        resolvePromise({ code, stdout, stderr });
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} exited ${code}\n${stderr || stdout}`));
    });
  });
}

function dbUrl(baseUrl, database) {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

async function withClient(url, fn) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function sql(url, statement) {
  await withClient(url, (client) => client.query(statement));
}

async function scalar(url, statement) {
  return withClient(url, async (client) => {
    const { rows } = await client.query(statement);
    return rows[0] ? Object.values(rows[0])[0] : null;
  });
}

async function tableCounts(url) {
  return withClient(url, async (client) => {
    const { rows } = await client.query(`SELECT * FROM (VALUES
      ('wait_times', (SELECT count(*) FROM wait_times)),
      ('report_flags', (SELECT count(*) FROM report_flags)),
      ('notification_subscriptions', (SELECT count(*) FROM notification_subscriptions)),
      ('notification_preferences', (SELECT count(*) FROM notification_preferences)),
      ('notification_logs', (SELECT count(*) FROM notification_logs)),
      ('users', (SELECT count(*) FROM users)),
      ('airports', (SELECT count(*) FROM airports)),
      ('checkpoints', (SELECT count(*) FROM checkpoints))
    ) AS counts(tbl, n) ORDER BY tbl;`);
    return Object.fromEntries(rows.map((row) => [row.tbl, Number(row.n)]));
  });
}

async function perAirportCounts(url) {
  const raw = await withClient(url, async (client) => {
    const { rows } = await client.query(`SELECT a.code || '=' || count(w.id) AS line
      FROM wait_times w
      JOIN checkpoints c ON c.id = w."checkpoint_id"
      JOIN airports a ON a.id = c."airportId"
      GROUP BY a.code ORDER BY a.code;`);
    return rows.map((row) => row.line).join(",");
  });
  return raw;
}

/**
 * The row-level digest of the tables the migration writes. Counts alone are
 * not enough: a leftover row that swallows a prod row (ON CONFLICT DO
 * NOTHING) keeps the count identical while the content differs.
 */
async function rowDigest(url) {
  return withClient(url, async (client) => {
    const { rows } = await client.query(`SELECT
      (SELECT coalesce(string_agg(t.line, '|' ORDER BY t.line), '') FROM (
        SELECT w.id || ':' || w.minutes || ':' || w.source || ':' || w."report_type" || ':' || w."flag_count" AS line
        FROM wait_times w) t) AS wait_times,
      (SELECT coalesce(string_agg(t.line, '|' ORDER BY t.line), '') FROM (
        SELECT f.id || ':' || f."report_id" || ':' || f.reason || ':' || f."session_id" AS line
        FROM report_flags f) t) AS report_flags,
      (SELECT coalesce(string_agg(t.line, '|' ORDER BY t.line), '') FROM (
        SELECT s.id || ':' || s.endpoint || ':' || s.keys || ':' || s."userId" AS line
        FROM notification_subscriptions s) t) AS notification_subscriptions,
      (SELECT coalesce(string_agg(t.line, '|' ORDER BY t.line), '') FROM (
        SELECT p."userId" || ':' || p."dndEnabled" || ':' || p."dndStartHour" || ':' || p."dndEndHour" || ':' || p."thresholdMinutes" AS line
        FROM notification_preferences p) t) AS notification_preferences,
      (SELECT coalesce(string_agg(t.line, '|' ORDER BY t.line), '') FROM (
        SELECT u.id || ':' || u.email || ':' || coalesce(u."displayName", '') || ':' || u."isPremium" AS line
        FROM users u) t) AS users;`);
    return rows[0];
  });
}

async function resetDatabase(baseUrl, database) {
  await withClient(baseUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE);`);
    await client.query(`CREATE DATABASE "${database}";`);
  });
}

async function generateClient() {
  await run(process.execPath, [PRISMA_CLI, "generate", "--schema", "prisma/deploy/schema.postgres.prisma"], {
    cwd: API_DIR,
  });
}

async function restoreSqliteClient() {
  await run(process.execPath, [PRISMA_CLI, "generate", "--schema", "prisma/schema.prisma"], {
    cwd: API_DIR,
  });
}

async function runSeed(databaseUrl, args) {
  return run(process.execPath, [TSX_CLI, "prisma/seed.ts", ...args], {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
}

async function runMigration(sourceUrl, targetUrl, reportPath) {
  return run(process.execPath, [join(ROOT, "scripts", "migrate-deploy-data.mjs"), "--report", reportPath], {
    env: {
      ...process.env,
      DEPLOY_DATABASE_URL: sourceUrl,
      DATABASE_URL: targetUrl,
    },
  });
}

function parseArgs(argv) {
  const arg = (flag, dflt) => {
    const index = argv.indexOf(flag);
    if (index < 0) return dflt;
    const value = argv[index + 1];
    return value !== undefined && !value.startsWith("--") ? value : dflt;
  };
  return {
    pgUrl: arg("--pg-url", process.env.TIR339_PG_URL ?? ""),
    report: arg("--report", join(ROOT, "docs", "evidence", "tir-339", "s2-existing-target-rehearsal.json")),
    keep: argv.includes("--keep"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pgUrl) {
    console.error("usage: node scripts/rehearsal-s2-existing-target.mjs --pg-url <postgres admin url>");
    return 2;
  }
  if (!existsSync(TSX_CLI) || !existsSync(PRISMA_CLI)) {
    console.error("[rehearsal] node_modules is incomplete - run `npm install` in the repo root first");
    return 2;
  }

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.error(`[rehearsal] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
  };

  const sourceUrl = dbUrl(args.pgUrl, SOURCE_DB);
  const existingUrl = dbUrl(args.pgUrl, EXISTING_DB);
  const freshUrl = dbUrl(args.pgUrl, FRESH_DB);

  try {
    for (const database of [SOURCE_DB, EXISTING_DB, FRESH_DB]) {
      await resetDatabase(args.pgUrl, database);
    }

    await sql(sourceUrl, DEPLOY_DDL);
    await sql(sourceUrl, DEPLOY_SEED);
    await sql(existingUrl, targetDdl());
    await sql(freshUrl, targetDdl());

    await generateClient();

    // The live staging database today: the real seed's synthetic rows.
    const seeded = await runSeed(existingUrl, []);
    check("the real seed writes the synthetic staging rows", seeded.code === 0, seeded.stderr.split("\n").slice(-1)[0]);
    const seededCounts = await tableCounts(existingUrl);
    check(
      "the reused target starts out holding synthetic rows",
      seededCounts.wait_times > 0 && seededCounts.checkpoints === 208 && seededCounts.airports === 51,
      JSON.stringify(seededCounts),
    );

    // ... plus the leftovers a used staging database carries.
    await sql(existingUrl, STALE_ROWS);
    const staleCounts = await tableCounts(existingUrl);
    check(
      "the reused target starts out with colliding leftovers",
      staleCounts.users === 1 && staleCounts.notification_subscriptions === 1 && staleCounts.notification_preferences === 1,
      JSON.stringify(staleCounts),
    );

    // The runbook's target preparation, on the database that already exists.
    const reset = await runSeed(existingUrl, ["--reset", "--catalog-only"]);
    check("the real seed reset exits 0", reset.code === 0, reset.stderr.split("\n").slice(-1)[0]);
    const resetCounts = await tableCounts(existingUrl);
    check(
      "after the reset the target holds only the catalog",
      resetCounts.wait_times === 0 &&
        resetCounts.report_flags === 0 &&
        resetCounts.notification_subscriptions === 0 &&
        resetCounts.notification_preferences === 0 &&
        resetCounts.notification_logs === 0 &&
        resetCounts.users === 0 &&
        resetCounts.airports === 51 &&
        resetCounts.checkpoints === 208,
      JSON.stringify(resetCounts),
    );

    await sql(freshUrl, seedCatalogSql());

    const firstReportPath = join(ROOT, "tmp", "s2-existing-target-first-run.json");
    const secondReportPath = join(ROOT, "tmp", "s2-existing-target-second-run.json");
    const freshReportPath = join(ROOT, "tmp", "s2-existing-target-fresh-run.json");
    mkdirSync(join(ROOT, "tmp"), { recursive: true });

    const first = await runMigration(sourceUrl, existingUrl, firstReportPath);
    check("the migration into the reused target exits 0", first.code === 0, first.stderr.split("\n").slice(-1)[0]);
    const firstReport = JSON.parse(first.stdout);

    const fresh = await runMigration(sourceUrl, freshUrl, freshReportPath);
    check("the migration into the fresh target exits 0", fresh.code === 0, fresh.stderr.split("\n").slice(-1)[0]);
    const freshReport = JSON.parse(fresh.stdout);

    const reusedCounts = await tableCounts(existingUrl);
    const freshCounts = await tableCounts(freshUrl);
    check(
      "the reused target ends up exactly like the fresh target",
      JSON.stringify(reusedCounts) === JSON.stringify(freshCounts),
      `reused=${JSON.stringify(reusedCounts)} fresh=${JSON.stringify(freshCounts)}`,
    );
    check(
      "the migration reports the same numbers in both targets",
      JSON.stringify(firstReport.waitReports) === JSON.stringify(freshReport.waitReports) &&
        JSON.stringify(firstReport.subscriptions) === JSON.stringify(freshReport.subscriptions) &&
        JSON.stringify(firstReport.userPreferences) === JSON.stringify(freshReport.userPreferences),
      `reused=${JSON.stringify(firstReport.waitReports)} fresh=${JSON.stringify(freshReport.waitReports)}`,
    );
    check(
      "no prod row was swallowed by a leftover",
      firstReport.subscriptions.migrated === freshReport.subscriptions.migrated &&
        firstReport.userPreferences.migrated === freshReport.userPreferences.migrated &&
        firstReport.waitReports.migrated === freshReport.waitReports.migrated,
      `reused subs=${firstReport.subscriptions.migrated} prefs=${firstReport.userPreferences.migrated} reports=${firstReport.waitReports.migrated}`,
    );

    const reusedPerAirport = await perAirportCounts(existingUrl);
    const freshPerAirport = await perAirportCounts(freshUrl);
    check(
      "the per-airport wait-time counts match",
      reusedPerAirport === freshPerAirport,
      `reused=${reusedPerAirport} fresh=${freshPerAirport}`,
    );

    const reusedDigest = await rowDigest(existingUrl);
    const freshDigest = await rowDigest(freshUrl);
    for (const table of [
      "wait_times",
      "report_flags",
      "notification_subscriptions",
      "notification_preferences",
      "users",
    ]) {
      check(
        `the ${table} rows are identical to the fresh target`,
        reusedDigest[table] === freshDigest[table],
        reusedDigest[table] === freshDigest[table]
          ? ""
          : `reused=${reusedDigest[table]} fresh=${freshDigest[table]}`,
      );
    }

    const sourcePerAirport = await withClient(sourceUrl, async (client) => {
      const { rows } = await client.query(`SELECT airport || '=' || count(*) AS line
        FROM "WaitTimeReport" WHERE checkpoint <> 'Terminal 9 Security' GROUP BY airport ORDER BY airport;`);
      return rows.map((row) => row.line).join(",");
    });
    check(
      "the per-airport counts match prod",
      reusedPerAirport === sourcePerAirport,
      `target=${reusedPerAirport} prod=${sourcePerAirport}`,
    );

    const prodUserRows = await scalar(sourceUrl, `SELECT count(*) FROM "User";`);
    check(
      "the users match prod plus the compat identities",
      reusedCounts.users === Number(prodUserRows) + 3,
      `target=${reusedCounts.users} prod=${prodUserRows}`,
    );

    const second = await runMigration(sourceUrl, existingUrl, secondReportPath);
    check("the second migration run exits 0", second.code === 0);
    const secondReport = JSON.parse(second.stdout);
    check(
      "the second run writes nothing",
      Object.values(secondReport.writes).every((count) => count === 0),
      JSON.stringify(secondReport.writes),
    );
    check("the second run is an idempotent re-run", secondReport.idempotentReRun === true);

    const report = {
      generatedAt: new Date().toISOString(),
      passed: checks.every((entry) => entry.ok),
      scenario: "parity copy into the existing staging database (no new Render Postgres slot)",
      checks,
      seededCounts,
      staleCounts,
      resetCounts,
      reusedCounts,
      freshCounts,
      reusedPerAirport,
      freshPerAirport,
      sourcePerAirport,
      reusedDigest,
      freshDigest,
      reusedRun: {
        waitReports: firstReport.waitReports,
        reportFlags: firstReport.reportFlags,
        subscriptions: firstReport.subscriptions,
        userPreferences: firstReport.userPreferences,
        users: firstReport.users,
        compatUsers: firstReport.compatUsers,
        checkpointResolution: firstReport.checkpointResolution,
        perAirport: firstReport.perAirport,
        warnings: firstReport.warnings,
        notMigrated: firstReport.notMigrated,
        writes: firstReport.writes,
        idempotentReRun: firstReport.idempotentReRun,
      },
      freshRun: {
        waitReports: freshReport.waitReports,
        subscriptions: freshReport.subscriptions,
        userPreferences: freshReport.userPreferences,
        writes: freshReport.writes,
      },
      secondRun: {
        writes: secondReport.writes,
        idempotentReRun: secondReport.idempotentReRun,
      },
    };
    mkdirSync(dirname(args.report), { recursive: true });
    writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);
    console.error(`[rehearsal] report written to ${args.report}`);
    return report.passed ? 0 : 1;
  } finally {
    await restoreSqliteClient().catch(() => undefined);
    if (!args.keep) {
      for (const database of [SOURCE_DB, EXISTING_DB, FRESH_DB]) {
        await resetDatabase(args.pgUrl, database).catch(() => undefined);
      }
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith("rehearsal-s2-existing-target.mjs")) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("[rehearsal] FAILED:", err instanceof Error ? err.stack : err);
      process.exit(1);
    });
}
