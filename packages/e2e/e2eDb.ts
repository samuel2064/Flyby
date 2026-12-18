import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const e2eDir = path.dirname(fileURLToPath(import.meta.url));

// Each Playwright run gets its own SQLite file. Sharing one file across two
// concurrent runs makes one run's --reset seed wipe the other run's data
// mid-flight, which surfaces as a flaky "Waiting for first report" failure
// in airport-detail.spec.ts.
//
// The run id has to be identical in the Playwright config module and the
// globalSetup module. Those load in the same runner process but in separate
// module graphs, so process.env is the one value they share: whichever
// module graph loads first fixes it for the other. The PID alone is not
// unique (two containers on a shared workspace volume can reuse one), so a
// random component is mixed in.
const runId = process.env.FLYBY_E2E_DB_RUN_ID ?? randomUUID();
process.env.FLYBY_E2E_DB_RUN_ID = runId;

export const e2eDbPath = path.resolve(e2eDir, `../api/prisma/e2e.${runId}.db`);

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
    const file = path.resolve(dir, entry);
    if (file === keepPath) continue;
    try {
      if (statSync(file).mtimeMs > cutoff) continue;
      rmSync(file, { force: true });
    } catch {
      // Another run may hold the file open; leave it for the next sweep.
    }
  }
}

// The directory has to exist before the schema can be pushed into the
// database, and files of dead runs are swept away. The database file of this
// run is deliberately left alone: Playwright starts the web server before
// this hook runs, and the server's health check has already opened the file.
// Deleting it here would make the server keep the old, empty file while the
// schema went into a new one at the same path.
export function prepareDbFiles(dbPath: string): void {
  const dir = path.dirname(dbPath);
  mkdirSync(dir, { recursive: true });
  removeStaleDbFiles(dir, /^e2e\..*\.db$/, dbPath);
}
