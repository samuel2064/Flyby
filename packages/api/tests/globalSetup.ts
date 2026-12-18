import { execFileSync } from "child_process";
import { mkdirSync } from "fs";
import { createRequire } from "module";
import { resolve } from "path";
import { fileURLToPath } from "url";
import { removeDbFiles, removeStaleDbFiles, testDbDir, testDbPath, testDatabaseUrl } from "./testDb";

const apiDir = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const require = createRequire(resolve(apiDir, "package.json"));

// npx is a shell script (npx.cmd on Windows), so it cannot be spawned with
// execFileSync without a shell. The Prisma CLI is invoked through the current
// node binary instead, which behaves identically on every platform.
const prismaCli = require.resolve("prisma/build/index.js");

export async function setup(): Promise<void> {
  mkdirSync(testDbDir, { recursive: true });

  // A stale file from a previous run would carry rows that the suite asserts
  // against, so start from an empty database every time.
  removeDbFiles(testDbPath);
  removeStaleDbFiles(testDbDir, /^dev\..*\.db$/, testDbPath);

  process.env.DATABASE_URL = testDatabaseUrl;

  execFileSync(
    process.execPath,
    [prismaCli, "db", "push", "--schema=prisma/schema.prisma", "--skip-generate", "--accept-data-loss"],
    {
      cwd: apiDir,
      stdio: "inherit",
      env: { ...process.env },
    },
  );
}

export async function teardown(): Promise<void> {
  // Vitest closes the worker pool after this hook, so a worker may still hold
  // the SQLite file open - on Windows an open file cannot be deleted. The
  // removal is therefore best effort here and repeated once more when the
  // runner exits, by which time the workers are gone.
  removeDbFiles(testDbPath);

  process.once("exit", () => {
    removeDbFiles(testDbPath);
  });
}
