/**
 * Prod <-> staging ROW-LEVEL parity gate for the deploy -> monorepo copy
 * (TIR-339 S2).
 *
 * `scripts/parity-check.mjs` compares the two deployments over HTTP: airport
 * codes, checkpoint names, wait-time counts per airport and subscription
 * counts. Counts alone are not a parity proof - a leftover row that swallows a
 * prod row (every migration write is INSERT ... ON CONFLICT DO NOTHING) keeps
 * the counts identical while the VALUES are wrong. That is exactly what the
 * TIR-803 rehearsal found in `notification_preferences`.
 *
 * This module closes that gap. It re-runs the real migration logic against the
 * real target catalog, but the sink COMPARE instead of WRITE: every row the
 * migration would write is looked up in the target and compared field by
 * field, every prod row that is missing in the target is reported, every
 * target row prod does not have is reported, and the per-airport counts and
 * the per-table row digests are compared too.
 *
 * Both sides are read-only: the deploy source reader only SELECTs from prod
 * and the target reader only SELECTs from staging. Nothing is written and
 * nothing is deleted.
 */

import { createHash } from "node:crypto";
import { Pool } from "pg";
import {
  mapDeployUser,
  type MappedPreference,
  type MappedReportFlag,
  type MappedSubscription,
  type MappedUser,
  type MappedWaitTime,
} from "./deployMapping";
import {
  migrateDeployData,
  type DeploySourceReader,
  type MigrationSink,
  type TargetAirport,
  type TargetCheckpoint,
} from "./migrateDeployData";
import type { DeployCensus } from "./pgDeploySource";

export type ParityTable =
  | "wait_times"
  | "report_flags"
  | "notification_subscriptions"
  | "notification_preferences"
  | "users";

export type ParityDifferenceKind = "missing" | "unexpected" | "mismatch";

export interface ParityDifference {
  table: ParityTable;
  id: string;
  kind: ParityDifferenceKind;
  field?: string;
  expected?: string | null;
  actual?: string | null;
}

export interface TargetUserRow {
  id: string;
  email: string;
  displayName: string | null;
  isPremium: boolean;
}

export interface TargetWaitTimeRow {
  id: string;
  checkpointId: string;
  minutes: number;
  source: string;
  reportType: string;
  reportedAt: Date | null;
  userId: string | null;
  flagCount: number;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface TargetReportFlagRow {
  id: string;
  reportId: string;
  reason: string;
  note: string | null;
  sessionId: string;
  createdAt: Date | null;
}

export interface TargetSubscriptionRow {
  id: string;
  endpoint: string;
  keys: string;
  airportId: string;
  userId: string | null;
  createdAt: Date | null;
}

export interface TargetPreferenceRow {
  id: string;
  userId: string;
  dndEnabled: boolean;
  dndStartHour: number;
  dndEndHour: number;
  thresholdMinutes: number;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface ParityTargetState {
  airports: TargetAirport[];
  checkpoints: TargetCheckpoint[];
  users: TargetUserRow[];
  waitTimes: TargetWaitTimeRow[];
  reportFlags: TargetReportFlagRow[];
  subscriptions: TargetSubscriptionRow[];
  preferences: TargetPreferenceRow[];
}

export interface ParityTargetReader {
  load(): Promise<ParityTargetState>;
}

export interface ParityReport {
  parity: boolean;
  checkedAt: string;
  source: DeployCensus;
  expected: Record<ParityTable, number>;
  target: Record<ParityTable, number> & { airports: number; checkpoints: number };
  differences: ParityDifference[];
  perAirport: Array<{ airportCode: string; prod: number; staging: number }>;
  digest: { expected: Record<ParityTable, string>; actual: Record<ParityTable, string> };
  notes: string[];
  migration: {
    waitReports: { total: number; migrated: number; skipped: number };
    reportFlags: { total: number; migrated: number; skipped: number };
    subscriptions: { total: number; migrated: number; skipped: number };
    userPreferences: { total: number; migrated: number; skipped: number };
    users: { total: number; migrated: number; skipped: number };
    checkpointResolution: { exact: number; normalized: number; ambiguous: number; unresolved: number };
    warnings: Array<{ message: string; count: number }>;
    notMigrated: Array<{ table: string; id: string; reason: string }>;
  };
}

export const TARGET_WAIT_TIMES_SQL = `SELECT id, "checkpoint_id" AS "checkpointId", minutes, source, "report_type" AS "reportType", "reported_at" AS "reportedAt", "user_id" AS "userId", "flag_count" AS "flagCount", "created_at" AS "createdAt", "updated_at" AS "updatedAt" FROM wait_times ORDER BY id`;
export const TARGET_REPORT_FLAGS_SQL = `SELECT id, "report_id" AS "reportId", reason, note, "session_id" AS "sessionId", "created_at" AS "createdAt" FROM report_flags ORDER BY id`;
export const TARGET_SUBSCRIPTIONS_SQL = `SELECT id, endpoint, keys, "airportId", "userId", "createdAt" FROM notification_subscriptions ORDER BY id`;
export const TARGET_PREFERENCES_SQL = `SELECT id, "userId", "dndEnabled", "dndStartHour", "dndEndHour", "thresholdMinutes", "createdAt", "updatedAt" FROM notification_preferences ORDER BY id`;
export const TARGET_USERS_SQL = `SELECT id, email, "displayName", "isPremium" FROM users ORDER BY id`;
export const TARGET_AIRPORTS_SQL = `SELECT id, code FROM airports ORDER BY code`;
export const TARGET_CHECKPOINTS_SQL = `SELECT c.id, c.name, c.code, c."airportId", a.code AS "airportCode" FROM checkpoints c JOIN airports a ON a.id = c."airportId" ORDER BY a.code, c.code`;

function stamp(value: Date | null): string {
  if (value === null) return "";
  return value.toISOString();
}

function sameTime(expected: Date | null, actual: Date | null): boolean {
  const want = expected ?? null;
  const got = actual ?? null;
  if (want === null || got === null) return want === got;
  return want.getTime() === got.getTime();
}

function sameText(expected: string | null, actual: string | null): boolean {
  return (expected ?? null) === (actual ?? null);
}

function canonicalJson(value: string): string {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>).sort(([left], [right]) =>
        left.localeCompare(right),
      );
      return JSON.stringify(Object.fromEntries(entries));
    }
    return JSON.stringify(parsed);
  } catch {
    return value;
  }
}

function sameJson(expected: string, actual: string): boolean {
  return canonicalJson(expected) === canonicalJson(actual);
}

/** Order-insensitive digest of a set of rows. */
function digestOf(lines: string[]): string {
  return createHash("sha256").update([...lines].sort().join("\n")).digest("hex");
}

/**
 * A MigrationSink that never writes: it compares every row the migration
 * would write with the row that is actually in the target and records the
 * differences.
 */
export class VerifyingSink implements MigrationSink {
  readonly differences: ParityDifference[] = [];
  readonly notes: string[] = [];

  private readonly expectedWaitTimes = new Map<string, MappedWaitTime>();
  private readonly expectedFlags = new Map<string, MappedReportFlag>();
  private readonly expectedSubscriptions = new Map<string, MappedSubscription>();
  private readonly expectedPreferences = new Map<string, MappedPreference>();
  private readonly expectedUsers = new Map<string, MappedUser>();

  constructor(private readonly state: ParityTargetState) {}

  async readAirports(): Promise<TargetAirport[]> {
    return this.state.airports;
  }

  async readCheckpoints(): Promise<TargetCheckpoint[]> {
    return this.state.checkpoints;
  }

  async ensureUsers(users: MappedUser[]): Promise<{ ids: Map<string, string>; inserted: number }> {
    const byId = new Map(this.state.users.map((row) => [row.id, row]));
    const byEmail = new Map(this.state.users.map((row) => [row.email, row]));
    const ids = new Map<string, string>();
    for (const user of users) {
      const existing = byId.get(user.id) ?? byEmail.get(user.email);
      if (!existing) {
        this.differences.push({
          table: "users",
          id: user.id,
          kind: "missing",
          field: "email",
          expected: user.email,
          actual: null,
        });
        ids.set(user.email, user.id);
        continue;
      }
      ids.set(user.email, existing.id);
      if (existing.id !== user.id) {
        this.notes.push(
          `user ${user.email} exists in the target with id ${existing.id}; the copy keeps the existing row`,
        );
      }
      // The copy keeps the existing row, so the expected row carries the id
      // the target really holds - otherwise the digest would differ from the
      // target while the copy is in fact identical.
      this.expectedUsers.set(user.email, { ...user, id: existing.id });
    }
    return { ids, inserted: 0 };
  }

  async insertWaitTimes(rows: MappedWaitTime[]): Promise<number> {
    const actual = new Map(this.state.waitTimes.map((row) => [row.id, row]));
    for (const row of rows) {
      this.expectedWaitTimes.set(row.id, row);
      const found = actual.get(row.id);
      if (!found) {
        this.differences.push({ table: "wait_times", id: row.id, kind: "missing" });
        continue;
      }
      this.compareWaitTime(row, found);
    }
    return 0;
  }

  async insertReportFlags(rows: MappedReportFlag[]): Promise<number> {
    const actual = new Map(this.state.reportFlags.map((row) => [row.id, row]));
    for (const row of rows) {
      this.expectedFlags.set(row.id, row);
      const found = actual.get(row.id);
      if (!found) {
        const swallowed = this.state.reportFlags.find(
          (candidate) => candidate.reportId === row.reportId && candidate.sessionId === row.sessionId,
        );
        this.differences.push({
          table: "report_flags",
          id: row.id,
          kind: "missing",
          field: swallowed ? "swallowed-by" : undefined,
          expected: row.reportId,
          actual: swallowed ? swallowed.id : null,
        });
        continue;
      }
      this.compareReportFlag(row, found);
    }
    return 0;
  }

  async insertSubscriptions(rows: MappedSubscription[]): Promise<number> {
    const actual = new Map(this.state.subscriptions.map((row) => [row.id, row]));
    for (const row of rows) {
      this.expectedSubscriptions.set(row.id, row);
      const found = actual.get(row.id);
      if (!found) {
        const swallowed = this.state.subscriptions.find(
          (candidate) => candidate.endpoint === row.endpoint && candidate.airportId === row.airportId,
        );
        this.differences.push({
          table: "notification_subscriptions",
          id: row.id,
          kind: "missing",
          field: swallowed ? "swallowed-by" : undefined,
          expected: row.endpoint,
          actual: swallowed ? swallowed.id : null,
        });
        continue;
      }
      this.compareSubscription(row, found);
    }
    return 0;
  }

  async insertPreferences(rows: MappedPreference[]): Promise<number> {
    const actual = new Map(this.state.preferences.map((row) => [row.id, row]));
    for (const row of rows) {
      this.expectedPreferences.set(row.id, row);
      const found = actual.get(row.id);
      if (!found) {
        const swallowed = this.state.preferences.find((candidate) => candidate.userId === row.userId);
        this.differences.push({
          table: "notification_preferences",
          id: row.id,
          kind: "missing",
          field: swallowed ? "swallowed-by" : undefined,
          expected: row.userId,
          actual: swallowed ? swallowed.id : null,
        });
        continue;
      }
      this.comparePreference(row, found);
    }
    return 0;
  }

  expectedRows(): {
    waitTimes: MappedWaitTime[];
    reportFlags: MappedReportFlag[];
    subscriptions: MappedSubscription[];
    preferences: MappedPreference[];
    users: MappedUser[];
  } {
    return {
      waitTimes: [...this.expectedWaitTimes.values()],
      reportFlags: [...this.expectedFlags.values()],
      subscriptions: [...this.expectedSubscriptions.values()],
      preferences: [...this.expectedPreferences.values()],
      users: [...this.expectedUsers.values()],
    };
  }

  private compareWaitTime(expected: MappedWaitTime, actual: TargetWaitTimeRow): void {
    const fields: Array<[string, string | number | null, string | number | null]> = [
      ["minutes", expected.minutes, actual.minutes],
      ["source", expected.source, actual.source],
      ["reportType", expected.reportType, actual.reportType],
      ["flagCount", expected.flagCount, actual.flagCount],
      ["checkpointId", expected.checkpointId, actual.checkpointId],
      ["userId", expected.userId, actual.userId],
    ];
    for (const [field, want, got] of fields) {
      if (want !== got) {
        this.differences.push({
          table: "wait_times",
          id: expected.id,
          kind: "mismatch",
          field,
          expected: String(want),
          actual: String(got),
        });
      }
    }
    const times: Array<[string, Date | null, Date | null]> = [
      ["reportedAt", expected.reportedAt, actual.reportedAt],
      ["createdAt", expected.createdAt, actual.createdAt],
      ["updatedAt", expected.updatedAt, actual.updatedAt],
    ];
    for (const [field, want, got] of times) {
      if (!sameTime(want, got)) {
        this.differences.push({
          table: "wait_times",
          id: expected.id,
          kind: "mismatch",
          field,
          expected: stamp(want),
          actual: stamp(got),
        });
      }
    }
  }

  private compareReportFlag(expected: MappedReportFlag, actual: TargetReportFlagRow): void {
    const fields: Array<[string, string | null, string | null]> = [
      ["reportId", expected.reportId, actual.reportId],
      ["reason", expected.reason, actual.reason],
      ["note", expected.note, actual.note],
      ["sessionId", expected.sessionId, actual.sessionId],
    ];
    for (const [field, want, got] of fields) {
      if (!sameText(want, got)) {
        this.differences.push({
          table: "report_flags",
          id: expected.id,
          kind: "mismatch",
          field,
          expected: want ?? null,
          actual: got ?? null,
        });
      }
    }
    if (!sameTime(expected.createdAt, actual.createdAt)) {
      this.differences.push({
        table: "report_flags",
        id: expected.id,
        kind: "mismatch",
        field: "createdAt",
        expected: stamp(expected.createdAt),
        actual: stamp(actual.createdAt),
      });
    }
  }

  private compareSubscription(expected: MappedSubscription, actual: TargetSubscriptionRow): void {
    if (expected.endpoint !== actual.endpoint) {
      this.differences.push({
        table: "notification_subscriptions",
        id: expected.id,
        kind: "mismatch",
        field: "endpoint",
        expected: expected.endpoint,
        actual: actual.endpoint,
      });
    }
    if (!sameJson(expected.keys, actual.keys)) {
      this.differences.push({
        table: "notification_subscriptions",
        id: expected.id,
        kind: "mismatch",
        field: "keys",
        expected: canonicalJson(expected.keys),
        actual: canonicalJson(actual.keys),
      });
    }
    if (expected.airportId !== actual.airportId) {
      this.differences.push({
        table: "notification_subscriptions",
        id: expected.id,
        kind: "mismatch",
        field: "airportId",
        expected: expected.airportId,
        actual: actual.airportId,
      });
    }
    if (!sameText(expected.userId, actual.userId)) {
      this.differences.push({
        table: "notification_subscriptions",
        id: expected.id,
        kind: "mismatch",
        field: "userId",
        expected: expected.userId,
        actual: actual.userId,
      });
    }
    if (!sameTime(expected.createdAt, actual.createdAt)) {
      this.differences.push({
        table: "notification_subscriptions",
        id: expected.id,
        kind: "mismatch",
        field: "createdAt",
        expected: stamp(expected.createdAt),
        actual: stamp(actual.createdAt),
      });
    }
  }

  private comparePreference(expected: MappedPreference, actual: TargetPreferenceRow): void {
    const fields: Array<[string, string | number | boolean, string | number | boolean]> = [
      ["userId", expected.userId, actual.userId],
      ["dndEnabled", expected.dndEnabled, actual.dndEnabled],
      ["dndStartHour", expected.dndStartHour, actual.dndStartHour],
      ["dndEndHour", expected.dndEndHour, actual.dndEndHour],
      ["thresholdMinutes", expected.thresholdMinutes, actual.thresholdMinutes],
    ];
    for (const [field, want, got] of fields) {
      if (want !== got) {
        this.differences.push({
          table: "notification_preferences",
          id: expected.id,
          kind: "mismatch",
          field,
          expected: String(want),
          actual: String(got),
        });
      }
    }
    if (!sameTime(expected.createdAt, actual.createdAt)) {
      this.differences.push({
        table: "notification_preferences",
        id: expected.id,
        kind: "mismatch",
        field: "createdAt",
        expected: stamp(expected.createdAt),
        actual: stamp(actual.createdAt),
      });
    }
    if (!sameTime(expected.updatedAt, actual.updatedAt)) {
      this.differences.push({
        table: "notification_preferences",
        id: expected.id,
        kind: "mismatch",
        field: "updatedAt",
        expected: stamp(expected.updatedAt),
        actual: stamp(actual.updatedAt),
      });
    }
  }
}

/** Read-only reader for the target (staging) database. */
export class PgParityTargetReader implements ParityTargetReader {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 2 });
  }

  async load(): Promise<ParityTargetState> {
    const [airports, checkpoints, users, waitTimes, reportFlags, subscriptions, preferences] =
      await Promise.all([
        this.pool.query<TargetAirport>(TARGET_AIRPORTS_SQL),
        this.pool.query<TargetCheckpoint>(TARGET_CHECKPOINTS_SQL),
        this.pool.query<TargetUserRow>(TARGET_USERS_SQL),
        this.pool.query<TargetWaitTimeRow>(TARGET_WAIT_TIMES_SQL),
        this.pool.query<TargetReportFlagRow>(TARGET_REPORT_FLAGS_SQL),
        this.pool.query<TargetSubscriptionRow>(TARGET_SUBSCRIPTIONS_SQL),
        this.pool.query<TargetPreferenceRow>(TARGET_PREFERENCES_SQL),
      ]);
    return {
      airports: airports.rows,
      checkpoints: checkpoints.rows,
      users: users.rows,
      waitTimes: waitTimes.rows,
      reportFlags: reportFlags.rows,
      subscriptions: subscriptions.rows,
      preferences: preferences.rows,
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Digest of the prod accounts, on both sides.
 *
 * Only the prod accounts take part: a compat identity is copied as a stub row
 * whose display name the live compat layer owns, and an account that exists
 * only in the target is reported in the notes instead of being compared. The
 * ids are the ones the target really holds (see VerifyingSink.ensureUsers),
 * so a prod account that lives under a different id in the target does not
 * make the digests differ while the copy is in fact identical.
 */
function expectedDigest(
  rows: ReturnType<VerifyingSink["expectedRows"]>,
  prodEmails: Set<string>,
): Record<ParityTable, string> {
  return {
    wait_times: digestOf(
      rows.waitTimes.map((row) =>
        [
          row.id,
          row.minutes,
          row.source,
          row.reportType,
          row.flagCount,
          row.checkpointId,
          row.userId ?? "",
          stamp(row.reportedAt),
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ].join("|"),
      ),
    ),
    report_flags: digestOf(
      rows.reportFlags.map((row) =>
        [row.id, row.reportId, row.reason, row.note ?? "", row.sessionId, stamp(row.createdAt)].join("|"),
      ),
    ),
    notification_subscriptions: digestOf(
      rows.subscriptions.map((row) =>
        [row.id, row.endpoint, canonicalJson(row.keys), row.airportId, row.userId ?? "", stamp(row.createdAt)].join("|"),
      ),
    ),
    notification_preferences: digestOf(
      rows.preferences.map((row) =>
        [
          row.id,
          row.userId,
          row.dndEnabled,
          row.dndStartHour,
          row.dndEndHour,
          row.thresholdMinutes,
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ].join("|"),
      ),
    ),
    // The copy imports every user as a non-premium account.
    users: digestOf(
      rows.users
        .filter((row) => prodEmails.has(row.email))
        .map((row) => [row.id, row.email, row.displayName ?? "", "false"].join("|")),
    ),
  };
}

function actualDigest(state: ParityTargetState, prodEmails: Set<string>): Record<ParityTable, string> {
  return {
    wait_times: digestOf(
      state.waitTimes.map((row) =>
        [
          row.id,
          row.minutes,
          row.source,
          row.reportType,
          row.flagCount,
          row.checkpointId,
          row.userId ?? "",
          stamp(row.reportedAt),
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ].join("|"),
      ),
    ),
    report_flags: digestOf(
      state.reportFlags.map((row) =>
        [row.id, row.reportId, row.reason, row.note ?? "", row.sessionId, stamp(row.createdAt)].join("|"),
      ),
    ),
    notification_subscriptions: digestOf(
      state.subscriptions.map((row) =>
        [row.id, row.endpoint, canonicalJson(row.keys), row.airportId, row.userId ?? "", stamp(row.createdAt)].join("|"),
      ),
    ),
    notification_preferences: digestOf(
      state.preferences.map((row) =>
        [
          row.id,
          row.userId,
          row.dndEnabled,
          row.dndStartHour,
          row.dndEndHour,
          row.thresholdMinutes,
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ].join("|"),
      ),
    ),
    users: digestOf(
      state.users
        .filter((row) => prodEmails.has(row.email))
        .map((row) => [row.id, row.email, row.displayName ?? "", String(row.isPremium)].join("|")),
    ),
  };
}

/**
 * Compare prod and staging row by row.
 *
 * The migration logic is reused unchanged: the same mapper produces the rows
 * the copy would write, the verifying sink compares them with the target. A
 * parity gate that reuses the copy logic cannot drift away from it.
 */
export async function verifyDeployParity(
  reader: DeploySourceReader,
  target: ParityTargetReader,
): Promise<ParityReport> {
  const state = await target.load();
  const sink = new VerifyingSink(state);
  const migration = await migrateDeployData(reader, sink);
  const expectedRows = sink.expectedRows();

  // Prod users are imported as non-loginable accounts: their display name and
  // premium flag have to survive the copy.
  const prodUsers = await reader.readUsers();
  const prodEmails = new Set<string>();
  for (const row of prodUsers) {
    const mapped = mapDeployUser(row);
    const expectedUser = mapped.value;
    if (expectedUser === null) continue;
    prodEmails.add(expectedUser.email);
    const actual = state.users.find((candidate) => candidate.email === expectedUser.email);
    if (!actual) {
      sink.differences.push({
        table: "users",
        id: expectedUser.id,
        kind: "missing",
        field: "email",
        expected: expectedUser.email,
        actual: null,
      });
      continue;
    }
    if (!sameText(expectedUser.displayName, actual.displayName)) {
      sink.differences.push({
        table: "users",
        id: actual.id,
        kind: "mismatch",
        field: "displayName",
        expected: expectedUser.displayName,
        actual: actual.displayName,
      });
    }
    if (actual.isPremium) {
      sink.differences.push({
        table: "users",
        id: actual.id,
        kind: "mismatch",
        field: "isPremium",
        expected: "false",
        actual: "true",
      });
    }
  }

  // Rows the target holds that prod does not have are leftovers: after the
  // reset the target must hold the catalog and the copied rows only.
  const unexpected = (
    table: ParityTable,
    expectedIds: Set<string>,
    actualIds: string[],
  ): void => {
    for (const id of actualIds) {
      if (!expectedIds.has(id)) {
        sink.differences.push({ table, id, kind: "unexpected" });
      }
    }
  };
  unexpected(
    "wait_times",
    new Set(expectedRows.waitTimes.map((row) => row.id)),
    state.waitTimes.map((row) => row.id),
  );
  unexpected(
    "report_flags",
    new Set(expectedRows.reportFlags.map((row) => row.id)),
    state.reportFlags.map((row) => row.id),
  );
  unexpected(
    "notification_subscriptions",
    new Set(expectedRows.subscriptions.map((row) => row.id)),
    state.subscriptions.map((row) => row.id),
  );
  unexpected(
    "notification_preferences",
    new Set(expectedRows.preferences.map((row) => row.id)),
    state.preferences.map((row) => row.id),
  );

  // Per-airport wait-time counts: the public-surface view of the same data.
  const airportCodeByCheckpoint = new Map(
    state.checkpoints.map((checkpoint) => [checkpoint.id, checkpoint.airportCode.toUpperCase()]),
  );
  const stagingByAirport = new Map<string, number>();
  for (const row of state.waitTimes) {
    const code = airportCodeByCheckpoint.get(row.checkpointId);
    if (!code) {
      sink.differences.push({
        table: "wait_times",
        id: row.id,
        kind: "mismatch",
        field: "checkpointId",
        expected: "a checkpoint of the target catalog",
        actual: row.checkpointId,
      });
      continue;
    }
    stagingByAirport.set(code, (stagingByAirport.get(code) ?? 0) + 1);
  }
  const prodByAirport = new Map(
    migration.perAirport.map((entry) => [entry.airportCode, entry.waitReports]),
  );
  const airportCodes = [...new Set([...prodByAirport.keys(), ...stagingByAirport.keys()])].sort();
  const perAirport = airportCodes.map((airportCode) => ({
    airportCode,
    prod: prodByAirport.get(airportCode) ?? 0,
    staging: stagingByAirport.get(airportCode) ?? 0,
  }));
  for (const entry of perAirport) {
    if (entry.prod !== entry.staging) {
      sink.differences.push({
        table: "wait_times",
        id: entry.airportCode,
        kind: "mismatch",
        field: "perAirportCount",
        expected: String(entry.prod),
        actual: String(entry.staging),
      });
    }
  }

  // Extra accounts in staging are not a parity failure (staging can hold
  // accounts created by testers), but they are reported so nobody mistakes
  // them for copied prod rows.
  const expectedEmails = new Set(expectedRows.users.map((row) => row.email));
  const extraUsers = state.users.filter((row) => !expectedEmails.has(row.email));
  if (extraUsers.length > 0) {
    sink.notes.push(`${extraUsers.length} user row(s) in the target are not prod rows`);
  }

  const expected = {
    wait_times: expectedRows.waitTimes.length,
    report_flags: expectedRows.reportFlags.length,
    notification_subscriptions: expectedRows.subscriptions.length,
    notification_preferences: expectedRows.preferences.length,
    users: expectedRows.users.length,
  } satisfies Record<ParityTable, number>;
  const targetCounts = {
    wait_times: state.waitTimes.length,
    report_flags: state.reportFlags.length,
    notification_subscriptions: state.subscriptions.length,
    notification_preferences: state.preferences.length,
    users: state.users.length,
    airports: state.airports.length,
    checkpoints: state.checkpoints.length,
  };

  const digest = {
    expected: expectedDigest(expectedRows, prodEmails),
    actual: actualDigest(state, prodEmails),
  };

  return {
    parity: sink.differences.length === 0,
    checkedAt: new Date().toISOString(),
    source: migration.source,
    expected,
    target: targetCounts,
    differences: sink.differences,
    perAirport,
    digest,
    notes: sink.notes,
    migration: {
      waitReports: migration.waitReports,
      reportFlags: migration.reportFlags,
      subscriptions: migration.subscriptions,
      userPreferences: migration.userPreferences,
      users: migration.users,
      checkpointResolution: migration.checkpointResolution,
      warnings: migration.warnings,
      notMigrated: migration.notMigrated,
    },
  };
}
