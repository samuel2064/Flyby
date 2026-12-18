import { spawnSync } from "child_process";
import { existsSync, mkdirSync, rmSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { testDbDir, testDbPath } from "./testDb";

const __dirname = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(__dirname, "..");
const rootDir = resolve(apiDir, "..", "..");

export async function setup(): Promise<void> {
  mkdirSync(testDbDir, { recursive: true });

  // A stale file from a previous run with the same PID would carry rows that
  // the suite asserts against, so start from an empty database every time.
  if (existsSync(testDbPath)) rmSync(testDbPath, { force: true });

  process.env.DATABASE_URL = `file:${testDbPath}?connection_limit=1&pool_timeout=60`;

  // Use root prisma binary (monorepo root) to avoid npx issues on Windows
  const prismaBin = resolve(rootDir, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");
  const result = spawnSync(
    prismaBin,
    ["db", "push", "--skip-generate", "--accept-data-loss"],
    {
      cwd: apiDir,
      stdio: "inherit",
      env: { ...process.env },
      shell: process.platform === "win32",
    },
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`prisma db push failed with exit code ${result.status}`);
  }
}

export async function teardown(): Promise<void> {
  if (existsSync(testDbPath)) rmSync(testDbPath, { force: true });
}
