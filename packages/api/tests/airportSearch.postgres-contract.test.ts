// TIR-2135: Postgres-backed contract for the airport search surface.
// Prisma `contains` is case-sensitive on Postgres and case-insensitive on
// SQLite, so the SQLite-only suite (vitest.config.ts) cannot catch a
// case-sensitivity regression - PR #174 shipped exactly such a defect
// (q=ATL -> [] on every deployed Postgres, green in CI). These tests only run
// under vitest.postgres.config.ts against a real Postgres (CI job
// test-api-postgres); on SQLite they are excluded by the config's include
// pattern.
import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import * as seed from "../prisma/seed";

const prisma = new PrismaClient();

vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

beforeAll(async () => {
  await prisma.waitTime.deleteMany();
  await prisma.reportFlag.deleteMany();
  await prisma.checkpoint.deleteMany();
  await prisma.airport.deleteMany();
  await prisma.user.deleteMany();
  await seed.main();
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
}, 30000);

describe("airport search contract on Postgres (TIR-2135)", () => {
  it.each(["ATL", "atl", "Atl"])(
    "GET /api/airports?q=%s matches ATL case-insensitively",
    async (q) => {
      const res = await request(app).get(`/api/airports?q=${q}`);
      expect(res.status).toBe(200);
      const codes = (res.body.data as Array<{ code: string }>).map((a) => a.code);
      expect(codes).toContain("ATL");
    },
  );

  it.each(["atlanta", "ATLANTA", "Atlanta"])(
    "GET /api/airports?q=%s matches by name case-insensitively",
    async (q) => {
      const res = await request(app).get(`/api/airports?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      const codes = (res.body.data as Array<{ code: string }>).map((a) => a.code);
      expect(codes).toContain("ATL");
    },
  );

  it("matches by city name regardless of case", async () => {
    const res = await request(app).get(`/api/airports?q=${encodeURIComponent("los angeles")}`);
    expect(res.status).toBe(200);
    const codes = (res.body.data as Array<{ code: string }>).map((a) => a.code);
    expect(codes).toContain("LAX");
  });

  it("still 400s on a sub-2-character query", async () => {
    const res = await request(app).get("/api/airports?q=a");
    expect(res.status).toBe(400);
  });

  it.each(["JFK", "jfk"])(
    "GET /api/airports/search?q=%s finds the airport case-insensitively",
    async (q) => {
      const res = await request(app).get(`/api/airports/search?q=${q}`);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      expect(res.body.data[0].code).toBe("JFK");
    },
  );
});
