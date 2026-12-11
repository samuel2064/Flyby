/**
 * CLI entry for the deploy -> monorepo data migration (TIR-339).
 *
 * Usage:
 *   DEPLOY_DATABASE_URL=postgresql://<deploy pg> \
 *   DATABASE_URL=postgresql://<target pg> \
 *   node scripts/migrate-deploy-data.mjs
 *
 * Preview (no target connection, nothing written):
 *   DEPLOY_DATABASE_URL=postgresql://<deploy pg> \
 *   node scripts/migrate-deploy-data.mjs --dry-run
 *
 * Options:
 *   --dry-run                 project the migration, write nothing
 *   --report <path>           also write the JSON report to a file
 *   --deploy-catalog <path>   compare the target catalog against the deploy
 *                             repo's static catalog (data/airports.json)
 *
 * The dry-run report is the projection onto an EMPTY target: every row a
 * first real run would write shows as migrated. The deploy side is only ever
 * read.
 *
 * Guards:
 *   - Both URLs (real run) must be postgresql:// (never run against SQLite dev).
 *   - The run is idempotent; re-running against a converged target reports
 *     the same counts, writes nothing new and sets idempotentReRun.
 *
 * Exit codes: 0 = migration ran (skips are reported, not fatal);
 *             1 = configuration or IO error.
 */

import { writeFileSync } from "node:fs";
import { compareCatalogs, loadDeployCatalog } from "./deployCatalogCheck";
import { migrateDeployData, DryRunSink, type MigrationReport } from "./migrateDeployData";
import { PgDeploySourceReader } from "./pgDeploySource";
import { PgTargetSink } from "./pgTargetSink";

function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgresql://") || url.startsWith("postgres://");
}

function optionValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

function logSummary(report: MigrationReport, dryRun: boolean): void {
  const skipped =
    report.waitReports.skipped +
    report.reportFlags.skipped +
    report.subscriptions.skipped +
    report.userPreferences.skipped +
    report.users.skipped;
  console.error(
    `[migrate-deploy-data] done${dryRun ? " (DRY RUN - nothing was written)" : ""}: ` +
      `waitReports ${report.waitReports.migrated}/${report.waitReports.total}, ` +
      `reportFlags ${report.reportFlags.migrated}/${report.reportFlags.total}, ` +
      `subscriptions ${report.subscriptions.migrated}/${report.subscriptions.total}, ` +
      `preferences ${report.userPreferences.migrated}/${report.userPreferences.total}` +
      (skipped > 0 ? `, skipped ${skipped} (see report)` : ""),
  );
}

async function runReal(deployUrl: string, targetUrl: string, reportPath: string | null, catalogPath: string | null): Promise<number> {
  const reader = new PgDeploySourceReader(deployUrl);
  const sink = new PgTargetSink(targetUrl);
  try {
    console.error("[migrate-deploy-data] reading deploy database...");
    const report = await migrateDeployData(reader, sink);
    const payload: Record<string, unknown> = {
      ...report,
      dryRun: false,
      generatedAt: new Date().toISOString(),
    };
    if (catalogPath) {
      const [airports, checkpoints] = await Promise.all([sink.readAirports(), sink.readCheckpoints()]);
      payload.catalog = compareCatalogs(loadDeployCatalog(catalogPath), airports, checkpoints);
    }
    console.log(JSON.stringify(payload, null, 2));
    if (reportPath) writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`);
    logSummary(report, false);
    return 0;
  } catch (err) {
    console.error("[migrate-deploy-data] FAILED:", err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await reader.close();
    await sink.close();
  }
}

async function runDry(deployUrl: string, reportPath: string | null): Promise<number> {
  const reader = new PgDeploySourceReader(deployUrl);
  try {
    console.error("[migrate-deploy-data] reading deploy database (dry run)...");
    const report = await migrateDeployData(reader, new DryRunSink());
    const payload = { ...report, dryRun: true, generatedAt: new Date().toISOString() };
    console.log(JSON.stringify(payload, null, 2));
    if (reportPath) writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`);
    logSummary(report, true);
    return 0;
  } catch (err) {
    console.error("[migrate-deploy-data] FAILED:", err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await reader.close();
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const reportPath = optionValue(args, "--report");
  const catalogPath = optionValue(args, "--deploy-catalog");
  const deployUrl = process.env.DEPLOY_DATABASE_URL;
  const targetUrl = process.env.DATABASE_URL;

  if (!deployUrl) {
    console.error(
      dryRun
        ? "DEPLOY_DATABASE_URL is required for --dry-run (no DATABASE_URL needed - nothing is written)."
        : "DEPLOY_DATABASE_URL and DATABASE_URL are both required.",
    );
    return 1;
  }
  if (!isPostgresUrl(deployUrl)) {
    console.error("DEPLOY_DATABASE_URL must be a postgresql:// URL (never run the migration against SQLite dev).");
    return 1;
  }
  if (dryRun) return runDry(deployUrl, reportPath);

  if (!targetUrl) {
    console.error("DEPLOY_DATABASE_URL and DATABASE_URL are both required.");
    return 1;
  }
  if (!isPostgresUrl(targetUrl)) {
    console.error("DATABASE_URL must be a postgresql:// URL (never run the migration against SQLite dev).");
    return 1;
  }
  return runReal(deployUrl, targetUrl, reportPath, catalogPath);
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[migrate-deploy-data] unhandled failure:", err);
    process.exit(1);
  });
