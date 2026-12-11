/**
 * Deploy -> staging data-parity migration entry point (TIR-339 S2).
 *
 * Usage:
 *   DEPLOY_DATABASE_URL=postgresql://<deploy pg> \
 *   DATABASE_URL=postgresql://<staging pg> \
 *   node scripts/migrate-deploy-data.mjs
 *
 * Preview (no target connection, nothing written):
 *   DEPLOY_DATABASE_URL=postgresql://<deploy pg> \
 *   node scripts/migrate-deploy-data.mjs --dry-run
 *
 * This is a thin wrapper: the migration itself lives in
 * packages/api/src/migration/runMigrateDeployData.ts and runs through tsx, so
 * the repo's TypeScript stays the single implementation. Flags are forwarded
 * verbatim (--dry-run, --report <path>, --deploy-catalog <path>).
 *
 * Exit code: the CLI's exit code (0 = ran, 1 = configuration/IO error).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const ENTRY = join(ROOT, "packages", "api", "src", "migration", "runMigrateDeployData.ts");

export function migrationCommand(root = ROOT) {
  return {
    command: process.execPath,
    args: [join(root, "node_modules", "tsx", "dist", "cli.mjs"), join(root, "packages", "api", "src", "migration", "runMigrateDeployData.ts")],
  };
}

function main() {
  if (!existsSync(TSX_CLI)) {
    console.error("tsx is not installed - run `npm install` in the repo root first.");
    process.exit(1);
  }
  if (!existsSync(ENTRY)) {
    console.error(`migration entry point missing: ${ENTRY}`);
    process.exit(1);
  }
  const { command, args } = migrationCommand();
  const child = spawn(command, [...args, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("error", (err) => {
    console.error(`[migrate-deploy-data] failed to start the migration: ${err.message}`);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
