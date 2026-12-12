import request from "supertest";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import * as seed from "../prisma/seed";
import { matchesAirportQuery } from "../src/airports";

const prisma = new PrismaClient();

// Mock Redis to avoid real connections in tests
vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

// TIR-2135: this contract runs against BOTH providers — the SQLite suite
// (default DATABASE_URL) and the Postgres CI job (TIR-2135) that injects a
// postgres:// DATABASE_URL. Prisma `contains` is case-sensitive on Postgres
// and case-insensitive on SQLite, so a case-sensitive SQL filter passes the
// SQLite suite but must fail here on Postgres.
beforeAll(async () => {
  await prisma.waitTime.deleteMany();
  await prisma.checkpoint.deleteMany();
  await prisma.airport.deleteMany();
  await prisma.user.deleteMany();
  await seed.main();
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
}, 30000);

describe("airport search contract (provider-independent)", () => {
  it("rejects a missing query with 400", async () => {
    const res = await request(app).get("/api/airports/search");
    expect(res.status).toBe(400);
  });

  it("rejects a query shorter than 2 characters with 400", async () => {
    const res = await request(app).get("/api/airports/search?q=a");
    expect(res.status).toBe(400);
  });

  it("q=ATL (uppercase code) returns ATL first", async () => {
    const res = await request(app).get("/api/airports/search?q=ATL");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0].code).toBe("ATL");
  });

  it("q=atl (lowercase code) still returns ATL", async () => {
    const res = await request(app).get("/api/airports/search?q=atl");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "ATL")).toBe(true);
  });

  it("q=ATLANTA (uppercase city) matches by city", async () => {
    const res = await request(app).get("/api/airports/search?q=ATLANTA");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "ATL")).toBe(true);
  });

  it("q=atlanta (lowercase city) matches by city", async () => {
    const res = await request(app).get("/api/airports/search?q=atlanta");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "ATL")).toBe(true);
  });

  it("q=<city with space> matches (Los Angeles -> LAX)", async () => {
    const res = await request(app).get("/api/airports/search?q=Los Angeles");
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: { code: string }) => a.code === "LAX")).toBe(true);
  });

  it("q=<name fragment> matches (international)", async () => {
    const res = await request(app).get("/api/airports/search?q=international");
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it("a non-matching query returns an empty data array, not an error", async () => {
    const res = await request(app).get("/api/airports/search?q=zzzzqq");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("bare /api/airports?q=ATL runs the same case-insensitive search", async () => {
    const res = await request(app).get("/api/airports?q=ATL");
    expect(res.status).toBe(200);
    expect(res.body.data[0].code).toBe("ATL");
  });
});

describe("matchesAirportQuery (engine-independent matching)", () => {
  const airport = {
    code: "ATL",
    name: "Hartsfield-Jackson Atlanta International",
    city: "Atlanta",
  };

  it("matches a code regardless of case", () => {
    expect(matchesAirportQuery(airport, "atl")).toBe(true);
    expect(matchesAirportQuery(airport, "ATL")).toBe(true);
    expect(matchesAirportQuery(airport, "AtL")).toBe(true);
  });

  it("matches a city regardless of case", () => {
    expect(matchesAirportQuery(airport, "atlanta")).toBe(true);
    expect(matchesAirportQuery(airport, "ATLANTA")).toBe(true);
  });

  it("matches a name regardless of case", () => {
    expect(matchesAirportQuery(airport, "international")).toBe(true);
    expect(matchesAirportQuery(airport, "INTERNATIONAL")).toBe(true);
  });

  it("does not match unrelated or blank text", () => {
    expect(matchesAirportQuery(airport, "lax")).toBe(false);
    expect(matchesAirportQuery(airport, "  ")).toBe(false);
  });
});
