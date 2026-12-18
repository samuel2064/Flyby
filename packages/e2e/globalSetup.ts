import { execFileSync } from "child_process";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";
import { e2eDbPath, prepareDbFiles } from "./e2eDb";

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(e2eDir, "../api");
const require = createRequire(path.resolve(apiDir, "package.json"));

// npx is a shell script (npx.cmd on Windows), so it cannot be spawned with
// execFileSync without a shell. The Prisma CLI and tsx are invoked through the
// current node binary instead, which behaves identically on every platform.
const prismaCli = require.resolve("prisma/build/index.js");
const tsxCli = require.resolve("tsx/cli");

export default async function globalSetup() {
  const dbPath = e2eDbPath;
  const dbUrl = `file:${dbPath}`;

  process.env.DATABASE_URL = dbUrl;

  // The database file must not be deleted here. Playwright starts the web
  // server before this hook runs, and the server's health check already
  // opened the file, so on Linux the server would keep the deleted file
  // while the schema went into a new one at the same path - every query
  // then failed with "the table main.airports does not exist". The schema is
  // pushed into the file that is already there instead.
  prepareDbFiles(dbPath);

  // Ensure schema is applied to the E2E database
  console.log("[globalSetup] Pushing Prisma schema to E2E database...");
  execFileSync(
    process.execPath,
    [prismaCli, "db", "push", "--schema=prisma/schema.prisma", "--skip-generate", "--accept-data-loss"],
    {
      cwd: apiDir,
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: dbUrl },
    },
  );

  // Seed the database with test data (--reset wipes the mutable tables first)
  console.log("[globalSetup] Seeding E2E database...");
  execFileSync(process.execPath, [tsxCli, "prisma/seed.ts", "--reset"], {
    cwd: apiDir,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: dbUrl },
  });

  console.log("[globalSetup] E2E database ready at", dbPath);
}
