import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import { _reportLimitStateForTests } from "../src/reportLimits";

const prisma = new PrismaClient();

/**
 * Abuse ceilings on the public report write path (TIR-339, TIR-391 parity).
 *
 * The deployed tree bounds writes with a traveler window (one report per
 * identity per 30s) AND a per-IP ceiling (REPORT_IP_RATE_LIMIT per 30s). The
 * second window is the one that makes the first enforceable, because the
 * identity is client-asserted: without the per-IP ceiling, rotating the
 * identity buys a fresh traveler window on every request.
 *
 * The candidate tree had neither on the native route (its traveler key was a
 * fresh random id per request when no session header was sent, so the window
 * never engaged) and only the traveler window on the deploy-compat route.
 */

let checkpointId = "";
const originalIpLimit = process.env.REPORT_IP_RATE_LIMIT;

beforeAll(async () => {
  const res = await request(app).get("/api/airports/apt-jfk");
  const airport = res.body?.data ?? res.body;
  checkpointId = airport?.checkpoints?.[0]?.id ?? "";
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  _reportLimitStateForTests.clear();
});

afterEach(() => {
  if (originalIpLimit === undefined) delete process.env.REPORT_IP_RATE_LIMIT;
  else process.env.REPORT_IP_RATE_LIMIT = originalIpLimit;
  _reportLimitStateForTests.clear();
});

const nativeReport = (body: Record<string, unknown>) =>
  request(app).post(`/api/checkpoints/${checkpointId}/wait-times`).send(body);

const compatReport = (body: Record<string, unknown>) => request(app).post("/api/wait-times").send(body);

const validNative = { minutes: 5, reportedAt: new Date().toISOString(), source: "crowd" };
const validCompat = { airport: "JFK", checkpoint: "Main", waitMinutes: 5 };

describe("report abuse ceilings (TIR-391 parity)", () => {
  it("keeps the traveler window on the native route: the second anonymous report is rejected", async () => {
    const first = await nativeReport(validNative);
    expect(first.status).toBe(201);

    const second = await nativeReport(validNative);
    expect(second.status).toBe(429);
    expect(second.headers["retry-after"]).toBeDefined();
    expect(second.body.error).toMatch(/rate limit/i);
  });

  it("keeps the traveler window on the deploy-compat route with the deployed tree's message", async () => {
    const first = await compatReport(validCompat);
    expect(first.status).toBe(201);

    const second = await compatReport(validCompat);
    expect(second.status).toBe(429);
    expect(second.headers["retry-after"]).toBeDefined();
    expect(second.body.errors[0].field).toBe("rateLimit");
    expect(second.body.errors[0].message).toMatch(/Too many reports; retry in \d+s/);
  });

  it("bounds identity rotation on the native route with the per-IP ceiling", async () => {
    process.env.REPORT_IP_RATE_LIMIT = "2";

    const first = await nativeReport(validNative).set("X-Session-Id", "rot-1");
    expect(first.status).toBe(201);
    const second = await nativeReport(validNative).set("X-Session-Id", "rot-2");
    expect(second.status).toBe(201);

    const third = await nativeReport(validNative).set("X-Session-Id", "rot-3");
    expect(third.status).toBe(429);
    expect(third.headers["retry-after"]).toBeDefined();
    expect(third.body.error).toMatch(/network/i);
  });

  it("bounds identity rotation on the deploy-compat route with the per-IP ceiling", async () => {
    process.env.REPORT_IP_RATE_LIMIT = "2";

    const first = await compatReport(validCompat).set("X-User-Id", "rot-1");
    expect(first.status).toBe(201);
    const second = await compatReport(validCompat).set("X-User-Id", "rot-2");
    expect(second.status).toBe(201);

    const third = await compatReport(validCompat).set("X-User-Id", "rot-3");
    expect(third.status).toBe(429);
    expect(third.headers["retry-after"]).toBeDefined();
    expect(third.body.errors[0].field).toBe("rateLimit");
    expect(third.body.errors[0].message).toMatch(/Too many reports from this network; retry in \d+s/);
  });

  it("does not let an invalid report consume a window", async () => {
    const invalid = await compatReport({ airport: "JFK" });
    expect(invalid.status).toBe(400);

    const valid = await compatReport(validCompat);
    expect(valid.status).toBe(201);
  });
});

describe("request body cap (TIR-1675 parity)", () => {
  it("rejects a body over the 32 KB cap with 413", async () => {
    const oversized = { ...validCompat, padding: "x".repeat(40 * 1024) };
    const res = await compatReport(oversized);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: "payload_too_large",
      message: "Request body exceeds the 32 KB limit",
    });
  });

  it("accepts a legitimate report payload", async () => {
    const res = await compatReport(validCompat);
    expect(res.status).toBe(201);
  });

  it("answers malformed JSON with 400 instead of 500", async () => {
    const res = await request(app)
      .post("/api/wait-times")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "bad_request", message: "Malformed JSON body" });
  });
});
