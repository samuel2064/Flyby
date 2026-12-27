import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import { invalidateWaitStatsCaches } from "../src/waitStatsRoutes";

const prisma = new PrismaClient();

vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

const PERF_AIRPORTS = 50;
const PERF_CODE_PREFIX = "PF";
const LIVE_AIRPORTS = 20;
const HISTORICAL_AIRPORTS = 10;
const RESPONSE_BUDGET_MS = 500;

function perfCodes(): string[] {
  return Array.from(
    { length: PERF_AIRPORTS },
    (_unused, index) => `${PERF_CODE_PREFIX}${String(index + 1).padStart(2, "0")}`,
  );
}

const REPORTS_PER_AIRPORT = 1000;
// ~1 report every 43 minutes spread across 30 days; only ~8 land in the 6h
// trend window, so the bounded recent-window query is exercised, not a full scan.
const MINUTE_SPREAD = 43;

beforeAll(async () => {
  const now = Date.now();
  for (let index = 0; index < PERF_AIRPORTS; index++) {
    const code = perfCodes()[index];
    const airport = await prisma.airport.create({
      data: {
        code,
        name: `Perf Airport ${index + 1}`,
        city: "Perf City",
        state: "PC",
        country: "US",
        timezone: "UTC",
        checkpoints: { create: { code: "P1", name: "Main", terminal: "T1" } },
      },
      include: { checkpoints: true },
    });
    const checkpointId = airport.checkpoints[0].id;
    if (index < LIVE_AIRPORTS) {
      // Live: one recent report (ensures "live" category).
      await prisma.waitTime.create({
        data: {
          checkpointId,
          minutes: 10,
          source: "crowd",
          reportedAt: new Date(now - 5 * 60 * 1000),
        },
      });
      // 999 reports spread from -1 hour to -30 days.
      const reports = [];
      for (let i = 1; i < REPORTS_PER_AIRPORT; i++) {
        reports.push({
          checkpointId,
          minutes: 5 + (i % 50),
          source: "crowd",
          reportedAt: new Date(now - (60 + i * MINUTE_SPREAD) * 60 * 1000),
        });
      }
      await prisma.waitTime.createMany({ data: reports });
    } else if (index < LIVE_AIRPORTS + HISTORICAL_AIRPORTS) {
      // Historical: all reports older than 30 min.
      const reports = [];
      for (let i = 0; i < REPORTS_PER_AIRPORT; i++) {
        reports.push({
          checkpointId,
          minutes: 5 + (i % 50),
          source: "crowd",
          reportedAt: new Date(now - (60 + i * MINUTE_SPREAD) * 60 * 1000),
        });
      }
      await prisma.waitTime.createMany({ data: reports });
    }
    // Waiting airports: no reports.
  }
});

afterAll(async () => {
  await prisma.airport.deleteMany({ where: { code: { startsWith: PERF_CODE_PREFIX } } });
  invalidateWaitStatsCaches();
  await prisma.$disconnect();
});

describe("GET /api/wait-times/summary at 50 airports", () => {
  it("categorises every airport and answers inside the 500 ms budget", async () => {
    const timings: number[] = [];
    let res: request.Response | undefined;
    for (let run = 0; run < 3; run++) {
      invalidateWaitStatsCaches();
      const startedAt = Date.now();
      res = await request(app).get("/api/wait-times/summary");
      timings.push(Date.now() - startedAt);
    }
    const elapsedMs = [...timings].sort((a, b) => a - b)[1];
    const response = res as request.Response;

    expect(response.status).toBe(200);
    expect(elapsedMs).toBeLessThan(RESPONSE_BUDGET_MS);

    const codes = new Set(perfCodes());
    const rows = (response.body.airports as Array<{ airport: string }>).filter((row) =>
      codes.has(row.airport),
    );
    expect(rows).toHaveLength(PERF_AIRPORTS);

    const groups = response.body.groups as {
      live: Array<{ airport: string; freshnessCategory: string }>;
      historical: Array<{ airport: string; freshnessCategory: string }>;
      waiting: Array<{ airport: string; freshnessCategory: string }>;
    };
    const grouped = [...groups.live, ...groups.historical, ...groups.waiting].filter((row) =>
      codes.has(row.airport),
    );
    expect(grouped).toHaveLength(PERF_AIRPORTS);
    expect(new Set(grouped.map((row) => row.airport)).size).toBe(PERF_AIRPORTS);

    expect(groups.live.filter((row) => codes.has(row.airport))).toHaveLength(LIVE_AIRPORTS);
    expect(groups.historical.filter((row) => codes.has(row.airport))).toHaveLength(
      HISTORICAL_AIRPORTS,
    );
    expect(groups.waiting.filter((row) => codes.has(row.airport))).toHaveLength(
      PERF_AIRPORTS - LIVE_AIRPORTS - HISTORICAL_AIRPORTS,
    );

    for (const row of response.body.airports as Array<{
      airport: string;
      latestReportedAt: string | null;
      reportAgeMinutes: number | null;
      sampleSize: number;
      freshnessCategory: string;
    }>) {
      if (!codes.has(row.airport)) continue;
      expect(["live", "historical", "waiting"]).toContain(row.freshnessCategory);
      expect(typeof row.sampleSize).toBe("number");
      expect(row.latestReportedAt === null || typeof row.latestReportedAt === "string").toBe(true);
      expect(row.reportAgeMinutes === null || typeof row.reportAgeMinutes === "number").toBe(true);
      if (row.freshnessCategory === "live") {
        expect(row.latestReportedAt).not.toBeNull();
        expect(row.sampleSize).toBeGreaterThan(0);
      }
      if (row.freshnessCategory === "waiting") {
        expect(row.sampleSize).toBe(0);
        expect(row.latestReportedAt).toBeNull();
      }
    }
  });
});
