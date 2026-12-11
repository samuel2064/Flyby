/**
 * Mapping core for the deploy -> monorepo data migration (TIR-339).
 *
 * SOURCE schema - the deploy database as it actually exists in prod
 * (samuel2064/Flyby, Postgres; verified against the deploy migrations
 * deploy-0001/0002/0003, NOT against a Prisma schema that never shipped):
 *   "WaitTimeReport"        (id TEXT PK, airport TEXT, checkpoint TEXT,
 *                            "waitMinutes" INT, reporter TEXT NULL,
 *                            "createdAt" TIMESTAMP, "flaggedAt" TIMESTAMP NULL,
 *                            "flagReason" TEXT NULL, "moderationStatus" TEXT)
 *   "ReportFlag"            (id SERIAL PK, "reportId" TEXT FK, "sessionId" TEXT,
 *                            reason TEXT NULL, "createdAt" TIMESTAMP)
 *   "NotificationSubscription" (id TEXT PK, endpoint, p256dh, auth, "airportId",
 *                            "airportCode", "userId", "createdAt", "updatedAt")
 *   "UserPreference"        ("userId" TEXT PK, enabled BOOL, "dndStart" TEXT,
 *                            "dndEnd" TEXT, "thresholdMinutes" INT, frequency TEXT,
 *                            "updatedAt" TIMESTAMP)
 *   "User"                  (id SERIAL PK, email TEXT UNIQUE, name TEXT NULL,
 *                            "createdAt", "updatedAt")
 * There is NO "Airport", "Checkpoint" or "WaitReport" table in prod: the
 * airport/checkpoint catalog is static JSON in the deploy repo, and the
 * migration resolves prod (airport code, checkpoint name) pairs against the
 * target catalog instead of copying a table.
 *
 * TARGET schema - packages/api/prisma/deploy/schema.postgres.prisma (PG):
 *   wait_times (id, checkpoint_id, minutes, source, report_type, reported_at,
 *               user_id NULL, flag_count, created_at, updated_at)
 *   report_flags (id, report_id, reason, note, session_id, created_at)
 *   notification_subscriptions (id, endpoint, keys, "airportId", "userId",
 *                               "createdAt")
 *   notification_preferences (id, "userId", dndEnabled, dndStartHour,
 *                             dndEndHour, thresholdMinutes, spikePercent,
 *                             leaveNowPercent, rateLimitMinutes, "createdAt",
 *                             "updatedAt")
 *   users (id, email, "passwordHash", "displayName", "isPremium", created_at,
 *          updated_at)
 *
 * Rules (never fabricate data):
 *   - Prod report ids are preserved verbatim (`rpt_<epochms>_<hex8>`) so the
 *     public /api/wait-times payload and the report_flags FK stay byte
 *     identical to prod.
 *   - A prod checkpoint name that does not resolve against the target catalog
 *     is skipped AND counted; it is never assigned to a guessed checkpoint.
 *   - Unknown enum values map to a safe default AND surface a warning.
 *   - Compat identities use the same mailbox convention as the live compat
 *     layer (`compat-<label>@flyby.local`), so a migrated subscription is
 *     found again by the runtime lookup for that label.
 */

import { createHash } from "node:crypto";
import { deployNameCandidates } from "../deployNames";

export type DeployWaitReportRow = {
  id: string;
  airport: string;
  checkpoint: string;
  waitMinutes: number;
  reporter: string | null;
  createdAt: Date;
  flaggedAt: Date | null;
  flagReason: string | null;
  moderationStatus: string;
};

export type DeployReportFlagRow = {
  id: number;
  reportId: string;
  sessionId: string;
  reason: string | null;
  createdAt: Date;
};

export type DeploySubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  airportId: string;
  airportCode: string;
  userId: string | null;
  createdAt: Date;
  updatedAt: Date | null;
};

export type DeployUserPreferenceRow = {
  userId: string;
  enabled: boolean;
  dndStart: string | null;
  dndEnd: string | null;
  thresholdMinutes: number | null;
  frequency: string | null;
  updatedAt: Date | null;
};

export type DeployUserRow = {
  id: number;
  email: string;
  name: string | null;
  createdAt: Date;
  updatedAt: Date | null;
};

export type MonorepoSource = "crowd" | "pattern" | "official";
export type MonorepoReportType = "standard" | "preclear" | "clear";
export type MonorepoFlagReason = "wrong_location" | "inaccurate" | "spam" | "other";

export interface MappingResult<T> {
  value: T;
  warnings: string[];
}

/** Flag count at or above which a report leaves the public surfaces. */
export const FLAG_HIDE_THRESHOLD = 3;

const CANONICAL_FLAG_REASONS = new Set<string>(["wrong_location", "inaccurate", "spam", "other"]);

/**
 * Prod flag reasons are free text (the deploy server only caps the length at
 * 280 chars). Canonical reasons pass through untouched; anything else becomes
 * "other" with the raw text kept in `note` so no prod wording is lost.
 */
export function mapDeployFlagReason(reason: string | null | undefined): MappingResult<{
  reason: MonorepoFlagReason;
  note: string | null;
}> {
  const warnings: string[] = [];
  if (reason === null || reason === undefined || reason.trim() === "") {
    warnings.push('flag reason null -> other');
    return { value: { reason: "other", note: null }, warnings };
  }
  const raw = reason.trim();
  if (CANONICAL_FLAG_REASONS.has(raw)) {
    return { value: { reason: raw as MonorepoFlagReason, note: null }, warnings };
  }
  if (raw === "wrong_checkpoint") {
    return { value: { reason: "wrong_location", note: raw }, warnings };
  }
  warnings.push(`unknown flag reason "${raw}" -> other (raw reason kept in note)`);
  if (raw.length > 200) {
    warnings.push(`flag reason for note is ${raw.length} chars (the native flag route accepts notes up to 200)`);
  }
  return { value: { reason: "other", note: raw }, warnings };
}

/** Deterministic UUID-shaped id (stable across re-runs and machines). */
export function deterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

export function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

const COMPAT_MAILBOX_DOMAIN = "flyby.local";
const MAX_COMPAT_LABEL_LENGTH = 200;

export interface CompatUserSpec {
  label: string;
  email: string;
  id: string;
  warnings: string[];
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Compat identity for a freeform prod label (reporter, subscription userId).
 * The mailbox matches deployCompat.resolveCompatUserId exactly
 * (`compat-<label>@flyby.local`) so the runtime resolves the same row.
 * A uuid-shaped label keeps its own id because compatUserLabelToIds looks
 * uuid-like labels up BY ID.
 */
export function compatUserSpec(label: string): CompatUserSpec {
  const warnings: string[] = [];
  const trimmed = label.trim();
  const hasControlChars = hasControlCharacters(trimmed);
  const tooLong = trimmed.length > MAX_COMPAT_LABEL_LENGTH;
  const representable = trimmed.length > 0 && !hasControlChars && !tooLong;
  const email = representable
    ? `compat-${trimmed}@${COMPAT_MAILBOX_DOMAIN}`
    : `compat-${createHash("sha256").update(trimmed).digest("hex").slice(0, 32)}@${COMPAT_MAILBOX_DOMAIN}`;
  if (!representable) {
    warnings.push(
      `compat label "${trimmed.slice(0, 60)}" is not representable as a mailbox (${tooLong ? "too long" : "control characters"}); hashed mailbox ${email} - runtime lookups by the raw label will not match`,
    );
  }
  const id = representable && isUuidLike(trimmed) ? trimmed : deterministicUuid(`user:${email}`);
  return { label: trimmed, email, id, warnings };
}

export type CheckpointResolution = "exact" | "normalized" | "ambiguous" | "unresolved";

export interface ResolvedCheckpointName {
  name: string | null;
  resolution: CheckpointResolution;
  candidates: string[];
}

/**
 * Resolve a prod checkpoint name against the target catalog of one airport.
 * Exact name wins; otherwise the deploy slug candidates are compared
 * ("Main Checkpoint" -> "Main"). Anything ambiguous or missing is reported
 * and skipped, never guessed.
 */
export function resolveCheckpointName(prodName: string, targetNames: string[]): ResolvedCheckpointName {
  const wanted = prodName.trim();
  const exact = targetNames.filter((name) => name.trim() === wanted);
  if (exact.length === 1) return { name: exact[0], resolution: "exact", candidates: exact };
  if (exact.length > 1) return { name: null, resolution: "ambiguous", candidates: exact };
  const prodCandidates = deployNameCandidates(wanted);
  const hits = targetNames.filter((name) =>
    deployNameCandidates(name).some((candidate) => prodCandidates.includes(candidate)),
  );
  if (hits.length === 1) return { name: hits[0], resolution: "normalized", candidates: hits };
  if (hits.length > 1) return { name: null, resolution: "ambiguous", candidates: hits };
  return { name: null, resolution: "unresolved", candidates: [] };
}

/**
 * Prod moderation visibility to the target denormalized flag_count.
 * The deploy server hides a report at moderationStatus "hidden" and surfaces
 * "flagged" ones in the moderation queue; the target hides at flag_count >= 3.
 */
export function flagCountForReport(
  flagRows: number,
  moderationStatus: string,
): MappingResult<number> {
  const warnings: string[] = [];
  const status = moderationStatus.trim().toLowerCase();
  if (status !== "none" && status !== "flagged" && status !== "hidden") {
    warnings.push(`unknown moderationStatus "${moderationStatus}" -> treated as none`);
  }
  const floor = status === "hidden" ? FLAG_HIDE_THRESHOLD : status === "flagged" ? 1 : 0;
  const flagCount = Math.max(flagRows, floor);
  if (floor > flagRows) {
    warnings.push(
      `moderationStatus "${status}" needs flagCount ${floor} but prod has ${flagRows} flag row(s); raised to preserve visibility semantics`,
    );
  }
  return { value: flagCount, warnings };
}

/**
 * The deploy server only writes a ReportFlag row when the flag carries a
 * session id. A session-less flag lands on the report row alone
 * (flaggedAt/flagReason/moderationStatus="flagged"); the migration
 * materializes one deterministic flag row so the target's flag_count and its
 * report_flags rows agree.
 */
export function reportNeedsSyntheticFlag(flagRows: number, moderationStatus: string): boolean {
  const status = moderationStatus.trim().toLowerCase();
  return flagRows === 0 && (status === "flagged" || status === "hidden");
}

export interface MappedWaitTime {
  id: string;
  checkpointId: string;
  minutes: number;
  source: MonorepoSource;
  reportType: MonorepoReportType;
  reportedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  userId: string | null;
  flagCount: number;
}

export interface MappedReportFlag {
  id: string;
  reportId: string;
  reason: MonorepoFlagReason;
  note: string | null;
  sessionId: string;
  createdAt: Date;
}

export interface MappedSubscription {
  id: string;
  endpoint: string;
  keys: string;
  airportId: string;
  userId: string | null;
  createdAt: Date;
}

export interface MappedPreference {
  id: string;
  userId: string;
  dndEnabled: boolean;
  dndStartHour: number;
  dndEndHour: number;
  thresholdMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MappedUser {
  id: string;
  email: string;
  displayName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Deterministic target id for a migrated report flag row. */
export function migratedFlagId(reportId: string, sessionId: string): string {
  return deterministicUuid(`flag:${reportId}:${sessionId}`);
}

/** Deterministic target id for a migrated notification preference row. */
export function migratedPreferenceId(userLabel: string): string {
  return deterministicUuid(`prefs:${userLabel}`);
}

/** Deterministic target id for a migrated user row. */
export function migratedUserId(email: string): string {
  return deterministicUuid(`user:${email}`);
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function hourFromHhmm(value: string | null, fallback: number, field: string, warnings: string[]): number {
  if (value === null || value === undefined) {
    warnings.push(`preference ${field} missing -> ${fallback}`);
    return fallback;
  }
  const match = HHMM.exec(value.trim());
  if (!match) {
    warnings.push(`preference ${field} "${value}" is not HH:MM -> ${fallback}`);
    return fallback;
  }
  if (match[2] !== "00") {
    warnings.push(`preference ${field} "${value}" loses its minutes in the target schema (hour ${match[1]} kept)`);
  }
  return parseInt(match[1], 10);
}

/**
 * Prod UserPreference -> target notification_preferences. The target has no
 * FK on "userId", so the raw prod label is kept: that is exactly the key the
 * compat preferences routes look the row up by.
 */
export function mapDeployUserPreference(row: DeployUserPreferenceRow): MappingResult<MappedPreference> {
  const warnings: string[] = [];
  const dndStartHour = hourFromHhmm(row.dndStart, 22, "dndStart", warnings);
  const dndEndHour = hourFromHhmm(row.dndEnd, 6, "dndEnd", warnings);
  let thresholdMinutes = 30;
  if (row.thresholdMinutes === null || row.thresholdMinutes === undefined) {
    warnings.push("preference thresholdMinutes missing -> 30");
  } else {
    thresholdMinutes = row.thresholdMinutes;
  }
  if (row.frequency !== null && row.frequency !== undefined && row.frequency !== "realtime") {
    warnings.push(`preference frequency "${row.frequency}" has no target column; the compat surface always reports "realtime"`);
  }
  const updatedAt = row.updatedAt ?? new Date(0);
  if (!row.updatedAt) warnings.push("preference updatedAt missing -> 1970-01-01");
  return {
    value: {
      id: migratedPreferenceId(row.userId),
      userId: row.userId,
      dndEnabled: row.enabled,
      dndStartHour,
      dndEndHour,
      thresholdMinutes,
      createdAt: updatedAt,
      updatedAt,
    },
    warnings,
  };
}

/** Prod User -> target users. Prod has no password column, so the account is non-loginable. */
export function mapDeployUser(row: DeployUserRow): MappingResult<MappedUser | null> {
  const warnings: string[] = [];
  if (!row.email || !row.email.includes("@")) {
    warnings.push(`prod user ${row.id} has an unusable email "${row.email}" -> skipped`);
    return { value: null, warnings };
  }
  warnings.push(`prod user ${row.email} has no password in the deploy schema; imported as a non-loginable account`);
  const updatedAt = row.updatedAt ?? row.createdAt;
  return {
    value: {
      id: migratedUserId(row.email),
      email: row.email,
      displayName: row.name,
      createdAt: row.createdAt,
      updatedAt,
    },
    warnings,
  };
}
