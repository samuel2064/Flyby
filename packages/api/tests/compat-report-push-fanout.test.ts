import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth";

const sendNotificationMock = vi.fn().mockResolvedValue({ statusCode: 201 });
vi.mock("web-push", () => ({
  generateVAPIDKeys: () => ({
    publicKey: "test-public-key-base64url",
    privateKey: "test-private-key-base64url",
  }),
  setVapidDetails: vi.fn(),
  sendNotification: sendNotificationMock,
}));

const prisma = new PrismaClient();

let airportCode: string;
let checkpointName: string;
let userId: string;
let endpoint: string;

const originalPublicKey = process.env.VAPID_PUBLIC_KEY;
const originalPrivateKey = process.env.VAPID_PRIVATE_KEY;

beforeAll(async () => {
  const airport = await prisma.airport.findFirst({ orderBy: { code: "asc" } });
  if (!airport) throw new Error("no airport in the seeded catalog");
  airportCode = airport.code;
  const checkpoint = await prisma.checkpoint.findFirst({
    where: { airportId: airport.id },
    orderBy: { name: "asc" },
  });
  if (!checkpoint) throw new Error("no checkpoint in the seeded catalog");
  checkpointName = checkpoint.name;
  const user = await prisma.user.create({
    data: {
      email: `compat-fanout-${Date.now()}@example.com`,
      passwordHash: hashPassword("Password123!"),
      displayName: "Test User",
    },
  });
  userId = user.id;
});

beforeEach(async () => {
  sendNotificationMock.mockClear();
  process.env.VAPID_PUBLIC_KEY = "configured-public-key";
  process.env.VAPID_PRIVATE_KEY = "configured-private-key";
  endpoint = `https://example.com/push/fanout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const airport = await prisma.airport.findFirst({ where: { code: airportCode } });
  if (!airport) throw new Error("no airport in the seeded catalog");
  await prisma.notificationSubscription.create({
    data: {
      endpoint,
      keys: JSON.stringify({ p256dh: "p256dh-fanout", auth: "auth-fanout" }),
      airportId: airport.id,
      userId,
    },
  });
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, dndEnabled: false, thresholdMinutes: 30 },
    update: { dndEnabled: false, thresholdMinutes: 30 },
  });
});

afterEach(async () => {
  if (originalPublicKey === undefined) delete process.env.VAPID_PUBLIC_KEY;
  else process.env.VAPID_PUBLIC_KEY = originalPublicKey;
  if (originalPrivateKey === undefined) delete process.env.VAPID_PRIVATE_KEY;
  else process.env.VAPID_PRIVATE_KEY = originalPrivateKey;
  await prisma.notificationSubscription.deleteMany({ where: { endpoint } });
  await prisma.waitTime.deleteMany({ where: { source: "crowd", userId: null } });
});

afterAll(async () => {
  await prisma.notificationSubscription.deleteMany({ where: { endpoint } });
  await prisma.notificationPreference.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { email: { contains: "compat-fanout-" } } });
  await prisma.$disconnect();
});

/**
 * Deploy-tree report parity (TIR-339, deploy TIR-1753).
 *
 * The deployed tree fans a push notification out to the airport's subscribers
 * when a report crosses their threshold. The candidate's native report route
 * does that, but the deploy-compat report route (POST /api/wait-times - the
 * path the deployed web app and QA post to) did not, so the push product
 * would have gone silent on the deployed report path at the cutover.
 */

describe("compat report - push fan-out", () => {
  it("notifies the airport's subscribers when a report crosses the threshold", async () => {
    const res = await request(app).post("/api/wait-times").set("X-Session-Id", `fanout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).send({
      airport: airportCode,
      checkpoint: checkpointName,
      waitMinutes: 45,
    });
    expect(res.status).toBe(201);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    const [target] = sendNotificationMock.mock.calls[0] as [{ endpoint: string }];
    expect(target.endpoint).toBe(endpoint);
  });

  it("does not notify below the subscriber's threshold", async () => {
    const res = await request(app).post("/api/wait-times").set("X-Session-Id", `fanout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).send({
      airport: airportCode,
      checkpoint: checkpointName,
      waitMinutes: 5,
    });
    expect(res.status).toBe(201);
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("can be switched off with FLYBY_AUTO_NOTIFICATIONS=false", async () => {
    const original = process.env.FLYBY_AUTO_NOTIFICATIONS;
    process.env.FLYBY_AUTO_NOTIFICATIONS = "false";
    try {
      const res = await request(app).post("/api/wait-times").set("X-Session-Id", `fanout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).send({
        airport: airportCode,
        checkpoint: checkpointName,
        waitMinutes: 45,
      });
      expect(res.status).toBe(201);
      expect(sendNotificationMock).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) delete process.env.FLYBY_AUTO_NOTIFICATIONS;
      else process.env.FLYBY_AUTO_NOTIFICATIONS = original;
    }
  });
});
