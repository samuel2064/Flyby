// TIR-2142: the canonical airport order must be the same in every runtime.
//
// packages/api is ESM ("type": "module"), so under tsx (dev) and vitest the
// module has no __dirname - the seed file lookup used to fail there and the
// API silently fell back to code order, while the compiled CommonJS build
// applied the seed order. That made dev/test and the deployed contract
// disagree on the order of every airport list (TIR-339 M3 parity).
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { canonicalAirportCompare, seedFileCandidates } from "../src/airportCanonicalOrder";

const __dirname = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(__dirname, "..");

const catalog: Array<{ code: string }> = JSON.parse(
  readFileSync(resolve(__dirname, "../prisma/seed/airports.json"), "utf8"),
);

const byCanonicalOrder = (codes: string[]) =>
  codes.map((code) => ({ code })).sort(canonicalAirportCompare).map((a) => a.code);

describe("canonicalAirportCompare", () => {
  it("orders the mission airports exactly like the shared seed file", () => {
    const mission = ["ATL", "LAX", "JFK", "ORD", "SFO", "DEN", "SEA", "MIA", "IAH", "BOS"];
    const expected = mission
      .map((code) => catalog.findIndex((a) => a.code === code))
      .sort((a, b) => a - b)
      .map((index) => catalog[index].code);

    const sorted = byCanonicalOrder(mission);

    expect(sorted).toEqual(expected);
    // Code order is a different sequence - the point of the canonical order.
    expect(sorted).not.toEqual([...mission].sort());
  });

  it("keeps the seed order for every seeded airport, not just the mission ten", () => {
    const codes = catalog.map((a) => a.code);
    expect(byCanonicalOrder(codes)).toEqual(codes);
  });

  it("sorts unknown codes after the canonical list, alphabetically", () => {
    const sorted = byCanonicalOrder(["ZZZ", "ATL", "AAA", "JFK"]);
    const expectedKnown = ["ATL", "JFK"]
      .map((code) => catalog.findIndex((a) => a.code === code))
      .sort((a, b) => a - b)
      .map((index) => catalog[index].code);
    expect(sorted.slice(0, 2)).toEqual(expectedKnown);
    expect(sorted.slice(2)).toEqual(["AAA", "ZZZ"]);
  });

  it("finds the seed file in a pure ESM runtime (tsx dev has no __dirname)", () => {
    const candidates = seedFileCandidates(undefined, apiDir);
    expect(candidates.some((candidate) => existsSync(candidate))).toBe(true);
  });

  it("finds the seed file from the compiled dist directory", () => {
    const candidates = seedFileCandidates(resolve(apiDir, "dist"), apiDir);
    expect(candidates.some((candidate) => existsSync(candidate))).toBe(true);
  });
});
