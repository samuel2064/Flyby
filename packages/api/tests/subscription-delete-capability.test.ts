import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import app from "../src/app";
import { PrismaClient } from "@prisma/client";
import { hashPassword, signToken } from "../src/auth";

const prisma = new PrismaClient();

const CAPABILITY = "probe-capability-secret";

let airportId: string;

async function createSubscription(opts: { userId?: string | null; auth?: string } = {}) {
  const auth = opts.auth ?? CAPABILITY;
  return prisma.notificationSubscription.create({
    data: {
      endpoint: `https://example.com/push/cap-${Math.random().toString(36).slice(2)}`,
      keys: JSON.stringify({ p256dh: "p256dh-probe", auth }),
      airportId,
      userId: opts.userId ?? null,
    },
  });
}

async function createTestUser(email: string) {
  return prisma.user.create({
    data: { email, passwordHash: hashPassword("Password123!"), displayName: "Test User" },
  });
}

beforeAll(async () => {
  const airport = await prisma.airport.findFirst();
  if (airport) airportId = airport.id;
});

beforeEach(async () => {
  await prisma.notificationSubscription.deleteMany();
});

afterAll(async () => {
  await prisma.notificationSubscription.deleteMany();
  await prisma.user.deleteMany({ where: { email: { contains: "@example.com" } } });
  await prisma.$disconnect();
});

describe("subscription deletion capability (deploy-tree TIR-391)", () => {
  it("refuses a credential-less delete of an anonymous subscription and keeps the row", async () => {
    const sub = await createSubscription();
    const res = await request(app).delete(`/api/notifications/subscriptions/${sub.id}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: "unauthorized",
      message: "Subscription deletion requires the X-Subscription-Auth capability issued at subscribe time",
    });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).not.toBeNull();
  });

  it("keeps subscription ids publicly listable, so an id alone is never a credential", async () => {
    const sub = await createSubscription();
    const list = await request(app).get("/api/subscriptions");
    expect(list.status).toBe(200);
    const ids = (list.body.subscriptions ?? []).map((s: { id: string }) => s.id);
    expect(ids).toContain(sub.id);
    const res = await request(app).delete(`/api/notifications/subscriptions/${sub.id}`);
    expect(res.status).toBe(401);
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).not.toBeNull();
  });

  it("deletes with the capability issued at subscribe time", async () => {
    const sub = await createSubscription();
    const res = await request(app)
      .delete(`/api/notifications/subscriptions/${sub.id}`)
      .set("X-Subscription-Auth", CAPABILITY);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, id: sub.id });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).toBeNull();
  });

  it("refuses a wrong capability and keeps the row", async () => {
    const sub = await createSubscription();
    const res = await request(app)
      .delete(`/api/notifications/subscriptions/${sub.id}`)
      .set("X-Subscription-Auth", "not-the-capability");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: "unauthorized",
      message: "Subscription deletion requires the X-Subscription-Auth capability issued at subscribe time",
    });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).not.toBeNull();
  });

  it("answers the deployed tree's 404 body for an unknown id", async () => {
    const res = await request(app).delete("/api/notifications/subscriptions/nonexistent-id");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found", id: "nonexistent-id" });
  });

  it("serves the deploy-tree alias DELETE /api/notifications/:id", async () => {
    const sub = await createSubscription();

    const missing = await request(app).delete("/api/notifications/nonexistent-id");
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "not_found", id: "nonexistent-id" });

    const denied = await request(app).delete(`/api/notifications/${sub.id}`);
    expect(denied.status).toBe(401);
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).not.toBeNull();

    const allowed = await request(app)
      .delete(`/api/notifications/${sub.id}`)
      .set("X-Subscription-Auth", CAPABILITY);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({ success: true, id: sub.id });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).toBeNull();
  });

  it("rejects a valid capability with a mismatched X-User-Id", async () => {
    const owner = await createTestUser(`cap-owner-${Date.now()}@example.com`);
    const sub = await createSubscription({ userId: owner.id });
    const res = await request(app)
      .delete(`/api/notifications/subscriptions/${sub.id}`)
      .set("X-Subscription-Auth", CAPABILITY)
      .set("X-User-Id", "someone-else");
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: "forbidden",
      message: "Cannot delete another user's subscription",
    });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).not.toBeNull();
  });

  it("still lets the owning user delete their subscription with a JWT", async () => {
    const owner = await createTestUser(`cap-jwt-${Date.now()}@example.com`);
    const sub = await createSubscription({ userId: owner.id });
    const token = signToken({ sub: owner.id });
    const res = await request(app)
      .delete(`/api/notifications/subscriptions/${sub.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { id: sub.id } });
    expect(await prisma.notificationSubscription.findUnique({ where: { id: sub.id } })).toBeNull();
  });
});
