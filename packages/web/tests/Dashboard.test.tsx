import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TestBrowserRouter } from "./testRouter";
import Dashboard from "../src/pages/Dashboard";
import { REPORT_ACTION_ID } from "../src/contexts/ReportSheetContext";

const mockDashboardData = {
  data: {
    summary: {
      totalCheckpoints: 2,
      totalReports: 150,
      avgAccuracy: 85,
      generationSuccessRate: 92,
      avgProcessingTime: 18,
    },
    accuracyHistory: [
      { hour: "0:00", accuracy: 80 },
      { hour: "1:00", accuracy: 85 },
      { hour: "2:00", accuracy: 90 },
    ],
    checkpoints: [
      {
        id: "cp-1",
        name: "Terminal 1 Checkpoint A",
        code: "T1-A",
        terminal: "1",
        airportCode: "JFK",
        airportName: "John F. Kennedy International Airport",
        accuracy: 88,
        estimatedWaitTimeMinutes: 15,
        latestWaitTimeMinutes: 12,
        latestReportedAt: new Date().toISOString(),
        source: "crowd",
        totalReports: 45,
      },
      {
        id: "cp-2",
        name: "Terminal 2 Checkpoint B",
        code: "T2-B",
        terminal: "2",
        airportCode: "LGA",
        airportName: "LaGuardia Airport",
        accuracy: 72,
        estimatedWaitTimeMinutes: null,
        latestWaitTimeMinutes: null,
        latestReportedAt: null,
        source: null,
        totalReports: 12,
      },
    ],
  },
};

const mockDashboardDataEmptyHistory = {
  data: {
    summary: {
      totalCheckpoints: 0,
      totalReports: 0,
      avgAccuracy: 0,
      generationSuccessRate: 0,
      avgProcessingTime: 0,
    },
    accuracyHistory: [],
    checkpoints: [],
  },
};

const mockDashboardDataLowAccuracy = {
  data: {
    summary: {
      totalCheckpoints: 2,
      totalReports: 50,
      avgAccuracy: 35,
      generationSuccessRate: 80,
      avgProcessingTime: 25,
    },
    accuracyHistory: [
      { hour: "0:00", accuracy: 30 },
      { hour: "1:00", accuracy: 45 },
    ],
    checkpoints: [
      {
        id: "cp-low-1",
        name: "Low Accuracy Checkpoint",
        code: "LOW-1",
        terminal: null,
        airportCode: "TEST",
        airportName: "Test Airport",
        accuracy: 35,
        estimatedWaitTimeMinutes: 45,
        latestWaitTimeMinutes: 50,
        latestReportedAt: new Date().toISOString(),
        source: "pattern",
        totalReports: 10,
      },
      {
        id: "cp-low-2",
        name: "Medium Accuracy Checkpoint",
        code: "MED-1",
        terminal: "A",
        airportCode: "TEST",
        airportName: "Test Airport",
        accuracy: 55,
        estimatedWaitTimeMinutes: 20,
        latestWaitTimeMinutes: 18,
        latestReportedAt: new Date().toISOString(),
        source: "crowd",
        totalReports: 40,
      },
    ],
  },
};

describe("Dashboard page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders skeleton loading state", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => new Promise(() => {}));
    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );
    await waitFor(() => {
      const skeletonCards = document.querySelectorAll(".animate-pulse");
      expect(skeletonCards.length).toBeGreaterThan(0);
    });
  });

  it("renders summary cards with metrics", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("85%")).toBeDefined();
      expect(screen.getByText("92%")).toBeDefined();
      expect(screen.getByText("150")).toBeDefined();
      expect(screen.getByText("18 min")).toBeDefined();
    });
  });

  it("renders wait times heading", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Wait times")).toBeDefined();
    });
  });

  it("renders checkpoint wait times table", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
      expect(screen.getByText("Terminal 2 Checkpoint B")).toBeDefined();
    });
  });

  it("shows wait time and freshness in table", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("12 min")).toBeDefined();
    });
  });

  it("shows 'no data' when dashboard data is null", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve({ data: null }),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No dashboard data available.")).toBeDefined();
    });
  });

  it("displays table column headers", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Airport")).toBeDefined();
      expect(screen.getByText("Checkpoint")).toBeDefined();
      expect(screen.getByText("Terminal")).toBeDefined();
      expect(screen.getByText("Wait")).toBeDefined();
      expect(screen.getByText("Reported")).toBeDefined();
      expect(screen.getByText("Reports")).toBeDefined();
    });
  });

  it("keeps one report action and no per-checkpoint report buttons", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Terminal 1 Checkpoint A")).toBeDefined();
    });

    expect(screen.getAllByTestId(REPORT_ACTION_ID)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Report a wait time" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Action" })).toBeNull();
  });

  it("points the empty chart links at the single report action", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardDataEmptyHistory),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No accuracy history yet")).toBeDefined();
    });

    const links = screen.getAllByRole("link", { name: "Report a wait time" });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("href", `#${REPORT_ACTION_ID}`);
    }
  });

  it("displays error message when fetch fails", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: () => Promise.resolve({}),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Something went wrong.")).toBeDefined();
    });
  });

  it("explains the accuracy chart instead of plotting a fabricated zero point", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardDataEmptyHistory),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Wait times")).toBeDefined();
      expect(screen.getByText("Accuracy Score Over Time")).toBeDefined();
    });
    expect(screen.getByText("No accuracy history yet")).toBeDefined();
    expect(
      screen.getByText("Accuracy scores appear here once the model has processed reports."),
    ).toBeDefined();
    // No fabricated point on the chart.
    expect(document.querySelector(".recharts-wrapper")).toBeNull();
  });

  it("explains the processing chart instead of plotting a fabricated N/A bar", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardDataEmptyHistory),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Processing Time per Checkpoint")).toBeDefined();
      expect(screen.getByText("Checkpoint wait times")).toBeDefined();
    });
    expect(screen.getByText("No checkpoint processing data yet")).toBeDefined();
    expect(
      screen.getByText("Processing times appear here once checkpoints have reports to process."),
    ).toBeDefined();
  });

  it("renders red-800 accuracy color for low accuracy (< 40) in summary card (>= 4.5:1)", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardDataLowAccuracy),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("35%")).toHaveClass("text-red-800");
    });
  });

  it("renders amber-800 accuracy color for medium accuracy (40-69) in summary card (>= 4.5:1)", async () => {
    const yellowData = {
      data: {
        ...mockDashboardDataLowAccuracy.data,
        summary: { ...mockDashboardDataLowAccuracy.data.summary, avgAccuracy: 55 },
      },
    };
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(yellowData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("55%")).toHaveClass("text-amber-800");
    });
  });

  it("renders emerald-800 accuracy color for high accuracy (>= 70) in summary card (>= 4.5:1)", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("85%")).toHaveClass("text-emerald-800");
    });
  });

  it("shows terminal fallback em dash when terminal is null", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardDataLowAccuracy),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("—")).toBeDefined();
    });
  });

  it("shows estimated wait time fallback em dash when null", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    });
  });

  it("never plots a zero-minute bar for a checkpoint without a current estimate", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Processing Time per Checkpoint")).toBeDefined();
    });

    const summary = screen.getByText(/Wait time per checkpoint:/);
    expect(summary.textContent).toContain("JFK T1-A 15 minutes");
    expect(summary.textContent).not.toContain("LGA T2-B");
    expect(summary.textContent).not.toContain("0 minutes");
  });

  it("explains how many checkpoints are missing an estimate instead of hiding them", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(mockDashboardData),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText(/1 checkpoint without a current estimate is not shown/),
      ).toBeDefined();
    });
  });

  it("explains the processing chart when no checkpoint has a current estimate", async () => {
    const noEstimates = {
      data: {
        ...mockDashboardData.data,
        checkpoints: mockDashboardData.data.checkpoints.map((cp: any) => ({
          ...cp,
          estimatedWaitTimeMinutes: null,
        })),
      },
    };
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(noEstimates),
      })
    );

    render(
      <TestBrowserRouter>
        <Dashboard />
      </TestBrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Processing Time per Checkpoint")).toBeDefined();
    });
    expect(screen.getByText("No checkpoint processing data yet")).toBeDefined();
    expect(
      screen.getByText("Processing times appear here once checkpoints have reports to process."),
    ).toBeDefined();
  });
});
