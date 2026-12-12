// TIR-2135: the airport-search contract, executed against a real Postgres.
//
// The API suite otherwise runs on SQLite, where Prisma `contains` is
// case-INsensitive; on Postgres (staging/prod) `contains` is case-SENSITIVE.
// That difference shipped a broken search (PR #174): on staging and prod
// every realistic traveler query (`q=ATL`, `q=atlanta`, ...) returned no
// airports while CI was green, because the suite could only see SQLite.
//
// These assertions run under vitest.postgres.config.ts (CI job
// `test-api-postgres`) so a case-sensitive SQL filter fails the build
// instead of shipping. The matcher itself is unit-tested provider-independently
// in tests/api.test.ts.
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import app from "../src/app";
import { prisma } from "../src/prisma";

const __dirname = dirname(fileURLToPath(import.meta.url));

const catalog: Array<{
  code: string;
  name: string;
  city: string;
  state?: string;
  country: string;
  timezone: string;
  latitude?: number;
  longitude?: number;
}> = JSON.parse(
  readFileSync(resolve(__dirname, "../prisma/seed/airports.json"), "utf8"),
);

beforeAll(async () => {
  // The real catalog, so the contract matches production data (a city with a
  // space, a name fragment, an exact code).
  for (const airport of catalog) {
    await prisma.airport.upsert({
      where: { code: airport.code },
      update: {},
      create: airport,
    });
  }
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
}, 30000);

const codesOf = (res: { body: { data: Array<{ code: string }> } }) =>
  res.body.data.map((a) => a.code);

describe("airport search contract on Postgres (TIR-2135)", () => {
  it("rejects a missing query with 400", async () => {
    const res = await request(app).get("/api/airports/search");
    expect(res.status).toBe(400);
  });

  it("rejects a query shorter than 2 characters with 400", async () => {
    const res = await request(app).get("/api/airports/search?q=a");
    expect(res.status).toBe(400);
  });

  it("matches the uppercase airport code", async () => {
    const res = await request(app).get("/api/airports/search?q=ATL");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });

  it("matches the lowercase airport code", async () => {
    const res = await request(app).get("/api/airports/search?q=atl");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });

  it("matches the mixed-case airport code", async () => {
    const res = await request(app).get("/api/airports/search?q=Atl");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });

  it("matches the uppercase city", async () => {
    const res = await request(app).get("/api/airports/search?q=ATLANTA");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });

  it("matches the lowercase city", async () => {
    const res = await request(app).get("/api/airports/search?q=atlanta");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });

  it("matches a city containing a space", async () => {
    const res = await request(app).get("/api/airports/search?q=Los%20Angeles");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("LAX");
  });

  it("matches an airport-name fragment", async () => {
    const res = await request(app).get("/api/airports/search?q=international");
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it("returns an empty list, not an error, for a non-matching query", async () => {
    const res = await request(app).get("/api/airports/search?q=zzzzqq");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("runs the same case-insensitive search on the bare /api/airports route", async () => {
    const res = await request(app).get("/api/airports?q=ATL");
    expect(res.status).toBe(200);
    expect(codesOf(res)).toContain("ATL");
  });
});
