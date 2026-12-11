import { describe, it, expect } from "vitest";
import {
  DryRunSink,
  migrateDeployData,
  type DeploySourceReader,
  type MigrationSink,
} from "../src/migration/migrateDeployData";
import type {
  DeployReportFlagRow,
  DeploySubscriptionRow,
  DeployUserPreferenceRow,
  DeployUserRow,
  DeployWaitReportRow,
  MappedPreference,
  MappedReportFlag,
  MappedSubscription,
  MappedUser,
  MappedWaitTime,
} from "../src/migration/deployMapping";
import { loadSeedCatalog } from "../src/migration/seedCatalog";

/**
 * Dry-run projection tests (TIR-339, `--dry-run` CLI mode). The DryRunSink
 * must produce the same stage counts, warnings and per-airport parity data a
 * real sink run produces over the same fixtures - while writing nothing - so
 * a launch-day preview against the deploy database is trustworthy.
 */

function report(overrides: Partial<DeployWaitReportRow> = {}): DeployWaitReportRow {
  return {
    id: "rpt_1796479471142_c10ddc3e",
    airport: "JFK",
    checkpoint: "Terminal 4 Security",
    waitMinutes: 20,
    reporter: "traveler-1",
    createdAt: new Date("2026-12-02T00:31:11.142Z"),
    flaggedAt: null,
    flagReason: null,
    moderationStatus: "none",
    ...overrides,
  };
}

function flag(overrides: Partial<DeployReportFlagRow> = {}): DeployReportFlagRow {
  return {
    id: 1,
    reportId: "rpt_1796479471142_c10ddc3e",
    sessionId: "sess-2",
    reason: "inaccurate",
    createdAt: new Date("2026-12-03T00:00:00Z"),
    ...overrides,
  };
}

function sourceFixture(fixture: {
  reports: DeployWaitReportRow[];
  flags: DeployReportFlagRow[];
  subscriptions?: DeploySubscriptionRow[];
  preferences?: DeployUserPreferenceRow[];
  users?: DeployUserRow[];
}): DeploySourceReader {
  const subscriptions = fixture.subscriptions ?? [];
  const preferences = fixture.preferences ?? [];
  const users = fixture.users ?? [];
  return {
    async census() {
      return {
        waitTimeReports: fixture.reports.length,
        reportFlags: fixture.flags.length,
        subscriptions: subscriptions.length,
        userPreferences: preferences.length,
        users: users.length,
      };
    },
    async readWaitReports() {
      return fixture.reports;
    },
    async readReportFlags() {
      return fixture.flags;
    },
    async readSubscriptions() {
      return subscriptions;
    },
    async readUserPreferences() {
      return preferences;
    },
    async readUsers() {
      return users;
    },
  };
}

function seedTargetCatalog() {
  const catalog = loadSeedCatalog();
  const airports = catalog.airports.map((airport) => ({
    id: `apt-${airport.code.toUpperCase()}`,
    code: airport.code.toUpperCase(),
  }));
  const checkpoints = Object.entries(catalog.checkpoints).flatMap(([airportCode, rows]) =>
    rows.map((row, index) => ({
      id: `cp-${airportCode}-${index}`,
      name: row.name,
      code: row.code,
      airportId: `apt-${airportCode}`,
      airportCode,
    })),
  );
  return { airports, checkpoints };
}

function recordingSink() {
  const written = { users: 0, waitTimes: 0, reportFlags: 0, subscriptions: 0, preferences: 0 };
  const catalog = seedTargetCatalog();
  const sink: MigrationSink = {
    async readAirports() {
      return catalog.airports;
    },
    async readCheckpoints() {
      return catalog.checkpoints;
    },
    async ensureUsers(users: MappedUser[]) {
      written.users += users.length;
      return { ids: new Map(users.map((user) => [user.email, user.id])), inserted: users.length };
    },
    async insertWaitTimes(rows: MappedWaitTime[]) {
      written.waitTimes += rows.length;
      return rows.length;
    },
    async insertReportFlags(rows: MappedReportFlag[]) {
      written.reportFlags += rows.length;
      return rows.length;
    },
    async insertSubscriptions(rows: MappedSubscription[]) {
      written.subscriptions += rows.length;
      return rows.length;
    },
    async insertPreferences(rows: MappedPreference[]) {
      written.preferences += rows.length;
      return rows.length;
    },
  };
  return { sink, written };
}

describe("DryRunSink", () => {
  it("resolves the seed catalog without touching a database", async () => {
    const sink = new DryRunSink();
    const airports = await sink.readAirports();
    const checkpoints = await sink.readCheckpoints();
    expect(airports.length).toBe(51);
    expect(checkpoints.length).toBe(208);
    expect(airports.find((airport) => airport.code === "JFK")?.id).toBe("dryrun-apt-JFK");
  });

  it("reports what a first run would write", async () => {
    const sink = new DryRunSink();
    const users = await sink.ensureUsers([
      {
        id: "user-1",
        email: "compat-a@flyby.local",
        displayName: null,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    expect(users.inserted).toBe(1);
    expect(users.ids.get("compat-a@flyby.local")).toBe("user-1");
  });
});

describe("dry-run projection parity", () => {
  it("reports identical counts/warnings/perAirport as a real sink run and writes nothing", async () => {
    const reader = sourceFixture({
      reports: [
        report(),
        report({ id: "rpt_2", checkpoint: "Main" }),
        report({ id: "rpt_3", airport: "CVG", checkpoint: "Main Checkpoint" }),
        // Unresolved checkpoint: counted as skipped, not attributed per-airport.
        report({ id: "rpt_4", checkpoint: "Terminal 9 Security" }),
      ],
      flags: [flag(), flag({ id: 2, reportId: "rpt_2", sessionId: "sess-3" })],
    });

    const { sink: realSink, written } = recordingSink();
    const realReport = await migrateDeployData(reader, realSink);
    expect(written.waitTimes).toBe(3);
    expect(written.reportFlags).toBe(2);

    const dryReport = await migrateDeployData(reader, new DryRunSink());
    const strip = (r: object) => JSON.parse(JSON.stringify({ ...r, idempotentReRun: undefined }));
    expect(strip(dryReport)).toEqual(strip(realReport));

    expect(realReport.waitReports).toEqual({ total: 4, migrated: 3, skipped: 1 });
    expect(realReport.checkpointResolution).toEqual({ exact: 2, normalized: 1, ambiguous: 0, unresolved: 1 });
    expect(realReport.perAirport).toEqual([
      { airportCode: "CVG", waitReports: 1, subscriptions: 0 },
      { airportCode: "JFK", waitReports: 2, subscriptions: 0 },
    ]);
    expect(realReport.idempotentReRun).toBe(false);
  });

  it("projects a converged-target re-run as a fresh-target first run", async () => {
    // On a converged target every insert skips on a duplicate key, so a real
    // re-run reports idempotentReRun with zero writes. The dry run is the
    // projection onto an EMPTY target: it shows what a first run would write.
    const reader = sourceFixture({
      reports: [report(), report({ id: "rpt_2", checkpoint: "Main" })],
      flags: [],
    });
    const dryReport = await migrateDeployData(reader, new DryRunSink());
    expect(dryReport.waitReports.migrated).toBe(2);
    expect(dryReport.reportFlags.migrated).toBe(0);
    expect(dryReport.writes.waitTimes).toBe(2);
    expect(dryReport.perAirport).toEqual([{ airportCode: "JFK", waitReports: 2, subscriptions: 0 }]);
  });
});
