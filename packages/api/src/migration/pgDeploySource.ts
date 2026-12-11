/**
 * Postgres reader for the DEPLOY database (the real prod schema; the verified
 * DDL is recorded in deployMapping.ts).
 *
 * Prod has no "Airport", "Checkpoint" or "WaitReport" table - the catalog is
 * static JSON in the deploy repo - so this reader selects the five tables that
 * actually exist. Every statement is read-only.
 */

import { Pool } from "pg";
import type {
  DeployReportFlagRow,
  DeploySubscriptionRow,
  DeployUserPreferenceRow,
  DeployUserRow,
  DeployWaitReportRow,
} from "./deployMapping";

/** The only tables this migration may read from the deploy database. */
export const DEPLOY_TABLES = [
  "WaitTimeReport",
  "ReportFlag",
  "NotificationSubscription",
  "UserPreference",
  "User",
] as const;

const WAIT_REPORT_COLUMNS = `id, airport, checkpoint, "waitMinutes", reporter, "createdAt", "flaggedAt", "flagReason", "moderationStatus"`;

export const DEPLOY_WAIT_REPORTS_SQL = `SELECT ${WAIT_REPORT_COLUMNS} FROM "WaitTimeReport" ORDER BY id LIMIT $1`;
export const DEPLOY_WAIT_REPORTS_AFTER_SQL = `SELECT ${WAIT_REPORT_COLUMNS} FROM "WaitTimeReport" WHERE id > $1 ORDER BY id LIMIT $2`;
export const DEPLOY_REPORT_FLAGS_SQL = `SELECT id, "reportId", "sessionId", reason, "createdAt" FROM "ReportFlag" ORDER BY id`;
export const DEPLOY_SUBSCRIPTIONS_SQL = `SELECT id, endpoint, p256dh, auth, "airportId", "airportCode", "userId", "createdAt", "updatedAt" FROM "NotificationSubscription" ORDER BY "createdAt", id`;
export const DEPLOY_PREFERENCES_SQL = `SELECT "userId", enabled, "dndStart", "dndEnd", "thresholdMinutes", frequency, "updatedAt" FROM "UserPreference" ORDER BY "userId"`;
export const DEPLOY_USERS_SQL = `SELECT id, email, name, "createdAt", "updatedAt" FROM "User" ORDER BY id`;
export const DEPLOY_CENSUS_SQL = `SELECT (SELECT count(*) FROM "WaitTimeReport")::int AS "waitTimeReports", (SELECT count(*) FROM "ReportFlag")::int AS "reportFlags", (SELECT count(*) FROM "NotificationSubscription")::int AS "subscriptions", (SELECT count(*) FROM "UserPreference")::int AS "userPreferences", (SELECT count(*) FROM "User")::int AS "users"`;

export interface DeployCensus {
  waitTimeReports: number;
  reportFlags: number;
  subscriptions: number;
  userPreferences: number;
  users: number;
}

export interface DeploySourceReader {
  census(): Promise<DeployCensus>;
  readWaitReports(afterId: string | null, limit: number): Promise<DeployWaitReportRow[]>;
  readReportFlags(): Promise<DeployReportFlagRow[]>;
  readSubscriptions(): Promise<DeploySubscriptionRow[]>;
  readUserPreferences(): Promise<DeployUserPreferenceRow[]>;
  readUsers(): Promise<DeployUserRow[]>;
}

export class PgDeploySourceReader implements DeploySourceReader {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 2 });
  }

  async census(): Promise<DeployCensus> {
    const { rows } = await this.pool.query<DeployCensus>(DEPLOY_CENSUS_SQL);
    return rows[0] ?? {
      waitTimeReports: 0,
      reportFlags: 0,
      subscriptions: 0,
      userPreferences: 0,
      users: 0,
    };
  }

  async readWaitReports(afterId: string | null, limit: number): Promise<DeployWaitReportRow[]> {
    const { rows } =
      afterId === null
        ? await this.pool.query<DeployWaitReportRow>(DEPLOY_WAIT_REPORTS_SQL, [limit])
        : await this.pool.query<DeployWaitReportRow>(DEPLOY_WAIT_REPORTS_AFTER_SQL, [afterId, limit]);
    return rows;
  }

  async readReportFlags(): Promise<DeployReportFlagRow[]> {
    const { rows } = await this.pool.query<DeployReportFlagRow>(DEPLOY_REPORT_FLAGS_SQL);
    return rows;
  }

  async readSubscriptions(): Promise<DeploySubscriptionRow[]> {
    const { rows } = await this.pool.query<DeploySubscriptionRow>(DEPLOY_SUBSCRIPTIONS_SQL);
    return rows;
  }

  async readUserPreferences(): Promise<DeployUserPreferenceRow[]> {
    const { rows } = await this.pool.query<DeployUserPreferenceRow>(DEPLOY_PREFERENCES_SQL);
    return rows;
  }

  async readUsers(): Promise<DeployUserRow[]> {
    const { rows } = await this.pool.query<DeployUserRow>(DEPLOY_USERS_SQL);
    return rows;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
