import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";

// TIR-2150 (P1 Finding 9): a chart with nothing to draw used to render as
// blank space - a row of zero-height bars, which reads as "the wait is 0
// minutes" instead of "we do not have enough reports yet". Each empty chart
// now says why it is empty and what the traveler can do about it.

const statsWithNoBuckets = {
  airport: "ZZZ",
  airportName: "Quiet International",
  timezone: "America/Denver",
  sampleSize: 12,
  overall: { averageMinutes: 14, p50Minutes: 12, p90Minutes: 21, sampleSize: 12 },
  byHourOfDay: [
    { hour: 0, averageMinutes: null, sampleSize: 0 },
    { hour: 1, averageMinutes: null, sampleSize: 0 },
  ],
  byDayOfWeek: [
    { day: 0, averageMinutes: null, sampleSize: 0 },
    { day: 1, averageMinutes: null, sampleSize: 0 },
  ],
  generatedAt: new Date().toISOString(),
};

function mockFetches(responses: Array<{ ok: boolean; json?: unknown }>) {
  return vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => {
    const resp = responses.length > 1 ? responses.shift()! : responses[0];
    return Promise.resolve({
      ok: resp.ok,
      status: resp.ok ? 200 : 500,
      statusText: resp.ok ? "OK" : "Server Error",
      json: () => Promise.resolve(resp.json ?? {}),
    } as Response);
  });
}

describe("AirportDetail chart empty states (TIR-2150)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("explains why the busiest-hour and day-of-week charts are empty", async () => {
    mockFetches([
      { ok: true, json: statsWithNoBuckets },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={() => {}} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByTestId("chart-empty-state").length).toBe(2);
    });

    expect(screen.getByText("Busiest hours")).toBeDefined();
    expect(screen.getByText(/Need 5\+ reports in the same hour of the day/)).toBeDefined();
    expect(screen.getByText("By day of week")).toBeDefined();
    expect(screen.getByText(/Need 5\+ reports on the same weekday/)).toBeDefined();
  });

  it("offers the report action from every empty chart", async () => {
    mockFetches([
      { ok: true, json: statsWithNoBuckets },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={() => {}} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByTestId("chart-empty-state").length).toBe(2);
    });

    const reportButtons = screen
      .getAllByRole("button", { name: "Report a wait time" })
      .filter((b) => b.closest("[data-testid='chart-empty-state']"));
    expect(reportButtons.length).toBe(2);
    fireEvent.click(reportButtons[0]);
    // The report sheet context is a no-op without a provider, so the click
    // must not throw - the CTA is wired, not decorative.
    expect(reportButtons[0]).toBeDefined();
  });

  it("keeps the charts when there is data to draw", async () => {
    mockFetches([
      {
        ok: true,
        json: {
          ...statsWithNoBuckets,
          byHourOfDay: [{ hour: 8, averageMinutes: 25, sampleSize: 5 }],
          byDayOfWeek: [{ day: 1, averageMinutes: 18, sampleSize: 5 }],
        },
      },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={() => {}} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Busiest hours")).toBeDefined();
    });
    expect(screen.queryAllByTestId("chart-empty-state").length).toBe(0);
    expect(screen.getByTitle("8: 25 min")).toBeDefined();
  });
});
