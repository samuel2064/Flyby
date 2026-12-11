import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";

// Stub global fetch BEFORE importing the module so the module captures the mock
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const origFetch = globalThis.fetch;

const prisma = new PrismaClient();

vi.mock("../src/redis", () => ({
  redisClient: { on: vi.fn(), ping: vi.fn().mockResolvedValue("PONG") },
  redisPub: { publish: vi.fn().mockResolvedValue(undefined) },
  redisSub: { on: vi.fn(), subscribe: vi.fn() },
  publishWaitTime: vi.fn().mockResolvedValue(undefined),
  subscribeCheckpoint: vi.fn().mockResolvedValue(() => {}),
  waitTimeChannel: "wait_time_updates",
}));

const {
  ingestOfficialWaitTimes,
  parseSwtTimestamp,
  sourceTag,
  clearIngestCache,
} = await import("../src/waitTimeIngest");

beforeEach(async () => {
  clearIngestCache();
  await prisma.waitTime.deleteMany({});
  await prisma.checkpoint.deleteMany({});
  await prisma.airport.deleteMany({});

  // Create JFK airport with CHK-MAIN checkpoint
  await prisma.airport.create({
    data: {
      code: "JFK",
      name: "John F. Kennedy International Airport",
      city: "New York",
      state: "NY",
      country: "US",
      timezone: "America/New_York",
    },
  });

  await prisma.checkpoint.create({
    data: {
      airportId: (await prisma.airport.findUnique({ where: { code: "JFK" } }))!.id,
      code: "CHK-MAIN",
      name: "Main",
      terminal: "Main",
    },
  });

  mockFetch.mockClear();
});

afterEach(async () => {
  await prisma.waitTime.deleteMany({});
  await prisma.checkpoint.deleteMany({});
  await prisma.airport.deleteMany({});
  globalThis.fetch = origFetch;
});

describe("parseSwtTimestamp", () => {
  it("parses ISO 8601 timestamps", () => {
    const d = parseSwtTimestamp("2026-09-23T19:33:28Z");
    expect(d).not.toBeNull();
    expect(d!.getUTCFullYear()).toBe(2026);
  });

  it("parses Security Wait Times format YYYY-MM-DD HH:MM:SS", () => {
    const d = parseSwtTimestamp("2026-09-23 19:33:28");
    expect(d).not.toBeNull();
    expect(d!.getUTCFullYear()).toBe(2026);
    expect(d!.getUTCHours()).toBe(19);
    expect(d!.getUTCMinutes()).toBe(33);
  });

  it("returns null for null input", () => {
    expect(parseSwtTimestamp(null)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseSwtTimestamp("")).toBeNull();
  });

  it("returns null for garbage input", () => {
    expect(parseSwtTimestamp("not-a-date")).toBeNull();
  });

  it("handles midnight boundary correctly", () => {
    const d = parseSwtTimestamp("2026-09-23 00:00:00");
    expect(d).not.toBeNull();
    expect(d!.getUTCHours()).toBe(0);
    expect(d!.getUTCMinutes()).toBe(0);
  });
});

describe("sourceTag", () => {
  it("tags live measurements as official-live", () => {
    expect(sourceTag("live")).toBe("official-live");
  });

  it("tags modelled measurements as official-modelled", () => {
    expect(sourceTag("modelled")).toBe("official-modelled");
    expect(sourceTag("unavailable")).toBe("official-modelled");
  });
});

describe("ingestOfficialWaitTimes", () => {
  it("ingests standard wait time for live airport", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: 15,
          precheck_minutes: 8,
          measurement: "live",
          precheck_measurement: "live",
          model: "primary",
          source: "Live checkpoint feed (Port Authority of NY and NJ)",
          updated_at: "2026-09-23 19:33:28",
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    expect(jfkResults.length).toBeGreaterThan(0);
    const standardResult = jfkResults.find((r) => r.reportType === "standard");
    expect(standardResult).toBeDefined();
    expect(standardResult!.inserted).toBe(true);
    expect(standardResult!.minutes).toBe(15);
    expect(standardResult!.source).toBe("official-live");
    expect(standardResult!.measurement).toBe("live");
  });

  it("does not present modelled as live", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: 25,
          precheck_minutes: 12,
          measurement: "modelled",
          precheck_measurement: "modelled",
          model: "simplified",
          source: "Modelled from TSA counts",
          updated_at: "2026-09-23 19:33:28",
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    const standardResult = jfkResults.find((r) => r.reportType === "standard");
    expect(standardResult!.source).toBe("official-modelled");
    expect(standardResult!.measurement).toBe("modelled");
  });

  it("skips unavailable measurements", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: null,
          precheck_minutes: null,
          measurement: "unavailable",
          precheck_measurement: "unavailable",
          model: null,
          source: "No data available",
          updated_at: null,
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    const standardResult = jfkResults.find((r) => r.reportType === "standard");
    expect(standardResult!.inserted).toBe(false);
    expect(standardResult!.skipped).toContain("unavailable");
  });

  it("deduplicates by timestamp at database level", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: 15,
          precheck_minutes: 8,
          measurement: "live",
          precheck_measurement: "live",
          model: "primary",
          source: "Live checkpoint feed",
          updated_at: "2026-09-23 19:33:28",
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    // First ingestion - inserts into DB
    await ingestOfficialWaitTimes();

    // Clear ingest cache to force DB-level dedup check on second call
    clearIngestCache();

    // Second ingestion - should skip duplicates at DB level
    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    const standardResult = jfkResults.find((r) => r.reportType === "standard");
    expect(standardResult!.inserted).toBe(false);
    expect(standardResult!.skipped).toBe("duplicate timestamp");

    // Verify no duplicate records in DB
    const allReports = await prisma.waitTime.findMany({
      where: {
        source: { startsWith: "official" },
        checkpoint: { code: "CHK-MAIN" },
      },
    });
    const standardReports = allReports.filter((r) => r.reportType === "standard");
    expect(standardReports.length).toBe(1); // only one standard report
  });

  it("handles HTTP error gracefully", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: "Service unavailable" }),
    } as Response);

    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    expect(jfkResults.length).toBe(1);
    expect(jfkResults[0].inserted).toBe(false);
    expect(jfkResults[0].skipped).toContain("503");
  });

  it("respects 60-second cache", async () => {
    globalThis.fetch = mockFetch;
    let callCount = 0;
    mockFetch.mockImplementation(() => {
      callCount++;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          airport: {
            iata: "JFK",
            name: "John F. Kennedy International Airport",
            city: "New York",
            state: "NY",
            standard_minutes: 15,
            precheck_minutes: 8,
            measurement: "live",
            precheck_measurement: "live",
            model: "primary",
            source: "Live checkpoint feed",
            updated_at: "2026-09-23 19:33:28",
          },
          generated_at: "2026-09-23T19:36:40+00:00",
        }),
      } as Response);
    });

    await ingestOfficialWaitTimes();
    await ingestOfficialWaitTimes(); // Should use cache, no additional fetch

    expect(callCount).toBe(6); // 6 airports fetched once, then all cached
  });

  it("distinguishes provider refreshed from observation timestamp", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: 15,
          precheck_minutes: 8,
          measurement: "live",
          precheck_measurement: "live",
          model: "primary",
          source: "Live checkpoint feed",
          updated_at: "2026-09-23 19:33:28",
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    const results = await ingestOfficialWaitTimes();
    const jfkResults = results.filter((r) => r.airportCode === "JFK");

    const standardResult = jfkResults.find((r) => r.reportType === "standard");
    expect(standardResult!.providerRefreshedAt).toBe(
      "2026-09-23T19:36:40.000Z",
    );
    expect(standardResult!.reportedAt).toBe(
      "2026-09-23T19:33:28.000Z",
    );
    // Provider refreshed at should be different from observation time
    expect(standardResult!.providerRefreshedAt).not.toBe(
      standardResult!.reportedAt,
    );
  });

  it("writes to database with source official-live", async () => {
    globalThis.fetch = mockFetch;
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        airport: {
          iata: "JFK",
          name: "John F. Kennedy International Airport",
          city: "New York",
          state: "NY",
          standard_minutes: 15,
          precheck_minutes: 8,
          measurement: "live",
          precheck_measurement: "live",
          model: "primary",
          source: "Live checkpoint feed",
          updated_at: "2026-09-23 19:33:28",
        },
        generated_at: "2026-09-23T19:36:40+00:00",
      }),
    } as Response);

    await ingestOfficialWaitTimes();

    const reports = await prisma.waitTime.findMany({
      where: { source: { startsWith: "official" } },
    });
    expect(reports.length).toBe(2); // standard + precheck

    const standard = reports.find((r) => r.reportType === "standard");
    expect(standard).toBeDefined();
    expect(standard!.source).toBe("official-live");
    expect(standard!.userId).toBeNull();
    expect(standard!.minutes).toBe(15);
  });
});
