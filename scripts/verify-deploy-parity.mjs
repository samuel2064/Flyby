/**
 * Prod <-> staging ROW-LEVEL parity gate (TIR-339 S2).
 *
 * Usage:
 *   DEPLOY_DATABASE_URL=postgresql://<prod pg> \
 *   DATABASE_URL=postgresql://<staging pg> \
 *   node scripts/verify-deploy-parity.mjs
 *
 * This is a thin wrapper: the gate itself lives in
 * packages/api/src/migration/runVerifyDeployParity.ts and runs through tsx, so
 * the repo's TypeScript stays the single implementation. Flags are forwarded
 * verbatim (--report <path>).
 *
 * The command is read-only on both sides. Exit code: 0 = the two databases
 * hold the same rows, 1 = they differ (or a configuration/IO error).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const ENTRY = join(ROOT, "packages", "api", "src", "migration", "runVerifyDeployParity.ts");

export function parityCommand(root = ROOT) {
  return {
    command: process.execPath,
    args: [
      join(root, "node_modules", "tsx", "dist", "cli.mjs"),
      join(root, "packages", "api", "src", "migration", "runVerifyDeployParity.ts"),
    ],
  };
}

function main() {
  if (!existsSync(TSX_CLI)) {
    console.error("tsx is not installed - run `npm install` in the repo root first.");
    process.exit(1);
  }
  if (!existsSync(ENTRY)) {
    console.error(`parity entry point missing: ${ENTRY}`);
    process.exit(1);
  }
  const { command, args } = parityCommand();
  const child = spawn(command, [...args, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("error", (err) => {
    console.error(`[verify-deploy-parity] failed to start the gate: ${err.message}`);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
