import { describe, it, expect } from "vitest";
import {
  computeWaitTimesSummary,
  freshnessCategoryFor,
  FRESHNESS_THRESHOLD_MINUTES,
  FRESHNESS_THRESHOLD_MS,
} from "../src/waitStats";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");

describe("freshnessCategoryFor", () => {
  it("keeps the shared cutoff at 30 minutes", () => {
    expect(FRESHNESS_THRESHOLD_MINUTES).toBe(30);
    expect(FRESHNESS_THRESHOLD_MS).toBe(30 * 60 * 1000);
  });

  it("puts an airport without any report in the waiting group", () => {
    expect(freshnessCategoryFor({ sampleSize: 0, latestReportedAt: null, now: NOW })).toBe("waiting");
  });

  it("calls a report live up to the cutoff and historical past it", () => {
    const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60 * 1000).toISOString();
    expect(freshnessCategoryFor({ sampleSize: 1, latestReportedAt: at(1), now: NOW })).toBe("live");
    expect(freshnessCategoryFor({ sampleSize: 1, latestReportedAt: at(29), now: NOW })).toBe("live");
    expect(freshnessCategoryFor({ sampleSize: 1, latestReportedAt: at(30), now: NOW })).toBe("live");
    expect(freshnessCategoryFor({ sampleSize: 1, latestReportedAt: at(31), now: NOW })).toBe("historical");
    expect(freshnessCategoryFor({ sampleSize: 1, latestReportedAt: at(60 * 24), now: NOW })).toBe(
      "historical",
    );
  });

  it("never calls a report live without a usable timestamp", () => {
    expect(freshnessCategoryFor({ sampleSize: 3, latestReportedAt: null, now: NOW })).toBe("historical");
    expect(freshnessCategoryFor({ sampleSize: 3, latestReportedAt: "not-a-date", now: NOW })).toBe(
      "historical",
    );
  });

  it("classifies from the exact timestamp, not the rounded display age", () => {
    const summary = computeWaitTimesSummary(
      NOW,
      [{ code: "AAA", name: "Airstrip A", timezone: "UTC" }],
      new Map([
        [
          "AAA",
          [{ minutes: 10, reportedAt: new Date(NOW - 30.4 * 60 * 1000) }],
        ],
      ]),
    );
    const row = summary.airports[0];
    // The display age rounds to 30 minutes, which reads as "still live".
    expect(row.reportAgeMinutes).toBe(30);
    // The group follows the exact timestamp: 30.4 minutes is past the cutoff.
    expect(row.freshnessCategory).toBe("historical");
    expect(summary.groups.historical.map((a) => a.airport)).toEqual(["AAA"]);
    expect(summary.groups.live).toHaveLength(0);
  });
});

describe("computeWaitTimesSummary groups", () => {
  const airports = [
    { code: "AAA", name: "Airstrip A", timezone: "UTC" },
    { code: "BBB", name: "Airstrip B", timezone: "UTC" },
    { code: "CCC", name: "Airstrip C", timezone: "UTC" },
  ];

  const reports = new Map([
    ["AAA", [{ minutes: 10, reportedAt: new Date(NOW - 5 * 60 * 1000) }]],
    ["BBB", [{ minutes: 20, reportedAt: new Date(NOW - 3 * 60 * 60 * 1000) }]],
    ["CCC", []],
  ]);

  it("sorts every airport into exactly one group", () => {
    const summary = computeWaitTimesSummary(NOW, airports, reports);
    expect(summary.groups.live.map((a) => a.airport)).toEqual(["AAA"]);
    expect(summary.groups.historical.map((a) => a.airport)).toEqual(["BBB"]);
    expect(summary.groups.waiting.map((a) => a.airport)).toEqual(["CCC"]);

    const grouped = [
      ...summary.groups.live,
      ...summary.groups.historical,
      ...summary.groups.waiting,
    ];
    expect(grouped).toHaveLength(summary.airports.length);
    expect(new Set(grouped.map((a) => a.airport)).size).toBe(summary.airports.length);
  });

  it("labels every row with the category it was grouped under", () => {
    const summary = computeWaitTimesSummary(NOW, airports, reports);
    for (const row of summary.airports) {
      expect(["live", "historical", "waiting"]).toContain(row.freshnessCategory);
    }
    expect(summary.airports.find((a) => a.airport === "AAA")?.freshnessCategory).toBe("live");
    expect(summary.airports.find((a) => a.airport === "BBB")?.freshnessCategory).toBe("historical");
    expect(summary.airports.find((a) => a.airport === "CCC")?.freshnessCategory).toBe("waiting");
  });

  it("keeps the flat airport list intact next to the groups", () => {
    const summary = computeWaitTimesSummary(NOW, airports, reports);
    expect(summary.airports.map((a) => a.airport)).toEqual(["AAA", "BBB", "CCC"]);
    expect(summary.airportCount).toBe(3);
    expect(summary.airportsWithData).toBe(2);
    const live = summary.groups.live[0];
    const flat = summary.airports[0];
    expect(live.latestWaitMinutes).toBe(flat.latestWaitMinutes);
    expect(live.latestReportedAt).toBe(flat.latestReportedAt);
    expect(live.reportAgeMinutes).toBe(flat.reportAgeMinutes);
    expect(live.sampleSize).toBe(flat.sampleSize);
  });
});
