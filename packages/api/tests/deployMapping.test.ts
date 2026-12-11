import { describe, it, expect } from "vitest";
import {
  compatUserSpec,
  deterministicUuid,
  flagCountForReport,
  isUuidLike,
  mapDeployFlagReason,
  mapDeployUser,
  mapDeployUserPreference,
  migratedFlagId,
  migratedPreferenceId,
  reportNeedsSyntheticFlag,
  resolveCheckpointName,
  type DeployUserRow,
} from "../src/migration/deployMapping";

/**
 * Tests for the deploy-repo -> monorepo migration mapping core (TIR-339).
 * The fixtures mirror the VERIFIED prod deploy schema (WaitTimeReport,
 * ReportFlag, NotificationSubscription, UserPreference, User) - prod has no
 * Airport/Checkpoint/WaitReport table.
 */

describe("mapDeployFlagReason", () => {
  it("keeps canonical reasons untouched", () => {
    for (const reason of ["wrong_location", "inaccurate", "spam", "other"]) {
      expect(mapDeployFlagReason(reason)).toEqual({ value: { reason, note: null }, warnings: [] });
    }
  });

  it("maps the legacy wrong_checkpoint alias to wrong_location and keeps the raw text", () => {
    expect(mapDeployFlagReason("wrong_checkpoint")).toEqual({
      value: { reason: "wrong_location", note: "wrong_checkpoint" },
      warnings: [],
    });
  });

  it("keeps unknown prod wording in note instead of dropping it", () => {
    const r = mapDeployFlagReason("wrong queue");
    expect(r.value.reason).toBe("other");
    expect(r.value.note).toBe("wrong queue");
    expect(r.warnings[0]).toContain("wrong queue");
  });

  it("maps a missing reason to other with a warning", () => {
    const r = mapDeployFlagReason(null);
    expect(r.value).toEqual({ reason: "other", note: null });
    expect(r.warnings[0]).toContain("null");
  });
});

describe("compatUserSpec", () => {
  it("uses the same mailbox as the live compat layer", () => {
    const spec = compatUserSpec("user-owner-001");
    expect(spec.email).toBe("compat-user-owner-001@flyby.local");
    expect(spec.warnings).toEqual([]);
    expect(isUuidLike(spec.id)).toBe(true);
  });

  it("keeps a uuid-shaped label as its own id (the compat layer looks those up by id)", () => {
    const label = "6f1b7e6e-0f9d-4d0a-9f37-3a1d1a2b3c4d";
    const spec = compatUserSpec(label);
    expect(spec.id).toBe(label);
    expect(spec.email).toBe(`compat-${label}@flyby.local`);
  });

  it("is deterministic across calls", () => {
    expect(compatUserSpec("qa-user-1").id).toBe(compatUserSpec("qa-user-1").id);
    expect(compatUserSpec("qa-user-1").id).not.toBe(compatUserSpec("qa-user-2").id);
  });

  it("falls back to a hashed mailbox for labels that cannot be a mailbox", () => {
    const spec = compatUserSpec("x".repeat(500));
    expect(spec.email).toMatch(/^compat-[0-9a-f]{32}@flyby\.local$/);
    expect(spec.warnings[0]).toContain("too long");
  });
});

describe("resolveCheckpointName", () => {
  it("prefers an exact name match", () => {
    const r = resolveCheckpointName("Terminal 4 Security", ["Main", "Terminal 4 Security"]);
    expect(r).toEqual({ name: "Terminal 4 Security", resolution: "exact", candidates: ["Terminal 4 Security"] });
  });

  it("resolves prod's Main Checkpoint against the seed's Main", () => {
    const r = resolveCheckpointName("Main Checkpoint", ["Checkpoint A", "Checkpoint B", "Main"]);
    expect(r.resolution).toBe("normalized");
    expect(r.name).toBe("Main");
  });

  it("prefers the exact name over another slug-family match", () => {
    const r = resolveCheckpointName("Main", ["Main Checkpoint", "Main"]);
    expect(r.resolution).toBe("exact");
    expect(r.name).toBe("Main");
  });

  it("reports an ambiguous name instead of guessing", () => {
    const r = resolveCheckpointName("Main checkpoint", ["Main Checkpoint", "Main"]);
    expect(r.resolution).toBe("ambiguous");
    expect(r.name).toBeNull();
    expect(r.candidates).toEqual(["Main Checkpoint", "Main"]);
  });

  it("reports an unresolved name", () => {
    const r = resolveCheckpointName("Terminal 9 Security", ["Main", "Terminal 4 Security"]);
    expect(r.resolution).toBe("unresolved");
    expect(r.name).toBeNull();
  });
});

describe("flagCountForReport", () => {
  it("keeps the prod flag count when it already hides the report", () => {
    expect(flagCountForReport(3, "hidden")).toEqual({ value: 3, warnings: [] });
  });

  it("raises a hidden report to the hide threshold so visibility semantics survive", () => {
    const r = flagCountForReport(1, "hidden");
    expect(r.value).toBe(3);
    expect(r.warnings[0]).toContain("hidden");
  });

  it("raises a flagged report to at least one flag", () => {
    expect(flagCountForReport(0, "flagged").value).toBe(1);
  });

  it("keeps an unflagged report at zero", () => {
    expect(flagCountForReport(0, "none")).toEqual({ value: 0, warnings: [] });
  });

  it("warns about an unknown moderation status", () => {
    const r = flagCountForReport(0, "banished");
    expect(r.value).toBe(0);
    expect(r.warnings[0]).toContain("banished");
  });
});

describe("reportNeedsSyntheticFlag", () => {
  it("is true for a session-less flag (report row only)", () => {
    expect(reportNeedsSyntheticFlag(0, "flagged")).toBe(true);
    expect(reportNeedsSyntheticFlag(0, "hidden")).toBe(true);
  });

  it("is false when prod already stored flag rows", () => {
    expect(reportNeedsSyntheticFlag(1, "flagged")).toBe(false);
    expect(reportNeedsSyntheticFlag(0, "none")).toBe(false);
  });
});

describe("mapDeployUserPreference", () => {
  it("maps the deploy preference shape onto the target columns", () => {
    const r = mapDeployUserPreference({
      userId: "user-owner-001",
      enabled: false,
      dndStart: "22:00",
      dndEnd: "07:00",
      thresholdMinutes: 45,
      frequency: "realtime",
      updatedAt: new Date("2026-10-01T10:00:00Z"),
    });
    expect(r.warnings).toEqual([]);
    expect(r.value).toMatchObject({
      userId: "user-owner-001",
      dndEnabled: false,
      dndStartHour: 22,
      dndEndHour: 7,
      thresholdMinutes: 45,
    });
    expect(r.value.id).toBe(migratedPreferenceId("user-owner-001"));
  });

  it("warns when the DND window loses its minutes", () => {
    const r = mapDeployUserPreference({
      userId: "u",
      enabled: true,
      dndStart: "22:30",
      dndEnd: "07:00",
      thresholdMinutes: 30,
      frequency: "realtime",
      updatedAt: new Date("2026-10-01T10:00:00Z"),
    });
    expect(r.value.dndStartHour).toBe(22);
    expect(r.warnings.some((w) => w.includes("minutes"))).toBe(true);
  });

  it("warns about a frequency the target cannot store", () => {
    const r = mapDeployUserPreference({
      userId: "u",
      enabled: true,
      dndStart: "22:00",
      dndEnd: "07:00",
      thresholdMinutes: 30,
      frequency: "daily",
      updatedAt: new Date("2026-10-01T10:00:00Z"),
    });
    expect(r.warnings.some((w) => w.includes("daily"))).toBe(true);
  });
});

describe("mapDeployUser", () => {
  const row: DeployUserRow = {
    id: 1,
    email: "traveler@example.com",
    name: "Traveler",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };

  it("maps the prod user row and flags the missing password", () => {
    const r = mapDeployUser(row);
    expect(r.value).toMatchObject({ email: "traveler@example.com", displayName: "Traveler" });
    expect(r.warnings.some((w) => w.includes("non-loginable"))).toBe(true);
  });

  it("skips a row without a usable email", () => {
    const r = mapDeployUser({ ...row, email: "not-an-email" });
    expect(r.value).toBeNull();
    expect(r.warnings[0]).toContain("unusable email");
  });
});

describe("deterministic ids", () => {
  it("produces stable uuid-shaped ids", () => {
    const id = deterministicUuid("seed");
    expect(id).toBe(deterministicUuid("seed"));
    expect(isUuidLike(id)).toBe(true);
    expect(id).not.toBe(deterministicUuid("other"));
  });

  it("derives flag ids from the report and session", () => {
    expect(migratedFlagId("rpt_1", "sess_1")).toBe(migratedFlagId("rpt_1", "sess_1"));
    expect(migratedFlagId("rpt_1", "sess_1")).not.toBe(migratedFlagId("rpt_1", "sess_2"));
  });
});
