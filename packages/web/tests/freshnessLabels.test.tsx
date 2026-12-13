import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicDashboard } from "../src/components/PublicDashboard";

// TIR-1962: the dashboard used to say "Updated 12:34 - refreshes every 60s"
// above cards whose readings were three days old, so a fast API looked like
// fresh data. The fetch time and the age of the report are two different
// things and the dashboard has to say which is which.
//
// These tests lock the rule: a reading is live only inside 30 minutes of the
// observation, an older reading is historical, an airport with no reading is
// waiting for its first report, and every card states the observation time,
// the age and the sample size.

function mockFetchJson(json: unknown) {
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      json: () => Promise.resolve(json),
    })
  );
}

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000).toISOString();

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

function summaryRow(overrides: Record<string, unknown> = {}) {
  return {
    airport: "DEN",
    airportName: "Denver International",
    timezone: "America/Denver",
    latestWaitMinutes: 42,
    latestReportedAt: minutesAgo(5),
    sampleSize: 7,
    trend: null,
    ...overrides,
  };
}

const cardFor = (code: string) =>
  screen.getByRole("button", { name: new RegExp(`^${code} `) });

describe("dashboard freshness labels (TIR-1962)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("labels a reading inside the 30-minute window Live now", async () => {
    mockFetchJson({ airports: [summaryRow({ latestReportedAt: minutesAgo(29) })], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId("dashboard-freshness-badge").textContent).toBe("Live now");
    });
  });

  it("labels a reading older than 30 minutes Historical", async () => {
    mockFetchJson({ airports: [summaryRow({ latestReportedAt: minutesAgo(31) })], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId("dashboard-freshness-badge").textContent).toBe("Historical");
    });
  });

  it("labels a three-day-old report Historical even though the API just answered", async () => {
    mockFetchJson({ airports: [summaryRow({ latestReportedAt: daysAgo(3) })], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId("dashboard-freshness-badge").textContent).toBe("Historical");
    });
    // The value is de-emphasized, never hidden, and the age is stated.
    const card = cardFor("DEN");
    expect(within(card).getByText("42 min")).toBeDefined();
    expect(card.textContent).toContain("3d ago");
  });

  it("labels an airport with no reading Waiting for first report", async () => {
    mockFetchJson({
      airports: [
        summaryRow({ airport: "SEA", latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 }),
      ],
      airportCount: 1,
    });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId("dashboard-freshness-badge").textContent).toBe(
        "Waiting for first report",
      );
    });
  });

  it("states the observation time, the age and the sample size on the card", async () => {
    mockFetchJson({ airports: [summaryRow()], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(cardFor("DEN")).toBeDefined();
    });
    const card = cardFor("DEN");
    expect(card.textContent).toContain("observed");
    expect(card.textContent).toContain("5m ago");
    expect(card.textContent).toContain("7 reports");
  });

  it("separates the API check time from the age of the reports", async () => {
    mockFetchJson({ airports: [summaryRow({ latestReportedAt: daysAgo(3) })], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Checked");
    });
    const status = screen.getByRole("status").textContent ?? "";
    // "Updated" would imply the data behind it was fresh.
    expect(status).not.toContain("Updated");
    expect(status).toContain("checks for new reports every 60s");
    expect(status).toContain("when its report was observed");
  });

  it("names the airport in the accessible name, code first", async () => {
    mockFetchJson({ airports: [summaryRow()], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    await waitFor(() => {
      expect(cardFor("DEN")).toBeDefined();
    });
    const name = cardFor("DEN").getAttribute("aria-label") ?? "";
    expect(name).toContain("DEN");
    expect(name).toContain("Denver International");
    expect(name).toContain("live now");
    expect(name).toContain("observed");
    expect(name).toContain("7 reports");
  });
});
