import { Request, Response } from "express";
import { prisma } from "./prisma";
import { VISIBLE_REPORT_WHERE } from "./waitTimeUtils";
import { errorTotal } from "./metrics";
import {
  computeWaitStats,
  computeWaitTimesSummary,
  refreshWaitTimesSummaryFreshness,
  TREND_WINDOW_MS,
} from "./waitStats";
import type { WaitReportInput, WaitTimesSummary } from "./waitStats";
import { canonicalAirportCompare } from "./airportCanonicalOrder";

// Dashboard data endpoints (TIR-336):
//   GET /api/airports/:code/wait-stats - per-airport aggregate (overall avg +
//     p50/p90, hour-of-day and day-of-week buckets in airport-local time)
//   GET /api/wait-times/summary - cross-airport overview (latest report per
//     airport + 3h-vs-previous-3h trend direction)
// Both are read-only aggregates, compute-on-read with a 5-minute in-memory
// cache. Aggregate data only - no userIds, no raw report rows. Hidden/flagged
// reports are excluded via VISIBLE_REPORT_WHERE; flag-driven exclusions call
// invalidateWaitStatsCaches() so moderation shows up immediately instead of
// after TTL.

export const WAIT_STATS_CACHE_TTL_MS = 5 * 60 * 1000;
export const WAIT_SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;

const waitStatsCache = new Map<string, { expiresAt: number; payload: unknown }>();
type WaitTimesSummaryPayload = WaitTimesSummary & {
  generatedAt: string;
  cacheTtlSeconds: number;
};
let waitSummaryCache: { expiresAt: number; payload: WaitTimesSummaryPayload } | null = null;

export function invalidateWaitStatsCaches(): void {
  waitStatsCache.clear();
  waitSummaryCache = null;
}

export const getAirportWaitStats = async (req: Request, res: Response) => {
  const code = String((req.params.code as string) || (req.params.iataCode as string) || "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    res.status(404).json({ errors: [{ field: "code", message: `Airport not found: ${code}` }] });
    return;
  }
  try {
    const airport = await prisma.airport.findUnique({
      where: { code },
      select: { id: true, code: true, name: true, timezone: true },
    });
    if (!airport) {
      res.status(404).json({ errors: [{ field: "code", message: `Airport not found: ${code}` }] });
      return;
    }

    const now = Date.now();
    const cached = waitStatsCache.get(airport.id);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }

    let reports: Array<{ minutes: number; reportedAt: Date }> = [];
    const rows = await prisma.waitTime.findMany({
      where: { checkpoint: { airportId: airport.id }, ...VISIBLE_REPORT_WHERE },
      select: { minutes: true, reportedAt: true },
    });
    reports = rows.map((r) => ({ minutes: r.minutes, reportedAt: r.reportedAt }));

    const payload = {
      airport: airport.code,
      airportName: airport.name,
      ...computeWaitStats(airport.timezone, reports, now),
      generatedAt: new Date(now).toISOString(),
      cacheTtlSeconds: Math.round(WAIT_STATS_CACHE_TTL_MS / 1000),
    };
    waitStatsCache.set(airport.id, { expiresAt: now + WAIT_STATS_CACHE_TTL_MS, payload });
    res.json(payload);
  } catch (err) {
    console.error("getAirportWaitStats error:", err);
    errorTotal.labels("getAirportWaitStats").inc();
    res.status(500).json({ error: "Database unavailable" });
  }
};

export const getWaitTimesSummary = async (_req: Request, res: Response) => {
  const now = Date.now();
  if (waitSummaryCache && waitSummaryCache.expiresAt > now) {
    res.json(refreshWaitTimesSummaryFreshness(waitSummaryCache.payload, now));
    return;
  }
  try {
    const airports = await prisma.airport.findMany({
      select: { code: true, name: true, timezone: true },
    });
    // Deploy-contract ordering: canonical data-file order, not alphabetical
    // (deploy /api/wait-times/summary iterates its data file in order).
    airports.sort(canonicalAirportCompare);

    // checkpointId -> airportCode so reports group under their airport.
    const checkpoints = await prisma.checkpoint.findMany({
      select: { id: true, airport: { select: { code: true } } },
    });
    const checkpointToAirport = new Map<string, string>();
    for (const cp of checkpoints) {
      checkpointToAirport.set(cp.id, cp.airport.code);
    }

    // Aggregates per checkpoint: count of all visible reports + latest timestamp.
    // Reads O(checkpoints) groups, not O(reports) rows.
    const aggregates = await prisma.waitTime.groupBy({
      by: ["checkpointId"],
      where: VISIBLE_REPORT_WHERE,
      _count: true,
      _max: { reportedAt: true },
    });

    // Total visible report count per airport code (sum across its checkpoints).
    const countByAirport = new Map<string, number>();
    for (const a of aggregates) {
      const code = checkpointToAirport.get(a.checkpointId);
      if (!code) continue;
      countByAirport.set(code, (countByAirport.get(code) ?? 0) + a._count);
    }

    // Latest timestamp per checkpoint (from aggregates).
    const latestAtByCheckpoint = new Map<string, Date>();
    for (const a of aggregates) {
      if (a._max.reportedAt) {
        latestAtByCheckpoint.set(a.checkpointId, new Date(a._max.reportedAt));
      }
    }

    // Trend-window reports: only the last 6h of visible reports. Bounds rows read
    // by recency, not by lifetime report volume.
    const trendWindowStart = new Date(now - 2 * TREND_WINDOW_MS);
    const recentRows = await prisma.waitTime.findMany({
      where: {
        ...VISIBLE_REPORT_WHERE,
        reportedAt: { gte: trendWindowStart },
      },
      select: { minutes: true, reportedAt: true, checkpointId: true },
    });

    // Checkpoints whose latest report predates the trend window need their latest
    // report fetched so latestWaitMinutes/latestReportedAt stay correct.
    const staleCheckpointIds = checkpoints
      .filter((cp) => {
        const latestAt = latestAtByCheckpoint.get(cp.id);
        return latestAt !== undefined && latestAt.getTime() < trendWindowStart.getTime();
      })
      .map((cp) => cp.id);

    const staleLatestByCheckpoint = new Map<string, { minutes: number; reportedAt: Date }>();
    if (staleCheckpointIds.length > 0) {
      const staleRows = await prisma.waitTime.findMany({
        where: {
          checkpointId: { in: staleCheckpointIds },
          ...VISIBLE_REPORT_WHERE,
        },
        select: { checkpointId: true, minutes: true, reportedAt: true },
        orderBy: { reportedAt: "desc" },
      });
      for (const r of staleRows) {
        if (!staleLatestByCheckpoint.has(r.checkpointId)) {
          staleLatestByCheckpoint.set(r.checkpointId, {
            minutes: r.minutes,
            reportedAt: r.reportedAt,
          });
        }
      }
    }

    // Build the reports map for computeWaitTimesSummary: recent reports (trend
    // windows) plus the single latest report per stale checkpoint (latestWaitMinutes).
    const reports = new Map<string, WaitReportInput[]>();
    for (const r of recentRows) {
      const code = checkpointToAirport.get(r.checkpointId);
      if (!code) continue;
      const list = reports.get(code) ?? [];
      list.push({ minutes: r.minutes, reportedAt: r.reportedAt });
      reports.set(code, list);
    }
    for (const [checkpointId, report] of staleLatestByCheckpoint) {
      const code = checkpointToAirport.get(checkpointId);
      if (!code) continue;
      const list = reports.get(code) ?? [];
      list.push({ minutes: report.minutes, reportedAt: report.reportedAt });
      reports.set(code, list);
    }

    const payload = {
      ...computeWaitTimesSummary(now, airports, reports),
      generatedAt: new Date(now).toISOString(),
      cacheTtlSeconds: Math.round(WAIT_SUMMARY_CACHE_TTL_MS / 1000),
    };

    // Override sampleSize with the true aggregate count per airport.
    for (const row of payload.airports) {
      row.sampleSize = countByAirport.get(row.airport) ?? 0;
    }

    waitSummaryCache = { expiresAt: now + WAIT_SUMMARY_CACHE_TTL_MS, payload };
    res.json(payload);
  } catch (err) {
    console.error("getWaitTimesSummary error:", err);
    errorTotal.labels("getWaitTimesSummary").inc();
    res.status(500).json({ error: "Database unavailable" });
  }
};
