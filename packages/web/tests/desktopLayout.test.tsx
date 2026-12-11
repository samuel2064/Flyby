import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import "@testing-library/jest-dom";
import { PublicDashboard } from "../src/components/PublicDashboard";
import { AirportDetail } from "../src/components/AirportDetail";
import Checkpoint from "../src/pages/Checkpoint";
import { ReportSheetProvider } from "../src/contexts/ReportSheetContext";
import { TestMemoryRouter } from "./testRouter";

// TIR-2012 (P2 Finding 13, desktop layout): at desktop widths the dashboard
// lists and checkpoint grids must use the available width (3-4 columns at
// lg/xl), the airport drill charts must sit side by side, and the checkpoint
// page must use a 2+1 column layout. These tests pin the responsive classes.

vi.mock("../src/api/summary", () => ({
  getWaitTimesSummary: vi.fn(),
  getAirportWaitStats: vi.fn(),
  getAirportCheckpoints: vi.fn(),
}));

import { getWaitTimesSummary, getAirportWaitStats, getAirportCheckpoints } from "../src/api/summary";

const now = Date.now();
const summaryAirports = [
  {
    airport: "JFK",
    airportName: "John F. Kennedy International",
    timezone: "America/New_York",
    latestWaitMinutes: 12,
    latestReportedAt: new Date(now - 5 * 60e3).toISOString(),
    sampleSize: 9,
    trend: { direction: null, currentAverageMinutes: null, previousAverageMinutes: null },
  },
  {
    airport: "SEA",
    airportName: "Seattle-Tacoma International",
    timezone: "America/Los_Angeles",
    latestWaitMinutes: 7,
    latestReportedAt: new Date(now - 134 * 3600e3).toISOString(),
    sampleSize: 1,
    trend: { direction: null, currentAverageMinutes: null, previousAverageMinutes: null },
  },
  {
    airport: "ATL",
    airportName: "Hartsfield-Jackson Atlanta International",
    timezone: "America/New_York",
    latestWaitMinutes: null,
    latestReportedAt: null,
    sampleSize: 0,
    trend: { direction: null, currentAverageMinutes: null, previousAverageMinutes: null },
  },
];

const stats = {
  airport: "JFK",
  airportName: "John F. Kennedy International",
  timezone: "America/New_York",
  sampleSize: 12,
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, sampleSize: 12 },
  byHourOfDay: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    averageMinutes: 10 + (hour % 6),
    p50Minutes: 9,
    p90Minutes: 20,
    sampleSize: 2,
  })),
  byDayOfWeek: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    averageMinutes: 15 + day,
    p50Minutes: 14,
    p90Minutes: 25,
    sampleSize: 2,
  })),
  generatedAt: new Date().toISOString(),
};

const checkpoints = [
  {
    id: "ck-jfk-t4",
    name: "Terminal 4 Security",
    terminal: "4",
    latestWaitTimeMinutes: 12,
    latestReportedAt: new Date(now - 5 * 60e3).toISOString(),
  },
  {
    id: "ck-jfk-t1",
    name: "Terminal 1 Security",
    terminal: "1",
    latestWaitTimeMinutes: null,
    latestReportedAt: null,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("P2 Finding 13: desktop layout", () => {
  it("dashboard lists use 3 columns at lg and 4 at xl", async () => {
    vi.mocked(getWaitTimesSummary).mockResolvedValue({
      airportCount: summaryAirports.length,
      airportsWithData: 2,
      airports: summaryAirports,
    } as never);

    render(<PublicDashboard onSelectAirport={() => {}} />);

    for (const testid of [
      "dashboard-list-live",
      "dashboard-list-historical",
      "dashboard-list-awaiting",
    ]) {
      const list = await screen.findByTestId(testid);
      expect(list).toHaveClass("grid", "grid-cols-1", "sm:grid-cols-2", "lg:grid-cols-3", "xl:grid-cols-4");
    }
  });

  it("airport drill: checkpoint grid uses 3 columns at lg and charts sit side by side at lg", async () => {
    vi.mocked(getAirportWaitStats).mockResolvedValue(stats as never);
    vi.mocked(getAirportCheckpoints).mockResolvedValue(checkpoints as never);

    const { container } = render(
      <TestMemoryRouter>
        <ReportSheetProvider>
          <AirportDetail code="JFK" onBack={() => {}} />
        </ReportSheetProvider>
      </TestMemoryRouter>
    );

    const links = await screen.findByTestId("checkpoint-links");
    expect(links).toHaveClass("lg:grid-cols-3", "xl:grid-cols-4");

    await waitFor(() => {
      expect(container.querySelectorAll("figure").length).toBe(2);
    });
    for (const fig of Array.from(container.querySelectorAll("figure"))) {
      expect(fig.parentElement).toHaveClass("lg:grid", "lg:grid-cols-2");
    }
  });

  it("checkpoint page uses a 3-column grid at lg with forecast/reports in the sidebar", async () => {
    beforeAll(() => {
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
    });

    vi.spyOn(globalThis, "fetch" as never).mockImplementation(((url: string) => {
      if (url.includes("/predict")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              checkpointId: "cp-1",
              predictions: [
                { hour: 10, forecastFor: "2026-12-11T10:00:00.000Z", predictedMinutes: 12, confidence: 0.8, sampleCount: 8, source: "pattern" },
              ],
              bestHours: [{ hour: 10, forecastFor: "2026-12-11T10:00:00.000Z", predictedMinutes: 12 }],
            }),
        } as Response);
      }
      if (url.includes("/history")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: [{ time: "2026-12-11T10:00:00.000Z", minutes: 20, count: 2 }] }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: {
              id: "cp-1",
              airportId: "airport-1",
              airportCode: "JFK",
              airportName: "John F. Kennedy International Airport",
              code: "T4-A",
              name: "Terminal 4 Checkpoint A",
              terminal: "4",
              latestWaitTimeMinutes: 25,
              latestReportedAt: new Date().toISOString(),
              source: "crowd",
              reportType: "standard",
              accuracy: 78,
              estimatedWaitTimeMinutes: 20,
              waitTimes: [
                { id: "wt-1", minutes: 25, source: "crowd", reportType: "standard", reportedAt: new Date().toISOString() },
              ],
            },
          }),
      } as Response);
    }) as never);

    render(
      <ReportSheetProvider>
        <TestMemoryRouter initialEntries={["/checkpoint/cp-1"]}>
          <Routes>
            <Route path="/checkpoint/:id" element={<Checkpoint />} />
          </Routes>
        </TestMemoryRouter>
      </ReportSheetProvider>
    );

    const view = await screen.findByTestId("checkpoint-view");
    expect(view).toHaveClass("lg:grid", "lg:grid-cols-3");

    const forecastHeading = await screen.findByText("Forecast");
    const sidebar = forecastHeading.closest('[class*="lg:col-span-1"]');
    expect(sidebar).not.toBeNull();
    expect(sidebar).toContainElement(screen.getByText("Recent Reports"));
  });
});
