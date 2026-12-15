import request from "supertest";
import { describe, it, expect, afterEach } from "vitest";
import app from "../src/app";

/**
 * Deploy-tree surface parity (TIR-339): the root banner, the operational
 * metrics route and the PUT alias of the preference route.
 *
 * The route-table diff of the deployed tree against the candidate found all
 * three missing. The deployed service answers / and /api/metrics with a
 * document, and PUT /api/notifications/preferences with its flat production
 * 404; the candidate answered the generic route-not-found envelope for all
 * three.
 */

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

describe("deploy-tree root and metrics routes", () => {
  it("answers the deployed tree's root banner", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "Flyby API is running",
      version: "1.0.0",
      endpoints: ["/api/health", "/health"],
    });
  });

  it("answers the deployed tree's operational metrics document", async () => {
    const res = await request(app).get("/api/metrics");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      "memory",
      "pushConfigured",
      "service",
      "sseClients",
      "startedAt",
      "status",
      "timestamp",
      "uptimeSeconds",
    ]);
    expect(res.body.service).toBe("flyby-api");
    expect(res.body.status).toBe("ok");
    expect(typeof res.body.uptimeSeconds).toBe("number");
    expect(typeof res.body.sseClients).toBe("number");
    expect(typeof res.body.pushConfigured).toBe("boolean");
    expect(Object.keys(res.body.memory).sort()).toEqual(["heapUsedMB", "rssMB"]);
    expect(new Date(res.body.startedAt).toString()).not.toBe("Invalid Date");
    expect(new Date(res.body.timestamp).toString()).not.toBe("Invalid Date");
  });

  it("keeps the Prometheus exposition on /metrics", async () => {
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(200);
    expect(res.text.length).toBeGreaterThan(0);
  });
});

describe("deploy-tree PUT /api/notifications/preferences", () => {
  it("answers the deployed tree's flat 404 in production", async () => {
    process.env.NODE_ENV = "production";
    const res = await request(app)
      .put("/api/notifications/preferences")
      .send({ enabled: true, airports: [], minWaitChange: 5 });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found", path: "/api/notifications/preferences" });
  });

  it("updates the deploy-tree global preferences outside production", async () => {
    process.env.NODE_ENV = "test";
    const res = await request(app)
      .put("/api/notifications/preferences")
      .send({ enabled: false, airports: ["JFK"], minWaitChange: 7 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false, airports: ["JFK"], minWaitChange: 7 });

    const read = await request(app).get("/api/notifications/prefs");
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ enabled: false, airports: ["JFK"], minWaitChange: 7 });

    const restore = await request(app)
      .put("/api/notifications/preferences")
      .send({ enabled: true, airports: [], minWaitChange: 5 });
    expect(restore.status).toBe(200);
  });
});
