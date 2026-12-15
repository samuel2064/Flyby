import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";

// TIR-2150: the forecast is a chart surface too. The "best time today" chip
// used to disappear without a word when there was no usable forecast, so a
// traveler could not tell "not enough reports yet" from "the forecast is
// broken". The airport drill now says which of the two it is.

const stats = {
  airport: "JFK",
  airportName: "John F. Kennedy International Airport",
  timezone: "America/New_York",
  sampleSize: 12,
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, sampleSize: 12 },
  byHourOfDay: [
    { hour: 9, averageMinutes: 15, p50Minutes: 14, p90Minutes: 22, sampleSize: 4 },
    { hour: 14, averageMinutes: 25, p50Minutes: 24, p90Minutes: 30, sampleSize: 8 },
  ],
  byDayOfWeek: [
    { day: 1, averageMinutes: 22, p50Minutes: 20, p90Minutes: 28, sampleSize: 12 },
  ],
  generatedAt: new Date().toISOString(),
};

const checkpoint = {
  id: "ck-jfk-main",
  airportCode: "JFK",
  airportName: "John F. Kennedy International Airport",
  code: "JFK",
  name: "Main Terminal",
  terminal: "4",
  latestWaitTimeMinutes: 22,
  latestReportedAt: new Date().toISOString(),
  source: "crowd",
  reportType: "standard",
  accuracy: 0.8,
  estimatedWaitTimeMinutes: null,
};

function forecastEntry(sampleCount: number) {
  return {
    checkpointId: "ck-jfk-main",
    code: "JFK",
    name: "Main Terminal",
    terminal: "4",
    timezone: "America/New_York",
    sampleCount,
    overallAverageMinutes: 20,
    currentConsensusMinutes: 19,
    liveConsensusMinutes: 19,
    predictions: [],
    bestHours: [
      { hour: 14, forecastFor: new Date().toISOString(), predictedMinutes: 12 },
    ],
  };
}

function mockFetchByUrl(
  handlers: Record<string, () => Promise<Response>>,
) {
  return vi.spyOn(globalThis, "fetch" as any).mockImplementation((...args: any[]) => {
    const url = typeof args[0] === "string" ? args[0] : args[0]?.url ?? String(args[0]);
    const key = Object.keys(handlers).find((k) => String(url).includes(k));
    if (!key) {
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve({ data: [] }),
      } as Response);
    }
    return handlers[key]();
  });
}

function jsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Error",
    json: () => Promise.resolve(payload),
  } as Response;
}

function renderDetail(code = "JFK") {
  return render(
    <MemoryRouter>
      <AirportDetail code={code} onBack={() => {}} />
    </MemoryRouter>,
  );
}

describe("AirportDetail forecast empty state (TIR-2150)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("explains that a forecast below the reporting threshold is missing", async () => {
    mockFetchByUrl({
      "/wait-stats": async () => jsonResponse(stats),
      "/checkpoints/airport/": async () => jsonResponse({ data: [checkpoint] }),
      "/forecasts": async () =>
        jsonResponse({ data: { forecasts: [forecastEntry(3)] } }),
    });
    renderDetail();

    await waitFor(() => {
      expect(screen.getByTestId("forecast-empty-state")).toBeDefined();
    });

    expect(screen.getByText("No forecast yet")).toBeDefined();
    expect(
      screen.getByText(
        /Insufficient data for statistical analysis \(3 reports, need 100\)/,
      ),
    ).toBeDefined();
    // No prediction is shown on a sample this small.
    expect(screen.queryByTestId("best-time-chip")).toBeNull();
    expect(screen.queryByTestId("crowd-consensus-line")).toBeNull();
  });

  it("says the forecast could not be loaded when the fetch fails", async () => {
    mockFetchByUrl({
      "/wait-stats": async () => jsonResponse(stats),
      "/checkpoints/airport/": async () => jsonResponse({ data: [checkpoint] }),
      "/forecasts": async () => jsonResponse({ error: "boom" }, false, 500),
    });
    renderDetail();

    await waitFor(() => {
      expect(screen.getByTestId("forecast-empty-state")).toBeDefined();
    });

    expect(screen.getByText("Forecast unavailable")).toBeDefined();
    expect(
      screen.getByText(/We could not load the forecast for this checkpoint/),
    ).toBeDefined();
  });

  it("shows the prediction when the sample is big enough", async () => {
    mockFetchByUrl({
      "/wait-stats": async () => jsonResponse(stats),
      "/checkpoints/airport/": async () => jsonResponse({ data: [checkpoint] }),
      "/forecasts": async () =>
        jsonResponse({ data: { forecasts: [forecastEntry(120)] } }),
    });
    renderDetail();

    await waitFor(() => {
      expect(screen.getByTestId("best-time-chip")).toBeDefined();
    });

    expect(screen.queryByTestId("forecast-empty-state")).toBeNull();
    expect(screen.getByTestId("crowd-consensus-line")).toBeDefined();
  });
});
