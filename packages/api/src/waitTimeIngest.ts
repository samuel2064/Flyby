// Security Wait Times API ingestion (TIR-2025).
//
// Integrates the Security Wait Times public API (CC BY 4.0) as an official
// wait-time data source for pilot airports. Never presents modelled estimates
// as live measurements. Reuses existing WaitTime/Checkpoint/Prisma
// infrastructure - no new tables, no new credentials, no new services.
//
// Source: https://securitywaittimes.com/data/
// License: CC BY 4.0 - credit "Security Wait Times" with a link
// Endpoint: GET https://securitywaittimes.com/wp-json/swt/v1/wait?iata=XXXX
// Cache hint: 60 seconds for /wait endpoint
// Auth: none required, CORS enabled

import { prisma } from "./prisma";
import { invalidateWaitStatsCaches } from "./waitStatsRoutes";

const SECURITY_WAIT_TIMES_BASE = "https://securitywaittimes.com/wp-json/swt/v1/wait";

// Pilot airports with live operator feeds on Security Wait Times.
// All six exist in the Flyby seed data (LGA added to seed.ts).
export const OFFICIAL_PILOT_AIRPORTS = ["JFK", "EWR", "LGA", "DTW", "PDX", "PHX"] as const;

// In-memory cache keyed by airport code, respects 60-second cache hint.
const ingestCache = new Map<
  string,
  { expiresAt: number; payload: IngestResult[] }
>();

export interface IngestResult {
  airportCode: string;
  checkpointCode: string;
  minutes: number;
  reportType: "standard" | "precheck";
  source: "official-live" | "official-modelled";
  reportedAt: string; // ISO 8601 UTC
  measurement: "live" | "modelled";
  providerRefreshedAt: string; // ISO 8601 UTC - when the provider refreshed
  inserted: boolean;
  skipped?: string;
}

// Parse Security Wait Times timestamps. Handles two formats:
//   "YYYY-MM-DD HH:MM:SS" (space separator, no T, no Z) - from updated_at
//   "YYYY-MM-DDTHH:MM:SS+00:00" (ISO 8601 with offset) - from generated_at
export function parseSwtTimestamp(ts: string | null): Date | null {
  if (!ts) return null;
  const trimmed = ts.trim();
  // Already valid ISO 8601 (contains T and either Z or +/- offset)
  if (/T/.test(trimmed) && (/Z$/.test(trimmed) || /[+-]\d{2}:\d{2}$/.test(trimmed))) {
    const d = new Date(trimmed);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  // Security Wait Times "YYYY-MM-DD HH:MM:SS" -> add T and Z
  const normalized = trimmed.replace(" ", "T") + "Z";
  const d = new Date(normalized);
  return Number.isFinite(d.getTime()) ? d : null;
}

// Determine source tag from measurement field. Modelled estimates are never
// tagged as live.
export function sourceTag(measurement: string): "official-live" | "official-modelled" {
  return measurement === "live" ? "official-live" : "official-modelled";
}

interface SwtAirportResponse {
  airport: {
    standard_minutes: number | null;
    precheck_minutes: number | null;
    measurement: string;
    precheck_measurement: string;
    updated_at: string | null;
  };
  generated_at: string | null;
}

export async function ingestOfficialWaitTimes(): Promise<IngestResult[]> {
  const now = Date.now();
  const results: IngestResult[] = [];

  for (const code of OFFICIAL_PILOT_AIRPORTS) {
    const cached = ingestCache.get(code);
    if (cached && cached.expiresAt > now) {
      results.push(...cached.payload);
      continue;
    }

    const airportResults = await ingestSingleAirport(code);
    ingestCache.set(code, {
      expiresAt: now + 60 * 1000,
      payload: airportResults,
    });
    results.push(...airportResults);
  }

  // Invalidate aggregate caches so dashboard reflects new official data
  invalidateWaitStatsCaches();
  return results;
}

async function ingestSingleAirport(code: string): Promise<IngestResult[]> {
  const results: IngestResult[] = [];

  try {
    const res = await fetch(`${SECURITY_WAIT_TIMES_BASE}?iata=${code}`, {
      headers: { Accept: "application/json" },
      // Respect cache hint: revalidate at most once per 60 seconds
      cache: "no-cache",
    });

    if (!res.ok) {
      results.push({
        airportCode: code,
        checkpointCode: "CHK-MAIN",
        minutes: 0,
        reportType: "standard",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: new Date().toISOString(),
        inserted: false,
        skipped: `HTTP ${res.status}`,
      });
      return results;
    }

    const data = (await res.json()) as SwtAirportResponse;
    const airport = data.airport;
    if (!airport) {
      results.push({
        airportCode: code,
        checkpointCode: "CHK-MAIN",
        minutes: 0,
        reportType: "standard",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: new Date().toISOString(),
        inserted: false,
        skipped: "no airport data",
      });
      return results;
    }

    // Find the airport in our database
    const dbAirport = await prisma.airport.findUnique({ where: { code } });
    if (!dbAirport) {
      results.push({
        airportCode: code,
        checkpointCode: "CHK-MAIN",
        minutes: 0,
        reportType: "standard",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: new Date().toISOString(),
        inserted: false,
        skipped: "airport not in database",
      });
      return results;
    }

    // Use the main checkpoint for airport-level wait times
    const checkpoint = await prisma.checkpoint.findFirst({
      where: { airportId: dbAirport.id, code: "CHK-MAIN" },
    });
    if (!checkpoint) {
      results.push({
        airportCode: code,
        checkpointCode: "CHK-MAIN",
        minutes: 0,
        reportType: "standard",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: new Date().toISOString(),
        inserted: false,
        skipped: "checkpoint CHK-MAIN not found",
      });
      return results;
    }

    const providerRefreshedAt = parseSwtTimestamp(data.generated_at);
    const observationAt = parseSwtTimestamp(airport.updated_at);

    // Ingest standard lane wait time
    if (
      airport.standard_minutes !== null &&
      airport.standard_minutes !== undefined &&
      airport.measurement !== "unavailable"
    ) {
      const reportedAt = observationAt ?? new Date();
      // Deduplicate: check if an official report already exists for this
      // checkpoint + reportType within the same observation minute.
      const existing = await prisma.waitTime.findFirst({
        where: {
          checkpointId: checkpoint.id,
          reportType: "standard",
          source: { startsWith: "official" },
          reportedAt: {
            gte: new Date(reportedAt.getTime() - 60000),
            lte: new Date(reportedAt.getTime() + 60000),
          },
        },
      });
      if (!existing) {
        await prisma.waitTime.create({
          data: {
            checkpointId: checkpoint.id,
            minutes: airport.standard_minutes,
            source: sourceTag(airport.measurement),
            reportType: "standard",
            reportedAt,
            userId: null,
          },
        });
        results.push({
          airportCode: code,
          checkpointCode: checkpoint.code,
          minutes: airport.standard_minutes,
          reportType: "standard",
          source: sourceTag(airport.measurement),
          reportedAt: reportedAt.toISOString(),
          measurement: airport.measurement === "live" ? "live" : "modelled",
          providerRefreshedAt: providerRefreshedAt
            ? providerRefreshedAt.toISOString()
            : new Date().toISOString(),
          inserted: true,
        });
      } else {
        results.push({
          airportCode: code,
          checkpointCode: checkpoint.code,
          minutes: airport.standard_minutes,
          reportType: "standard",
          source: sourceTag(airport.measurement),
          reportedAt: reportedAt.toISOString(),
          measurement: airport.measurement === "live" ? "live" : "modelled",
          providerRefreshedAt: providerRefreshedAt
            ? providerRefreshedAt.toISOString()
            : new Date().toISOString(),
          inserted: false,
          skipped: "duplicate timestamp",
        });
      }
    } else {
      results.push({
        airportCode: code,
        checkpointCode: checkpoint.code,
        minutes: 0,
        reportType: "standard",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: providerRefreshedAt
          ? providerRefreshedAt.toISOString()
          : new Date().toISOString(),
        inserted: false,
        skipped: `standard unavailable (measurement=${airport.measurement})`,
      });
    }

    // Ingest PreCheck lane wait time
    if (
      airport.precheck_minutes !== null &&
      airport.precheck_minutes !== undefined &&
      airport.precheck_measurement !== "unavailable"
    ) {
      const reportedAt = observationAt ?? new Date();
      // Deduplicate: check if an official report already exists for this
      // checkpoint + reportType within the same observation minute.
      const existing = await prisma.waitTime.findFirst({
        where: {
          checkpointId: checkpoint.id,
          reportType: "precheck",
          source: { startsWith: "official" },
          reportedAt: {
            gte: new Date(reportedAt.getTime() - 60000),
            lte: new Date(reportedAt.getTime() + 60000),
          },
        },
      });
      if (!existing) {
        await prisma.waitTime.create({
          data: {
            checkpointId: checkpoint.id,
            minutes: airport.precheck_minutes,
            source: sourceTag(airport.precheck_measurement),
            reportType: "precheck",
            reportedAt,
            userId: null,
          },
        });
        results.push({
          airportCode: code,
          checkpointCode: checkpoint.code,
          minutes: airport.precheck_minutes,
          reportType: "precheck",
          source: sourceTag(airport.precheck_measurement),
          reportedAt: reportedAt.toISOString(),
          measurement:
            airport.precheck_measurement === "live" ? "live" : "modelled",
          providerRefreshedAt: providerRefreshedAt
            ? providerRefreshedAt.toISOString()
            : new Date().toISOString(),
          inserted: true,
        });
      } else {
        results.push({
          airportCode: code,
          checkpointCode: checkpoint.code,
          minutes: airport.precheck_minutes,
          reportType: "precheck",
          source: sourceTag(airport.precheck_measurement),
          reportedAt: reportedAt.toISOString(),
          measurement:
            airport.precheck_measurement === "live" ? "live" : "modelled",
          providerRefreshedAt: providerRefreshedAt
            ? providerRefreshedAt.toISOString()
            : new Date().toISOString(),
          inserted: false,
          skipped: "duplicate timestamp",
        });
      }
    } else {
      results.push({
        airportCode: code,
        checkpointCode: checkpoint.code,
        minutes: 0,
        reportType: "precheck",
        source: "official-modelled",
        reportedAt: new Date().toISOString(),
        measurement: "modelled",
        providerRefreshedAt: providerRefreshedAt
          ? providerRefreshedAt.toISOString()
          : new Date().toISOString(),
        inserted: false,
        skipped: `precheck unavailable (measurement=${airport.precheck_measurement})`,
      });
    }
  } catch (err) {
    results.push({
      airportCode: code,
      checkpointCode: "CHK-MAIN",
      minutes: 0,
      reportType: "standard",
      source: "official-modelled",
      reportedAt: new Date().toISOString(),
      measurement: "modelled",
      providerRefreshedAt: new Date().toISOString(),
      inserted: false,
      skipped: err instanceof Error ? err.message : String(err),
    });
  }

  return results;
}

export function clearIngestCache(): void {
  ingestCache.clear();
}
