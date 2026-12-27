// Wait-time aggregation for the dashboard surface (TIR-336).
//
// Pure core, DB-free: reports are { minutes, reportedAt } rows; everything
// else (hour/day of-week bucketing in the airport's local timezone, overall
// stats, percentiles, 3h trend windows, cross-airport summary) is derived
// here so it can be unit-tested without a database. Buckets with no reports
// return null stats instead of fabricated zeros - same no-fabrication rule
// as the forecast surface.

const MS_PER_HOUR = 60 * 60 * 1000;

export const TREND_WINDOW_MS = 3 * MS_PER_HOUR;
export const TREND_THRESHOLD_MINUTES = 5;

export interface WaitReportInput {
  minutes: number;
  reportedAt: Date | string;
}

export interface StatisticsThresholds {
  average: number;
  percentiles: number;
  patterns: number;
  dayOfWeek: number;
  trends: number;
}

function readThreshold(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const STATISTICS_THRESHOLDS: StatisticsThresholds = {
  average: readThreshold("FLYBY_MIN_REPORTS_FOR_AVERAGE", 5),
  percentiles: readThreshold("FLYBY_MIN_REPORTS_FOR_PERCENTILES", 10),
  patterns: readThreshold("FLYBY_MIN_REPORTS_FOR_PATTERNS", 30),
  dayOfWeek: readThreshold("FLYBY_MIN_REPORTS_FOR_DAY_OF_WEEK", 50),
  trends: readThreshold("FLYBY_MIN_REPORTS_FOR_TRENDS", 30),
};

export const MIN_REPORTS_FOR_AVERAGE = STATISTICS_THRESHOLDS.average;
export const MIN_REPORTS_FOR_PERCENTILES = STATISTICS_THRESHOLDS.percentiles;
export const MIN_REPORTS_FOR_PATTERNS = STATISTICS_THRESHOLDS.patterns;
export const MIN_REPORTS_FOR_TRENDS = STATISTICS_THRESHOLDS.trends;
export const MIN_REPORTS_FOR_STATS = MIN_REPORTS_FOR_AVERAGE;

export const FRESHNESS_THRESHOLD_MINUTES = 30;
export const FRESHNESS_THRESHOLD_MS = FRESHNESS_THRESHOLD_MINUTES * 60 * 1000;

export function freshnessCategoryFor({
  sampleSize,
  latestReportedAt,
  now = Date.now(),
}: {
  sampleSize: number;
  latestReportedAt: string | null;
  now?: number | Date;
}): FreshnessCategory {
  if (!Number.isFinite(sampleSize) || sampleSize <= 0) return "waiting";
  const at = latestReportedAt === null ? NaN : Date.parse(latestReportedAt);
  if (!Number.isFinite(at)) return "historical";
  const nowMs = now instanceof Date ? now.getTime() : now;
  return nowMs - at <= FRESHNESS_THRESHOLD_MS ? "live" : "historical";
}

export function insufficientStatisticsMessage(sampleSize: number, threshold: number): string {
  const reports = sampleSize === 1 ? "report" : "reports";
  return `Insufficient data for statistical analysis (${sampleSize} ${reports}, need ${threshold})`;
}

export interface BucketStats {
  averageMinutes: number | null;
  p50Minutes: number | null;
  p90Minutes: number | null;
  p95Minutes: number | null;
  sampleSize: number;
}

export interface WaitStatsResult {
  timezone: string;
  sampleSize: number;
  latestWaitMinutes: number | null;
  latestReportedAt: string | null;
  reportAgeMinutes: number | null;
  thresholds: StatisticsThresholds;
  overall: BucketStats;
  byHourOfDay: Array<{ hour: number } & BucketStats>;
  byDayOfWeek: Array<{ day: number } & BucketStats>;
}

export interface TrendSummary {
  direction: "up" | "down" | "flat" | null;
  currentAverageMinutes: number | null;
  previousAverageMinutes: number | null;
  currentSampleSize: number;
  previousSampleSize: number;
  windowHours: number;
  insufficientDataMessage: string | null;
}

export type FreshnessCategory = "live" | "historical" | "waiting";

export interface AirportSummary {
  airport: string;
  airportName: string;
  timezone: string;
  latestWaitMinutes: number | null;
  latestReportedAt: string | null;
  reportAgeMinutes: number | null;
  sampleSize: number;
  freshnessCategory: FreshnessCategory;
  trend: TrendSummary;
}

export interface WaitTimesSummaryGroups {
  live: AirportSummary[];
  historical: AirportSummary[];
  waiting: AirportSummary[];
}

export interface WaitTimesSummary {
  airportCount: number;
  airportsWithData: number;
  thresholds: StatisticsThresholds;
  airports: AirportSummary[];
  groups: WaitTimesSummaryGroups;
}

export function refreshWaitTimesSummaryFreshness(
  summary: WaitTimesSummary,
  now: Date | number = Date.now(),
): WaitTimesSummary {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const airports = summary.airports.map((row) => {
    const reportedAtMs = row.latestReportedAt === null ? NaN : Date.parse(row.latestReportedAt);
    return {
      ...row,
      reportAgeMinutes: Number.isFinite(reportedAtMs)
        ? Math.max(0, Math.round((nowMs - reportedAtMs) / 60000))
        : null,
      freshnessCategory: freshnessCategoryFor({
        sampleSize: row.sampleSize,
        latestReportedAt: row.latestReportedAt,
        now: nowMs,
      }),
    };
  });
  const groups: WaitTimesSummaryGroups = { live: [], historical: [], waiting: [] };
  for (const row of airports) {
    groups[row.freshnessCategory].push(row);
  }
  return { ...summary, airports, groups };
}

// Nearest-rank percentile over a sorted array; null for empty input.
export function percentileOf(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.ceil((q / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, idx))];
}

export function bucketStats(minutes: number[]): BucketStats {
  if (minutes.length === 0) {
    return {
      averageMinutes: null,
      p50Minutes: null,
      p90Minutes: null,
      p95Minutes: null,
      sampleSize: 0,
    };
  }
  const sorted = [...minutes].sort((a, b) => a - b);
  const average = Math.round((sorted.reduce((sum, m) => sum + m, 0) / sorted.length) * 10) / 10;
  return {
    averageMinutes: average,
    p50Minutes: percentileOf(sorted, 50),
    p90Minutes: percentileOf(sorted, 90),
    p95Minutes: percentileOf(sorted, 95),
    sampleSize: minutes.length,
  };
}

function hourFormatter(timezone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: timezone || "UTC", hour: "numeric", hour12: false });
  } catch {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false });
  }
}

function weekdayFormatter(timezone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: timezone || "UTC", weekday: "short" });
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "short" });
  }
}

function localHourOf(date: Date, fmt: Intl.DateTimeFormat): number {
  const parts = fmt.formatToParts(date);
  const hourPart = parts.find((p) => p.type === "hour");
  let hour = hourPart ? parseInt(hourPart.value, 10) : date.getUTCHours();
  if (hour === 24) hour = 0;
  if (isNaN(hour) || hour < 0 || hour > 23) hour = date.getUTCHours();
  return hour;
}

const DOW_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function suppressStats(stats: BucketStats): BucketStats {
  return {
    ...stats,
    averageMinutes: null,
    p50Minutes: null,
    p90Minutes: null,
    p95Minutes: null,
  };
}

// Per-airport aggregation. Every bucket is present in the output (24 hours,
// 7 days) with null stats where no samples landed, so dashboards can render
// the full grid without special-casing gaps. `now` is the reference instant
// used for reportAgeMinutes (defaults to the current time).
export function computeWaitStats(
  timezone: string,
  reports: WaitReportInput[],
  now: Date | number = Date.now(),
): WaitStatsResult {
  const tz = timezone || "UTC";
  const nowMs = now instanceof Date ? now.getTime() : now;
  const hourFmt = hourFormatter(tz);
  const dayFmt = weekdayFormatter(tz);
  const byHour: number[][] = Array.from({ length: 24 }, () => []);
  const byDay: number[][] = Array.from({ length: 7 }, () => []);
  const all: number[] = [];
  let latestReportedAtMs: number | null = null;
  let latestWaitMinutes: number | null = null;
  for (const report of reports ?? []) {
    const at = report.reportedAt instanceof Date ? report.reportedAt : new Date(report.reportedAt);
    if (!Number.isFinite(at.getTime())) continue;
    if (!Number.isFinite(report.minutes)) continue;
    all.push(report.minutes);
    if (latestReportedAtMs === null || at.getTime() > latestReportedAtMs) {
      latestReportedAtMs = at.getTime();
      latestWaitMinutes = report.minutes;
    }
    byHour[localHourOf(at, hourFmt)].push(report.minutes);
    const dayIndex = DOW_INDEX[dayFmt.format(at)];
    byDay[dayIndex === undefined ? at.getUTCDay() : dayIndex].push(report.minutes);
  }
  const overallStats = bucketStats(all);
  const enoughAverage = all.length >= STATISTICS_THRESHOLDS.average;
  const enoughPercentiles = all.length >= STATISTICS_THRESHOLDS.percentiles;
  const enoughPatterns = all.length >= STATISTICS_THRESHOLDS.patterns;
  const enoughDayOfWeek = all.length >= STATISTICS_THRESHOLDS.dayOfWeek;
  return {
    timezone: tz,
    sampleSize: all.length,
    latestWaitMinutes,
    latestReportedAt: latestReportedAtMs === null ? null : new Date(latestReportedAtMs).toISOString(),
    reportAgeMinutes:
      latestReportedAtMs === null ? null : Math.max(0, Math.round((nowMs - latestReportedAtMs) / 60000)),
    thresholds: STATISTICS_THRESHOLDS,
    overall: {
      ...(enoughAverage ? overallStats : suppressStats(overallStats)),
      p50Minutes: enoughPercentiles ? overallStats.p50Minutes : null,
      p90Minutes: enoughPercentiles ? overallStats.p90Minutes : null,
      p95Minutes: enoughPercentiles ? overallStats.p95Minutes : null,
    },
    byHourOfDay: byHour.map((minutes, hour) => ({
      hour,
      ...(enoughPatterns ? bucketStats(minutes) : suppressStats(bucketStats(minutes))),
    })),
    byDayOfWeek: byDay.map((minutes, day) => ({
      day,
      ...(enoughDayOfWeek ? bucketStats(minutes) : suppressStats(bucketStats(minutes))),
    })),
  };
}

function windowAverage(minutes: number[]): number | null {
  if (minutes.length === 0) return null;
  return Math.round((minutes.reduce((sum, m) => sum + m, 0) / minutes.length) * 10) / 10;
}

export { windowAverage };
// Cross-airport summary. `airports` is code/name/timezone per airport (all
// supported airports are included, even with zero reports - dashboards need
// the full grid). `reports` is a Map of airport code -> report rows; now is
// the reference instant.
export function computeWaitTimesSummary(
  now: Date | number,
  airports: Array<{ code: string; name: string; timezone: string | null }>,
  reports: Map<string, WaitReportInput[]>,
): WaitTimesSummary {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const rows = airports.map((airport) => {
    const samples = (reports.get(airport.code) ?? [])
      .map((r) => ({ minutes: r.minutes, at: r.reportedAt instanceof Date ? r.reportedAt : new Date(r.reportedAt) }))
      .filter((r) => Number.isFinite(r.at.getTime()) && Number.isFinite(r.minutes));
    let latest: { minutes: number; at: Date } | null = null;
    for (const r of samples) {
      if (!latest || r.at > latest.at) latest = r;
    }
    const current: number[] = [];
    const previous: number[] = [];
    for (const r of samples) {
      const age = nowMs - r.at.getTime();
      if (age >= 0 && age < TREND_WINDOW_MS) current.push(r.minutes);
      else if (age >= TREND_WINDOW_MS && age < 2 * TREND_WINDOW_MS) previous.push(r.minutes);
    }
    const currentAverageMinutes = windowAverage(current);
    const previousAverageMinutes = windowAverage(previous);
    let direction: TrendSummary["direction"] = null;
    if (currentAverageMinutes !== null && previousAverageMinutes !== null) {
      const delta = currentAverageMinutes - previousAverageMinutes;
      direction = delta >= TREND_THRESHOLD_MINUTES ? "up" : delta <= -TREND_THRESHOLD_MINUTES ? "down" : "flat";
    }
    const enough =
      current.length >= STATISTICS_THRESHOLDS.trends &&
      previous.length >= STATISTICS_THRESHOLDS.trends;
    const trendSampleSize = Math.min(current.length, previous.length);
    const latestReportedAt = latest ? latest.at.toISOString() : null;
    return {
      airport: airport.code,
      airportName: airport.name,
      timezone: airport.timezone || "UTC",
      latestWaitMinutes: latest ? latest.minutes : null,
      latestReportedAt,
      reportAgeMinutes: latest ? Math.max(0, Math.round((nowMs - latest.at.getTime()) / 60000)) : null,
      sampleSize: samples.length,
      freshnessCategory: freshnessCategoryFor({
        sampleSize: samples.length,
        latestReportedAt,
        now: nowMs,
      }),
      trend: {
        direction: enough ? direction : null,
        currentAverageMinutes: enough ? currentAverageMinutes : null,
        previousAverageMinutes: enough ? previousAverageMinutes : null,
        currentSampleSize: current.length,
        previousSampleSize: previous.length,
        windowHours: TREND_WINDOW_MS / MS_PER_HOUR,
        insufficientDataMessage: enough
          ? null
          : insufficientStatisticsMessage(trendSampleSize, STATISTICS_THRESHOLDS.trends),
      },
    };
  });
  const withData = rows.filter((a) => a.sampleSize > 0).length;
  const groups: WaitTimesSummaryGroups = { live: [], historical: [], waiting: [] };
  for (const row of rows) {
    groups[row.freshnessCategory].push(row);
  }
  return {
    airportCount: rows.length,
    airportsWithData: withData,
    thresholds: STATISTICS_THRESHOLDS,
    airports: rows,
    groups,
  };
}
