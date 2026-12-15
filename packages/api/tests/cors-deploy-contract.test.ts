import request from "supertest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { register } from "prom-client";

/**
 * CORS deploy contract (TIR-339).
 *
 * The deployed tree answers a preflight from an origin outside its allowlist
 * with 403 {"error":"Origin not allowed"}, advertises a fixed method list and
 * a fixed request-header allowlist, and exposes X-Subscription-Auth so a
 * browser can read the capability the deploy-compat subscribe route issues.
 *
 * The candidate answered such a preflight with 204 and a permissive header
 * set (the cors package echoing whatever the browser asked for), and exposed
 * no headers at all - so a browser could never read the subscription
 * capability, and the repo's own scheduled live smoke - which asserts the 403
 * - would go red against the cutover build.
 */

const originalEnv = process.env;

async function loadApp(env: Record<string, string | undefined>) {
  vi.resetModules();
  register.clear();
  process.env = { ...originalEnv, ...env };
  const mod = await import("../src/app");
  return mod.default;
}

const PRODUCTION_ENV = {
  NODE_ENV: "production",
  ALLOWED_ORIGINS: "https://flyby-web.onrender.com",
  CORS_ORIGINS: "",
};

describe("CORS deploy contract", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.resetModules();
  });

  it("answers a preflight from an origin outside the allowlist with the deployed tree's 403", async () => {
    const app = await loadApp(PRODUCTION_ENV);

    const denied = await request(app)
      .options("/api/wait-times")
      .set("Origin", "https://attacker.example")
      .set("Access-Control-Request-Method", "POST");

    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: "Origin not allowed" });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("advertises the deployed tree's method and header lists on an allowed preflight", async () => {
    const app = await loadApp(PRODUCTION_ENV);

    const allowed = await request(app)
      .options("/api/wait-times")
      .set("Origin", "https://flyby-web.onrender.com")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type,x-subscription-auth");

    expect(allowed.status).toBe(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://flyby-web.onrender.com");
    expect(allowed.headers["access-control-allow-methods"]).toBe("GET,POST,PUT,PATCH,DELETE,OPTIONS");
    expect(allowed.headers["access-control-allow-headers"]).toBe(
      "Content-Type,Authorization,X-Admin-Key,X-Subscription-Auth,X-User-Id",
    );
  });

  it("exposes the subscription capability header to the browser", async () => {
    const app = await loadApp(PRODUCTION_ENV);

    const res = await request(app)
      .get("/api/airports")
      .set("Origin", "https://flyby-web.onrender.com");

    expect(res.headers["access-control-allow-origin"]).toBe("https://flyby-web.onrender.com");
    expect(res.headers["access-control-expose-headers"]).toBe("X-Subscription-Auth");
  });

  it("still processes a normal request from an origin outside the allowlist without allow-origin headers", async () => {
    // The deployed tree lets a non-preflight request from a disallowed origin
    // through without CORS headers (the browser is what blocks the response);
    // only the preflight is refused outright.
    const app = await loadApp(PRODUCTION_ENV);

    const res = await request(app)
      .get("/api/airports")
      .set("Origin", "https://attacker.example");

    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("allows any origin outside production, including the preflight", async () => {
    const app = await loadApp({
      NODE_ENV: "development",
      ALLOWED_ORIGINS: "",
      CORS_ORIGINS: "",
    });

    const allowed = await request(app)
      .options("/api/airports")
      .set("Origin", "http://localhost:5173")
      .set("Access-Control-Request-Method", "GET");

    expect(allowed.status).toBe(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
});
