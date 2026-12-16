import request from "supertest";
import { describe, it, expect } from "vitest";
import app from "../src/app";

// TIR-339 deploy contract: the deployed tree caps a JSON request body at
// 32 KB and answers 413 {"error":"payload_too_large",...} above it, and
// answers malformed JSON with 400 {"error":"bad_request",...}. The candidate
// parsed up to 10 MB, so the same request got a 400 from route validation
// where production answers 413 - the status divergence the M3 contract gate
// caught before the cutover.
const JSON_BODY_LIMIT_KB = 32;
const CONTRACT_ROUTES = [
  "/api/wait-times",
  "/api/push/subscribe",
  "/api/notifications/subscribe",
  "/api/subscriptions",
];

describe("JSON body size limit (deploy contract)", () => {
  it.each(CONTRACT_ROUTES)("answers 413 with the deployed body above the limit on %s", async (path) => {
    const padding = "x".repeat(JSON_BODY_LIMIT_KB * 1024 + 1);
    const res = await request(app).post(path).send({ airport: "JFK", waitMinutes: 10, note: padding });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: "payload_too_large",
      message: `Request body exceeds the ${JSON_BODY_LIMIT_KB} KB limit`,
    });
  });

  it("parses a body just under the limit and lets the route answer it", async () => {
    const padding = "x".repeat(JSON_BODY_LIMIT_KB * 1024 - 200);
    const res = await request(app).post("/api/wait-times").send({ note: padding });
    expect(res.status).toBe(400);
    expect(Array.isArray(res.body?.errors)).toBe(true);
  });

  it.each(CONTRACT_ROUTES)("answers 400 for malformed JSON with the deployed body on %s", async (path) => {
    const res = await request(app)
      .post(path)
      .set("Content-Type", "application/json")
      .send('{"airport":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "bad_request", message: "Malformed JSON body" });
  });
});
