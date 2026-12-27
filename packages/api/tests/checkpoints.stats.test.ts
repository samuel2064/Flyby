import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import * as seed from "../prisma/seed";
import { STATISTICS_THRESHOLDS } from "../src/waitStats";

const prisma = new PrismaClient();

vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

let checkpointId = "";
let airportCode = "";

beforeAll(async () => {
  await prisma.waitTime.deleteMany();
  await prisma.checkpoint.deleteMany();
  await prisma.airport.deleteMany();
  await prisma.user.deleteMany();
  await seed.main();

  const cp = await prisma.checkpoint.findFirst({
    include: { airport: { select: { code: true } } },
  });
  expect(cp).not.toBeNull();
  checkpointId = cp!.id;
  airportCode = cp!.airport.code;
}, 30000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/checkpoints/:id/stats", () => {
  it("returns 400 for an invalid id format", async () => {
    const res = await request(app).get("/api/checkpoints/invalid-id/stats");
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Invalid ID format");
  });

  it("returns 404 for a non-existent checkpoint (valid UUID format)", async () => {
    const res = await request(app).get(
      "/api/checkpoints/00000000-0000-0000-0000-000000000000/stats"
    );
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("Checkpoint not found");
  });

  it("returns aggregated stats for a valid checkpoint (default 24h)", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats`);
    expect(res.status).toBe(200);
    expect(res.body.data.checkpointId).toBe(checkpointId);
    expect(res.body.data.airportCode).toBe(airportCode);
    expect(res.body.data.windowHours).toBe(24);
    expect(typeof res.body.data.count).toBe("number");
    expect(Array.isArray(res.body.data.byReportType)).toBe(true);
    expect(Array.isArray(res.body.data.byHourOfDay)).toBe(true);
    expect(["object", "null"]).toContain(typeof res.body.data.trend);
  });

  it("returns stats with numeric fields when reports exist", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats`);
    expect(res.status).toBe(200);

    // Seed data may or may not have reports within 24h; if it does, validate shapes.
    if (res.body.data.count > 0) {
      const d = res.body.data;
      expect(typeof d.min).toBe("number");
      expect(typeof d.max).toBe("number");
      expect(d.min).toBeLessThanOrEqual(d.max);
      if (d.count >= STATISTICS_THRESHOLDS.average) {
        expect(typeof d.avg).toBe("number");
        expect(d.avg).toBeGreaterThanOrEqual(d.min);
        expect(d.avg).toBeLessThanOrEqual(d.max);
      } else {
        expect(d.avg).toBeNull();
      }
      if (d.count >= STATISTICS_THRESHOLDS.percentiles) {
        expect(typeof d.median).toBe("number");
        expect(typeof d.p90).toBe("number");
        expect(typeof d.p95).toBe("number");
      } else {
        expect(d.median).toBeNull();
        expect(d.p90).toBeNull();
        expect(d.p95).toBeNull();
      }
      if (d.count >= STATISTICS_THRESHOLDS.trends) {
        expect(d.trend).not.toBeNull();
      } else {
        expect(d.trend).toBeNull();
      }
    }
  });

  it("respects the hours query parameter", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=2`);
    expect(res.status).toBe(200);
    expect(res.body.data.windowHours).toBe(2);
  });

  it("accepts hours at the upper boundary (168)", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=168`);
    expect(res.status).toBe(200);
    expect(res.body.data.windowHours).toBe(168);
  });

  it("accepts hours at the lower boundary (1)", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=1`);
    expect(res.status).toBe(200);
    expect(res.body.data.windowHours).toBe(1);
  });

  it("rejects hours > 168 with 400", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=169`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("hours must be a positive integer between 1 and 168");
  });

  it("rejects hours < 1 with 400", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=0`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("hours must be a positive integer between 1 and 168");
  });

  it("rejects non-numeric hours with 400", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=abc`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("hours must be a positive integer between 1 and 168");
  });

  it("rejects empty string hours with 400", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("hours must be a positive integer between 1 and 168");
  });

  it("rejects non-integer hours with 400", async () => {
    const res = await request(app).get(`/api/checkpoints/${checkpointId}/stats?hours=1.5`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("hours must be a positive integer between 1 and 168");
  });
});

describe("GET /api/checkpoints/:id/stats — determinstic aggregation with seeded reports", () => {
  let seededCheckpointId = "";

  beforeAll(async () => {
    // Create a fresh checkpoint owned by a dedicated airport so aggregation is deterministic.
    const airport = await prisma.airport.create({
      data: {
        code: "ZZZ",
        name: "Stats Test Airport",
        city: "Test City",
        state: "TS",
        country: "US",
        timezone: "UTC",
        latitude: 0,
        longitude: 0,
        checkpoints: {
          create: { code: "CKPT_Z1", name: "Stats Checkpoint", terminal: "T1" },
        },
      },
      include: { checkpoints: true },
    });
    seededCheckpointId = airport.checkpoints[0].id;

    const now = Date.now();
    // 6 reports across the last 2 hours at known minutes+hour-of-day for deterministic checks.
    // Reports span two distinct UTC hours to exercise byHourOfDay bucketing.
    const baseReports = [
      { minutes: 10, msAgo: 1 * 60 * 1000, reportType: "standard" },
      { minutes: 20, msAgo: 30 * 60 * 1000, reportType: "standard" },
      { minutes: 30, msAgo: 60 * 60 * 1000, reportType: "precheck" },
      { minutes: 40, msAgo: 70 * 60 * 1000, reportType: "precheck" },
      { minutes: 50, msAgo: 90 * 60 * 1000, reportType: "clear" },
      { minutes: 60, msAgo: 110 * 60 * 1000, reportType: "standard" },
    ];
    for (const r of baseReports) {
      await prisma.waitTime.create({
        data: {
          checkpointId: seededCheckpointId,
          minutes: r.minutes,
          source: "crowd",
          reportType: r.reportType,
          reportedAt: new Date(now - r.msAgo),
        },
      });
    }
  }, 30000);

  afterAll(async () => {
    await prisma.waitTime.deleteMany({ where: { checkpointId: seededCheckpointId } });
    await prisma.checkpoint.deleteMany({ where: { airport: { code: "ZZZ" } } });
    await prisma.airport.deleteMany({ where: { code: "ZZZ" } });
  });

  it("aggregates raw observations and suppresses percentiles below 30 reports", async () => {
    const res = await request(app).get(`/api/checkpoints/${seededCheckpointId}/stats?hours=3`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.count).toBe(6);
    expect(d.min).toBe(10);
    expect(d.max).toBe(60);
    expect(d.avg).toBe(35);
    expect(d.median).toBeNull();
    expect(d.p90).toBeNull();
    expect(d.p95).toBeNull();
    expect(d.thresholds.percentiles).toBe(10);
    expect(d.thresholds.patterns).toBe(30);
  });

  it("groups distribution by report type with counts, and suppresses averages below the minimum", async () => {
    const res = await request(app).get(`/api/checkpoints/${seededCheckpointId}/stats?hours=3`);
    expect(res.status).toBe(200);
    const byType = res.body.data.byReportType;
    expect(Array.isArray(byType)).toBe(true);
    expect(byType.length).toBe(3);

    // TIR-2309 P0 Finding 4: the counts are observations and stay; an average
    // built from fewer than 5 reports of one type is a statistic and is null.
    const map = new Map<string, { count: number; avg: number | null }>(
      byType.map((b: { reportType: string; count: number; avg: number | null }) => [
        b.reportType,
        { count: b.count, avg: b.avg },
      ])
    );
    expect(map.get("standard")!.count).toBe(3); // 10,20,60
    expect(map.get("standard")!.avg).toBeNull();
    expect(map.get("precheck")!.count).toBe(2); // 30,40
    expect(map.get("precheck")!.avg).toBeNull();
    expect(map.get("clear")!.count).toBe(1); // 50
    expect(map.get("clear")!.avg).toBeNull();
  });

  it("sorts byReportType by count descending", async () => {
    const res = await request(app).get(`/api/checkpoints/${seededCheckpointId}/stats?hours=3`);
    expect(res.status).toBe(200);
    const byType = res.body.data.byReportType as Array<{ count: number }>;
    for (let i = 1; i < byType.length; i++) {
      expect(byType[i - 1].count).toBeGreaterThanOrEqual(byType[i].count);
    }
  });

  it("produces byHourOfDay entries with hours between 0 and 23 sorted ascending", async () => {
    const res = await request(app).get(`/api/checkpoints/${seededCheckpointId}/stats?hours=3`);
    expect(res.status).toBe(200);
    const byHour = res.body.data.byHourOfDay as Array<{ hour: number; count: number; avg: number | null }>;
    expect(byHour.length).toBeGreaterThan(0);
    for (const b of byHour) {
      expect(b.hour).toBeGreaterThanOrEqual(0);
      expect(b.hour).toBeLessThanOrEqual(23);
      expect(b.count).toBeGreaterThanOrEqual(1);
      expect(b.avg).toBeNull();
    }
    for (let i = 1; i < byHour.length; i++) {
      expect(byHour[i - 1].hour).toBeLessThan(byHour[i].hour);
    }
    // Total counts across hours should equal total reports.
    const totalByHour = byHour.reduce((s, b) => s + b.count, 0);
    expect(totalByHour).toBe(6);
  });

  it("suppresses the trend below 30 reports", async () => {
    const res = await request(app).get(`/api/checkpoints/${seededCheckpointId}/stats?hours=3`);
    expect(res.status).toBe(200);
    expect(res.body.data.trend).toBeNull();
  });

  it("returns trend null when fewer than 2 reports are in the window", async () => {
    // Create a dedicated airport/checkpoint with exactly one report so the trend contract is deterministic.
    const airport = await prisma.airport.create({
      data: {
        code: "ONE1",
        name: "One Report Airport",
        city: "One City",
        state: "OS",
        country: "US",
        timezone: "UTC",
        checkpoints: {
          create: { code: "CKPT_O1", name: "One Report Checkpoint", terminal: "T0" },
        },
      },
      include: { checkpoints: true },
    });
    const oneId = airport.checkpoints[0].id;
    await prisma.waitTime.create({
      data: {
        checkpointId: oneId,
        minutes: 12,
        source: "crowd",
        reportType: "standard",
        reportedAt: new Date(Date.now() - 2 * 60 * 1000),
      },
    });

    try {
      const res = await request(app).get(`/api/checkpoints/${oneId}/stats?hours=24`);
      expect(res.status).toBe(200);
      expect(res.body.data.count).toBe(1);
      expect(res.body.data.trend).toBeNull();
      // TIR-2309 P0 Finding 4: one report is an observation, not a statistic.
      // The raw value is reported; every average, percentile and breakdown is
      // null until the 5-report minimum is reached.
      expect(res.body.data.min).toBe(12);
      expect(res.body.data.max).toBe(12);
      expect(res.body.data.avg).toBeNull();
      expect(res.body.data.median).toBeNull();
      expect(res.body.data.p90).toBeNull();
      expect(res.body.data.p95).toBeNull();
      expect(res.body.data.byReportType[0].count).toBe(1);
      expect(res.body.data.byReportType[0].avg).toBeNull();
      expect(res.body.data.byHourOfDay[0].count).toBe(1);
      expect(res.body.data.byHourOfDay[0].avg).toBeNull();
    } finally {
      await prisma.waitTime.deleteMany({ where: { checkpointId: oneId } });
      await prisma.checkpoint.deleteMany({ where: { airport: { code: "ONE1" } } });
      await prisma.airport.deleteMany({ where: { code: "ONE1" } });
    }
  });

  it("publishes percentiles at 10 and hour patterns at 30, day-of-week at 50 reports (TIR-2366)", async () => {
    const airport = await prisma.airport.create({
      data: {
        code: "THRS",
        name: "Threshold Airport",
        city: "Threshold City",
        state: "TS",
        country: "US",
        timezone: "UTC",
        checkpoints: {
          create: { code: "CKPT_T1", name: "Threshold Checkpoint", terminal: "T0" },
        },
      },
      include: { checkpoints: true },
    });
    const id = airport.checkpoints[0].id;
    const reportedAt = new Date();
    for (let i = 0; i < 100; i++) {
      await prisma.waitTime.create({
        data: {
          checkpointId: id,
          minutes: 30,
          source: "crowd",
          reportType: "standard",
          reportedAt,
        },
      });
    }

    try {
      const hundred = await request(app).get(`/api/checkpoints/${id}/stats?hours=24`);
      expect(hundred.status).toBe(200);
      expect(hundred.body.data.count).toBe(100);
      expect(hundred.body.data.avg).toBe(30);
      expect(hundred.body.data.median).toBe(30);
      expect(hundred.body.data.p90).toBe(30);
      expect(hundred.body.data.p95).toBe(30);
      expect(hundred.body.data.byReportType[0].count).toBe(100);
      expect(hundred.body.data.byReportType[0].avg).toBe(30);
      expect(hundred.body.data.byHourOfDay[0].count).toBe(100);
      expect(hundred.body.data.byHourOfDay[0].avg).toBe(30);
      expect(hundred.body.data.trend).not.toBeNull();

      const survivors = await prisma.waitTime.findMany({ where: { checkpointId: id } });
      await prisma.waitTime.deleteMany({
        where: { id: { in: survivors.slice(30).map((w) => w.id) } },
      });
      const thirty = await request(app).get(`/api/checkpoints/${id}/stats?hours=24`);
      expect(thirty.status).toBe(200);
      expect(thirty.body.data.count).toBe(30);
      expect(thirty.body.data.avg).toBe(30);
      expect(thirty.body.data.median).toBe(30);
      expect(thirty.body.data.p90).toBe(30);
      expect(thirty.body.data.p95).toBe(30);
      expect(thirty.body.data.byReportType[0].count).toBe(30);
      expect(thirty.body.data.byReportType[0].avg).toBe(30);
      expect(thirty.body.data.byHourOfDay[0].count).toBe(30);
      expect(thirty.body.data.byHourOfDay[0].avg).toBe(30);
      expect(thirty.body.data.trend).not.toBeNull();

      const survivors2 = await prisma.waitTime.findMany({ where: { checkpointId: id } });
      await prisma.waitTime.deleteMany({
        where: { id: { in: survivors2.slice(29).map((w) => w.id) } },
      });
      const twentyNine = await request(app).get(`/api/checkpoints/${id}/stats?hours=24`);
      expect(twentyNine.status).toBe(200);
      expect(twentyNine.body.data.count).toBe(29);
      expect(twentyNine.body.data.avg).toBe(30);
      expect(twentyNine.body.data.median).toBe(30);
      expect(twentyNine.body.data.p90).toBe(30);
      expect(twentyNine.body.data.p95).toBe(30);
      expect(twentyNine.body.data.byReportType[0].avg).toBe(30);
      expect(twentyNine.body.data.byHourOfDay[0].avg).toBeNull(); // hour patterns need 30
      expect(twentyNine.body.data.trend).toBeNull(); // trend needs 30
    } finally {
      await prisma.waitTime.deleteMany({ where: { checkpointId: id } });
      await prisma.checkpoint.deleteMany({ where: { airport: { code: "THRS" } } });
      await prisma.airport.deleteMany({ where: { code: "THRS" } });
    }
  });
});

describe("GET /api/checkpoints/:id/stats — empty window", () => {
  it("returns count 0 with null stat fields when no reports exist in the window", async () => {
    // Use the dedicated stats checkpoint but ask for a 1h window with no fresh reports.
    // Reuse a brand-new checkpoint without any wait times to guarantee a stable empty case.
    const airport = await prisma.airport.create({
      data: {
        code: "EMPTY",
        name: "Empty Airport",
        city: "Empty City",
        state: "ES",
        country: "US",
        timezone: "UTC",
        checkpoints: {
          create: { code: "CKPT_E1", name: "Empty Checkpoint", terminal: "T0" },
        },
      },
      include: { checkpoints: true },
    });
    const emptyId = airport.checkpoints[0].id;

    try {
      const res = await request(app).get(`/api/checkpoints/${emptyId}/stats?hours=24`);
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.count).toBe(0);
      expect(d.min).toBeNull();
      expect(d.max).toBeNull();
      expect(d.avg).toBeNull();
      expect(d.median).toBeNull();
      expect(d.p90).toBeNull();
      expect(d.p95).toBeNull();
      expect(d.trend).toBeNull();
      expect(Array.isArray(d.byReportType)).toBe(true);
      expect(d.byReportType.length).toBe(0);
      expect(Array.isArray(d.byHourOfDay)).toBe(true);
      expect(d.byHourOfDay.length).toBe(0);
    } finally {
      await prisma.checkpoint.deleteMany({ where: { airport: { code: "EMPTY" } } });
      await prisma.airport.deleteMany({ where: { code: "EMPTY" } });
    }
  });
});
