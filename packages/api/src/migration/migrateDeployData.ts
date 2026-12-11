/**
 * Deploy -> monorepo data migration orchestration (TIR-339).
 *
 * The migration copies the deploy database's live rows into the monorepo's
 * Postgres schema. The airport/checkpoint catalog is NOT copied: prod keeps
 * it as static JSON, so prod (airport code, checkpoint name) pairs are
 * resolved against the target catalog and unmapped pairs are skipped and
 * counted.
 *
 * Ports (both sides are plain Postgres, no Prisma client involved):
 *   DeploySourceReader - read-only access to the deploy database.
 *   MigrationSink      - idempotent writes into the target database.
 *
 * Invariants:
 *   - Prod report ids are preserved verbatim; every write is INSERT ... ON
 *     CONFLICT DO NOTHING, so re-runs converge instead of duplicating.
 *   - A report whose airport or checkpoint does not resolve is skipped AND
 *     counted, never attached to a guessed checkpoint.
 *   - Unknown enum values surface as warnings; nothing is silently coerced.
 *   - Prod freeform identities (reporter, subscription userId) become compat
 *     users with the same mailbox the live compat layer uses, so the runtime
 *     resolves the same rows.
 */

import {
  compatUserSpec,
  flagCountForReport,
  mapDeployFlagReason,
  mapDeployUser,
  mapDeployUserPreference,
  migratedFlagId,
  reportNeedsSyntheticFlag,
  resolveCheckpointName,
  type DeployReportFlagRow,
  type DeploySubscriptionRow,
  type DeployUserRow,
  type DeployUserPreferenceRow,
  type DeployWaitReportRow,
  type MappedPreference,
  type MappedReportFlag,
  type MappedSubscription,
  type MappedUser,
  type MappedWaitTime,
} from "./deployMapping";
import { loadSeedCatalog } from "./seedCatalog";
import type { DeployCensus } from "./pgDeploySource";

export interface TargetAirport {
  id: string;
  code: string;
}

export interface TargetCheckpoint {
  id: string;
  name: string;
  code: string;
  airportId: string;
  airportCode: string;
}

export interface DeploySourceReader {
  census(): Promise<DeployCensus>;
  readWaitReports(afterId: string | null, limit: number): Promise<DeployWaitReportRow[]>;
  readReportFlags(): Promise<DeployReportFlagRow[]>;
  readSubscriptions(): Promise<DeploySubscriptionRow[]>;
  readUserPreferences(): Promise<DeployUserPreferenceRow[]>;
  readUsers(): Promise<DeployUserRow[]>;
}

export interface MigrationSink {
  readAirports(): Promise<TargetAirport[]>;
  readCheckpoints(): Promise<TargetCheckpoint[]>;
  /** Ensure the given users exist; returns the target user id per email. */
  ensureUsers(users: MappedUser[]): Promise<{ ids: Map<string, string>; inserted: number }>;
  insertWaitTimes(rows: MappedWaitTime[]): Promise<number>;
  insertReportFlags(rows: MappedReportFlag[]): Promise<number>;
  insertSubscriptions(rows: MappedSubscription[]): Promise<number>;
  insertPreferences(rows: MappedPreference[]): Promise<number>;
}

export interface StageCounts {
  total: number;
  migrated: number;
  skipped: number;
}

export interface NotMigratedEntry {
  table: "wait_times" | "report_flags" | "notification_subscriptions" | "notification_preferences" | "users";
  id: string;
  reason: string;
}

export interface CheckpointResolutionCounts {
  exact: number;
  normalized: number;
  ambiguous: number;
  unresolved: number;
}

export interface MigrationReport {
  source: DeployCensus;
  target: { airports: number; checkpoints: number };
  waitReports: StageCounts;
  reportFlags: StageCounts;
  subscriptions: StageCounts;
  userPreferences: StageCounts;
  users: StageCounts;
  compatUsers: { labels: number };
  checkpointResolution: CheckpointResolutionCounts;
  perAirport: Array<{ airportCode: string; waitReports: number; subscriptions: number }>;
  warnings: Array<{ message: string; count: number }>;
  notMigrated: NotMigratedEntry[];
  writes: {
    users: number;
    waitTimes: number;
    reportFlags: number;
    subscriptions: number;
    preferences: number;
  };
  idempotentReRun: boolean;
}

export interface MigrateOptions {
  batchSize?: number;
  waitReportPageSize?: number;
}

class WarningCollector {
  private counts = new Map<string, number>();

  add(message: string): void {
    this.counts.set(message, (this.counts.get(message) ?? 0) + 1);
  }

  listed(): Array<{ message: string; count: number }> {
    return [...this.counts.entries()]
      .map(([message, count]) => ({ message, count }))
      .sort((a, b) => b.count - a.count || a.message.localeCompare(b.message));
  }
}

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Write-nothing sink for `--dry-run` previews. It resolves against the seed
 * catalog (the rows the target database holds after seeding) and reports the
 * counts a first run against an empty target would produce.
 */
export class DryRunSink implements MigrationSink {
  async readAirports(): Promise<TargetAirport[]> {
    const catalog = loadSeedCatalog();
    return catalog.airports.map((airport) => ({
      id: `dryrun-apt-${airport.code.toUpperCase()}`,
      code: airport.code.toUpperCase(),
    }));
  }

  async readCheckpoints(): Promise<TargetCheckpoint[]> {
    const catalog = loadSeedCatalog();
    const rows: TargetCheckpoint[] = [];
    for (const [airportCode, checkpoints] of Object.entries(catalog.checkpoints)) {
      checkpoints.forEach((checkpoint, index) => {
        rows.push({
          id: `dryrun-cp-${airportCode}-${index}`,
          name: checkpoint.name,
          code: checkpoint.code,
          airportId: `dryrun-apt-${airportCode}`,
          airportCode,
        });
      });
    }
    return rows;
  }

  async ensureUsers(users: MappedUser[]): Promise<{ ids: Map<string, string>; inserted: number }> {
    return { ids: new Map(users.map((user) => [user.email, user.id])), inserted: users.length };
  }

  async insertWaitTimes(rows: MappedWaitTime[]): Promise<number> {
    return rows.length;
  }

  async insertReportFlags(rows: MappedReportFlag[]): Promise<number> {
    return rows.length;
  }

  async insertSubscriptions(rows: MappedSubscription[]): Promise<number> {
    return rows.length;
  }

  async insertPreferences(rows: MappedPreference[]): Promise<number> {
    return rows.length;
  }
}

export async function migrateDeployData(
  reader: DeploySourceReader,
  sink: MigrationSink,
  options: MigrateOptions = {},
): Promise<MigrationReport> {
  const pageSize = options.waitReportPageSize ?? 500;
  const batchSize = options.batchSize ?? 200;
  const warnings = new WarningCollector();
  const notMigrated: NotMigratedEntry[] = [];

  const census = await reader.census();

  const [targetAirports, targetCheckpoints] = await Promise.all([
    sink.readAirports(),
    sink.readCheckpoints(),
  ]);
  const airportIdByCode = new Map(targetAirports.map((airport) => [airport.code.toUpperCase(), airport.id]));
  const checkpointsByAirport = new Map<string, TargetCheckpoint[]>();
  for (const checkpoint of targetCheckpoints) {
    const code = checkpoint.airportCode.toUpperCase();
    const list = checkpointsByAirport.get(code) ?? [];
    list.push(checkpoint);
    checkpointsByAirport.set(code, list);
  }

  const reports: DeployWaitReportRow[] = [];
  let afterId: string | null = null;
  for (;;) {
    const page = await reader.readWaitReports(afterId, pageSize);
    if (page.length === 0) break;
    reports.push(...page);
    afterId = page[page.length - 1].id;
    if (page.length < pageSize) break;
  }
  const deployFlags = await reader.readReportFlags();
  const deploySubscriptions = await reader.readSubscriptions();
  const deployPreferences = await reader.readUserPreferences();
  const deployUsers = await reader.readUsers();

  const labels = new Set<string>();
  for (const report of reports) {
    const reporter = report.reporter?.trim();
    if (reporter) labels.add(reporter);
  }
  for (const subscription of deploySubscriptions) {
    const label = subscription.userId?.trim();
    if (label) labels.add(label);
  }
  const specs = new Map<string, ReturnType<typeof compatUserSpec>>();
  for (const label of labels) {
    const spec = compatUserSpec(label);
    specs.set(label, spec);
    for (const warning of spec.warnings) warnings.add(warning);
  }

  const now = new Date();
  const usersToEnsure: MappedUser[] = [];
  for (const spec of specs.values()) {
    usersToEnsure.push({
      id: spec.id,
      email: spec.email,
      displayName: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  const prodUsers: MappedUser[] = [];
  for (const row of deployUsers) {
    const mapped = mapDeployUser(row);
    for (const warning of mapped.warnings) warnings.add(warning);
    if (mapped.value === null) {
      notMigrated.push({ table: "users", id: String(row.id), reason: "unusable email" });
      continue;
    }
    prodUsers.push(mapped.value);
    usersToEnsure.push(mapped.value);
  }
  const ensured = await sink.ensureUsers(usersToEnsure);
  const userIdByLabel = new Map<string, string>();
  for (const [label, spec] of specs) {
    const userId = ensured.ids.get(spec.email);
    if (userId) {
      userIdByLabel.set(label, userId);
      continue;
    }
    warnings.add(`compat user for label "${label}" could not be resolved in the target`);
  }

  const flagsByReport = new Map<string, DeployReportFlagRow[]>();
  for (const flag of deployFlags) {
    const list = flagsByReport.get(flag.reportId) ?? [];
    list.push(flag);
    flagsByReport.set(flag.reportId, list);
  }

  const waitTimes: MappedWaitTime[] = [];
  const reportFlags: MappedReportFlag[] = [];
  const resolution: CheckpointResolutionCounts = { exact: 0, normalized: 0, ambiguous: 0, unresolved: 0 };
  const waitReportsByAirport = new Map<string, number>();
  let syntheticFlagRows = 0;
  let skippedFlagRows = 0;

  for (const report of reports) {
    const airportCode = report.airport.trim().toUpperCase();
    const candidates = checkpointsByAirport.get(airportCode) ?? [];
    if (!airportIdByCode.has(airportCode) || candidates.length === 0) {
      resolution.unresolved += 1;
      skippedFlagRows += (flagsByReport.get(report.id) ?? []).length;
      notMigrated.push({
        table: "wait_times",
        id: report.id,
        reason: `airport ${airportCode} is not in the target catalog`,
      });
      continue;
    }
    const resolved = resolveCheckpointName(
      report.checkpoint,
      candidates.map((checkpoint) => checkpoint.name),
    );
    resolution[resolved.resolution] += 1;
    const checkpoint = resolved.name
      ? candidates.find((candidate) => candidate.name.trim() === resolved.name!.trim())
      : undefined;
    if (!checkpoint) {
      skippedFlagRows += (flagsByReport.get(report.id) ?? []).length;
      notMigrated.push({
        table: "wait_times",
        id: report.id,
        reason: `checkpoint "${report.checkpoint}" is ${resolved.resolution} in the target catalog`,
      });
      continue;
    }

    const prodFlags = flagsByReport.get(report.id) ?? [];
    const mappedFlags: MappedReportFlag[] = prodFlags.map((flag) => {
      const reason = mapDeployFlagReason(flag.reason);
      for (const warning of reason.warnings) warnings.add(warning);
      return {
        id: migratedFlagId(report.id, flag.sessionId),
        reportId: report.id,
        reason: reason.value.reason,
        note: reason.value.note,
        sessionId: flag.sessionId,
        createdAt: flag.createdAt,
      };
    });
    if (reportNeedsSyntheticFlag(prodFlags.length, report.moderationStatus)) {
      const reason = mapDeployFlagReason(report.flagReason);
      for (const warning of reason.warnings) warnings.add(warning);
      const sessionId = `prod-noflag-${report.id}`;
      mappedFlags.push({
        id: migratedFlagId(report.id, sessionId),
        reportId: report.id,
        reason: reason.value.reason,
        note: reason.value.note,
        sessionId,
        createdAt: report.flaggedAt ?? report.createdAt,
      });
      syntheticFlagRows += 1;
      warnings.add(
        `report ${report.id} was flagged without a session row; materialized one deterministic flag row`,
      );
    }
    const counted = flagCountForReport(mappedFlags.length, report.moderationStatus);
    for (const warning of counted.warnings) warnings.add(warning);

    const reporter = report.reporter?.trim();
    const userId = reporter ? userIdByLabel.get(reporter) ?? null : null;
    if (reporter && !userId) {
      warnings.add(`reporter "${reporter}" has no target user; report ${report.id} migrated without attribution`);
    }

    waitTimes.push({
      id: report.id,
      checkpointId: checkpoint.id,
      minutes: report.waitMinutes,
      source: "crowd",
      reportType: "standard",
      reportedAt: report.createdAt,
      createdAt: report.createdAt,
      updatedAt: report.createdAt,
      userId,
      flagCount: counted.value,
    });
    reportFlags.push(...mappedFlags);
    waitReportsByAirport.set(airportCode, (waitReportsByAirport.get(airportCode) ?? 0) + 1);
  }

  const subscriptions: MappedSubscription[] = [];
  const subscriptionsByAirport = new Map<string, number>();
  for (const subscription of deploySubscriptions) {
    const airportCode = subscription.airportCode.trim().toUpperCase();
    const airportId = airportIdByCode.get(airportCode);
    if (!airportId) {
      notMigrated.push({
        table: "notification_subscriptions",
        id: subscription.id,
        reason: `airport ${airportCode} is not in the target catalog`,
      });
      continue;
    }
    const label = subscription.userId?.trim();
    const userId = label ? userIdByLabel.get(label) ?? null : null;
    if (label && !userId) {
      warnings.add(`subscription ${subscription.id} has no resolvable user; imported without a user link`);
    }
    if (
      subscription.updatedAt &&
      subscription.createdAt &&
      subscription.updatedAt.getTime() !== subscription.createdAt.getTime()
    ) {
      warnings.add(
        `subscription ${subscription.id} changed after creation; the target schema has no updatedAt column`,
      );
    }
    subscriptions.push({
      id: subscription.id,
      endpoint: subscription.endpoint,
      keys: JSON.stringify({ p256dh: subscription.p256dh, auth: subscription.auth }),
      airportId,
      userId,
      createdAt: subscription.createdAt,
    });
    subscriptionsByAirport.set(airportCode, (subscriptionsByAirport.get(airportCode) ?? 0) + 1);
  }

  const preferences: MappedPreference[] = [];
  for (const row of deployPreferences) {
    const mapped = mapDeployUserPreference(row);
    for (const warning of mapped.warnings) warnings.add(warning);
    preferences.push(mapped.value);
  }

  let insertedWaitTimes = 0;
  for (const batch of chunk(waitTimes, batchSize)) {
    insertedWaitTimes += await sink.insertWaitTimes(batch);
  }
  let insertedReportFlags = 0;
  for (const batch of chunk(reportFlags, batchSize)) {
    insertedReportFlags += await sink.insertReportFlags(batch);
  }
  let insertedSubscriptions = 0;
  for (const batch of chunk(subscriptions, batchSize)) {
    insertedSubscriptions += await sink.insertSubscriptions(batch);
  }
  let insertedPreferences = 0;
  for (const batch of chunk(preferences, batchSize)) {
    insertedPreferences += await sink.insertPreferences(batch);
  }

  const airportCodes = new Set<string>([
    ...waitReportsByAirport.keys(),
    ...subscriptionsByAirport.keys(),
  ]);
  const writes = {
    users: ensured.inserted,
    waitTimes: insertedWaitTimes,
    reportFlags: insertedReportFlags,
    subscriptions: insertedSubscriptions,
    preferences: insertedPreferences,
  };
  const migratedRows =
    waitTimes.length +
    reportFlags.length +
    subscriptions.length +
    preferences.length +
    prodUsers.length;
  const writtenRows = Object.values(writes).reduce((total, count) => total + count, 0);

  return {
    source: census,
    target: { airports: targetAirports.length, checkpoints: targetCheckpoints.length },
    waitReports: {
      total: reports.length,
      migrated: waitTimes.length,
      skipped: reports.length - waitTimes.length,
    },
    reportFlags: {
      total: deployFlags.length + syntheticFlagRows,
      migrated: reportFlags.length,
      skipped: skippedFlagRows,
    },
    subscriptions: {
      total: deploySubscriptions.length,
      migrated: subscriptions.length,
      skipped: deploySubscriptions.length - subscriptions.length,
    },
    userPreferences: {
      total: deployPreferences.length,
      migrated: preferences.length,
      skipped: deployPreferences.length - preferences.length,
    },
    users: {
      total: deployUsers.length,
      migrated: prodUsers.length,
      skipped: deployUsers.length - prodUsers.length,
    },
    compatUsers: { labels: specs.size },
    checkpointResolution: resolution,
    perAirport: [...airportCodes]
      .map((airportCode) => ({
        airportCode,
        waitReports: waitReportsByAirport.get(airportCode) ?? 0,
        subscriptions: subscriptionsByAirport.get(airportCode) ?? 0,
      }))
      .sort((a, b) => a.airportCode.localeCompare(b.airportCode)),
    warnings: warnings.listed(),
    notMigrated,
    writes,
    idempotentReRun: migratedRows > 0 && writtenRows === 0,
  };
}
