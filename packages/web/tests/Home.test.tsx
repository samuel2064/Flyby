import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { TestBrowserRouter } from "./testRouter";
import Home from "../src/pages/Home";
import { REPORT_ACTION_ID, ReportSheetProvider } from "../src/contexts/ReportSheetContext";

let mockEventSource: any;
let onlineHandler: Function | null = null;
let offlineHandler: Function | null = null;

function createMockCheckpoint(overrides: Partial<any> = {}) {
  return {
    id: "cp-1",
    airportCode: "JFK",
    airportName: "John F. Kennedy International Airport",
    code: "T1-A",
    name: "Terminal 1 Checkpoint A",
    terminal: "1",
    latestWaitTimeMinutes: 12,
    latestReportedAt: new Date().toISOString(),
    source: "crowd",
    ...overrides,
  };
}

function mockFetch(data: any, ok = true) {
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
    Promise.resolve({
      ok,
      status: ok ? 200 : 500,
      statusText: ok ? "OK" : "Error",
      json: () => Promise.resolve(ok ? { data } : { error: "Failed" }),
    })
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  onlineHandler = null;
  offlineHandler = null;

  mockEventSource = {
    onmessage: null,
    onopen: null,
    onerror: null,
    close: vi.fn(),
  };

  vi.stubGlobal('EventSource', function() { return mockEventSource; });

  vi.spyOn(window, 'addEventListener').mockImplementation((event, handler) => {
    if (event === 'online') onlineHandler = handler as Function;
    if (event === 'offline') offlineHandler = handler as Function;
  });
});

describe("Home page", () => {
  it("renders skeleton loading state", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => new Promise(() => {}));
    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );
    await act(async () => {});
    const skeletonCards = document.querySelectorAll(".animate-pulse");
    expect(skeletonCards.length).toBeGreaterThan(0);
  });

  it("renders checkpoints", async () => {
    mockFetch([createMockCheckpoint()]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    expect(screen.getByText("John F. Kennedy International Airport")).toBeDefined();
  });

  it("displays error state when fetch fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: "Error",
        json: () => Promise.resolve({ error: "Server error" }),
      })
    );

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/HTTP 500/)).toBeDefined();
    }, { timeout: 3000 });
  });

  it("shows empty state when no checkpoints returned", async () => {
    mockFetch([]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No checkpoints found")).toBeDefined();
    }, { timeout: 3000 });
  });

  it("filters by search query", async () => {
    mockFetch([
      createMockCheckpoint({ airportCode: "JFK", airportName: "John F. Kennedy" }),
      createMockCheckpoint({ id: "cp-2", airportCode: "LGA", airportName: "LaGuardia", name: "Terminal B Checkpoint", terminal: "B" }),
    ]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    const searchInput = screen.getByTestId("home-search");
    fireEvent.change(searchInput, { target: { value: "LGA" } });

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-LGA")).toBeDefined();
    });
    expect(screen.queryByTestId("airport-header-JFK")).toBeNull();
  });

  it("shows no results message when filter matches nothing", async () => {
    mockFetch([
      createMockCheckpoint(),
      createMockCheckpoint({ id: "cp-2", airportCode: "LGA", airportName: "LaGuardia", name: "Terminal B", terminal: "B" }),
    ]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    const searchInput = screen.getByTestId("home-search");
    fireEvent.change(searchInput, { target: { value: "ZZZ" } });

    await waitFor(() => {
      expect(screen.getByText("No checkpoints found")).toBeDefined();
    });
  });

  it("expands and collapses airport checkpoint list", async () => {
    mockFetch([createMockCheckpoint()]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    expect(screen.queryByTestId("airport-checkpoints-JFK")).toBeNull();

    fireEvent.click(screen.getByTestId("airport-header-JFK"));
    expect(screen.getByTestId("airport-checkpoints-JFK")).toBeDefined();

    fireEvent.click(screen.getByTestId("airport-header-JFK"));
    expect(screen.queryByTestId("airport-checkpoints-JFK")).toBeNull();
  });

  it("renders SSE live status when connected", async () => {
    mockFetch([createMockCheckpoint()]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(mockEventSource.onopen).not.toBeNull();
    });

    act(() => { mockEventSource.onopen(); });

    await waitFor(() => {
      expect(screen.getByTestId("sse-status")).toBeDefined();
      expect(screen.getByText("Live")).toBeDefined();
    }, { timeout: 3000 });
  });

  it("shows SSE connecting state by default", async () => {
    mockFetch([createMockCheckpoint()]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Connecting…")).toBeDefined();
    }, { timeout: 3000 });
  });

  it("shows polling fallback when SSE errors out", async () => {
    mockFetch([createMockCheckpoint()]);

    vi.stubGlobal('EventSource', function() {
      throw new Error('Connection failed');
    });

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Polling")).toBeDefined();
    }, { timeout: 3000 });
  });

  it("opens the report sheet from the page's single report action", async () => {
    mockFetch([createMockCheckpoint()]);

    render(
      <TestBrowserRouter>
        <ReportSheetProvider>
          <Home />
        </ReportSheetProvider>
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId("airport-header-JFK"));
    expect(screen.getByTestId("airport-checkpoints-JFK")).toBeDefined();

    // The per-checkpoint entry points at the page's one report action.
    expect(screen.getByText("Report time").getAttribute("href")).toBe(
      `#${REPORT_ACTION_ID}`,
    );
    expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);

    fireEvent.click(screen.getByTestId(REPORT_ACTION_ID));

    expect(screen.getByText("Report wait time")).toBeDefined();
  });

  it("opens report sheet preselected to first matching airport when search is active", async () => {
    mockFetch([
      createMockCheckpoint({ airportCode: "JFK", airportName: "John F. Kennedy" }),
      createMockCheckpoint({ id: "cp-2", airportCode: "LGA", airportName: "LaGuardia", name: "Terminal B Checkpoint", terminal: "B" }),
    ]);

    render(
      <TestBrowserRouter>
        <ReportSheetProvider>
          <Home />
        </ReportSheetProvider>
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    const searchInput = screen.getByTestId("home-search");
    fireEvent.change(searchInput, { target: { value: "LGA" } });

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-LGA")).toBeDefined();
    });

    const reportButton = screen.getByTestId(REPORT_ACTION_ID);
    fireEvent.click(reportButton);

    const sheet = await screen.findByRole("dialog", { name: "Report wait time" });
    expect(sheet.textContent).toContain("LGA");
  });

  it("renders No reports yet (not a dash) for null wait time", async () => {
    mockFetch([createMockCheckpoint({ latestWaitTimeMinutes: null })]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId("airport-header-JFK"));

    await waitFor(() => {
      expect(screen.getByText("No reports yet")).toBeDefined();
      expect(screen.queryByText("—")).toBeNull();
    }, { timeout: 3000 });
  });

  it("renders the severity chip with its label next to the wait value", async () => {
    mockFetch([createMockCheckpoint({ latestWaitTimeMinutes: 55 })]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId("airport-header-JFK"));

    await waitFor(() => {
      const chip = screen.getByTestId("home-checkpoint-severity-very-long");
      // Color is never the only signal: the chip carries the text label.
      expect(chip.textContent).toBe("Very long");
      const value = screen.getByTestId("home-checkpoint-wait");
      expect(value.textContent).toBe("55 min");
      expect(value.classList.contains("text-red-800")).toBe(true);
      // A reading inside the 30-minute window is labelled Live now (TIR-1962).
      expect(screen.getByTestId("home-checkpoint-freshness-badge").textContent).toBe("Live now");
    }, { timeout: 3000 });
  });

  it("de-emphasizes stale values and badges them (never hides the value)", async () => {
    const staleAt = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    mockFetch([createMockCheckpoint({ latestWaitTimeMinutes: 20, latestReportedAt: staleAt })]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("airport-header-JFK")).toBeDefined();
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId("airport-header-JFK"));

    await waitFor(() => {
      const value = screen.getByTestId("home-checkpoint-wait");
      expect(value.textContent).toBe("20 min");
      expect(value.classList.contains("font-medium")).toBe(true);
      expect(value.classList.contains("text-slate-600")).toBe(true);
      const freshnessBadge = screen.getByTestId("home-checkpoint-freshness-badge");
      expect(freshnessBadge.textContent).toBe("Historical");
      expect(screen.getByText(/4h ago/)).toBeDefined();
      expect(screen.getByText(/observed/)).toBeDefined();
    }, { timeout: 3000 });
  });

  it("computes average wait time for airport groups", async () => {
    mockFetch([
      createMockCheckpoint({ id: "cp-1", airportCode: "JFK", latestWaitTimeMinutes: 10 }),
      createMockCheckpoint({ id: "cp-2", airportCode: "JFK", name: "Terminal 2", terminal: "2", latestWaitTimeMinutes: 20 }),
    ]);

    render(
      <TestBrowserRouter>
        <Home />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Avg wait: 15 min/)).toBeDefined();
    }, { timeout: 3000 });
  });
});
