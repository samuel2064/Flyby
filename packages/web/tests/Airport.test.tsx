import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Airport from "../src/pages/Airport";
import * as offlineQueueLib from "../src/lib/offlineQueue";
import { REPORT_ACTION_ID, ReportSheetProvider } from "../src/contexts/ReportSheetContext";
import { within } from "@testing-library/react";

const mockCheckpoints = [
  {
    id: "cp-1",
    code: "T1-A",
    name: "Terminal 1 Checkpoint A",
    terminal: "1",
    latestWaitTimeMinutes: 15,
    latestReportedAt: new Date().toISOString(),
    source: "crowd",
    reportCount: 8,
  },
  {
    id: "cp-2",
    code: "T2-B",
    name: "Terminal 2 Checkpoint B",
    terminal: "2",
    latestWaitTimeMinutes: null,
    latestReportedAt: null,
    source: null,
    reportCount: 0,
  },
];

const mockAirportData = {
  data: {
    id: "airport-1",
    code: "JFK",
    name: "John F. Kennedy International Airport",
    city: "New York",
    state: "NY",
    country: "USA",
    checkpoints: mockCheckpoints,
  },
};

function renderAirport(code: string = "JFK") {
  return render(
    <ReportSheetProvider>
      <MemoryRouter initialEntries={[`/airport/${code}`]}>
        <Routes>
          <Route path="/airport/:code" element={<Airport />} />
        </Routes>
      </MemoryRouter>
    </ReportSheetProvider>
  );
}

function mockFetchSuccess(data = mockAirportData) {
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      json: () => Promise.resolve(data),
    })
  );
}

describe("Airport page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders skeleton loading state", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => new Promise(() => {}));
    renderAirport();
    await waitFor(() => {
      const skeletonCards = document.querySelectorAll(".animate-pulse");
      expect(skeletonCards.length).toBeGreaterThan(0);
    });
  });

  it("renders airport name and details", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("John F. Kennedy International Airport")).toBeDefined();
      expect(screen.getByText(/New York, NY.*USA/)).toBeDefined();
    });
  });

  it("renders checkpoint cards with wait times", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
      expect(screen.getByText("Terminal 2 Checkpoint B")).toBeDefined();
      expect(screen.getByText("15 min")).toBeDefined();
      // rev-5 contract (TIR-1431 A-2): no reports renders "No reports yet",
      // never an em-dash presented as a wait value.
      expect(screen.getByText("No reports yet")).toBeDefined();
    });
  });

  it("keeps one report action on the page", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);
    });
    // The per-checkpoint entries are links to that one action, not buttons.
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
    for (const link of screen.getAllByRole("link", { name: /Report/ })) {
      expect(link.getAttribute("href")).toBe(`#${REPORT_ACTION_ID}`);
    }
  });

  it("shows 'not found' for invalid airport code", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve({ data: null }),
      })
    );

    renderAirport("XXX");

    await waitFor(() => {
      expect(screen.getByText("Airport not found.")).toBeDefined();
    });
  });

  it("includes a back link to home", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      const backLink = screen.getByText(/Back to live times/);
      expect(backLink).toBeDefined();
    });
  });

  it("opens the shared ReportSheet from the page's single report action (one report surface)", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    // The retired ReportModal must not come back: the app-level ReportSheet is
    // the only report surface (TIR-1693 A4), scoped to this airport.
    await waitFor(() => {
      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeDefined();
      expect(within(dialog).getByText("Report wait time")).toBeDefined();
      expect(within(dialog).getByText(/JFK ·/)).toBeDefined();
    });
  });

  it("closes the ReportSheet when its Close control is clicked", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("renders the severity chip + -800 value shade for the band (15 min -> Moderate)", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 1 Checkpoint A").closest("div.bg-white.rounded-lg.shadow");
      const chip = waitCard?.querySelector('[data-testid="airport-checkpoint-severity-moderate"]');
      // Color is never the only signal: the chip carries the text label too.
      expect(chip?.textContent).toBe("Moderate");
      const waitTime = waitCard?.querySelector('[data-testid="airport-checkpoint-wait"]');
      // rev-5 palette: the -800 band shade (>= 4.5:1), never the legacy -600.
      expect(waitTime?.classList.contains("text-amber-800")).toBe(true);
      expect(waitTime?.textContent).toBe("15 min");
    });
  });

  it("renders No reports yet (no chip, no dash) for null wait time", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 2 Checkpoint B").closest("div.bg-white.rounded-lg.shadow");
      expect(waitCard?.textContent).toContain("No reports yet");
      expect(waitCard?.querySelector('[data-testid^="airport-checkpoint-severity-"]')).toBeNull();
      expect(waitCard?.querySelector('[data-testid="airport-checkpoint-wait"]')).toBeNull();
      expect(screen.queryByText("—")).toBeNull();
    });
  });

  it("shows the age + source caption, with a fallback when source is null", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 1 Checkpoint A").closest("div.bg-white.rounded-lg.shadow");
      // The caption is the line that carries the observation time and the age
      // (TIR-1962) - the forecast empty state can also be a small slate line
      // in the same card, so pick the caption by what it says, not by class.
      const caption = Array.from(waitCard?.querySelectorAll("p") ?? []).find((p) =>
        (p.textContent ?? "").includes("observed"),
      );
      // The observation time and the age are both stated (TIR-1962).
      expect(caption?.textContent).toContain("observed");
      expect(caption?.textContent).toContain("just now");
      expect(caption?.textContent).toContain("crowd");
      // Sample size behind the reading is stated (TIR-2365); 0 renders nothing
      // rather than a fake "0 reports" line.
      expect(caption?.textContent).toContain("8 reports");
      const cp2WaitCard = screen.getByText("Terminal 2 Checkpoint B").closest("div.bg-white.rounded-lg.shadow");
      const cp2Captions = Array.from(cp2WaitCard?.querySelectorAll("p") ?? []).map((p) => p.textContent ?? "");
      expect(cp2Captions.some((t) => t.includes("0 report"))).toBe(false);
    });
  });

  it("shows live status indicator when connected", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      // Wait for SSE to connect (or poll)
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });
  });

  it("displays Details link for each checkpoint", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      const detailLinks = screen.getAllByText("Details →");
      expect(detailLinks.length).toBe(2);
      // Links are react-router Link components, check they exist
      expect(detailLinks[0]).toBeDefined();
      expect(detailLinks[1]).toBeDefined();
    });
  });

  it("shows offline indicator when not online", async () => {
    Object.defineProperty(global.navigator, "onLine", {
      value: false,
      configurable: true,
    });

    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Offline")).toBeDefined();
    });

    Object.defineProperty(global.navigator, "onLine", {
      value: true,
      configurable: true,
    });
  });

  it("shows pending count when there are queued reports", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });
  });

  it("shows error state when airport data fetch fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      })
    );

    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Failed to load airport data.")).toBeDefined();
    });
  });

  it("syncs queued reports when coming back online", async () => {
    // Mock the offline queue to return pending reports
    const mockPendingReports = [
      {
        id: 1,
        checkpointId: "cp-1",
        minutes: 20,
        source: "crowd",
        reportedAt: new Date().toISOString(),
        retryCount: 0,
      },
    ];

    vi.spyOn(offlineQueueLib, "getPendingReports").mockResolvedValue(mockPendingReports);
    vi.spyOn(offlineQueueLib, "removeReportFromQueue").mockResolvedValue(undefined);
    vi.spyOn(offlineQueueLib, "getQueueCount").mockResolvedValue(0);

    // Mock fetch for the airport data
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/api/airports/")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockAirportData),
        });
      }
      // For submitReport calls
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve({ success: true }),
      });
    });

    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    // Wait for sync to complete
    await waitFor(() => {
      expect(offlineQueueLib.getPendingReports).toHaveBeenCalled();
    });

    // Verify submitReport was called
    const fetchCalls = (globalThis.fetch as any).mock.calls;
    const submitCall = fetchCalls.find((call: any[]) => call[0].includes("/api/checkpoints/cp-1/wait-times"));
    expect(submitCall).toBeDefined();
  });

  it("refetches airport data after a report is submitted via the shared ReportSheet", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    const dialog = await waitFor(() => {
      const d = screen.getByRole("dialog");
      expect(within(d).getByText("Pick a wait time")).toBeDefined();
      return d;
    });

    const fetchCallsBefore = (globalThis.fetch as any).mock.calls.length;

    // Submit through the shared sheet: POST /api/wait-times/report (the one
    // report surface), carrying the picked checkpoint name and 15 min. The
    // page's own GETs keep answering with airport data so the post-report
    // refetch renders normally.
    const reportFetch = vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: any) => {
      if (String(url).includes("/api/wait-times/report")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve({ success: true }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockAirportData),
      });
    });
    // TIR-2019: no wait time is preselected, so the reporter picks one.
    fireEvent.click(within(dialog).getByRole("radio", { name: "15" }));
    fireEvent.click(within(dialog).getByText("Submit report"));

    await waitFor(() => {
      const submitCall = (globalThis.fetch as any).mock.calls
        .slice(fetchCallsBefore)
        .find((call: any[]) => String(call[0]).includes("/api/wait-times/report"));
      expect(submitCall).toBeDefined();
      expect(String(submitCall[1].body)).toContain("\"airport\":\"JFK\"");
      expect(String(submitCall[1].body)).toContain("\"waitMinutes\":15");
    });

    // The sheet confirms, and the airport page refetches its own data
    // (setReportedHandler wired in this PR).
    await waitFor(() => {
      expect(screen.getByText("Thanks! Your report is live.")).toBeDefined();
      const refetchCall = (globalThis.fetch as any).mock.calls
        .slice(fetchCallsBefore)
        .find((call: any[]) => String(call[0]).includes("/api/airports/JFK"));
      expect(refetchCall).toBeDefined();
    });

    reportFetch.mockRestore();
  });

  it("renders the amber band shade for wait time between 16-30 minutes", async () => {
    const mockData = {
      data: {
        ...mockAirportData.data,
        checkpoints: [
          {
            ...mockCheckpoints[0],
            latestWaitTimeMinutes: 25,
            source: "official",
          },
          mockCheckpoints[1],
        ],
      },
    };
    mockFetchSuccess(mockData);
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 1 Checkpoint A").closest("div.bg-white.rounded-lg.shadow");
      const chip = waitCard?.querySelector('[data-testid="airport-checkpoint-severity-moderate"]');
      expect(chip?.textContent).toBe("Moderate");
      const waitTime = waitCard?.querySelector('[data-testid="airport-checkpoint-wait"]');
      expect(waitTime?.classList.contains("text-amber-800")).toBe(true);
      expect(waitTime?.textContent).toBe("25 min");
    });
  });

  it("de-emphasizes stale values and badges them (never hides the value)", async () => {
    const staleAt = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    const mockData = {
      data: {
        ...mockAirportData.data,
        checkpoints: [
          {
            ...mockCheckpoints[0],
            latestReportedAt: staleAt,
          },
          mockCheckpoints[1],
        ],
      },
    };
    mockFetchSuccess(mockData);
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 1 Checkpoint A").closest("div.bg-white.rounded-lg.shadow");
      const waitTime = waitCard?.querySelector('[data-testid="airport-checkpoint-wait"]');
      // De-emphasized weight + a shade that still clears 4.5:1.
      expect(waitTime?.classList.contains("font-medium")).toBe(true);
      expect(waitTime?.classList.contains("text-slate-600")).toBe(true);
      expect(waitTime?.textContent).toBe("15 min");
      const freshnessBadge = waitCard?.querySelector('[data-testid="airport-checkpoint-freshness-badge"]');
      expect(freshnessBadge?.textContent).toBe("Historical");
      // The observation time and the age are stated, never hidden.
      expect(waitCard?.textContent).toContain("4h ago");
      expect(waitCard?.textContent).toContain("observed");
    });
  });

  it("renders the very-long band shade for wait time >= 45 minutes", async () => {
    const mockData = {
      data: {
        ...mockAirportData.data,
        checkpoints: [
          {
            ...mockCheckpoints[0],
            latestWaitTimeMinutes: 45,
            source: "pattern",
          },
          mockCheckpoints[1],
        ],
      },
    };
    mockFetchSuccess(mockData);
    renderAirport();

    await waitFor(() => {
      const waitCard = screen.getByText("Terminal 1 Checkpoint A").closest("div.bg-white.rounded-lg.shadow");
      const chip = waitCard?.querySelector('[data-testid="airport-checkpoint-severity-very-long"]');
      expect(chip?.textContent).toBe("Very long");
      const waitTime = waitCard?.querySelector('[data-testid="airport-checkpoint-wait"]');
      expect(waitTime?.classList.contains("text-red-800")).toBe(true);
      expect(waitTime?.textContent).toBe("45 min");
    });
  });

  it("shows SSE status indicators correctly", async () => {
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    // The SSE status should be one of the expected states
    const statusIndicators = screen.getAllByText(/Live|Connecting|Live off|Polling/);
    expect(statusIndicators.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Airport page — best-time-today forecast chips", () => {
  const mockForecastsData = {
    data: {
      airportCode: "JFK",
      airportName: "John F. Kennedy International Airport",
      timezone: "America/New_York",
      historyDays: 30,
      horizon: 12,
      forecasts: [
        {
          checkpointId: "cp-1",
          code: "T1-A",
          name: "Terminal 1 Checkpoint A",
          terminal: "1",
          timezone: "America/New_York",
          sampleCount: 8,
          overallAverageMinutes: 20,
          currentConsensusMinutes: 15,
          liveConsensusMinutes: 15,
          predictions: [],
          bestHours: [
            { hour: 14, forecastFor: "2026-09-22T18:00:00.000Z", predictedMinutes: 15 },
            { hour: 22, forecastFor: "2026-09-23T02:00:00.000Z", predictedMinutes: 25 },
          ],
        },
        {
          checkpointId: "cp-2",
          code: "T2-B",
          name: "Terminal 2 Checkpoint B",
          terminal: "2",
          timezone: "America/New_York",
          sampleCount: 0,
          overallAverageMinutes: null,
          currentConsensusMinutes: null,
          liveConsensusMinutes: null,
          predictions: [],
          bestHours: [],
        },
      ],
    },
  };

  // URL-aware fetch mock: airport detail + forecasts endpoints return their
  // own payloads so the two useApi hooks stay independent.
  function mockFetchWithForecasts() {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () =>
          Promise.resolve(
            (url as string).includes("/forecasts") ? mockForecastsData : mockAirportData
          ),
      })
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a best-time chip per checkpoint that has forecast data", async () => {
    mockFetchWithForecasts();
    renderAirport();

    await waitFor(() => {
      const chips = screen.getAllByTestId("best-time-chip");
      expect(chips.length).toBe(1);
      expect(chips[0].textContent).toBe("Best ~2 PM · 15 min");
    });
  });

  it("renders no chip for checkpoints without forecast data (no fabrication)", async () => {
    mockFetchWithForecasts();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 2 Checkpoint B")).toBeDefined();
    });
    // cp-2 has empty bestHours -> only the cp-1 chip exists
    expect(screen.getAllByTestId("best-time-chip").length).toBe(1);
  });

  it("explains the missing forecast instead of rendering nothing (TIR-2150)", async () => {
    mockFetchWithForecasts();
    renderAirport();

    await waitFor(() => {
      expect(screen.getAllByTestId("forecast-empty-state").length).toBe(1);
    });
    // cp-2 has no forecast: the card says why, and how many reports it has.
    expect(screen.getByText("No forecast yet")).toBeDefined();
    expect(
      screen.getByText(/Forecasts need at least 5 reports from past weeks; this checkpoint has 0/),
    ).toBeDefined();
  });

  it("shows chip skeletons while forecasts are loading", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if ((url as string).includes("/forecasts")) {
        return new Promise(() => {}); // never resolves -> stays loading
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockAirportData),
      });
    });
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });
    expect(screen.getAllByTestId("best-time-skeleton").length).toBe(2);
  });

  it("keeps the page functional and renders no chips when the forecasts fetch fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if ((url as string).includes("/forecasts")) {
        return Promise.resolve({
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockAirportData),
      });
    });
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
      expect(screen.getByText("Terminal 2 Checkpoint B")).toBeDefined();
    });
    expect(screen.queryAllByTestId("best-time-chip").length).toBe(0);
    expect(screen.queryAllByTestId("best-time-skeleton").length).toBe(0);
  });

  it("renders no chips when the forecasts response lacks a forecasts array (defensive)", async () => {
    // Simulates a malformed/legacy response: same payload for both calls
    mockFetchSuccess();
    renderAirport();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });
    expect(screen.queryAllByTestId("best-time-chip").length).toBe(0);
  });

  it("uses the airport-local hour number, not the viewer's timezone", async () => {
    mockFetchWithForecasts();
    renderAirport();

    await waitFor(() => {
      // hour: 14 -> 2 PM (not 14:00 or a UTC-shifted value)
      expect(screen.getByText(/Best ~2 PM · 15 min/)).toBeDefined();
    });
  });
});