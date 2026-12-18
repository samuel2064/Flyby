import { randomUUID } from "crypto";
import { existsSync, readdirSync, rmSync, statSync } from "fs";
import { resolve } from "path";
import { fileURLToPath } from "url";

const apiDir = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// The database path is derived from a run id that is identical in the vitest
// config bundle, the globalSetup module and every test worker. Those load in
// separate module graphs and separate processes, so process.env is the one
// channel they all share: the config bundle fixes the id first and the
// workers inherit it. A PID would not do - two containers on a shared
// workspace volume can reuse one, and the workers have their own PIDs.
const runId = process.env.FLYBY_TEST_DB_RUN_ID ?? randomUUID();
process.env.FLYBY_TEST_DB_RUN_ID = runId;
export const testRunId = runId;

export const testDbDir = resolve(apiDir, "prisma/prisma");
export const testDbPath = resolve(testDbDir, `dev.${testRunId}.db`);
export const testDatabaseUrl = `file:${testDbPath}?connection_limit=1&pool_timeout=60`;

// SQLite keeps the write-ahead log and the shared-memory index next to the
// database file, so all three have to go or the next run reads a stale WAL.
const DB_SIDECARS = ["", "-wal", "-shm", "-journal"];

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// On Windows a file that is still open cannot be deleted, and the handle can
// outlive the process that opened it by a few hundred milliseconds. The
// removal is therefore retried a couple of times and then given up on: a
// leftover file is harmless (the next run uses a different name), while an
// unhandled EPERM would abort the whole suite.
export function removeDbFiles(dbPath: string, attempts = 5): void {
  for (const suffix of DB_SIDECARS) {
    const file = `${dbPath}${suffix}`;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!existsSync(file)) break;
      try {
        rmSync(file, { force: true });
        break;
      } catch {
        sleepSync(200);
      }
    }
  }
}

// Files of runs that died before they could clean up after themselves pile up
// in the prisma directory. Only files that are clearly older than any live
// run are removed, so a concurrent run's database is never touched.
const STALE_FILE_AGE_MS = 24 * 60 * 60 * 1000;

export function removeStaleDbFiles(dir: string, pattern: RegExp, keepPath: string): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - STALE_FILE_AGE_MS;
  for (const entry of entries) {
    if (!pattern.test(entry)) continue;
    const file = resolve(dir, entry);
    if (file === keepPath) continue;
    try {
      if (statSync(file).mtimeMs > cutoff) continue;
      rmSync(file, { force: true });
    } catch {
      // Another run may hold the file open; leave it for the next sweep.
    }
  }
}
