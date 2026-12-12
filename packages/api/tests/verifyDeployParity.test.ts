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
import {
  TARGET_AIRPORTS_SQL,
  TARGET_CHECKPOINTS_SQL,
  TARGET_PREFERENCES_SQL,
  TARGET_REPORT_FLAGS_SQL,
  TARGET_SUBSCRIPTIONS_SQL,
  TARGET_USERS_SQL,
  TARGET_WAIT_TIMES_SQL,
  verifyDeployParity,
  type ParityTargetReader,
  type ParityTargetState,
} from "../src/migration/verifyDeployParity";

/**
 * Row-level parity gate tests (TIR-339 S2).
 *
 * The fixture builds the target state with the REAL migration logic, so the
 * gate is checked against the rows the copy actually produces - and then
 * against the mutations a count-only check cannot see (a changed value, a
 * missing row, a leftover row).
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
}

function sourceFixture(fixture: SourceFixture): DeploySourceReader {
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
      if (afterId === null) return ordered.slice(0, limit);
      const index = ordered.findIndex((row) => row.id > afterId);
      const start = index === -1 ? ordered.length : index;
      return ordered.slice(start, start + limit);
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

interface MemoryState {
  users: Map<string, MappedUser>;
  waitTimes: Map<string, MappedWaitTime>;
  flags: Map<string, MappedReportFlag>;
  subscriptions: Map<string, MappedSubscription>;
  preferences: Map<string, MappedPreference>;
}

/** Run the real migration into memory so the fixture holds the real rows. */
async function migratedState(reader: DeploySourceReader): Promise<MemoryState> {
  const state: MemoryState = {
    users: new Map(),
    waitTimes: new Map(),
    flags: new Map(),
    subscriptions: new Map(),
    preferences: new Map(),
  };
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
        if (state.users.has(user.id)) {
          ids.set(user.email, user.id);
          continue;
        }
        if ([...state.users.values()].some((row) => row.email === user.email)) {
          const existing = [...state.users.values()].find((row) => row.email === user.email)!;
          ids.set(user.email, existing.id);
          continue;
        }
        state.users.set(user.id, user);
        ids.set(user.email, user.id);
        inserted += 1;
      }
      return { ids, inserted };
    },
    async insertWaitTimes(rows: MappedWaitTime[]) {
      for (const row of rows) if (!state.waitTimes.has(row.id)) state.waitTimes.set(row.id, row);
      return rows.length;
    },
    async insertReportFlags(rows: MappedReportFlag[]) {
      for (const row of rows) if (!state.flags.has(row.id)) state.flags.set(row.id, row);
      return rows.length;
    },
    async insertSubscriptions(rows: MappedSubscription[]) {
      for (const row of rows) if (!state.subscriptions.has(row.id)) state.subscriptions.set(row.id, row);
      return rows.length;
    },
    async insertPreferences(rows: MappedPreference[]) {
      for (const row of rows) if (!state.preferences.has(row.id)) state.preferences.set(row.id, row);
      return rows.length;
    },
  };
  await migrateDeployData(reader, sink);
  return state;
}

function targetState(state: MemoryState): ParityTargetState {
  const catalog = seedTargetCatalog();
  return {
    airports: catalog.airports,
    checkpoints: catalog.checkpoints,
    users: [...state.users.values()].map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.displayName,
      isPremium: false,
    })),
    waitTimes: [...state.waitTimes.values()].map((row) => ({
      id: row.id,
      checkpointId: row.checkpointId,
      minutes: row.minutes,
      source: row.source,
      reportType: row.reportType,
      reportedAt: row.reportedAt,
      userId: row.userId,
      flagCount: row.flagCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
    reportFlags: [...state.flags.values()].map((row) => ({
      id: row.id,
      reportId: row.reportId,
      reason: row.reason,
      note: row.note,
      sessionId: row.sessionId,
      createdAt: row.createdAt,
    })),
    subscriptions: [...state.subscriptions.values()].map((row) => ({
      id: row.id,
      endpoint: row.endpoint,
      keys: row.keys,
      airportId: row.airportId,
      userId: row.userId,
      createdAt: row.createdAt,
    })),
    preferences: [...state.preferences.values()].map((row) => ({
      id: row.id,
      userId: row.userId,
      dndEnabled: row.dndEnabled,
      dndStartHour: row.dndStartHour,
      dndEndHour: row.dndEndHour,
      thresholdMinutes: row.thresholdMinutes,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
  };
}

function targetReader(state: ParityTargetState): ParityTargetReader {
  return {
    async load() {
      return state;
    },
  };
}

const FULL_FIXTURE: SourceFixture = {
  reports: [report()],
  flags: [flag()],
  subscriptions: [subscription()],
  preferences: [preference()],
  users: [prodUser()],
};

describe("row-level parity gate", () => {
  it("reports parity when the target holds the rows the copy produces", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(true);
    expect(result.differences).toEqual([]);
    expect(result.expected.wait_times).toBe(1);
    expect(result.expected.report_flags).toBe(1);
    expect(result.expected.notification_subscriptions).toBe(1);
    expect(result.expected.notification_preferences).toBe(1);
    expect(result.digest.expected).toEqual(result.digest.actual);
    expect(result.perAirport).toEqual([{ airportCode: "JFK", prod: 1, staging: 1 }]);
  });

  it("detects a changed value even when the counts still match", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.waitTimes[0].minutes = 999;

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    const difference = result.differences.find((entry) => entry.field === "minutes");
    expect(difference).toMatchObject({ table: "wait_times", kind: "mismatch", expected: "20", actual: "999" });
    expect(result.digest.expected.wait_times).not.toBe(result.digest.actual.wait_times);
  });

  it("detects a changed subscription key", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.subscriptions[0].keys = JSON.stringify({ p256dh: "BK_other", auth: "auth_other" });

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    expect(result.differences.some((entry) => entry.table === "notification_subscriptions" && entry.field === "keys")).toBe(
      true,
    );
  });

  it("detects a changed preference value", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.preferences[0].thresholdMinutes = 30;

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    const difference = result.differences.find(
      (entry) => entry.table === "notification_preferences" && entry.field === "thresholdMinutes",
    );
    expect(difference).toMatchObject({ kind: "mismatch", expected: "45", actual: "30" });
  });

  it("reports a prod row that is missing in the target", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.preferences = [];

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    const difference = result.differences.find((entry) => entry.table === "notification_preferences");
    expect(difference).toMatchObject({ kind: "missing" });
  });

  it("reports a leftover row the target holds and prod does not have", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.waitTimes.push({
      id: "synthetic-1",
      checkpointId: state.checkpoints[0].id,
      minutes: 5,
      source: "crowd",
      reportType: "standard",
      reportedAt: new Date("2026-12-01T00:00:00Z"),
      userId: null,
      flagCount: 0,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    });

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    expect(result.differences.some((entry) => entry.kind === "unexpected" && entry.id === "synthetic-1")).toBe(true);
    expect(result.differences.some((entry) => entry.field === "perAirportCount")).toBe(true);
  });

  it("reports a changed prod user display name", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    const user = state.users.find((row) => row.email === "traveler@example.com")!;
    user.displayName = "Someone Else";

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    const difference = result.differences.find((entry) => entry.table === "users" && entry.field === "displayName");
    expect(difference).toMatchObject({ kind: "mismatch", expected: "Traveler", actual: "Someone Else" });
  });

  it("reports a missing compat identity", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    const compatEmail = compatUserSpec("traveler-1").email;
    state.users = state.users.filter((row) => row.email !== compatEmail);

    const result = await verifyDeployParity(reader, targetReader(state));

    expect(result.parity).toBe(false);
    expect(
      result.differences.some((entry) => entry.table === "users" && entry.kind === "missing" && entry.expected === compatEmail),
    ).toBe(true);
  });

  it("keeps the digests equal when the target holds an account prod does not have", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    state.users.push({
      id: "tester-1",
      email: "tester@example.com",
      displayName: "Tester",
      isPremium: false,
    });

    const result = await verifyDeployParity(reader, targetReader(state));

    // An account that exists only in the target is reported, not compared.
    expect(result.parity).toBe(true);
    expect(result.differences).toEqual([]);
    expect(result.digest.expected).toEqual(result.digest.actual);
    expect(result.notes.some((note) => note.includes("not prod rows"))).toBe(true);
  });

  it("keeps the digests equal when a prod account lives under a different id in the target", async () => {
    const reader = sourceFixture(FULL_FIXTURE);
    const state = targetState(await migratedState(reader));
    const prod = state.users.find((row) => row.email === "traveler@example.com")!;
    prod.id = "existing-user-id";

    const result = await verifyDeployParity(reader, targetReader(state));

    // The copy keeps the existing row, so the expected row carries its id.
    expect(result.parity).toBe(true);
    expect(result.differences).toEqual([]);
    expect(result.digest.expected).toEqual(result.digest.actual);
    expect(result.notes.some((note) => note.includes("the copy keeps the existing row"))).toBe(true);
  });

  it("keeps the target SQL on the real monorepo tables", () => {
    const all = [
      TARGET_AIRPORTS_SQL,
      TARGET_CHECKPOINTS_SQL,
      TARGET_USERS_SQL,
      TARGET_WAIT_TIMES_SQL,
      TARGET_REPORT_FLAGS_SQL,
      TARGET_SUBSCRIPTIONS_SQL,
      TARGET_PREFERENCES_SQL,
    ];
    for (const sql of all) {
      expect(sql).toMatch(/FROM\s+(airports|checkpoints|users|wait_times|report_flags|notification_subscriptions|notification_preferences)/);
    }
    expect(TARGET_WAIT_TIMES_SQL).toContain('"checkpoint_id"');
    expect(TARGET_WAIT_TIMES_SQL).toContain('"report_type"');
    expect(TARGET_WAIT_TIMES_SQL).toContain('"flag_count"');
    expect(TARGET_PREFERENCES_SQL).toContain('"dndStartHour"');
    expect(TARGET_SUBSCRIPTIONS_SQL).toContain('"airportId"');
  });
});
