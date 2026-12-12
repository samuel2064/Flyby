import { describe, expect, it } from "vitest";
import {
  CUSTOM_MINUTES_ERROR,
  CUSTOM_MINUTES_MAX,
  CUSTOM_MINUTES_MIN,
  parseCustomMinutes,
  resolveReportedMinutes,
} from "../src/lib/reportMinutes";

// The product promise: the number in the field is the number that gets
// reported. A traveler who typed 999 must never have 15 minutes submitted
// behind their back - that was exactly what the sheet did (the field kept
// 999, the error was displayed, the submit button stayed enabled and the
// report went in as the previously selected preset).

describe("parseCustomMinutes", () => {
  it("accepts a whole number of minutes inside the range", () => {
    expect(parseCustomMinutes("30")).toBe(30);
    expect(parseCustomMinutes(String(CUSTOM_MINUTES_MIN))).toBe(CUSTOM_MINUTES_MIN);
    expect(parseCustomMinutes(String(CUSTOM_MINUTES_MAX))).toBe(CUSTOM_MINUTES_MAX);
  });

  it("rejects an out-of-range number instead of clamping it", () => {
    expect(parseCustomMinutes("999")).toBeNull();
    expect(parseCustomMinutes("0")).toBeNull();
    expect(parseCustomMinutes("-5")).toBeNull();
  });

  it("rejects an empty or non-numeric field", () => {
    expect(parseCustomMinutes("")).toBeNull();
    expect(parseCustomMinutes("   ")).toBeNull();
    expect(parseCustomMinutes("abc")).toBeNull();
  });

  it("names the accepted range in the error", () => {
    expect(CUSTOM_MINUTES_ERROR).toBe("Enter 1–120 minutes");
  });
});

describe("resolveReportedMinutes", () => {
  it("reports the preset when the custom radio is not selected", () => {
    expect(
      resolveReportedMinutes({ isCustom: false, customMinutes: "999", presetMinutes: 15 }),
    ).toBe(15);
  });

  it("reports nothing when no preset has been picked yet", () => {
    // TIR-2019: the wait time is never preselected, so "no pick" is a real
    // state that must block the submit rather than fall back to a default.
    expect(
      resolveReportedMinutes({ isCustom: false, customMinutes: "", presetMinutes: null }),
    ).toBeNull();
  });

  it("reports the typed custom value", () => {
    expect(
      resolveReportedMinutes({ isCustom: true, customMinutes: "45", presetMinutes: 15 }),
    ).toBe(45);
  });

  it("reports the typed custom value even when no preset was picked", () => {
    expect(
      resolveReportedMinutes({ isCustom: true, customMinutes: "45", presetMinutes: null }),
    ).toBe(45);
  });

  it("reports nothing when the custom value is invalid - never the preset", () => {
    expect(
      resolveReportedMinutes({ isCustom: true, customMinutes: "999", presetMinutes: 15 }),
    ).toBeNull();
    expect(
      resolveReportedMinutes({ isCustom: true, customMinutes: "", presetMinutes: 15 }),
    ).toBeNull();
  });
});
