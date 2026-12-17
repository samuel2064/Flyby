import { execFileSync } from "child_process";
import { existsSync, mkdirSync, rmSync } from "fs";
import { resolve } from "path";
import { testDbDir, testDbPath } from "./testDb";

export async function setup(): Promise<void> {
  mkdirSync(testDbDir, { recursive: true });

  // A stale file from a previous run with the same PID would carry rows that
  // the suite asserts against, so start from an empty database every time.
  if (existsSync(testDbPath)) rmSync(testDbPath, { force: true });

  process.env.DATABASE_URL = `file:${testDbPath}?connection_limit=1&pool_timeout=60`;

  execFileSync(
    "npx",
    ["prisma", "db", "push", "--skip-generate", "--accept-data-loss"],
    {
      cwd: resolve(new URL("..", import.meta.url).pathname),
      stdio: "inherit",
      env: { ...process.env },
    },
  );
}

export async function teardown(): Promise<void> {
  if (existsSync(testDbPath)) rmSync(testDbPath, { force: true });
}
