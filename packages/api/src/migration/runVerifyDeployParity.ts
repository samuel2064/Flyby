/**
 * CLI entry for the prod <-> staging row-level parity gate (TIR-339 S2).
 *
 * Usage:
 *   DEPLOY_DATABASE_URL=postgresql://<prod pg> \
 *   DATABASE_URL=postgresql://<staging pg> \
 *   node scripts/verify-deploy-parity.mjs
 *
 * Options:
 *   --report <path>   also write the JSON report to a file
 *
 * The command is READ-ONLY on both sides: prod is only SELECTed from and
 * staging is only SELECTed from. It exits 0 when the two databases hold the
 * same rows, 1 when they do not and 1 on a configuration/IO error.
 */

import { writeFileSync } from "node:fs";
import { PgDeploySourceReader } from "./pgDeploySource";
import { PgParityTargetReader, verifyDeployParity } from "./verifyDeployParity";

function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgresql://") || url.startsWith("postgres://");
}

function optionValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

function normalize(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.username}:${parsed.password}@${parsed.host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const reportPath = optionValue(args, "--report");
  const deployUrl = process.env.DEPLOY_DATABASE_URL;
  const targetUrl = process.env.DATABASE_URL;

  if (!deployUrl || !targetUrl) {
    console.error("DEPLOY_DATABASE_URL (prod, read-only) and DATABASE_URL (staging, read-only) are both required.");
    return 1;
  }
  if (!isPostgresUrl(deployUrl) || !isPostgresUrl(targetUrl)) {
    console.error("both URLs must be postgresql:// URLs.");
    return 1;
  }
  if (normalize(deployUrl) === normalize(targetUrl)) {
    console.error("refusing to verify prod against itself - DATABASE_URL must be the staging database.");
    return 1;
  }

  const reader = new PgDeploySourceReader(deployUrl);
  const target = new PgParityTargetReader(targetUrl);
  try {
    const report = await verifyDeployParity(reader, target);
    const payload = JSON.stringify(report, null, 2);
    console.log(payload);
    if (reportPath) writeFileSync(reportPath, `${payload}\n`);
    const summary =
      `expected wait_times=${report.expected.wait_times} report_flags=${report.expected.report_flags} ` +
      `subscriptions=${report.expected.notification_subscriptions} preferences=${report.expected.notification_preferences} ` +
      `users=${report.expected.users} | target wait_times=${report.target.wait_times} ` +
      `report_flags=${report.target.report_flags} subscriptions=${report.target.notification_subscriptions} ` +
      `preferences=${report.target.notification_preferences} users=${report.target.users}`;
    console.error(
      `[verify-deploy-parity] ${report.parity ? "PARITY" : "DIFFERENCES"}: ${summary}; ` +
        `${report.differences.length} difference(s)`,
    );
    if (!report.parity) {
      for (const difference of report.differences.slice(0, 20)) {
        console.error(
          `[verify-deploy-parity] ${difference.kind} ${difference.table} ${difference.id}` +
            `${difference.field ? ` ${difference.field}` : ""}` +
            `${difference.expected !== undefined ? ` expected=${difference.expected}` : ""}` +
            `${difference.actual !== undefined ? ` actual=${difference.actual}` : ""}`,
        );
      }
      if (report.differences.length > 20) {
        console.error(`[verify-deploy-parity] ... ${report.differences.length - 20} more difference(s) in the report`);
      }
    }
    return report.parity ? 0 : 1;
  } catch (err) {
    console.error("[verify-deploy-parity] FAILED:", err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await reader.close();
    await target.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[verify-deploy-parity] unhandled failure:", err);
    process.exit(1);
  });
