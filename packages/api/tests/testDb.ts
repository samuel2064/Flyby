import { resolve } from "path";
import { fileURLToPath } from "url";

const apiDir = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// The per-process database path is derived from the vitest main-process PID
// only. It has to be stable across the two independent module graphs that
// load it (the vitest config bundle and the globalSetup module), so it must
// not include a timestamp or a per-import random value.
export const testDbDir = resolve(apiDir, "prisma/prisma");
export const testDbPath = resolve(testDbDir, `dev.${process.pid}.db`);
export const testDatabaseUrl = `file:${testDbPath}?connection_limit=1&pool_timeout=60`;
