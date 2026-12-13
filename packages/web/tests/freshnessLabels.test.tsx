import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicDashboard } from "../src/components/PublicDashboard";
import { REPORT_ACTION_ID, ReportSheetProvider } from "../src/contexts/ReportSheetContext";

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

  it("shows a useful empty state and keeps airports with no reports collapsed until requested", async () => {
    mockFetchJson({
      airports: [
        summaryRow({ airport: "SEA", latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 }),
      ],
      airportCount: 1,
    });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    expect(await screen.findByRole("heading", { name: "No live wait reports right now" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Report a wait time" })).toBeVisible();
    const disclosure = screen.getByText("Waiting for first report (1)");
    expect(disclosure.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(disclosure);
    expect(disclosure.closest("details")).toHaveAttribute("open");
    expect(within(cardFor("SEA")).getByTestId("dashboard-freshness-badge")).toHaveTextContent(
      "Waiting for first report",
    );
  });

  it("sorts within each freshness section and finds airports without reports by name", async () => {
    mockFetchJson({
      airports: [
        summaryRow(),
        summaryRow({ airport: "ATL", airportName: "Atlanta", latestWaitMinutes: 0 }),
        summaryRow({ airport: "SEA", airportName: "Seattle", latestReportedAt: daysAgo(3) }),
        summaryRow({ airport: "BOS", airportName: "Boston", latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 }),
      ],
      airportCount: 4,
    });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    const live = (await screen.findByText("Live now (2)")).closest("details")!;
    expect(within(live).getAllByTestId("dashboard-airport-card")).toEqual([
      cardFor("DEN"),
      cardFor("ATL"),
    ]);
    fireEvent.change(screen.getByRole("combobox", { name: /sort airports/i }), { target: { value: "code" } });
    expect(within(live).getAllByTestId("dashboard-airport-card")).toEqual([
      cardFor("ATL"),
      cardFor("DEN"),
    ]);
    expect(screen.getByText("Historical reports (1)").closest("details")).toContainElement(cardFor("SEA"));

    const filter = screen.getByRole("searchbox", { name: /filter airports/i });
    fireEvent.change(filter, { target: { value: "Boston" } });
    expect(screen.getByText("Waiting for first report (1)").closest("details")).toHaveAttribute("open");
    expect(cardFor("BOS")).toBeVisible();
    expect(screen.queryByText("Historical reports (1)")).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "ZZZ" } });
    expect(screen.getByText(/No airports match/)).toBeVisible();
  });

  it("opens a usable reporting flow even when the summary has no airports", async () => {
    mockFetchJson({ airports: [], airportCount: 0 });
    render(<ReportSheetProvider><PublicDashboard onSelectAirport={vi.fn()} /></ReportSheetProvider>);
    await screen.findByRole("heading", { name: "No live wait reports right now" });
    fireEvent.click(screen.getByRole("button", { name: "Report a wait time" }));
    const sheet = screen.getByRole("dialog", { name: "Report wait time" });
    const airport = within(sheet).getByTestId("airport-picker");
    const checkpoint = within(sheet).getByTestId("checkpoint-picker");
    expect(airport).toHaveValue("");
    expect(checkpoint).toBeDisabled();
    fireEvent.change(airport, { target: { value: "BOS" } });
    expect(checkpoint).toBeEnabled();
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
      expect(screen.getByRole("status").textContent).toContain("Newest report");
    });
    const status = screen.getByRole("status").textContent ?? "";
    // "Updated" would imply the data behind it was fresh.
    expect(status).not.toContain("Updated");
    // The data age, not the page fetch time.
    expect(status).toContain("Newest report 3d ago");
    expect(status).toContain("page checked at");
    expect(status).toContain("checks for new reports every 60s");
  });

  it("never shows a waiting-for-first-report badge next to real reports", async () => {
    mockFetchJson({
      airports: [
        summaryRow({ airport: "MIA", airportName: "Miami", latestWaitMinutes: null, sampleSize: 4 }),
      ],
      airportCount: 1,
    });
    render(<PublicDashboard onSelectAirport={() => {}} />);

    const historical = (await screen.findByText("Historical reports (1)")).closest("details")!;
    expect(historical).toContainElement(cardFor("MIA"));
    expect(screen.queryByText(/Waiting for first report/)).not.toBeInTheDocument();
    expect(
      within(cardFor("MIA")).getByTestId("dashboard-freshness-badge"),
    ).toHaveTextContent("Historical");
    expect(cardFor("MIA").textContent).toContain("4 reports");
  });

  it("keeps one report action on the dashboard for every airport in the section", async () => {
    mockFetchJson({
      airports: [summaryRow(), summaryRow({ airport: "MIA", airportName: "Miami" })],
      airportCount: 2,
    });
    render(
      <ReportSheetProvider>
        <PublicDashboard onSelectAirport={vi.fn()} />
      </ReportSheetProvider>,
    );

    const cta = await screen.findByTestId(REPORT_ACTION_ID);
    expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);
    expect(cta).toHaveTextContent("Report a wait time");
    fireEvent.click(cta);
    const sheet = screen.getByRole("dialog", { name: "Report wait time" });
    // The single action opens the sheet without an airport preselected.
    expect(within(sheet).getByTestId("airport-picker")).toBeInTheDocument();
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
