import { describe, it, expect } from "vitest";
import {
  migrateDeployData,
  type DeploySourceReader,
  type MigrationSink,
} from "../src/migration/migrateDeployData";
import {
  compatUserSpec,
  type DeployReportFlagRow,
  type DeploySubscriptionRow,
  type DeployUserPreferenceRow,
  type DeployUserRow,
  type DeployWaitReportRow,
  type MappedPreference,
  type MappedReportFlag,
  type MappedSubscription,
  type MappedUser,
  type MappedWaitTime,
} from "../src/migration/deployMapping";
import { loadSeedCatalog } from "../src/migration/seedCatalog";

/**
 * Orchestration tests for the deploy -> monorepo migration (TIR-339).
 * The fixtures mirror the VERIFIED prod deploy schema (flat WaitTimeReport
 * rows, ReportFlag rows, subscriptions, preferences, users) and the target's
 * unique keys, so idempotency and skip-and-count behavior are exercised end
 * to end without a live database.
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

function subscription(overrides: Partial<DeploySubscriptionRow> = {}): DeploySubscriptionRow {
  return {
    id: "sub-001",
    endpoint: "https://fcm.googleapis.com/fcm/send/seed-sub-001",
    p256dh: "BK_seed",
    auth: "auth_seed",
    airportId: "apt-jfk",
    airportCode: "JFK",
    userId: "user-owner-001",
    createdAt: new Date("2026-12-01T00:00:00Z"),
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

function preference(overrides: Partial<DeployUserPreferenceRow> = {}): DeployUserPreferenceRow {
  return {
    userId: "user-owner-001",
    enabled: false,
    dndStart: "22:00",
    dndEnd: "07:00",
    thresholdMinutes: 45,
    frequency: "realtime",
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

function prodUser(overrides: Partial<DeployUserRow> = {}): DeployUserRow {
  return {
    id: 1,
    email: "traveler@example.com",
    name: "Traveler",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    ...overrides,
  };
}

interface SourceFixture {
  reports: DeployWaitReportRow[];
  flags: DeployReportFlagRow[];
  subscriptions: DeploySubscriptionRow[];
  preferences: DeployUserPreferenceRow[];
  users: DeployUserRow[];
  pageSize?: number;
}

function sourceFixture(fixture: SourceFixture): DeploySourceReader {
  const pageSize = fixture.pageSize ?? 500;
  return {
    async census() {
      return {
        waitTimeReports: fixture.reports.length,
        reportFlags: fixture.flags.length,
        subscriptions: fixture.subscriptions.length,
        userPreferences: fixture.preferences.length,
        users: fixture.users.length,
      };
    },
    async readWaitReports(afterId, limit) {
      const ordered = [...fixture.reports].sort((a, b) => a.id.localeCompare(b.id));
      if (afterId === null) return ordered.slice(0, Math.min(limit, pageSize));
      const index = ordered.findIndex((row) => row.id > afterId);
      const start = index === -1 ? ordered.length : index;
      return ordered.slice(start, start + Math.min(limit, pageSize));
    },
    async readReportFlags() {
      return fixture.flags;
    },
    async readSubscriptions() {
      return fixture.subscriptions;
    },
    async readUserPreferences() {
      return fixture.preferences;
    },
    async readUsers() {
      return fixture.users;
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

function sinkFixture() {
  const usersById = new Map<string, string>();
  const usersByEmail = new Map<string, string>();
  const waitTimes = new Map<string, MappedWaitTime>();
  const flags = new Map<string, MappedReportFlag>();
  const subscriptions = new Map<string, MappedSubscription>();
  const preferences = new Map<string, MappedPreference>();
  const writes = { users: 0, waitTimes: 0, reportFlags: 0, subscriptions: 0, preferences: 0 };
  const catalog = seedTargetCatalog();

  const sink: MigrationSink = {
    async readAirports() {
      return catalog.airports;
    },
    async readCheckpoints() {
      return catalog.checkpoints;
    },
    async ensureUsers(users: MappedUser[]) {
      const ids = new Map<string, string>();
      let inserted = 0;
      for (const user of users) {
        const byId = usersById.get(user.id);
        const byEmail = usersByEmail.get(user.email);
        if (byId) {
          ids.set(user.email, byId);
          continue;
        }
        if (byEmail) {
          ids.set(user.email, byEmail);
          continue;
        }
        usersById.set(user.id, user.id);
        usersByEmail.set(user.email, user.id);
        ids.set(user.email, user.id);
        inserted += 1;
      }
      writes.users += inserted;
      return { ids, inserted };
    },
    async insertWaitTimes(rows: MappedWaitTime[]) {
      let inserted = 0;
      for (const row of rows) {
        if (waitTimes.has(row.id)) continue;
        waitTimes.set(row.id, row);
        inserted += 1;
      }
      writes.waitTimes += inserted;
      return inserted;
    },
    async insertReportFlags(rows: MappedReportFlag[]) {
      let inserted = 0;
      for (const row of rows) {
        const key = `${row.reportId}|${row.sessionId}`;
        if (flags.has(key)) continue;
        flags.set(key, row);
        inserted += 1;
      }
      writes.reportFlags += inserted;
      return inserted;
    },
    async insertSubscriptions(rows: MappedSubscription[]) {
      let inserted = 0;
      for (const row of rows) {
        if (subscriptions.has(row.id)) continue;
        subscriptions.set(row.id, row);
        inserted += 1;
      }
      writes.subscriptions += inserted;
      return inserted;
    },
    async insertPreferences(rows: MappedPreference[]) {
      let inserted = 0;
      for (const row of rows) {
        if (preferences.has(row.userId)) continue;
        preferences.set(row.userId, row);
        inserted += 1;
      }
      writes.preferences += inserted;
      return inserted;
    },
  };

  return { sink, writes, waitTimes, flags, subscriptions, preferences, usersByEmail };
}

describe("migrateDeployData orchestration", () => {
  it("migrates wait reports, preserving prod ids and resolving checkpoints by name", async () => {
    const reader = sourceFixture({ reports: [report()], flags: [], subscriptions: [], preferences: [], users: [] });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(result.waitReports).toEqual({ total: 1, migrated: 1, skipped: 0 });
    expect(result.checkpointResolution).toEqual({ exact: 1, normalized: 0, ambiguous: 0, unresolved: 0 });
    expect(result.perAirport).toEqual([{ airportCode: "JFK", waitReports: 1, subscriptions: 0 }]);
    expect(result.warnings).toEqual([]);

    const stored = fx.waitTimes.get("rpt_1796479471142_c10ddc3e")!;
    expect(stored.id).toBe("rpt_1796479471142_c10ddc3e");
    expect(stored.minutes).toBe(20);
    expect(stored.source).toBe("crowd");
    expect(stored.reportType).toBe("standard");
    expect(stored.reportedAt).toEqual(new Date("2026-12-02T00:31:11.142Z"));
    expect(stored.updatedAt).toEqual(stored.reportedAt);
    expect(stored.flagCount).toBe(0);
    expect(stored.userId).toBe(fx.usersByEmail.get(compatUserSpec("traveler-1").email));
  });

  it("resolves prod's Main Checkpoint against the seed's Main", async () => {
    const reader = sourceFixture({
      reports: [report({ airport: "CVG", checkpoint: "Main Checkpoint" })],
      flags: [],
      subscriptions: [],
      preferences: [],
      users: [],
    });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(result.checkpointResolution).toEqual({ exact: 0, normalized: 1, ambiguous: 0, unresolved: 0 });
    expect(result.waitReports.migrated).toBe(1);
  });

  it("skips and counts reports whose airport or checkpoint does not resolve", async () => {
    const reader = sourceFixture({
      reports: [
        report(),
        report({ id: "rpt_2", airport: "ZZZ", checkpoint: "Main" }),
        report({ id: "rpt_3", checkpoint: "Terminal 9 Security" }),
      ],
      flags: [],
      subscriptions: [],
      preferences: [],
      users: [],
    });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(result.waitReports).toEqual({ total: 3, migrated: 1, skipped: 2 });
    expect(result.notMigrated.map((entry) => entry.id)).toEqual(["rpt_2", "rpt_3"]);
    expect(result.notMigrated[0].reason).toContain("ZZZ");
    expect(result.notMigrated[1].reason).toContain("unresolved");
  });

  it("materializes one flag row for a session-less prod flag", async () => {
    const reader = sourceFixture({
      reports: [
        report({
          moderationStatus: "flagged",
          flaggedAt: new Date("2026-12-04T00:00:00Z"),
          flagReason: "wrong queue",
        }),
      ],
      flags: [],
      subscriptions: [],
      preferences: [],
      users: [],
    });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(result.reportFlags).toEqual({ total: 1, migrated: 1, skipped: 0 });
    const stored = fx.waitTimes.get("rpt_1796479471142_c10ddc3e")!;
    expect(stored.flagCount).toBe(1);
    const flagRow = [...fx.flags.values()][0];
    expect(flagRow.reason).toBe("other");
    expect(flagRow.note).toBe("wrong queue");
    expect(flagRow.sessionId).toBe("prod-noflag-rpt_1796479471142_c10ddc3e");
    expect(flagRow.createdAt).toEqual(new Date("2026-12-04T00:00:00Z"));
  });

  it("raises a hidden report to the hide threshold so it stays hidden", async () => {
    const reader = sourceFixture({
      reports: [report({ moderationStatus: "hidden" })],
      flags: [flag()],
      subscriptions: [],
      preferences: [],
      users: [],
    });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(fx.waitTimes.get("rpt_1796479471142_c10ddc3e")!.flagCount).toBe(3);
    expect(result.warnings.some((w) => w.message.includes("moderationStatus \"hidden\""))).toBe(true);
  });

  it("migrates subscriptions, preferences and prod users", async () => {
    const reader = sourceFixture({
      reports: [],
      flags: [],
      subscriptions: [subscription()],
      preferences: [preference()],
      users: [prodUser()],
    });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink);

    expect(result.subscriptions).toEqual({ total: 1, migrated: 1, skipped: 0 });
    expect(result.userPreferences).toEqual({ total: 1, migrated: 1, skipped: 0 });
    expect(result.users).toEqual({ total: 1, migrated: 1, skipped: 0 });
    expect(result.compatUsers).toEqual({ labels: 1 });

    const stored = fx.subscriptions.get("sub-001")!;
    expect(stored.id).toBe("sub-001");
    expect(JSON.parse(stored.keys)).toEqual({ p256dh: "BK_seed", auth: "auth_seed" });
    expect(stored.airportId).toBe("apt-JFK");
    expect(stored.userId).toBe(fx.usersByEmail.get(compatUserSpec("user-owner-001").email));

    const storedPrefs = fx.preferences.get("user-owner-001")!;
    expect(storedPrefs.userId).toBe("user-owner-001");
    expect(storedPrefs.dndEnabled).toBe(false);
    expect(storedPrefs.thresholdMinutes).toBe(45);
  });

  it("is idempotent: a second run writes nothing new and reports the same counts", async () => {
    const reader = sourceFixture({
      reports: [report(), report({ id: "rpt_2", checkpoint: "Main" })],
      flags: [flag()],
      subscriptions: [subscription()],
      preferences: [preference()],
      users: [prodUser()],
    });
    const fx = sinkFixture();

    const first = await migrateDeployData(reader, fx.sink);
    const second = await migrateDeployData(reader, fx.sink);

    expect(second.waitReports).toEqual(first.waitReports);
    expect(second.subscriptions).toEqual(first.subscriptions);
    expect(second.userPreferences).toEqual(first.userPreferences);
    expect(second.writes).toEqual({ users: 0, waitTimes: 0, reportFlags: 0, subscriptions: 0, preferences: 0 });
    expect(second.idempotentReRun).toBe(true);
    expect(fx.waitTimes.size).toBe(2);
  });

  it("pages through wait reports without dropping rows", async () => {
    const reports = Array.from({ length: 7 }, (_, index) =>
      report({ id: `rpt_${String(index).padStart(2, "0")}`, reporter: `traveler-${index % 3}` }),
    );
    const reader = sourceFixture({ reports, flags: [], subscriptions: [], preferences: [], users: [], pageSize: 3 });
    const fx = sinkFixture();
    const result = await migrateDeployData(reader, fx.sink, { waitReportPageSize: 3 });

    expect(result.waitReports).toEqual({ total: 7, migrated: 7, skipped: 0 });
    expect(fx.waitTimes.size).toBe(7);
    expect(result.compatUsers).toEqual({ labels: 3 });
  });
});
