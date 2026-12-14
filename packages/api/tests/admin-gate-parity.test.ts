import request from "supertest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import app from "../src/app";

/**
 * Admin gate parity (TIR-339, deploy contract).
 *
 * The deployed tree reads ADMIN_API_KEY per request, so a key that is
 * provisioned or rotated after boot takes effect without a redeploy, and the
 * moderation routes answer the deployed tree's exact 503 body when it is
 * unset. The compat moderation gate used to capture the value at module load,
 * which pinned it to whatever the process saw at boot.
 */

const original = process.env.ADMIN_API_KEY;

beforeEach(() => {
  delete process.env.ADMIN_API_KEY;
});

afterEach(() => {
  if (original === undefined) delete process.env.ADMIN_API_KEY;
  else process.env.ADMIN_API_KEY = original;
});

describe("admin gate parity", () => {
  it("answers the deployed tree's 503 body when ADMIN_API_KEY is unset", async () => {
    const res = await request(app).post("/api/moderation/reports/rpt_parity/hide");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: "Moderation is disabled: ADMIN_API_KEY is not configured",
    });
  });

  it("reads the key per request, so a key provisioned after boot is honored", async () => {
    process.env.ADMIN_API_KEY = "provisioned-after-boot";
    const res = await request(app).post("/api/moderation/reports/rpt_parity/hide");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Invalid or missing admin key" });
  });

  it("keeps the moderation queue fail-closed", async () => {
    const res = await request(app).get("/api/moderation/reports");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: "Moderation is disabled: ADMIN_API_KEY is not configured",
    });
  });
});
