import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import * as seed from "../prisma/seed";

// TIR-2135: engine-parity contract for the airport search surface, executed
// against real Postgres 16 in CI (job `test-api-postgres`). The SQLite suite
// cannot catch a case-sensitive SQL filter because SQLite folds case in
// `contains` by luck; Postgres does not. If anyone reintroduces a
// provider-dependent filter, this suite fails the build instead of shipping.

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
  await prisma.checkpoint.deleteMany();
  await prisma.airport.deleteMany();
  await prisma.user.deleteMany();
  await seed.main({ catalogOnly: true });
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
}, 30000);

describe("GET /api/airports/search on Postgres (TIR-2135)", () => {
  it("requires a query", async () => {
    const res = await request(app).get("/api/airports/search");
    expect(res.status).toBe(400);
  });

  it("requires at least 2 characters", async () => {
    const res = await request(app).get("/api/airports/search?q=a");
    expect(res.status).toBe(400);
  });

  it("q=ATL matches ATL (a case-sensitive Postgres filter returns 0 rows here)", async () => {
    const res = await request(app).get("/api/airports/search?q=ATL");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data[0].code).toBe("ATL");
  });

  it("q=atl matches ATL regardless of case", async () => {
    const res = await request(app).get("/api/airports/search?q=atl");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "ATL")).toBe(true);
  });

  it("q=atlanta matches by name/city on Postgres", async () => {
    const res = await request(app).get("/api/airports/search?q=atlanta");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "ATL")).toBe(true);
  });

  it("q=Los Angeles matches by city name", async () => {
    const res = await request(app).get("/api/airports/search?q=Los Angeles");
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it("bare /api/airports?q=JFK runs the native search on Postgres", async () => {
    const res = await request(app).get("/api/airports?q=JFK");
    expect(res.status).toBe(200);
    expect(res.body.data[0].code).toBe("JFK");
  });
});
