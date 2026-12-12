/**
 * Row-level parity gate rehearsal against a real Postgres (TIR-339 S2).
 *
 * `scripts/parity-check.mjs` compares the two deployments over HTTP and only
 * counts rows. The TIR-803 rehearsal proved that counts are not a parity
 * proof: a leftover row that swallows a prod row (every write is INSERT ...
 * ON CONFLICT DO NOTHING) keeps the counts identical while the VALUES are
 * wrong. `scripts/verify-deploy-parity.mjs` closes that gap by comparing the
 * rows themselves.
 *
 * This rehearsal proves the gate against a real Postgres, without any
 * production credential:
 *
 *   1. a "source" database with the real prod deploy schema and prod-shaped
 *      rows (the fixtures of rehearsal-s2-migration.mjs);
 *   2. a "target" database with the monorepo's Postgres schema and the seeded
 *      airport/checkpoint catalog;
 *   3. the real migration command (scripts/migrate-deploy-data.mjs);
 *   4. the real gate (scripts/verify-deploy-parity.mjs) - it must report
 *      parity;
 *   5. one divergence at a time - a changed value, a missing row, a leftover
 *      row, changed push keys - and the gate must report exactly that
 *      divergence;
 *   6. the rows are restored and the gate must report parity again.
 *
 * Usage:
 *   node scripts/rehearsal-s2-row-parity.mjs --pg-url <postgres admin url>
 *
 *   --pg-url     connection string of a Postgres server the script may create
 *                databases on (the admin database, e.g.
 *                postgresql://postgres:postgres@127.0.0.1:5432/postgres)
 *   --report     path of the JSON evidence file
 *   --keep       keep the two throwaway databases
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
const SOURCE_DB = "tir339_rowparity_src";
const TARGET_DB = "tir339_rowparity_dst";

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

async function resetDatabase(baseUrl, database) {
  await withClient(baseUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE);`);
    await client.query(`CREATE DATABASE "${database}";`);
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

/** Run the real gate and return its report plus the exit code. */
async function runGate(sourceUrl, targetUrl, reportPath) {
  const result = await run(process.execPath, [join(ROOT, "scripts", "verify-deploy-parity.mjs"), "--report", reportPath], {
    env: {
      ...process.env,
      DEPLOY_DATABASE_URL: sourceUrl,
      DATABASE_URL: targetUrl,
    },
    allowFailure: true,
  });
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    report = null;
  }
  return { code: result.code, report, stderr: result.stderr };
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
    report: arg("--report", join(ROOT, "docs", "evidence", "tir-339", "s2-row-parity-rehearsal.json")),
    keep: argv.includes("--keep"),
  };
}

function summarize(report) {
  if (!report) return null;
  return {
    parity: report.parity,
    differences: report.differences.length,
    expected: report.expected,
    target: report.target,
    perAirport: report.perAirport,
    digest: report.digest,
    notes: report.notes,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pgUrl) {
    console.error("usage: node scripts/rehearsal-s2-row-parity.mjs --pg-url <postgres admin url>");
    return 2;
  }
  if (!existsSync(join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"))) {
    console.error("[rehearsal] node_modules is incomplete - run `npm install` in the repo root first");
    return 2;
  }

  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.error(`[rehearsal] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
  };

  const sourceUrl = dbUrl(args.pgUrl, SOURCE_DB);
  const targetUrl = dbUrl(args.pgUrl, TARGET_DB);
  const tmpDir = join(ROOT, "tmp");
  mkdirSync(tmpDir, { recursive: true });

  try {
    for (const database of [SOURCE_DB, TARGET_DB]) {
      await resetDatabase(args.pgUrl, database);
    }

    await sql(sourceUrl, DEPLOY_DDL);
    await sql(sourceUrl, DEPLOY_SEED);
    await sql(targetUrl, targetDdl());
    await sql(targetUrl, seedCatalogSql());

    const migration = await runMigration(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-migration.json"));
    check("the real migration exits 0", migration.code === 0, migration.stderr.split("\n").slice(-1)[0]);

    const parity = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate.json"));
    check("the gate exits 0 after the copy", parity.code === 0, parity.stderr.split("\n").slice(-1)[0]);
    check(
      "the gate reports parity after the copy",
      parity.report?.parity === true && parity.report?.differences.length === 0,
      JSON.stringify(parity.report?.differences ?? []),
    );
    check(
      "the gate compared the migrated rows",
      parity.report?.expected?.wait_times === 5 &&
        parity.report?.target?.wait_times === 5 &&
        parity.report?.expected?.notification_preferences === 1 &&
        parity.report?.target?.notification_preferences === 1,
      `expected=${JSON.stringify(parity.report?.expected)} target=${JSON.stringify(parity.report?.target)}`,
    );
    check(
      "the row digests match on both sides",
      JSON.stringify(parity.report?.digest?.expected) === JSON.stringify(parity.report?.digest?.actual),
    );

    // 1. a changed value - the counts still match, the values do not.
    await sql(targetUrl, `UPDATE wait_times SET minutes = 999 WHERE id = 'rpt_1796479471142_c10ddc3e';`);
    const changed = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate-changed.json"));
    check(
      "the gate detects a changed wait-time value",
      changed.code === 1 &&
        changed.report?.differences.some(
          (difference) =>
            difference.kind === "mismatch" &&
            difference.table === "wait_times" &&
            difference.field === "minutes" &&
            difference.id === "rpt_1796479471142_c10ddc3e",
        ),
      JSON.stringify(changed.report?.differences?.slice(0, 3) ?? []),
    );
    await sql(targetUrl, `UPDATE wait_times SET minutes = 7 WHERE id = 'rpt_1796479471142_c10ddc3e';`);

    // 2. a missing prod row.
    await sql(targetUrl, `DELETE FROM notification_preferences WHERE "userId" = 'user-owner-001';`);
    const missing = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate-missing.json"));
    check(
      "the gate detects a missing prod row",
      missing.code === 1 &&
        missing.report?.differences.some(
          (difference) => difference.kind === "missing" && difference.table === "notification_preferences",
        ),
      JSON.stringify(missing.report?.differences?.slice(0, 3) ?? []),
    );
    await runMigration(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-migration-restore.json"));

    // 3. a leftover row the target holds and prod does not have.
    await sql(
      targetUrl,
      `INSERT INTO wait_times (id, "checkpoint_id", minutes, source, "report_type", "reported_at", "flag_count", "created_at", "updated_at")
       SELECT 'synthetic-leftover', c.id, 5, 'crowd', 'standard', CURRENT_TIMESTAMP, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       FROM checkpoints c JOIN airports a ON a.id = c."airportId" WHERE a.code = 'SEA' LIMIT 1;`,
    );
    const leftover = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate-leftover.json"));
    check(
      "the gate detects a leftover row",
      leftover.code === 1 &&
        leftover.report?.differences.some(
          (difference) => difference.kind === "unexpected" && difference.id === "synthetic-leftover",
        ),
      JSON.stringify(leftover.report?.differences?.slice(0, 3) ?? []),
    );
    await sql(targetUrl, `DELETE FROM wait_times WHERE id = 'synthetic-leftover';`);

    // 4. changed push keys - a swallowed row keeps the counts identical.
    await sql(targetUrl, `UPDATE notification_subscriptions SET keys = '{"p256dh":"BK_other","auth":"auth_other"}' WHERE id = 'sub-001';`);
    const keys = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate-keys.json"));
    check(
      "the gate detects changed push keys",
      keys.code === 1 &&
        keys.report?.differences.some(
          (difference) =>
            difference.kind === "mismatch" && difference.table === "notification_subscriptions" && difference.field === "keys",
        ),
      JSON.stringify(keys.report?.differences?.slice(0, 3) ?? []),
    );
    await sql(targetUrl, `UPDATE notification_subscriptions SET keys = '{"p256dh":"BK_seed","auth":"auth_seed"}' WHERE id = 'sub-001';`);

    const restored = await runGate(sourceUrl, targetUrl, join(tmpDir, "s2-row-parity-gate-restored.json"));
    check(
      "the gate reports parity again after every row is restored",
      restored.code === 0 && restored.report?.parity === true,
      JSON.stringify(restored.report?.differences?.slice(0, 3) ?? []),
    );

    const report = {
      generatedAt: new Date().toISOString(),
      passed: checks.every((entry) => entry.ok),
      scenario: "row-level parity gate against a real Postgres (prod-shaped source -> migrated target)",
      checks,
      parityAfterCopy: summarize(parity.report),
      detected: {
        changedValue: summarize(changed.report),
        missingRow: summarize(missing.report),
        leftoverRow: summarize(leftover.report),
        changedKeys: summarize(keys.report),
      },
      parityAfterRestore: summarize(restored.report),
    };
    mkdirSync(dirname(args.report), { recursive: true });
    writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);
    console.error(`[rehearsal] report written to ${args.report}`);
    return report.passed ? 0 : 1;
  } finally {
    if (!args.keep) {
      for (const database of [SOURCE_DB, TARGET_DB]) {
        await resetDatabase(args.pgUrl, database).catch(() => undefined);
      }
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith("rehearsal-s2-row-parity.mjs")) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("[rehearsal] FAILED:", err instanceof Error ? err.stack : err);
      process.exit(1);
    });
}
