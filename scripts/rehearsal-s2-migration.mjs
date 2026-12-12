/**
 * S2 migration rehearsal against two throwaway Postgres containers (TIR-339).
 *
 * Proves the deploy -> staging data-parity migration end to end without any
 * production credential:
 *
 *   1. a "deploy" container with the REAL prod deploy schema (the DDL is
 *      embedded below - prod has no Airport/Checkpoint/WaitReport table) and
 *      prod-shaped rows, including the live prod report id, a session-less
 *      flag, a moderator-hidden report and a report whose checkpoint does not
 *      exist;
 *   2. a "target" container with the monorepo's Postgres schema (the repo's
 *      own migration files) seeded with the repo's airport/checkpoint catalog;
 *   3. the real migration command (scripts/migrate-deploy-data.mjs) run twice
 *      against those containers - the second run must write nothing;
 *   4. row-level parity checks plus the public-visibility projection (hidden
 *      reports stay hidden).
 *
 * Usage:
 *   node scripts/rehearsal-s2-migration.mjs [--keep] [--report <path>]
 *
 * Exit 0 = rehearsal passed, 1 = a check failed (the report is written either
 * way).
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_CONTAINER = "tir339-deploy-src";
const TARGET_CONTAINER = "tir339-target";
const SOURCE_PORT = 55432;
const TARGET_PORT = 55433;
const PASSWORD = "tir339-rehearsal";
const PG_IMAGE = "postgres:16";

/**
 * The deploy repo's real Postgres schema (deploy-0001/0002/0003). Copied
 * verbatim from the deploy migrations - this is the schema the migration has
 * to read.
 */
export const DEPLOY_DDL = `
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "WaitTimeReport" (
    "id" TEXT NOT NULL,
    "airport" TEXT NOT NULL,
    "checkpoint" TEXT NOT NULL,
    "waitMinutes" INTEGER NOT NULL,
    "reporter" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WaitTimeReport_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "NotificationSubscription" (
    "id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "airportId" TEXT NOT NULL,
    "airportCode" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NotificationSubscription_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "UserPreference" (
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "dndStart" TEXT NOT NULL,
    "dndEnd" TEXT NOT NULL,
    "thresholdMinutes" INTEGER NOT NULL,
    "frequency" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE INDEX "WaitTimeReport_airport_idx" ON "WaitTimeReport"("airport");
CREATE INDEX "WaitTimeReport_createdAt_idx" ON "WaitTimeReport"("createdAt");
CREATE INDEX "NotificationSubscription_userId_idx" ON "NotificationSubscription"("userId");
CREATE UNIQUE INDEX "NotificationSubscription_endpoint_airportId_key" ON "NotificationSubscription"("endpoint", "airportId");
ALTER TABLE "WaitTimeReport" ADD COLUMN "flaggedAt" TIMESTAMP(3),
    ADD COLUMN "flagReason" TEXT,
    ADD COLUMN "moderationStatus" TEXT NOT NULL DEFAULT 'none';
CREATE INDEX "WaitTimeReport_moderationStatus_idx" ON "WaitTimeReport"("moderationStatus");
CREATE TABLE "ReportFlag" (
    "id" SERIAL NOT NULL,
    "reportId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReportFlag_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReportFlag_reportId_sessionId_key" ON "ReportFlag"("reportId", "sessionId");
CREATE INDEX "ReportFlag_reportId_idx" ON "ReportFlag"("reportId");
ALTER TABLE "ReportFlag" ADD CONSTRAINT "ReportFlag_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "WaitTimeReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
`;

/** Prod-shaped rows: the live prod report, flags, subscriptions, prefs, user. */
export const DEPLOY_SEED = `
INSERT INTO "WaitTimeReport" (id, airport, checkpoint, "waitMinutes", reporter, "createdAt", "flaggedAt", "flagReason", "moderationStatus") VALUES
  ('rpt_1796479471142_c10ddc3e', 'SEA', 'Main', 7, 'traveler-1', '2026-12-02T00:31:11.142Z', NULL, NULL, 'none'),
  ('rpt_1800000000000_aaaaaaaa', 'JFK', 'Main', 12, 'traveler-2', '2026-12-02T01:00:00.000Z', NULL, NULL, 'none'),
  ('rpt_1800000000001_bbbbbbbb', 'JFK', 'Terminal 4 Security', 25, NULL, '2026-12-02T02:00:00.000Z', '2026-12-02T03:00:00.000Z', 'wrong queue', 'flagged'),
  ('rpt_1800000000004_eeeeeeee', 'LAX', 'Terminal 1 Security', 18, NULL, '2026-12-02T06:00:00.000Z', '2026-12-02T07:00:00.000Z', 'inaccurate', 'flagged'),
  ('rpt_1800000000002_cccccccc', 'CVG', 'Main Checkpoint', 33, NULL, '2026-12-02T04:00:00.000Z', '2026-12-02T05:00:00.000Z', 'spam', 'hidden'),
  ('rpt_1800000000003_dddddddd', 'JFK', 'Terminal 9 Security', 9, NULL, '2026-12-02T08:00:00.000Z', NULL, NULL, 'none');
INSERT INTO "ReportFlag" ("reportId", "sessionId", reason, "createdAt") VALUES
  ('rpt_1800000000001_bbbbbbbb', 'sess-a', 'wrong queue', '2026-12-02T03:00:00.000Z'),
  ('rpt_1800000000002_cccccccc', 'sess-b', 'spam', '2026-12-02T05:00:00.000Z');
INSERT INTO "NotificationSubscription" (id, endpoint, p256dh, auth, "airportId", "airportCode", "userId", "createdAt", "updatedAt") VALUES
  ('sub-001', 'https://fcm.googleapis.com/fcm/send/seed-sub-001', 'BK_seed', 'auth_seed', 'apt-jfk', 'JFK', 'user-owner-001', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
  ('sub_1_1796620779601', 'https://fcm.googleapis.com/fcm/send/seed-sub-002', 'BK_seed2', 'auth_seed2', 'apt-jfk', 'JFK', 'user-owner-001', '2026-12-01T00:05:00.000Z', '2026-12-01T00:05:00.000Z');
INSERT INTO "UserPreference" ("userId", enabled, "dndStart", "dndEnd", "thresholdMinutes", frequency, "updatedAt") VALUES
  ('user-owner-001', false, '22:00', '07:00', 45, 'realtime', '2026-12-01T00:00:00.000Z');
INSERT INTO "User" (id, email, name, "createdAt", "updatedAt") VALUES
  (1, 'traveler@example.com', 'Traveler', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z');
`;

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: options.env ?? process.env,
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
      if (options.allowFailure) {
        resolvePromise({ code, stdout, stderr });
        return;
      }
      if (code !== 0) {
        reject(new Error(`${command} ${args.join(" ")} exited ${code}\n${stderr || stdout}`));
        return;
      }
      resolvePromise({ code, stdout, stderr });
    });
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

async function docker(args, options = {}) {
  return run("docker", args, options);
}

async function psql(container, sql, { tuplesOnly = false } = {}) {
  const args = ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"];
  if (tuplesOnly) args.push("-At");
  const result = await run("docker", args, { input: sql });
  return result.stdout.trim();
}

async function waitForPostgres(container, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await docker(["exec", container, "pg_isready", "-U", "postgres"], { allowFailure: true });
    if (result.code === 0) return true;
    await new Promise((done) => setTimeout(done, 1000));
  }
  return false;
}

export function seedCatalogSql() {
  const airports = JSON.parse(
    readFileSync(join(ROOT, "packages", "api", "prisma", "seed", "airports.json"), "utf8"),
  );
  const checkpoints = JSON.parse(
    readFileSync(join(ROOT, "packages", "api", "prisma", "seed", "checkpoints.json"), "utf8"),
  );
  const statements = [];
  for (const airport of airports) {
    statements.push(
      `INSERT INTO airports (id, code, name, city, state, country, timezone, latitude, longitude, created_at, updated_at)
       VALUES (gen_random_uuid()::text, '${airport.code}', '${String(airport.name).replace(/'/g, "''")}', '${String(airport.city).replace(/'/g, "''")}', ${airport.state ? `'${String(airport.state).replace(/'/g, "''")}'` : "NULL"}, '${String(airport.country).replace(/'/g, "''")}', '${String(airport.timezone).replace(/'/g, "''")}', ${airport.latitude ?? "NULL"}, ${airport.longitude ?? "NULL"}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);`,
    );
  }
  for (const [airportCode, rows] of Object.entries(checkpoints)) {
    for (const row of rows) {
      statements.push(
        `INSERT INTO checkpoints (id, "airportId", code, name, terminal, created_at, updated_at)
         SELECT gen_random_uuid()::text, a.id, '${row.code}', '${String(row.name).replace(/'/g, "''")}', ${row.terminal ? `'${String(row.terminal).replace(/'/g, "''")}'` : "NULL"}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM airports a WHERE a.code = '${airportCode}';`,
      );
    }
  }
  return statements.join("\n");
}

export function targetDdl() {
  const init = readFileSync(
    join(ROOT, "packages", "api", "prisma", "deploy", "migrations", "20261019000000_init", "migration.sql"),
    "utf8",
  );
  const unique = readFileSync(
    join(ROOT, "packages", "api", "prisma", "deploy", "migrations", "20261030_notification_subscription_unique", "migration.sql"),
    "utf8",
  );
  return `${init}\n${unique}`;
}

async function runMigration(sourceUrl, targetUrl, reportPath) {
  const result = await run(
    process.execPath,
    [join(ROOT, "scripts", "migrate-deploy-data.mjs"), "--report", reportPath],
    {
      env: {
        ...process.env,
        DEPLOY_DATABASE_URL: sourceUrl,
        DATABASE_URL: targetUrl,
      },
    },
  );
  return result;
}

function parseArgs(argv) {
  const arg = (flag, dflt) => {
    const index = argv.indexOf(flag);
    if (index < 0) return dflt;
    const value = argv[index + 1];
    return value !== undefined && !value.startsWith("--") ? value : dflt;
  };
  return {
    keep: argv.includes("--keep"),
    report: arg("--report", join(ROOT, "docs", "evidence", "tir-339", "s2-rehearsal.json")),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourceUrl = `postgresql://postgres:${PASSWORD}@127.0.0.1:${SOURCE_PORT}/postgres`;
  const targetUrl = `postgresql://postgres:${PASSWORD}@127.0.0.1:${TARGET_PORT}/postgres`;
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.error(`[rehearsal] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
  };

  const dockerInfo = await docker(["version", "--format", "{{.Server.Version}}"], { allowFailure: true });
  if (dockerInfo.code !== 0) {
    console.error("[rehearsal] docker is not available - skipping the container rehearsal");
    process.exit(1);
  }

  await docker(["rm", "-f", SOURCE_CONTAINER], { allowFailure: true });
  await docker(["rm", "-f", TARGET_CONTAINER], { allowFailure: true });

  try {
    await docker([
      "run", "-d", "--name", SOURCE_CONTAINER,
      "-e", `POSTGRES_PASSWORD=${PASSWORD}`,
      "-p", `127.0.0.1:${SOURCE_PORT}:5432`,
      PG_IMAGE,
    ]);
    await docker([
      "run", "-d", "--name", TARGET_CONTAINER,
      "-e", `POSTGRES_PASSWORD=${PASSWORD}`,
      "-p", `127.0.0.1:${TARGET_PORT}:5432`,
      PG_IMAGE,
    ]);

    check("source container is ready", await waitForPostgres(SOURCE_CONTAINER));
    check("target container is ready", await waitForPostgres(TARGET_CONTAINER));

    await psql(SOURCE_CONTAINER, DEPLOY_DDL);
    await psql(SOURCE_CONTAINER, DEPLOY_SEED);
    await psql(TARGET_CONTAINER, targetDdl());
    await psql(TARGET_CONTAINER, seedCatalogSql());

    const sourceCounts = {
      reports: Number(await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "WaitTimeReport";`, { tuplesOnly: true })),
      flags: Number(await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "ReportFlag";`, { tuplesOnly: true })),
      subscriptions: Number(await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "NotificationSubscription";`, { tuplesOnly: true })),
      preferences: Number(await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "UserPreference";`, { tuplesOnly: true })),
      users: Number(await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "User";`, { tuplesOnly: true })),
    };

    const firstReportPath = join(ROOT, "tmp", "s2-rehearsal-first-run.json");
    const secondReportPath = join(ROOT, "tmp", "s2-rehearsal-second-run.json");
    mkdirSync(join(ROOT, "tmp"), { recursive: true });

    const first = await runMigration(sourceUrl, targetUrl, firstReportPath);
    const firstReport = JSON.parse(first.stdout);
    check("first migration run exits 0", first.code === 0, first.stderr.split("\n").slice(-1)[0]);
    check(
      "first run migrates every resolvable wait report",
      firstReport.waitReports.migrated === 5 && firstReport.waitReports.skipped === 1,
      `migrated=${firstReport.waitReports.migrated} skipped=${firstReport.waitReports.skipped}`,
    );
    check(
      "unresolved checkpoint is skipped and counted",
      firstReport.notMigrated.some((entry) => entry.id === "rpt_1800000000003_dddddddd"),
    );
    check(
      "session-less prod flag materializes one flag row",
      firstReport.reportFlags.migrated === 3,
      `flags migrated=${firstReport.reportFlags.migrated}`,
    );
    check(
      "subscriptions and preferences are migrated",
      firstReport.subscriptions.migrated === 2 && firstReport.userPreferences.migrated === 1,
    );
    check("first run is not an idempotent re-run", firstReport.idempotentReRun === false);

    const second = await runMigration(sourceUrl, targetUrl, secondReportPath);
    const secondReport = JSON.parse(second.stdout);
    check("second migration run exits 0", second.code === 0);
    check("second run is an idempotent re-run", secondReport.idempotentReRun === true);
    check(
      "second run writes nothing",
      Object.values(secondReport.writes).every((count) => count === 0),
      JSON.stringify(secondReport.writes),
    );
    check(
      "second run reports the same counts",
      JSON.stringify(secondReport.waitReports) === JSON.stringify(firstReport.waitReports) &&
        JSON.stringify(secondReport.subscriptions) === JSON.stringify(firstReport.subscriptions),
    );

    const targetCounts = {
      waitTimes: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM wait_times;`, { tuplesOnly: true })),
      visibleWaitTimes: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM wait_times WHERE flag_count < 3;`, { tuplesOnly: true })),
      flags: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM report_flags;`, { tuplesOnly: true })),
      subscriptions: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM notification_subscriptions;`, { tuplesOnly: true })),
      preferences: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM notification_preferences;`, { tuplesOnly: true })),
      users: Number(await psql(TARGET_CONTAINER, `SELECT count(*) FROM users;`, { tuplesOnly: true })),
    };
    const sourceVisible = Number(
      await psql(SOURCE_CONTAINER, `SELECT count(*) FROM "WaitTimeReport" WHERE "moderationStatus" <> 'hidden';`, { tuplesOnly: true }),
    ) - 1; // the unresolved-checkpoint report is skipped and counted

    check("wait-time rows match the migratable prod rows", targetCounts.waitTimes === 5, `target=${targetCounts.waitTimes}`);
    check(
      "public visibility matches prod (hidden reports stay hidden)",
      targetCounts.visibleWaitTimes === sourceVisible,
      `target visible=${targetCounts.visibleWaitTimes} prod visible=${sourceVisible}`,
    );
    check("flag rows match (prod rows + one synthetic row)", targetCounts.flags === 3, `target=${targetCounts.flags}`);
    check("subscriptions match", targetCounts.subscriptions === sourceCounts.subscriptions);
    check("preferences match", targetCounts.preferences === sourceCounts.preferences);
    check(
      "users match (prod users + compat identities)",
      targetCounts.users === sourceCounts.users + 3,
      `target=${targetCounts.users}`,
    );

    const perAirport = await psql(
      TARGET_CONTAINER,
      `SELECT a.code || '=' || count(w.id) FROM wait_times w JOIN checkpoints c ON c.id = w."checkpoint_id" JOIN airports a ON a.id = c."airportId" GROUP BY a.code ORDER BY a.code;`,
      { tuplesOnly: true },
    );
    const sourcePerAirport = await psql(
      SOURCE_CONTAINER,
      `SELECT airport || '=' || count(*) FROM "WaitTimeReport" WHERE checkpoint <> 'Terminal 9 Security' GROUP BY airport ORDER BY airport;`,
      { tuplesOnly: true },
    );
    check(
      "per-airport wait-time counts match",
      perAirport.replace(/\s+/g, "") === sourcePerAirport.replace(/\s+/g, ""),
      `target=${perAirport.replace(/\n/g, " ")} prod=${sourcePerAirport.replace(/\n/g, " ")}`,
    );

    const hiddenFlagCount = await psql(
      TARGET_CONTAINER,
      `SELECT flag_count FROM wait_times WHERE id = 'rpt_1800000000002_cccccccc';`,
      { tuplesOnly: true },
    );
    check("moderator-hidden report keeps the hide threshold", hiddenFlagCount === "3", `flag_count=${hiddenFlagCount}`);

    const subscriptionIds = await psql(
      TARGET_CONTAINER,
      `SELECT string_agg(id, ',' ORDER BY id) FROM notification_subscriptions;`,
      { tuplesOnly: true },
    );
    check(
      "subscription ids are preserved verbatim",
      subscriptionIds === "sub-001,sub_1_1796620779601",
      subscriptionIds,
    );

    const preferenceUser = await psql(
      TARGET_CONTAINER,
      `SELECT "userId" FROM notification_preferences;`,
      { tuplesOnly: true },
    );
    check("preference keeps the raw prod user label", preferenceUser === "user-owner-001", preferenceUser);

    const report = {
      generatedAt: new Date().toISOString(),
      passed: checks.every((entry) => entry.ok),
      checks,
      sourceCounts,
      targetCounts,
      firstRun: {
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
    if (!args.keep) {
      await docker(["rm", "-f", SOURCE_CONTAINER], { allowFailure: true });
      await docker(["rm", "-f", TARGET_CONTAINER], { allowFailure: true });
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith("rehearsal-s2-migration.mjs")) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("[rehearsal] FAILED:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
