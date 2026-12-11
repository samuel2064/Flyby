import { describe, it, expect } from "vitest";
import {
  DEPLOY_CENSUS_SQL,
  DEPLOY_PREFERENCES_SQL,
  DEPLOY_REPORT_FLAGS_SQL,
  DEPLOY_SUBSCRIPTIONS_SQL,
  DEPLOY_TABLES,
  DEPLOY_USERS_SQL,
  DEPLOY_WAIT_REPORTS_AFTER_SQL,
  DEPLOY_WAIT_REPORTS_SQL,
} from "../src/migration/pgDeploySource";

/**
 * Regression guard for the deploy reader's SQL (TIR-339).
 *
 * The first version of this migration was written against a fictional deploy
 * schema ("Airport", "Checkpoint", "WaitReport" and a "note" column on
 * "ReportFlag"). It failed on the very first statement against prod. These
 * assertions pin the real table/column names so the same drift cannot come
 * back unnoticed.
 */

const ALL_SQL = [
  DEPLOY_WAIT_REPORTS_SQL,
  DEPLOY_WAIT_REPORTS_AFTER_SQL,
  DEPLOY_REPORT_FLAGS_SQL,
  DEPLOY_SUBSCRIPTIONS_SQL,
  DEPLOY_PREFERENCES_SQL,
  DEPLOY_USERS_SQL,
  DEPLOY_CENSUS_SQL,
];

function tablesIn(sql: string): string[] {
  return [...sql.matchAll(/FROM\s+"([^"]+)"/g)].map((match) => match[1]);
}

describe("deploy reader SQL", () => {
  it("only reads tables that exist in the prod deploy schema", () => {
    for (const sql of ALL_SQL) {
      for (const table of tablesIn(sql)) {
        expect(DEPLOY_TABLES as readonly string[]).toContain(table);
      }
    }
  });

  it("never references the fictional Airport/Checkpoint/WaitReport tables", () => {
    for (const sql of ALL_SQL) {
      expect(sql).not.toMatch(/FROM\s+"Airport"/);
      expect(sql).not.toMatch(/FROM\s+"Checkpoint"/);
      expect(sql).not.toMatch(/FROM\s+"WaitReport"/);
    }
  });

  it("reads the prod wait-time report columns", () => {
    for (const sql of [DEPLOY_WAIT_REPORTS_SQL, DEPLOY_WAIT_REPORTS_AFTER_SQL]) {
      expect(sql).toContain('"waitMinutes"');
      expect(sql).toContain('"flaggedAt"');
      expect(sql).toContain('"flagReason"');
      expect(sql).toContain('"moderationStatus"');
      expect(sql).toContain("reporter");
    }
  });

  it("does not select a note column from ReportFlag (prod has none)", () => {
    expect(DEPLOY_REPORT_FLAGS_SQL).not.toMatch(/\bnote\b/);
    expect(DEPLOY_REPORT_FLAGS_SQL).toContain('"sessionId"');
  });

  it("pages wait reports by id", () => {
    expect(DEPLOY_WAIT_REPORTS_AFTER_SQL).toContain("WHERE id > $1");
    expect(DEPLOY_WAIT_REPORTS_SQL).toContain("ORDER BY id");
  });
});
