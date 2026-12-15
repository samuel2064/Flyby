import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import { hashPassword, signToken } from "../src/auth";

const prisma = new PrismaClient();

let airportId: string;
let userId: string;
let token: string;

beforeAll(async () => {
  const airport = await prisma.airport.findFirst();
  if (airport) airportId = airport.id;
  const user = await prisma.user.create({
    data: {
      email: `read-parity-${Date.now()}@example.com`,
      passwordHash: hashPassword("Password123!"),
      displayName: "Test User",
    },
  });
  userId = user.id;
  token = signToken({ sub: userId });
});

beforeEach(async () => {
  await prisma.notificationSubscription.deleteMany();
});

afterAll(async () => {
  await prisma.notificationSubscription.deleteMany();
  await prisma.user.deleteMany({ where: { email: { contains: "read-parity-" } } });
  await prisma.$disconnect();
});

/**
 * Deploy-tree read parity (TIR-339): the deployed service answers
 * GET /api/notifications/preferences and GET /api/notifications/subscriptions
 * without a token - the global preferences and the redacted subscription list.
 * The candidate answered 401 there because the native (token-scoped) routes
 * were mounted on the same paths.
 */

describe("GET /api/notifications/preferences", () => {
  it("answers the deployed tree's global preferences without a token", async () => {
    const res = await request(app).get("/api/notifications/preferences");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, airports: [], minWaitChange: 5 });
  });

  it("keeps the native per-user preferences for a token-carrying caller", async () => {
    const res = await request(app)
      .get("/api/notifications/preferences")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("data");
    expect(res.body.data).toHaveProperty("thresholdMinutes");
  });
});

describe("GET /api/notifications/subscriptions", () => {
  it("answers the deployed tree's redacted list without a token", async () => {
    await prisma.notificationSubscription.create({
      data: {
        endpoint: "https://example.com/push/read-parity",
        keys: JSON.stringify({ p256dh: "p256dh-read", auth: "auth-read" }),
        airportId,
        userId: null,
      },
    });

    const res = await request(app).get("/api/notifications/subscriptions");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.subscriptions)).toBe(true);
    expect(res.body.subscriptions.length).toBeGreaterThan(0);
    for (const sub of res.body.subscriptions) {
      expect(sub).not.toHaveProperty("endpoint");
      expect(sub).not.toHaveProperty("userId");
      expect(sub).not.toHaveProperty("p256dh");
      expect(sub).not.toHaveProperty("auth");
    }
  });

  it("keeps the native own-subscriptions list for a token-carrying caller", async () => {
    await prisma.notificationSubscription.create({
      data: {
        endpoint: "https://example.com/push/read-parity-own",
        keys: JSON.stringify({ p256dh: "p256dh-own", auth: "auth-own" }),
        airportId,
        userId,
      },
    });

    const res = await request(app)
      .get("/api/notifications/subscriptions")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].endpoint).toBe("https://example.com/push/read-parity-own");
  });

  it("still rejects an invalid token", async () => {
    const res = await request(app)
      .get("/api/notifications/subscriptions")
      .set("Authorization", "Bearer invalid-token");
    expect(res.status).toBe(401);
  });
});
