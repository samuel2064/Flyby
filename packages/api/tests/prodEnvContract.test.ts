import request from "supertest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { register } from "prom-client";

/**
 * Production environment contract (TIR-339, M4 production cutover).
 *
 * The legacy production service on `main` configures:
 *   - CORS_ORIGINS=https://flyby-web.onrender.com (the legacy variable name)
 *   - no REDIS_URL (SSE ran in-process)
 *   - no GIT_COMMIT
 *
 * The candidate API reads ALLOWED_ORIGINS, and used to fall back to
 * "allow any origin" when that variable was missing. After the rootDir
 * switch the production allowlist would have been silently dropped, so the
 * cutover had to change the code, not only the dashboard. These tests pin
 * that behaviour.
 */

const originalEnv = process.env;

async function loadApp(env: Record<string, string | undefined>) {
  vi.resetModules();
  // The app registers its Prometheus metrics at import time, and each fresh
  // import would otherwise fail with "a metric with this name has already
  // been registered".
  register.clear();
  process.env = { ...originalEnv, ...env };
  const mod = await import("../src/app");
  return mod.default;
}

describe("production CORS allowlist", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.resetModules();
  });

  it("keeps the allowlist from ALLOWED_ORIGINS", async () => {
    const app = await loadApp({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "https://flyby-web.onrender.com",
      CORS_ORIGINS: "",
    });

    const allowed = await request(app)
      .options("/api/airports")
      .set("Origin", "https://flyby-web.onrender.com")
      .set("Access-Control-Request-Method", "GET");

    expect(allowed.headers["access-control-allow-origin"]).toBe("https://flyby-web.onrender.com");
  });

  it("accepts the legacy CORS_ORIGINS variable so the cutover keeps the allowlist", async () => {
    const app = await loadApp({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "",
      CORS_ORIGINS: "https://flyby-web.onrender.com",
    });

    const allowed = await request(app)
      .options("/api/airports")
      .set("Origin", "https://flyby-web.onrender.com")
      .set("Access-Control-Request-Method", "GET");

    expect(allowed.headers["access-control-allow-origin"]).toBe("https://flyby-web.onrender.com");
  });

  it("denies an origin outside the allowlist", async () => {
    const app = await loadApp({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "https://flyby-web.onrender.com",
      CORS_ORIGINS: "",
    });

    const denied = await request(app)
      .options("/api/airports")
      .set("Origin", "https://evil.example")
      .set("Access-Control-Request-Method", "GET");

    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("denies every cross-origin call when production has no allowlist at all", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = await loadApp({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "",
      CORS_ORIGINS: "",
    });

    const denied = await request(app)
      .options("/api/airports")
      .set("Origin", "https://flyby-web.onrender.com")
      .set("Access-Control-Request-Method", "GET");

    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it("allows any origin outside production", async () => {
    const app = await loadApp({
      NODE_ENV: "development",
      ALLOWED_ORIGINS: "",
      CORS_ORIGINS: "",
    });

    const allowed = await request(app)
      .options("/api/airports")
      .set("Origin", "http://localhost:5173")
      .set("Access-Control-Request-Method", "GET");

    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
});

describe("release fingerprint endpoint", () => {
  afterEach(() => {
    process.env = originalEnv;
    vi.resetModules();
  });

  it("reports GIT_COMMIT when it is set explicitly", async () => {
    const app = await loadApp({
      GIT_COMMIT: "abc1234",
      RENDER_GIT_COMMIT: "render9999",
    });

    const res = await request(app).get("/api/commit");

    expect(res.status).toBe(200);
    expect(res.body.commit).toBe("abc1234");
  });

  it("falls back to RENDER_GIT_COMMIT, which Render injects on every deploy", async () => {
    const app = await loadApp({
      GIT_COMMIT: "",
      RENDER_GIT_COMMIT: "render9999",
    });

    const res = await request(app).get("/api/commit");

    expect(res.status).toBe(200);
    expect(res.body.commit).toBe("render9999");
  });

  it("reports unknown when neither variable is set", async () => {
    const app = await loadApp({
      GIT_COMMIT: "",
      RENDER_GIT_COMMIT: "",
    });

    const res = await request(app).get("/api/commit");

    expect(res.status).toBe(200);
    expect(res.body.commit).toBe("unknown");
  });
});
