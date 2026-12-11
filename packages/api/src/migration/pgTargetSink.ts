/**
 * Postgres sink for the monorepo's deploy schema
 * (packages/api/prisma/deploy/schema.postgres.prisma).
 *
 * Every write is INSERT ... ON CONFLICT DO NOTHING: the preserved prod ids
 * make a re-run converge instead of duplicating, and the bare conflict
 * target also covers the (endpoint, airportId) unique index that the
 * 20261030 migration adds on notification_subscriptions.
 */

import { Pool } from "pg";
import type {
  MappedPreference,
  MappedReportFlag,
  MappedSubscription,
  MappedUser,
  MappedWaitTime,
} from "./deployMapping";
import type { MigrationSink, TargetAirport, TargetCheckpoint } from "./migrateDeployData";

/** The password marker the live compat layer writes for stub accounts. */
const COMPAT_PASSWORD_HASH = "compat-stub";

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

export class PgTargetSink implements MigrationSink {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 2 });
  }

  async readAirports(): Promise<TargetAirport[]> {
    const { rows } = await this.pool.query<TargetAirport>(`SELECT id, code FROM airports ORDER BY code`);
    return rows;
  }

  async readCheckpoints(): Promise<TargetCheckpoint[]> {
    const { rows } = await this.pool.query<TargetCheckpoint>(
      `SELECT c.id, c.name, c.code, c."airportId", a.code AS "airportCode"
       FROM checkpoints c JOIN airports a ON a.id = c."airportId"
       ORDER BY a.code, c.code`,
    );
    return rows;
  }

  /**
   * Ensure the given users exist and resolve each requested email to the
   * target user id. An existing row wins over the requested id (that is how
   * the compat layer treats a uuid-shaped label: it looks the user up by id
   * first), so the migration never rewrites a live account.
   */
  async ensureUsers(users: MappedUser[]): Promise<{ ids: Map<string, string>; inserted: number }> {
    const ids = new Map<string, string>();
    if (users.length === 0) return { ids, inserted: 0 };

    const existing = await this.pool.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE id = ANY($1::text[]) OR email = ANY($2::text[])`,
      [users.map((user) => user.id), users.map((user) => user.email)],
    );
    const requestedById = new Map(users.map((user) => [user.id, user]));
    for (const row of existing.rows) {
      ids.set(row.email, row.id);
      const requested = requestedById.get(row.id);
      if (requested) ids.set(requested.email, row.id);
    }

    let inserted = 0;
    for (const batch of chunk(users.filter((user) => !ids.has(user.email)), 100)) {
      const values: unknown[] = [];
      const tuples = batch.map((user, index) => {
        const base = index * 7;
        values.push(
          user.id,
          user.email,
          COMPAT_PASSWORD_HASH,
          user.displayName,
          false,
          user.createdAt,
          user.updatedAt,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
      });
      const result = await this.pool.query(
        `INSERT INTO users (id, email, "passwordHash", "displayName", "isPremium", created_at, updated_at)
         VALUES ${tuples.join(", ")} ON CONFLICT DO NOTHING`,
        values,
      );
      inserted += result.rowCount ?? 0;
    }

    const unresolved = users.filter((user) => !ids.has(user.email)).map((user) => user.email);
    if (unresolved.length > 0) {
      const found = await this.pool.query<{ id: string; email: string }>(
        `SELECT id, email FROM users WHERE email = ANY($1::text[])`,
        [unresolved],
      );
      for (const row of found.rows) ids.set(row.email, row.id);
    }
    return { ids, inserted };
  }

  async insertWaitTimes(rows: MappedWaitTime[]): Promise<number> {
    if (rows.length === 0) return 0;
    const values: unknown[] = [];
    const tuples = rows.map((row, index) => {
      const base = index * 10;
      values.push(
        row.id,
        row.checkpointId,
        row.minutes,
        row.source,
        row.reportType,
        row.reportedAt,
        row.userId,
        row.flagCount,
        row.createdAt,
        row.updatedAt,
      );
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`;
    });
    const result = await this.pool.query(
      `INSERT INTO wait_times (id, checkpoint_id, minutes, source, report_type, reported_at, user_id, flag_count, created_at, updated_at)
       VALUES ${tuples.join(", ")} ON CONFLICT DO NOTHING`,
      values,
    );
    return result.rowCount ?? 0;
  }

  async insertReportFlags(rows: MappedReportFlag[]): Promise<number> {
    if (rows.length === 0) return 0;
    const values: unknown[] = [];
    const tuples = rows.map((row, index) => {
      const base = index * 6;
      values.push(row.id, row.reportId, row.reason, row.note, row.sessionId, row.createdAt);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
    });
    const result = await this.pool.query(
      `INSERT INTO report_flags (id, report_id, reason, note, session_id, created_at)
       VALUES ${tuples.join(", ")} ON CONFLICT DO NOTHING`,
      values,
    );
    return result.rowCount ?? 0;
  }

  async insertSubscriptions(rows: MappedSubscription[]): Promise<number> {
    if (rows.length === 0) return 0;
    const values: unknown[] = [];
    const tuples = rows.map((row, index) => {
      const base = index * 6;
      values.push(row.id, row.endpoint, row.keys, row.airportId, row.userId, row.createdAt);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
    });
    const result = await this.pool.query(
      `INSERT INTO notification_subscriptions (id, endpoint, keys, "airportId", "userId", "createdAt")
       VALUES ${tuples.join(", ")} ON CONFLICT DO NOTHING`,
      values,
    );
    return result.rowCount ?? 0;
  }

  async insertPreferences(rows: MappedPreference[]): Promise<number> {
    if (rows.length === 0) return 0;
    const values: unknown[] = [];
    const tuples = rows.map((row, index) => {
      const base = index * 11;
      values.push(
        row.id,
        row.userId,
        row.dndEnabled,
        row.dndStartHour,
        row.dndEndHour,
        row.thresholdMinutes,
        100,
        150,
        60,
        row.createdAt,
        row.updatedAt,
      );
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11})`;
    });
    const result = await this.pool.query(
      `INSERT INTO notification_preferences (id, "userId", "dndEnabled", "dndStartHour", "dndEndHour", "thresholdMinutes", "spikePercent", "leaveNowPercent", "rateLimitMinutes", "createdAt", "updatedAt")
       VALUES ${tuples.join(", ")} ON CONFLICT DO NOTHING`,
      values,
    );
    return result.rowCount ?? 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
