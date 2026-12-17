import path from "path";
import { fileURLToPath } from "url";

const e2eDir = path.dirname(fileURLToPath(import.meta.url));

// Each Playwright run gets its own SQLite file. Sharing one file across two
// concurrent runs makes one run's --reset seed wipe the other run's data
// mid-flight, which surfaces as a flaky "Waiting for first report" failure
// in airport-detail.spec.ts.
//
// The run id is derived from the main-process PID only, so the config module
// and the globalSetup module - which load in the same process but in separate
// module graphs - always agree on the path.
export const e2eDbPath = path.resolve(e2eDir, `../api/prisma/e2e.${process.pid}.db`);
