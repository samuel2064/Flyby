import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";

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

let airportId: string;
let subscriptionId: string;
let endpoint: string;

const originalPublicKey = process.env.VAPID_PUBLIC_KEY;
const originalPrivateKey = process.env.VAPID_PRIVATE_KEY;

async function createSubscription(): Promise<void> {
  endpoint = `https://example.com/push/trigger-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const sub = await prisma.notificationSubscription.create({
    data: {
      endpoint,
      keys: JSON.stringify({ p256dh: "p256dh-trigger", auth: "auth-trigger" }),
      airportId,
      userId: null,
    },
  });
  subscriptionId = sub.id;
}

beforeAll(async () => {
  const airport = await prisma.airport.findFirst();
  if (airport) airportId = airport.id;
});

beforeEach(async () => {
  sendNotificationMock.mockClear();
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  await createSubscription();
});

afterEach(async () => {
  if (originalPublicKey === undefined) delete process.env.VAPID_PUBLIC_KEY;
  else process.env.VAPID_PUBLIC_KEY = originalPublicKey;
  if (originalPrivateKey === undefined) delete process.env.VAPID_PRIVATE_KEY;
  else process.env.VAPID_PRIVATE_KEY = originalPrivateKey;
  await prisma.notificationSubscription.deleteMany({ where: { endpoint } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * Deploy-tree trigger parity (TIR-339, deploy TIR-1753).
 *
 * The deployed tree resolves the targeted subscription (by id or endpoint
 * alias) and delivers a real web-push message to it, reporting the outcome in
 * an additive `push` field. The candidate only broadcast to the event
 * streams, so a notification triggered through the deployed contract never
 * reached the subscriber's device.
 */

describe("compat notification trigger - push delivery", () => {
  it("reports push_not_configured when the VAPID keys are absent", async () => {
    const res = await request(app).post("/api/notifications/trigger").send({
      subscriptionId,
      payload: { title: "Test", body: "Test body" },
    });
    expect(res.status).toBe(200);
    expect(res.body.sent).toBe(true);
    expect(res.body.push).toEqual({ attempted: false, reason: "push_not_configured" });
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("delivers the push and reports it when the keys are configured", async () => {
    process.env.VAPID_PUBLIC_KEY = "configured-public-key";
    process.env.VAPID_PRIVATE_KEY = "configured-private-key";

    const res = await request(app).post("/api/notifications/trigger").send({
      subscriptionId,
      payload: { title: "Test", body: "Test body" },
    });
    expect(res.status).toBe(200);
    expect(res.body.push).toEqual({ attempted: true, sent: true });
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    const [target, payload] = sendNotificationMock.mock.calls[0] as [unknown, string];
    expect((target as { endpoint: string }).endpoint).toBe(endpoint);
    expect(JSON.parse(payload as string).subscriptionId).toBe(subscriptionId);
  });

  it("resolves the subscription by endpoint alias too", async () => {
    process.env.VAPID_PUBLIC_KEY = "configured-public-key";
    process.env.VAPID_PRIVATE_KEY = "configured-private-key";

    const res = await request(app).post("/api/notifications/trigger").send({
      subscriptionId: endpoint,
      payload: { title: "Test", body: "Test body" },
    });
    expect(res.status).toBe(200);
    expect(res.body.push).toEqual({ attempted: true, sent: true });
  });

  it("omits the push field when the subscription does not exist", async () => {
    process.env.VAPID_PUBLIC_KEY = "configured-public-key";
    process.env.VAPID_PRIVATE_KEY = "configured-private-key";

    const res = await request(app).post("/api/notifications/trigger").send({
      subscriptionId: "sub_does_not_exist",
      payload: { title: "Test", body: "Test body" },
    });
    expect(res.status).toBe(200);
    expect(res.body.push).toBeUndefined();
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("reports an expired push endpoint and drops the subscription", async () => {
    process.env.VAPID_PUBLIC_KEY = "configured-public-key";
    process.env.VAPID_PRIVATE_KEY = "configured-private-key";
    sendNotificationMock.mockRejectedValueOnce({ statusCode: 410, message: "gone" });

    const res = await request(app).post("/api/notifications/trigger").send({
      subscriptionId,
      payload: { title: "Test", body: "Test body" },
    });
    expect(res.status).toBe(200);
    expect(res.body.push).toEqual({ attempted: true, sent: false, expired: true, statusCode: 410 });
    const row = await prisma.notificationSubscription.findUnique({ where: { id: subscriptionId } });
    expect(row).toBeNull();
  });
});
