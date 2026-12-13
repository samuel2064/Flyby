import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { TestMemoryRouter } from "./testRouter";
import Checkpoint from "../src/pages/Checkpoint";
import { REPORT_ACTION_ID, ReportSheetProvider } from "../src/contexts/ReportSheetContext";

const mockCheckpointData = {
  data: {
    id: "cp-1",
    airportId: "airport-1",
    airportCode: "JFK",
    airportName: "John F. Kennedy International Airport",
    code: "T1-A",
    name: "Terminal 1 Checkpoint A",
    terminal: "1",
    latestWaitTimeMinutes: 25,
    latestReportedAt: new Date().toISOString(),
    source: "crowd",
    reportType: "standard",
    accuracy: 78,
    estimatedWaitTimeMinutes: 20,
    waitTimes: [
      {
        id: "wt-1",
        minutes: 25,
        source: "crowd",
        reportType: "standard",
        reportedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      },
      {
        id: "wt-2",
        minutes: 15,
        source: "crowd",
        reportType: "preclear",
        reportedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
      },
    ],
  },
};

const mockHistoryData = {
  data: [
    { time: "2026-06-10T10:00:00.000Z", minutes: 20, count: 2 },
    { time: "2026-06-10T10:15:00.000Z", minutes: 25, count: 3 },
    { time: "2026-06-10T10:30:00.000Z", minutes: 15, count: 1 },
  ],
};

const mockPredictData = {
  data: {
    checkpointId: "cp-1",
    timezone: "UTC",
    horizon: 12,
    historyDays: 30,
    sampleCount: 42,
    overallAverageMinutes: 20.5,
    currentConsensusMinutes: 18,
    predictions: [
      { hour: 10, forecastFor: "2026-09-21T10:00:00.000Z", predictedMinutes: 12, confidence: 0.8, sampleCount: 8, source: "pattern" },
      { hour: 11, forecastFor: "2026-09-21T11:00:00.000Z", predictedMinutes: 25, confidence: 0.2, sampleCount: 2, source: "pattern" },
      { hour: 12, forecastFor: "2026-09-21T12:00:00.000Z", predictedMinutes: 21, confidence: 0.3, sampleCount: 0, source: "fallback" },
    ],
    bestHours: [
      { hour: 10, forecastFor: "2026-09-21T10:00:00.000Z", predictedMinutes: 12 },
    ],
  },
};

function renderCheckpoint(id: string = "cp-1") {
  return render(
    <ReportSheetProvider>
      <TestMemoryRouter initialEntries={[`/checkpoint/${id}`]}>
        <Routes>
          <Route path="/checkpoint/:id" element={<Checkpoint />} />
        </Routes>
      </TestMemoryRouter>
    </ReportSheetProvider>
  );
}

// jsdom gives ResponsiveContainer a 0x0 box, so recharts renders nothing
// without measured geometry. Mock the observer + box so the chart (series
// color, axis contract) is actually exercised in jsdom.
beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
    ResizeObserverMock;
  (HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect =
    () =>
      ({
        width: 600,
        height: 250,
        top: 0,
        left: 0,
        right: 600,
        bottom: 250,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
});

function mockFetchSuccess(data: any, historyData: any = mockHistoryData, predictData: any = mockPredictData) {
  vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
    if (url.includes("/predict")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(predictData),
      });
    }
    if (url.includes("/history")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(historyData),
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      json: () => Promise.resolve(data),
    });
  });
}

describe("Checkpoint page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders skeleton loading state", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => new Promise(() => {}));
    renderCheckpoint();
    await waitFor(() => {
      const skeletonCards = document.querySelectorAll(".animate-pulse");
      expect(skeletonCards.length).toBeGreaterThan(0);
    });
  });

  it("says the checkpoint does not exist when the API answers 404", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockHistoryData),
        });
      }
      if (url.includes("/predict")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockPredictData),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        statusText: "Not Found",
        json: () => Promise.resolve({ error: "Checkpoint not found" }),
      });
    });
    renderCheckpoint("missing-checkpoint");

    // A 404 is not a transient failure: "Failed to load" plus a Retry would
    // be a promise the app cannot keep.
    await waitFor(() => {
      expect(screen.getByText(/couldn't find that checkpoint/i)).toBeDefined();
    });
    expect(screen.queryByText("Failed to load checkpoint data.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    // A way out for the traveler.
    expect(screen.getByRole("button", { name: /Search airports/i })).toBeDefined();
  });

  it("says the checkpoint does not exist when the API rejects the id format", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockHistoryData),
        });
      }
      if (url.includes("/predict")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockPredictData),
        });
      }
      // The API answers 400 "Invalid ID format" for an id that cannot be a
      // checkpoint id. That is a dead link too, not a transient failure.
      return Promise.resolve({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        json: () => Promise.resolve({ error: "Invalid ID format" }),
      });
    });
    renderCheckpoint("not-a-checkpoint-id");

    await waitFor(() => {
      expect(screen.getByText(/couldn't find that checkpoint/i)).toBeDefined();
    });
    expect(screen.queryByText("Failed to load checkpoint data.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("keeps the retry card for a failure that could recover", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockHistoryData),
        });
      }
      if (url.includes("/predict")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockPredictData),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        json: () => Promise.resolve({ error: "cold" }),
      });
    });
    renderCheckpoint("cp-1");

    // 503 is transient: the retry is the honest response here.
    await waitFor(() => {
      expect(screen.getByText("Failed to load checkpoint data.")).toBeDefined();
    }, { timeout: 5000 });
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(screen.queryByText(/couldn't find that checkpoint/i)).toBeNull();
  });

  it("renders checkpoint name and terminal details", async () => {    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
      expect(screen.getByText(/JFK.*Terminal 1/)).toBeDefined();
    });
  });

  it("renders the hero wait as a whole-minute crowd report with the severity chip", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      const wait = screen.getByTestId("checkpoint-wait");
      // TIR-465: crowd reports render via formatMinutes (whole minutes), not formatAverage.
      expect(wait.textContent).toBe("25 min");
      expect(wait.classList.contains("text-slate-900")).toBe(true);
      const chip = screen.getByTestId("checkpoint-severity-moderate");
      expect(chip.textContent).toContain("Moderate");
      // Never the number alone: chip + age always ship together.
      // The observation time and the age are both stated (TIR-1962).
      expect(screen.getByText(/observed/)).toBeDefined();
      expect(screen.getAllByText(/just now/).length).toBeGreaterThan(0);
    });
  });

  it("uses the 4-band severity spec: 10 min = short, 45 min = very-long", async () => {
    mockFetchSuccess({ ...mockCheckpointData, data: { ...mockCheckpointData.data, latestWaitTimeMinutes: 10 } });
    renderCheckpoint();
    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-severity-short").textContent).toContain("Short");
    });

    vi.restoreAllMocks();
    mockFetchSuccess({ ...mockCheckpointData, data: { ...mockCheckpointData.data, latestWaitTimeMinutes: 45 } });
    renderCheckpoint();
    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-severity-very-long").textContent).toContain("Very long");
    });
  });

  it("de-emphasizes a stale reading and states the history age in the chart caption", async () => {
    const staleData = {
      data: {
        ...mockCheckpointData.data,
        latestReportedAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
      },
    };
    mockFetchSuccess(staleData);
    renderCheckpoint();

    await waitFor(() => {
      const wait = screen.getByTestId("checkpoint-wait");
      expect(wait.classList.contains("text-slate-600")).toBe(true);
      expect(wait.classList.contains("font-medium")).toBe(true);
      expect(screen.getByTestId("checkpoint-freshness-badge").textContent).toContain("Historical");
      const caption = screen.getByTestId("history-stale-caption");
      expect(caption.textContent).toContain("Crowd reports stopped 4h ago");
      expect(caption.textContent).toContain("observed");
      expect(caption.textContent).toContain("showing history.");
      // The chart is never removed for stale data.
      expect(document.querySelector(".recharts-wrapper")).toBeDefined();
    });
  });

  it("keeps a fresh reading bold and labels it Live now", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-freshness-badge").textContent).toContain("Live now");
      expect(screen.queryByTestId("history-stale-caption")).toBeNull();
    });
  });

  it("shows the no-data variant with a first-report CTA", async () => {
    mockFetchSuccess({
      ...mockCheckpointData,
      data: { ...mockCheckpointData.data, latestWaitTimeMinutes: null, latestReportedAt: null },
    });
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-wait").textContent).toBe("—");
      expect(screen.getByTestId("checkpoint-severity-no-data").textContent).toContain("No data");
      expect(screen.getByText("Be the first to report")).toBeDefined();
      expect(screen.queryByText(/Notify me when the wait exceeds/)).toBeNull();
    });
    // The hero CTA points at the page's single report action.
    expect(screen.getByText("Be the first to report").getAttribute("href")).toBe(
      `#${REPORT_ACTION_ID}`,
    );
    expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);
  });

  it("opens the shared ReportSheet from the header report CTA", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Report a wait time" }));

    await waitFor(() => {
      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeDefined();
      // One report surface (TIR-368): the app-level sheet, not ReportModal.
      expect(within(dialog).getByText("Report wait time")).toBeDefined();
      expect(within(dialog).getByText(/JFK ·/)).toBeDefined();
      // The checkpoint page reports for the checkpoint it is showing.
      expect(within(dialog).getByText(/Terminal 1 Checkpoint A/)).toBeDefined();
    });
  });

  it("routes the no-data hero CTA to the page's single report action", async () => {
    mockFetchSuccess({
      ...mockCheckpointData,
      data: { ...mockCheckpointData.data, latestWaitTimeMinutes: null, latestReportedAt: null },
    });
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Be the first to report")).toBeDefined();
    });

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeDefined();
    });
  });

  it("does not promise an alert it cannot deliver (TIR-2145)", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("alerts-unavailable-note")).toBeDefined();
    });
    // No alert CTA may ship while push alerts are unavailable.
    expect(screen.queryByText(/Notify me when the wait exceeds/)).toBeNull();
    expect(screen.queryByText(/drops below/)).toBeNull();
  });

  it("does not ask the API for an alert threshold it no longer uses", async () => {
    const requested: string[] = [];
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      requested.push(url);
      if (url.includes("/predict")) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(mockPredictData) });
      }
      if (url.includes("/history")) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(mockHistoryData) });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(mockCheckpointData) });
    });
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("alerts-unavailable-note")).toBeDefined();
    });
    expect(requested.some((u) => u.includes("/notifications/preferences"))).toBe(false);
  });

  it("demotes accuracy and source below the traveler info as secondary lines", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      const line = screen.getByText(/Model estimate 20 min/);
      expect(line.textContent).toContain("Accuracy");
      expect(line.textContent).toContain("78%");
      expect(line.textContent).toContain("crowd");
      // Not a 3xl tile anymore.
      const tiles = document.querySelectorAll("p.text-3xl");
      expect(tiles.length).toBe(0);
    });
  });

  it("shows 'not found' for invalid checkpoint id", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve({ data: null }),
      })
    );

    renderCheckpoint("invalid-id");

    await waitFor(() => {
      expect(screen.getByText("Checkpoint not found.")).toBeDefined();
    });
  });

  it("includes a back link to the airport", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      const backLink = screen.getByLabelText("Back to John F. Kennedy International Airport");
      expect(backLink.getAttribute("href")).toBe("/airports/jfk");
    });
  });

  it("back link meets the 44px touch target in BOTH dimensions", async () => {
    // TIR-1796: the back link rendered 40x44 at 375/768/1440 (min-h-11 only) -
    // under the 44px touch-target standard on the width axis.
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    const backLink = screen.getByLabelText("Back to John F. Kennedy International Airport");
    const cls = backLink.className;
    expect(cls.includes("min-h-11")).toBe(true);
    expect(cls.includes("min-w-[44px]") || cls.includes("min-w-11")).toBe(true);
  });

  it("displays history window toggles", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("6h")).toBeDefined();
      expect(screen.getByText("12h")).toBeDefined();
      expect(screen.getByText("24h")).toBeDefined();
    });
  });

  it("changes history period when a window chip is clicked", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("6h")).toBeDefined();
    });

    fireEvent.click(screen.getByText("12h"));

    const btn12h = screen.getByText("12h");
    expect(btn12h.className).toContain("bg-brand-500");
  });

  it("renders the history chart with the brand-500 series color", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Wait Time History")).toBeDefined();
    });

    await waitFor(() => {
      expect(document.querySelector(".recharts-line-curve")).toBeDefined();
    });

    // Legacy sky #0ea5e9 must never return (TIR-463 ramp).
    expect(document.body.innerHTML.includes("#0ea5e9")).toBe(false);
    // Recharts creates the curve element first and writes the stroke onto it
    // a frame later, so under a loaded parallel suite the attribute was
    // sometimes not there yet and the assertion saw undefined. Poll for the
    // attribute instead of reading it once.
    await waitFor(() => {
      expect(
        document.querySelector(".recharts-line-curve")?.getAttribute("stroke")
      ).toBe("#0b72d9");
    });
  });

  it("renders real time labels on the history axis (time contract, not bucket)", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    // The API keys history buckets by `time`; the old `bucket` mapping produced
    // "Invalid Date" ticks whenever history data existed. Recharts draws
    // asynchronously after measuring, so poll for the rendered axis.
    await waitFor(() => {
      const chart = document.querySelector(".recharts-wrapper");
      expect((chart?.innerHTML ?? "").includes("recharts-xAxis")).toBe(true);
    });
    const chart = document.querySelector(".recharts-wrapper");
    expect((chart?.innerHTML ?? "").includes("Invalid")).toBe(false);
  });

  it("shows the recent report rows with severity dots, ages, and PreCheck lane badges", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      const rows = screen.getByTestId("recent-reports");
      expect(within(rows).getByText("25 min")).toBeDefined();
      expect(within(rows).getByText("15 min")).toBeDefined();
      expect(within(rows).getByText(/5m ago/)).toBeDefined();
      // Lane badge only on PreCheck/CLEAR rows; standard gets none.
      expect(within(rows).getByText("TSA PreCheck")).toBeDefined();
      expect(within(rows).queryByText("Standard")).toBeNull();
    });
  });

  it("shows 'No reports yet' when waitTimes is empty", async () => {
    const dataWithNoReports = {
      data: {
        ...mockCheckpointData.data,
        waitTimes: [],
      },
    };
    mockFetchSuccess(dataWithNoReports);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("No reports yet.")).toBeDefined();
    });
  });

  it("shows offline indicator when not online", async () => {
    Object.defineProperty(global.navigator, "onLine", {
      value: false,
      configurable: true,
    });

    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Offline")).toBeDefined();
    });

    Object.defineProperty(global.navigator, "onLine", {
      value: true,
      configurable: true,
    });
  });

  it("shows history loading skeleton", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/history")) {
        return new Promise(() => {});
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockCheckpointData),
      });
    });

    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    await waitFor(() => {
      const skeleton = document.querySelector(".animate-pulse");
      expect(skeleton).toBeDefined();
    });
    // TIR-2150: the loading state names what it is loading, so a skeleton is
    // never mistaken for a chart that will never arrive.
    expect(screen.getByText("Loading history…")).toBeDefined();
  });

  it("shows history error state", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/history")) {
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
        json: () => Promise.resolve(mockCheckpointData),
      });
    });

    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Failed to load history.")).toBeDefined();
    });
  });

  it("shows an explained history empty state with a report CTA when history is empty", async () => {
    const emptyHistoryData = { data: [] };
    mockFetchSuccess(mockCheckpointData, emptyHistoryData);

    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("No observations in the last 6 hours yet")).toBeDefined();
    });
    expect(
      screen.getByText("History builds as travelers report the wait they saw."),
    ).toBeDefined();
    expect(screen.getAllByRole("link", { name: "Report a wait time" })).toHaveLength(1);
    expect(
      screen.getByRole("link", { name: "Report a wait time" }).getAttribute("href"),
    ).toBe(`#${REPORT_ACTION_ID}`);
  });

  it("shows a fallback dash when source is null", async () => {
    mockFetchSuccess({
      ...mockCheckpointData,
      data: { ...mockCheckpointData.data, source: null },
    });
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText(/Source:/)).toBeDefined();
    });
  });

  it("shows error state with retry when checkpoint data fetch fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      })
    );

    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Failed to load checkpoint data.")).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    });
  });
});

describe("Checkpoint page — rev-5 design gates (TIR-1432)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("every control is min-h-11 (44px) with a visible focus ring", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    const controls = Array.from(
      document.querySelectorAll("button, a[href]")
    ) as HTMLElement[];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      const cls = control.className;
      const hasMinHeight = cls.includes("min-h-11") || cls.includes("h-12");
      expect(hasMinHeight).toBe(true);
      const hasFocusRing = cls.includes("focus:ring-2");
      expect(hasFocusRing).toBe(true);
      // D1 (TIR-368 rev.5): never the /40 ring (1.77:1, and 1:1 on brand
      // fills); solid ring, never equal to the control's own fill.
      expect(cls.includes("focus:ring-brand-500/40")).toBe(false);
      const filled = /(^|\s)(bg-brand|bg-brand-500)(\s|$)/.test(cls);
      if (filled) {
        expect(cls.includes("focus:ring-white")).toBe(true);
      } else {
        expect(cls.includes("focus:ring-brand-500")).toBe(true);
      }
    }
  });

  it("has no nested interactive elements", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    expect(document.querySelectorAll("button button").length).toBe(0);
    expect(document.querySelectorAll("a a").length).toBe(0);
  });

  it("uses slate neutrals and never the legacy gray/wait-color palette", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-wait")).toBeDefined();
    });

    const html = document.body.innerHTML;
    expect(html.includes("text-gray-")).toBe(false);
    expect(html.includes("bg-gray-")).toBe(false);
    expect(html.includes("text-green-600")).toBe(false);
    expect(html.includes("text-yellow-600")).toBe(false);
    expect(html.includes("bg-green-50")).toBe(false);
    expect(html.includes("bg-yellow-50")).toBe(false);
    expect(html.includes("bg-red-50")).toBe(false);
  });

  it("renders no mojibake in user-visible strings", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-wait")).toBeDefined();
    });

    const text = document.body.textContent ?? "";
    expect(text.includes("\uFFFD")).toBe(false);
    expect(text.includes("Ã")).toBe(false);
    expect(text.includes("â€")).toBe(false);
  });
});

describe("Checkpoint page — Forecast section", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function getForecastSection(): HTMLElement {
    const heading = screen.getByText("Forecast");
    return heading.closest("div.rounded-2xl") as HTMLElement;
  }

  it("renders forecast hour cards with predicted wait times", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Forecast")).toBeDefined();
    });

    await waitFor(() => {
      const section = getForecastSection();
      expect(within(section).getByText("12 min")).toBeDefined();
      expect(within(section).getByText("25 min")).toBeDefined();
      expect(within(section).getByText("21 min")).toBeDefined();
    });
  });

  it("renders a severity chip and confidence bar for each forecast hour", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      const section = getForecastSection();
      const bars = section.querySelectorAll("div.h-1\\.5 > div");
      expect(bars.length).toBe(3);
      expect(bars[0].getAttribute("style")).toContain("width: 80%");
      expect(bars[1].getAttribute("style")).toContain("width: 20%");
      expect(bars[2].getAttribute("style")).toContain("width: 30%");
      expect(within(section).getAllByText("Moderate").length).toBeGreaterThanOrEqual(2);
      expect(within(section).getByText("Short")).toBeDefined();
    });
  });

  it("marks the best upcoming hour with a badge and a best-time line", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Best time")).toBeDefined();
      expect(screen.getByText(/Best time today:/)).toBeDefined();
    });
  });

  it("shows confidence percentage for non-best hours", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("20% confidence")).toBeDefined();
      expect(screen.getByText("30% confidence")).toBeDefined();
    });
  });

  it("marks live-blended forecast hours with a badge and live subtitle", async () => {
    const blendedPredict = {
      data: {
        ...mockPredictData.data,
        liveConsensusMinutes: 42,
        predictions: [
          { hour: 10, forecastFor: "2026-09-21T10:00:00.000Z", predictedMinutes: 44, confidence: 0.9, sampleCount: 5, source: "blended" },
          { hour: 11, forecastFor: "2026-09-21T11:00:00.000Z", predictedMinutes: 25, confidence: 0.2, sampleCount: 2, source: "pattern" },
          { hour: 12, forecastFor: "2026-09-21T12:00:00.000Z", predictedMinutes: 21, confidence: 0.3, sampleCount: 0, source: "fallback" },
        ],
        bestHours: [{ hour: 10, forecastFor: "2026-09-21T10:00:00.000Z", predictedMinutes: 44 }],
      },
    };
    mockFetchSuccess(mockCheckpointData, mockHistoryData, blendedPredict);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Live-adjusted pattern forecast")).toBeDefined();
    });

    expect(screen.queryAllByText("Live-adjusted").length).toBe(1);

    expect(screen.getByText("44 min")).toBeDefined();
  });

  it("keeps the default pattern subtitle and no live badge when no slot is blended", async () => {
    mockFetchSuccess(mockCheckpointData);
    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Pattern-based prediction from recent reports")).toBeDefined();
    });

    expect(screen.queryByText("Live-adjusted")).toBeNull();
  });

  it("shows empty forecast message when there is not enough data", async () => {
    const emptyPredict = {
      data: {
        checkpointId: "cp-1",
        timezone: "UTC",
        horizon: 12,
        historyDays: 30,
        sampleCount: 0,
        overallAverageMinutes: null,
        currentConsensusMinutes: null,
        predictions: [],
        bestHours: [],
      },
    };
    mockFetchSuccess(mockCheckpointData, mockHistoryData, emptyPredict);

    renderCheckpoint();

    await waitFor(() => {
      expect(
        screen.getByText(/Not enough data to forecast yet/)
      ).toBeDefined();
    });
  });

  it("shows forecast error state when the predict request fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/predict")) {
        return Promise.resolve({
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
        });
      }
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockHistoryData),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockCheckpointData),
      });
    });

    renderCheckpoint();

    await waitFor(() => {
      expect(screen.getByText("Failed to load forecast.")).toBeDefined();
    });
  });

  it("shows a loading skeleton for the forecast while fetching", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/predict")) {
        return new Promise(() => {});
      }
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.resolve(mockHistoryData),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockCheckpointData),
      });
    });

    renderCheckpoint();

    await waitFor(() => {
      const section = getForecastSection();
      expect(section.querySelector(".animate-pulse")).not.toBeNull();
    });
    // TIR-2150: the forecast is a chart surface; its loading state says so.
    expect(screen.getByText("Loading forecast…")).toBeDefined();
  });

  it("shows empty forecast when the predict response is malformed", async () => {
    mockFetchSuccess(mockCheckpointData, mockHistoryData, mockCheckpointData);

    renderCheckpoint();

    await waitFor(() => {
      expect(
        screen.getByText(/Not enough data to forecast yet/)
      ).toBeDefined();
    });
  });
});