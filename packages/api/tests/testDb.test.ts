import { existsSync, writeFileSync } from "fs";
import { sep } from "path";
import { describe, expect, it } from "vitest";
import { removeDbFiles, testDbDir, testDbPath, testDatabaseUrl, testRunId } from "./testDb";

describe("test database wiring", () => {
  it("keeps the database path identical across the config bundle and the test workers", () => {
    // The vitest config bundle, the globalSetup module and the workers all
    // load this module in separate module graphs. The path may only match if
    // the run id travels through process.env, so the worker has to agree with
    // the DATABASE_URL the suite was started with.
    expect(process.env.FLYBY_TEST_DB_RUN_ID).toBe(testRunId);
    expect(process.env.DATABASE_URL).toBe(testDatabaseUrl);
    expect(testDatabaseUrl).toContain(testDbPath);
  });

  it("keeps every run on its own database file", () => {
    expect(testDbPath).toBe(`${testDbDir}${sep}dev.${testRunId}.db`);
    expect(testRunId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("removes the database file together with its sqlite sidecars", () => {
    const target = `${testDbDir}${sep}remove-probe-${process.pid}.db`;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      writeFileSync(`${target}${suffix}`, "probe");
    }

    removeDbFiles(target);

    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      expect(existsSync(`${target}${suffix}`)).toBe(false);
    }
  });
});
