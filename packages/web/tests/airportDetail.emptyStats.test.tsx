import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";
import { REPORT_ACTION_ID, ReportSheetProvider } from "../src/contexts/ReportSheetContext";

// TIR-2150: below the reporting threshold the airport drill rendered no
// charts at all, so a traveler could not tell what the page would show. The
// charts now always render - with an explanation of what they need and the
// report action that fills them.

const emptyStats = {
  airport: "ZZZ",
  airportName: "No Reports International",
  timezone: "America/Denver",
  sampleSize: 2,
  overall: { averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 2 },
  byHourOfDay: [
    { hour: 9, averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 0 },
  ],
  byDayOfWeek: [
    { day: 1, averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 0 },
  ],
  generatedAt: new Date().toISOString(),
};

const fullStats = {
  airport: "JFK",
  airportName: "John F. Kennedy International Airport",
  timezone: "America/New_York",
  sampleSize: 120,
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, p95Minutes: 40, sampleSize: 120 },
  byHourOfDay: [
    { hour: 9, averageMinutes: 15, p50Minutes: 14, p90Minutes: 22, sampleSize: 40 },
    { hour: 14, averageMinutes: 25, p50Minutes: 24, p90Minutes: 30, sampleSize: 80 },
  ],
  byDayOfWeek: [
    { day: 1, averageMinutes: 22, p50Minutes: 20, p90Minutes: 28, sampleSize: 120 },
  ],
  generatedAt: new Date().toISOString(),
};

const thinStats = {
  airport: "THIN",
  airportName: "Thin Reports International",
  timezone: "America/Denver",
  sampleSize: 120,
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, p95Minutes: 40, sampleSize: 120 },
  byHourOfDay: [
    { hour: 9, averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 2 },
    { hour: 14, averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 1 },
  ],
  byDayOfWeek: [
    { day: 1, averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 3 },
  ],
  generatedAt: new Date().toISOString(),
};

function mockFetches(payload: unknown) {
  return vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      json: () => Promise.resolve(payload),
    } as Response)
  );
}

function renderDetail(code: string, provider = false) {
  const detail = (
    <MemoryRouter>
      <AirportDetail code={code} onBack={() => {}} />
    </MemoryRouter>
  );
  return render(provider ? <ReportSheetProvider>{detail}</ReportSheetProvider> : detail);
}

describe("AirportDetail chart empty states (TIR-2150)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps both chart titles visible and explains what each chart needs", async () => {
    mockFetches(emptyStats);
    renderDetail("ZZZ");

    await waitFor(() => {
      expect(screen.getByText("Busiest hours")).toBeDefined();
    });

    expect(screen.getByText("By day of week")).toBeDefined();
    // Below the report thresholds both charts explain themselves
    // instead of plotting a thin sample.
    expect(
      screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 30)"),
    ).toHaveLength(1);
    expect(
      screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 50)"),
    ).toHaveLength(1);
    expect(
      screen.getByText("Busiest-hour patterns need at least 30 reports before they can be shown."),
    ).toBeDefined();
    expect(
      screen.getByText("Day-of-week patterns need at least 50 reports before they can be shown."),
    ).toBeDefined();
    // No chart is left as a blank container: each one explains itself, and the
    // page keeps exactly one report action behind every empty chart link.
    expect(screen.getAllByRole("button", { name: "Report a wait time" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Report a wait time" })).toHaveLength(2);
    expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);
  });

  it("still refuses percentile statistics below the reporting threshold", async () => {
    mockFetches(emptyStats);
    renderDetail("ZZZ");

    await waitFor(() => {
      expect(
        screen.getByText("Insufficient data for statistical analysis (2 reports, need 30)"),
      ).toBeDefined();
    });
    expect(screen.queryByText("Average")).toBeNull();
    expect(screen.queryByText("Median (P50)")).toBeNull();
    expect(screen.queryByText("Worst case (P90)")).toBeNull();
  });

  it("opens the report sheet from the page's single report action", async () => {
    mockFetches(emptyStats);
    renderDetail("ZZZ", true);

    await waitFor(() => {
      expect(
        screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 30)"),
      ).toHaveLength(1);
      expect(
        screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 50)"),
      ).toHaveLength(1);
    });

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeDefined();
    });
  });

  it("points the empty chart links at the page's single report action", async () => {
    mockFetches(emptyStats);
    renderDetail("ZZZ");

    await waitFor(() => {
      expect(
        screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 30)"),
      ).toHaveLength(1);
      expect(
        screen.getAllByText("Insufficient data for statistical analysis (2 reports, need 50)"),
      ).toHaveLength(1);
    });

    const links = screen.getAllByRole("link", { name: "Report a wait time" });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("href", `#${REPORT_ACTION_ID}`);
    }
  });

  it("plots the charts when there are enough reports", async () => {
    mockFetches(fullStats);
    renderDetail("JFK");

    await waitFor(() => {
      expect(screen.getByText("Busiest hours")).toBeDefined();
    });

    expect(screen.getByText("Average")).toBeDefined();
    expect(screen.queryByText("Need 5+ reports in the same hour")).toBeNull();
    expect(screen.queryByText("Need 5+ reports on the same day")).toBeNull();
    expect(
      screen.queryByText("Insufficient data for statistical analysis (120 reports, need 30)"),
    ).toBeNull();
  });

  it("does not plot an hour pattern that no hour has enough reports for (TIR-2309)", async () => {
    mockFetches(thinStats);
    renderDetail("THIN");

    await waitFor(() => {
      expect(screen.getByText("Busiest hours")).toBeDefined();
    });

    // The airport total clears the minimum, so the percentiles are shown...
    expect(screen.getByText("Median (P50)")).toBeDefined();
    expect(
      screen.queryByText("Insufficient data for statistical analysis (120 reports, need 30)"),
    ).toBeNull();
    // ...but no hour and no day has 5 reports, so no pattern is plotted.
    expect(screen.getByText("Need 5+ reports in the same hour")).toBeDefined();
    expect(screen.getByText("Need 5+ reports on the same day")).toBeDefined();
    expect(screen.getByText(/Busiest hours\. No data yet\./)).toBeDefined();
  });
});
