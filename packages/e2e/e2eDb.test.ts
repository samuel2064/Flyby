import {
  closeSync,
  existsSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareDbFiles, removeStaleDbFiles } from "./e2eDb";

const SERVER_STATE = "the-api-server-already-opened-this-file";

describe("e2e database preparation", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "flyby-e2e-db-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the database file that the api server already opened", () => {
    // Playwright starts the web server before globalSetup runs, and the
    // server's health check opens the database file. If the file is deleted
    // afterwards, the server keeps the deleted one while the schema is
    // pushed into a new file at the same path, and every query then fails
    // with "the table main.airports does not exist".
    const dbPath = join(dir, "e2e.server-open.db");
    writeFileSync(dbPath, SERVER_STATE);

    const handle = openSync(dbPath, "r");
    try {
      prepareDbFiles(dbPath);

      expect(existsSync(dbPath)).toBe(true);
      expect(readFileSync(dbPath, "utf8")).toBe(SERVER_STATE);

      // The open handle and the path have to refer to the same file. A
      // deleted-and-recreated file keeps the old content readable through
      // the handle while the path points at the new file, and on Linux the
      // two even have different inodes.
      const handleStat = fstatSync(handle);
      const pathStat = statSync(dbPath);
      if (handleStat.ino !== 0 && pathStat.ino !== 0) {
        expect(pathStat.ino).toBe(handleStat.ino);
      }
    } finally {
      closeSync(handle);
    }
  });

  it("creates the directory when it does not exist yet", () => {
    const dbPath = join(dir, "nested", "prisma", "e2e.fresh.db");

    prepareDbFiles(dbPath);

    expect(existsSync(join(dir, "nested", "prisma"))).toBe(true);
  });

  it("removes files of dead runs but keeps the one of this run", () => {
    const dbPath = join(dir, "e2e.current.db");
    const deadDbPath = join(dir, "e2e.dead.db");
    writeFileSync(dbPath, "current");
    writeFileSync(deadDbPath, "dead");

    // The age check keeps a concurrent run's database out of the sweep, so
    // the file of this run is only ever removed by an explicit call.
    removeStaleDbFiles(dir, /^e2e\..*\.db$/, dbPath);

    expect(existsSync(dbPath)).toBe(true);
    expect(existsSync(deadDbPath)).toBe(true);
  });
});
