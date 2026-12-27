import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import * as seed from "../prisma/seed";
import {
  computeWaitStats,
  computeWaitTimesSummary,
  percentileOf,
  TREND_WINDOW_MS,
} from "../src/waitStats";
import { invalidateWaitStatsCaches } from "../src/waitStatsRoutes";
import { prisma as appPrisma } from "../src/prisma";

const prisma = new PrismaClient();

vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

// Dedicated airport codes so no other suite's reports pollute the math.
const WS_CODE = "WST"; // wait-stats target (has reports)
const WS_EMPTY = "WSQ"; // stats target with zero reports

let wsCpId = "";

beforeAll(async () => {
  await prisma.waitTime.deleteMany();
  await prisma.reportFlag.deleteMany();
  await prisma.checkpoint.deleteMany();
  await prisma.airport.deleteMany();
  await prisma.user.deleteMany();
  await seed.main();

  // Stats target airport: fresh checkpoint, known timestamps.
  const airport = await prisma.airport.create({
    data: {
      code: WS_CODE,
      name: "Wait Stats Test",
      city: "Test City",
      state: "TS",
      country: "US",
      timezone: "UTC",
      checkpoints: { create: { code: "WS1", name: "Main", terminal: "T1" } },
    },
    include: { checkpoints: true },
  });
  wsCpId = airport.checkpoints[0].id;
  await prisma.airport.create({
    data: {
      code: WS_EMPTY,
      name: "Empty Stats Test",
      city: "Test City",
      state: "TS",
      country: "US",
      timezone: "UTC",
    },
  });
  // Deterministic reports at controlled ages (recent + one ~4h old so the
  // 3h trend window has both current-window and previous-window samples).
  const now = Date.now();
  const rows = [
    { minutes: 10, msAgo: 30 * 60 * 1000 }, // current window
    { minutes: 20, msAgo: 90 * 60 * 1000 }, // current window
    { minutes: 40, msAgo: 4 * 60 * 60 * 1000 }, // previous window (3-6h)
  ];
  for (const r of rows) {
    await prisma.waitTime.create({
      data: {
        checkpointId: wsCpId,
        minutes: r.minutes,
        source: "crowd",
        reportType: "standard",
        reportedAt: new Date(now - r.msAgo),
      },
    });
  }
}, 30000);

afterAll(async () => {
  await prisma.waitTime.deleteMany({ where: { checkpointId: wsCpId } });
  await prisma.checkpoint.deleteMany({ where: { airport: { code: { in: [WS_CODE, WS_EMPTY] } } } });
  await prisma.airport.deleteMany({ where: { code: { in: [WS_CODE, WS_EMPTY] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  invalidateWaitStatsCaches();
});

describe("percentileOf", () => {
  it("returns null for empty input", () => {
    expect(percentileOf([], 50)).toBeNull();
    expect(percentileOf([], 90)).toBeNull();
  });

  it("picks the nearest-rank element", () => {
    expect(percentileOf([10, 20, 30, 40], 50)).toBe(20);
    expect(percentileOf([10, 20, 30, 40], 90)).toBe(40);
    expect(percentileOf([10], 90)).toBe(10);
  });
});

describe("computeWaitStats", () => {
  it("aggregates overall stats and per-bucket values in the airport timezone", () => {
    const now = Date.now();
    const stats = computeWaitStats("UTC", [
      { minutes: 10, reportedAt: new Date(now - 30 * 60 * 1000) },
      { minutes: 20, reportedAt: new Date(now - 90 * 60 * 1000) },
      { minutes: 40, reportedAt: new Date(now - 4 * 60 * 60 * 1000) },
    ]);
    expect(stats.sampleSize).toBe(3);
    expect(stats.latestReportedAt).toBe(new Date(now - 30 * 60 * 1000).toISOString());
    expect(stats.reportAgeMinutes).toBe(30);
    // Below the 5-report minimum, ALL statistics are suppressed (TIR-2147
    // P0 Finding 4) - only sampleSize/timestamp/age remain.
    expect(stats.overall.averageMinutes).toBeNull();
    expect(stats.overall.p50Minutes).toBeNull();
    expect(stats.overall.p90Minutes).toBeNull();
    expect(stats.overall.p95Minutes).toBeNull();
    expect(stats.byHourOfDay).toHaveLength(24);
    expect(stats.byDayOfWeek).toHaveLength(7);
    expect(stats.byHourOfDay.every((b) => b.averageMinutes === null)).toBe(true);
    expect(stats.byDayOfWeek.every((b) => b.averageMinutes === null)).toBe(true);
    // Bucketing invariant (stable across UTC-hour rollovers mid-test): every
    // sample must land in exactly one hour bucket + one day bucket.
    const hourCount = stats.byHourOfDay.reduce((sum, b) => sum + b.sampleSize, 0);
    const dayCount = stats.byDayOfWeek.reduce((sum, b) => sum + b.sampleSize, 0);
    expect(hourCount).toBe(3);
    expect(dayCount).toBe(3);
  });

  it("keeps the average at 5 reports but suppresses percentiles and patterns", () => {
    const at = new Date("2026-01-05T12:00:00.000Z");
    const stats = computeWaitStats("UTC", [10, 20, 30, 40, 50].map((minutes) => ({
      minutes,
      reportedAt: at,
    })));
    expect(stats.sampleSize).toBe(5);
    expect(stats.overall.averageMinutes).toBe(30);
    expect(stats.overall.p50Minutes).toBeNull();
    expect(stats.overall.p90Minutes).toBeNull();
    expect(stats.overall.p95Minutes).toBeNull();
    expect(stats.byHourOfDay[12].averageMinutes).toBeNull();
    expect(stats.byDayOfWeek[1].averageMinutes).toBeNull();
  });

  it("publishes percentiles at 10 reports and suppresses them at 9", () => {
    const at = new Date("2026-01-05T12:00:00.000Z");
    const reports = Array.from({ length: 9 }, () => ({ minutes: 30, reportedAt: at }));
    const below = computeWaitStats("UTC", reports);
    expect(below.overall.p50Minutes).toBeNull();
    expect(below.overall.p90Minutes).toBeNull();
    expect(below.overall.p95Minutes).toBeNull();

    const atThreshold = computeWaitStats("UTC", [
      ...reports,
      { minutes: 30, reportedAt: at },
    ]);
    expect(atThreshold.overall.p50Minutes).toBe(30);
    expect(atThreshold.overall.p90Minutes).toBe(30);
    expect(atThreshold.overall.p95Minutes).toBe(30);
  });

  it("publishes hour patterns at 30 reports and suppresses them at 29", () => {
    const at = new Date("2026-01-05T12:00:00.000Z");
    const reports = Array.from({ length: 29 }, () => ({ minutes: 30, reportedAt: at }));
    const below = computeWaitStats("UTC", reports);
    expect(below.byHourOfDay[12].averageMinutes).toBeNull();

    const atThreshold = computeWaitStats("UTC", [
      ...reports,
      { minutes: 30, reportedAt: at },
    ]);
    expect(atThreshold.byHourOfDay[12].averageMinutes).toBe(30);
  });

  it("publishes day-of-week patterns at 50 reports and suppresses them at 49", () => {
    const at = new Date("2026-01-05T12:00:00.000Z");
    const reports = Array.from({ length: 49 }, () => ({ minutes: 30, reportedAt: at }));
    const below = computeWaitStats("UTC", reports);
    expect(below.byDayOfWeek[1].averageMinutes).toBeNull();

    const atThreshold = computeWaitStats("UTC", [
      ...reports,
      { minutes: 30, reportedAt: at },
    ]);
    expect(atThreshold.byDayOfWeek[1].averageMinutes).toBe(30);
  });

  it("suppresses an hour pattern built from fewer than 30 samples (TIR-2366)", () => {
    const stats = computeWaitStats("UTC", [10, 20, 30, 40, 50, 60].map((minutes, index) => ({
      minutes,
      reportedAt: new Date(Date.UTC(2026, 0, 5, 1 + index, 0, 0)),
    })));
    expect(stats.sampleSize).toBe(6);
    expect(stats.overall.averageMinutes).toBe(35);
    expect(stats.overall.p50Minutes).toBeNull();
    expect(stats.byHourOfDay.every((b) => b.averageMinutes === null)).toBe(true);
    expect(stats.byHourOfDay.every((b) => b.p50Minutes === null && b.p90Minutes === null && b.p95Minutes === null)).toBe(true);
    expect(stats.byHourOfDay.reduce((sum, b) => sum + b.sampleSize, 0)).toBe(6);
    const monday = stats.byDayOfWeek.find((b) => b.day === 1);
    expect(monday?.sampleSize).toBe(6);
    expect(monday?.averageMinutes).toBeNull();
  });

  it("returns nulls (not fabricated zeros) where buckets have no samples", () => {
    const stats = computeWaitStats("UTC", []);
    expect(stats.sampleSize).toBe(0);
    expect(stats.latestReportedAt).toBeNull();
    expect(stats.overall.averageMinutes).toBeNull();
    expect(stats.byHourOfDay[3].sampleSize).toBe(0);
    expect(stats.byDayOfWeek[5].averageMinutes).toBeNull();
  });

  it("skips reports with unparsable timestamps rather than crashing", () => {
    const stats = computeWaitStats("UTC", [
      { minutes: 15, reportedAt: "not-a-date" },
      { minutes: 25, reportedAt: new Date() },
    ]);
    expect(stats.sampleSize).toBe(1);
  });
});

describe("computeWaitTimesSummary", () => {
  const airports = [
    { code: "AAA", name: "Airstrip A", timezone: "UTC" },
    { code: "BBB", name: "Airstrip B", timezone: "UTC" },
  ];

  it("classifies trend direction with the 3h-vs-3h windows", () => {
    const now = Date.now();
    const trend = computeWaitTimesSummary(
      now,
      airports,
      new Map([
        [
          "AAA",
          [
            { minutes: 40, reportedAt: new Date(now - 30 * 60 * 1000) },
            { minutes: 10, reportedAt: new Date(now - TREND_WINDOW_MS - 30 * 60 * 1000) },
          ],
        ],
        ["BBB", []],
      ]),
    );
    const a = trend.airports.find((x) => x.airport === "AAA")!;
    expect(a.sampleSize).toBe(2);
    expect(a.latestWaitMinutes).toBe(40);
    expect(a.latestReportedAt).not.toBeNull();
    expect(a.reportAgeMinutes).toBe(30);
    // Below the 5-report minimum, trend statistics are suppressed (TIR-2147).
    expect(a.trend.direction).toBeNull();
    expect(a.trend.currentAverageMinutes).toBeNull();
    expect(a.trend.previousAverageMinutes).toBeNull();
    expect(a.trend.currentSampleSize).toBe(1);
    expect(a.trend.previousSampleSize).toBe(1);
    expect(a.trend.windowHours).toBe(3);
    expect(a.trend.insufficientDataMessage).toBe(
      "Insufficient data for statistical analysis (1 report, need 30)",
    );

    const b = trend.airports.find((x) => x.airport === "BBB")!;
    expect(b.latestWaitMinutes).toBeNull();
    expect(b.trend.direction).toBeNull();
    expect(trend.airportCount).toBe(2);
    expect(trend.airportsWithData).toBe(1);
  });

  it("reports trend statistics at 30 reports in each comparison window (TIR-2366)", () => {
    const now = Date.now();
    const reports = [
      ...Array.from({ length: 30 }, (_, index) => ({
        minutes: 40,
        reportedAt: new Date(now - (index + 1) * 60 * 1000),
      })),
      ...Array.from({ length: 30 }, (_, index) => ({
        minutes: 10,
        reportedAt: new Date(now - TREND_WINDOW_MS - (index + 1) * 60 * 1000),
      })),
    ];
    const trend = computeWaitTimesSummary(now, airports, new Map([["AAA", reports]]));
    const a = trend.airports.find((x) => x.airport === "AAA")!;
    expect(a.sampleSize).toBe(60);
    expect(a.reportAgeMinutes).toBe(1);
    expect(a.trend.direction).toBe("up");
    expect(a.trend.currentAverageMinutes).toBe(40);
    expect(a.trend.previousAverageMinutes).toBe(10);
    expect(a.trend.insufficientDataMessage).toBeNull();
  });

  it("returns null trend when either window has no reports", () => {
    const now = Date.now();
    const only = computeWaitTimesSummary(
      now,
      airports,
      new Map([["AAA", [{ minutes: 7, reportedAt: new Date(now - 10 * 60 * 1000) }]]]),
    );
    expect(only.airports[0].trend.direction).toBeNull();
  });
});

describe("GET /api/airports/:code/wait-stats (route)", () => {
  it("404s unknown airports with deploy-contract errors[] shape (no fabricated stats)", async () => {
    const res = await request(app).get("/api/airports/QQQ/wait-stats");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ errors: [{ field: "code", message: "Airport not found: QQQ" }] });
  });

  it("404s malformed airport codes with the same deploy-contract shape", async () => {
    const res = await request(app).get("/api/airports/QQ/wait-stats");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ errors: [{ field: "code", message: "Airport not found: QQ" }] });
  });

  it("returns deterministic aggregates for a seeded airport", async () => {
    const res = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.airport).toBe(WS_CODE);
    expect(body.sampleSize).toBe(3);
    expect(body.latestReportedAt).not.toBeNull();
    expect(typeof body.reportAgeMinutes).toBe("number");
    // Below the 5-report minimum, ALL statistics are suppressed (TIR-2147).
    expect(body.overall.averageMinutes).toBeNull();
    expect(body.overall.p50Minutes).toBeNull();
    expect(body.overall.p90Minutes).toBeNull();
    expect(body.overall.p95Minutes).toBeNull();
    expect(body.thresholds.percentiles).toBe(10);
    expect(body.thresholds.patterns).toBe(30);
    expect(body.byHourOfDay).toHaveLength(24);
    expect(body.byDayOfWeek).toHaveLength(7);
    expect(body.byHourOfDay.every((b: { averageMinutes: number | null }) => b.averageMinutes === null)).toBe(true);
    expect(body.byDayOfWeek.every((b: { averageMinutes: number | null }) => b.averageMinutes === null)).toBe(true);
    expect(typeof body.generatedAt).toBe("string");
    expect(body.cacheTtlSeconds).toBe(300);
  });

  it("reflects report writes and deletes without waiting for cache expiry", async () => {
    const before = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(before.body.sampleSize).toBe(3);

    const reportedAt = new Date().toISOString();
    const created = await request(app)
      .post("/api/reports")
      .set("X-Session-Id", `wait-stats-cache-${Date.now()}`)
      .send({ checkpointId: wsCpId, minutes: 25, source: "crowd", reportedAt });
    expect(created.status).toBe(201);

    const afterCreate = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(afterCreate.body.sampleSize).toBe(4);
    expect(afterCreate.body.latestReportedAt).toBe(reportedAt);

    const deleted = await request(app)
      .delete(`/api/reports/${created.body.data.id}`)
      .set("X-Admin-Key", "dev-admin-key-local-only");
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(afterDelete.body.sampleSize).toBe(3);
  });

  it("returns an empty bucketed shape (never fabricated) for a no-report airport", async () => {
    const res = await request(app).get(`/api/airports/${WS_EMPTY}/wait-stats`);
    expect(res.status).toBe(200);
    expect(res.body.sampleSize).toBe(0);
    expect(res.body.latestReportedAt).toBeNull();
    expect(res.body.overall.averageMinutes).toBeNull();
  });

  it("excludes reports hidden by the flag threshold from stats", async () => {
    const res1 = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(res1.body.sampleSize).toBe(3);

    // Flag the oldest (4h/40min) report three times with three sessions to cross the threshold.
    const target = await prisma.waitTime.findFirst({
      where: { checkpointId: wsCpId, minutes: 40 },
    });
    for (const session of ["ws-s-1", "ws-s-2", "ws-s-3"]) {
      const flag = await request(app)
        .post(`/api/reports/${target!.id}/flag`)
        .set("X-Session-Id", session)
        .send({ reason: "inaccurate" });
      expect(flag.status).toBe(201);
    }

    const res2 = await request(app).get(`/api/airports/${WS_CODE}/wait-stats`);
    expect(res2.body.sampleSize).toBe(2, "flag-hidden report must leave the math immediately");
    // 2 reports is below the 5-report minimum: statistics stay suppressed.
    expect(res2.body.overall.averageMinutes).toBeNull();
  });
});

describe("GET /api/wait-times/summary (route)", () => {
  it("returns per-airport summaries incl. airports with no data", async () => {
    const res = await request(app).get("/api/wait-times/summary");
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.airportCount).toBeGreaterThanOrEqual(52); // seed airports + our two
    expect(body.airportsWithData).toBeGreaterThanOrEqual(1);
    expect(body.thresholds.percentiles).toBe(10);
    expect(body.thresholds.patterns).toBe(30);
    expect(typeof body.generatedAt).toBe("string");
    const wst = body.airports.find((a: { airport: string }) => a.airport === WS_CODE);
    expect(wst).toBeDefined();
    expect(wst.sampleSize).toBeGreaterThanOrEqual(1);
    expect(wst.latestWaitMinutes).not.toBeNull();
    expect(wst.trend.windowHours).toBe(3);

    const qEmpty = body.airports.find((a: { airport: string }) => a.airport === WS_EMPTY);
    expect(qEmpty).toBeDefined();
    expect(qEmpty.sampleSize).toBe(0);
    expect(qEmpty.latestWaitMinutes).toBeNull();
    expect(qEmpty.trend.direction).toBeNull();
    expect(qEmpty.freshnessCategory).toBe("waiting");
  });

  it("groups every airport into exactly one freshness group (TIR-2360)", async () => {
    const res = await request(app).get("/api/wait-times/summary");
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.groups).toBeDefined();
    expect(Array.isArray(body.groups.live)).toBe(true);
    expect(Array.isArray(body.groups.historical)).toBe(true);
    expect(Array.isArray(body.groups.waiting)).toBe(true);
    const grouped = [
      ...body.groups.live,
      ...body.groups.historical,
      ...body.groups.waiting,
    ];
    expect(grouped).toHaveLength(body.airports.length);
    expect(new Set(grouped.map((a: { airport: string }) => a.airport)).size).toBe(body.airports.length);
    expect(body.groups.waiting.map((a: { airport: string }) => a.airport)).toContain(WS_EMPTY);
    for (const row of body.airports) {
      expect(["live", "historical", "waiting"]).toContain(row.freshnessCategory);
    }
  });

  it("orders airports in canonical data-file order (deploy contract, not alphabetical)", async () => {
    const res = await request(app).get("/api/wait-times/summary");
    expect(res.status).toBe(200);
    const codes = res.body.airports.map((a: { airport: string }) => a.airport);
    // Seed file order (reconciled to deploy data/airports.json): JFK, SEA, LAX
    // lead the canonical list; alphabetical order would put ATL first instead.
    const jfk = codes.indexOf("JFK");
    const sea = codes.indexOf("SEA");
    const lax = codes.indexOf("LAX");
    const atl = codes.indexOf("ATL");
    expect(jfk).toBeGreaterThanOrEqual(0);
    expect(sea).toBeGreaterThanOrEqual(0);
    expect(lax).toBeGreaterThanOrEqual(0);
    expect(atl).toBeGreaterThanOrEqual(0);
    expect(jfk).toBeLessThan(lax);
    expect(lax).toBeLessThan(atl);
    expect(sea).toBeLessThan(lax);
  });

  it("serves repeat calls from cache with the same generatedAt", async () => {
    const first = await request(app).get("/api/wait-times/summary");
    const second = await request(app).get("/api/wait-times/summary");
    expect(second.status).toBe(200);
    expect(second.body.generatedAt).toBe(first.body.generatedAt);
  });
});

describe("wait-stats routes - DB failure arms (coverage closeout)", () => {
  beforeEach(() => {
    invalidateWaitStatsCaches();
  });

  it("per-airport wait-stats returns 500 when the airport lookup fails", async () => {
    const spy = vi.spyOn(appPrisma.airport, "findUnique").mockRejectedValueOnce(new Error("db down"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await request(app).get("/api/airports/WST/wait-stats");
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Database unavailable" });
      expect(spy).toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("summary returns 500 when the airports query fails", async () => {
    const spy = vi.spyOn(appPrisma.airport, "findMany").mockRejectedValueOnce(new Error("db down"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await request(app).get("/api/wait-times/summary");
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Database unavailable" });
      expect(spy).toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
