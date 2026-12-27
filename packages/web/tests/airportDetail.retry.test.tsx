import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";

// TIR-363 UX follow-up: the stats-drill error state previously had no way to
// recover except navigating away and back. These tests lock the Retry control
// (mirroring the PublicDashboard error card) so the drill can recover from a
// cold API start (the TIR-345 phantom-outage lesson) without a page change.

const stats = {
  airport: "DEN",
  airportName: "Denver International Airport",
  timezone: "America/Denver",
  sampleSize: 12,
  latestReportedAt: new Date().toISOString(),
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, sampleSize: 12 },
  byHourOfDay: [
    { hour: 14, averageMinutes: 25, p50Minutes: 24, p90Minutes: 30, sampleSize: 3 },
  ],
  byDayOfWeek: [
    { day: 1, averageMinutes: 22, p50Minutes: 20, p90Minutes: 28, sampleSize: 2 },
  ],
  generatedAt: new Date().toISOString(),
};

// GET /api/checkpoints/airport/:code payload (native contract {data: [...]}).
// Covers both a checkpoint with fresh data and one with no reports yet.
const checkpoints = [
  {
    id: "ck-den-bridge",
    airportCode: "DEN",
    airportName: "Denver International Airport",
    code: "DEN-BRIDGE",
    name: "Bridge Security",
    terminal: "A",
    latestWaitTimeMinutes: 25,
    latestReportedAt: new Date().toISOString(),
    sampleSize: 7,
    source: "crowd",
    reportType: "in_line",
    accuracy: 0.8,
    estimatedWaitTimeMinutes: 24,
  },
  {
    id: "ck-den-north",
    airportCode: "DEN",
    airportName: "Denver International Airport",
    code: "DEN-NORTH",
    name: "North Security",
    terminal: null,
    latestWaitTimeMinutes: null,
    latestReportedAt: null,
    sampleSize: 0,
    source: null,
    reportType: null,
    accuracy: 0,
    estimatedWaitTimeMinutes: null,
  },
];

const forecastEntry = (sampleCount: number) => ({
  checkpointId: "ck-den-bridge",
  code: "DEN-BRIDGE",
  name: "Bridge Security",
  terminal: "A",
  timezone: "America/Denver",
  sampleCount,
  overallAverageMinutes: 18,
  currentConsensusMinutes: 19,
  liveConsensusMinutes: null,
  predictions: [],
  bestHours: [{ hour: 6, forecastFor: "2026-12-10T12:00:00.000Z", predictedMinutes: 9 }],
});

// Fail-first / succeed-next style sequence; the last entry repeats so an
// unbounded call count (the 60s refresh timer) never throws.
function mockFetchSequence(responses: Array<{ ok: boolean; json?: unknown }>) {
  return vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => {
    const resp = responses.length > 1 ? responses.shift()! : responses[0];
    return Promise.resolve({
      ok: resp.ok,
      status: resp.ok ? 200 : 503,
      statusText: resp.ok ? "OK" : "Service Unavailable",
      json: () => Promise.resolve(resp.json ?? {}),
    } as Response);
  });
}

function mockDetailWithForecast(sampleCount: number) {
  const forecastCalls: string[] = [];
  vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
    const payload = url.includes("/wait-stats")
      ? stats
      : url.includes("/checkpoints/airport/")
        ? { data: checkpoints }
        : (forecastCalls.push(url), {
            data: {
              airportCode: "DEN",
              airportName: "Denver International Airport",
              timezone: "America/Denver",
              historyDays: 30,
              horizon: 12,
              forecasts: [forecastEntry(sampleCount)],
            },
          });
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(payload),
    } as Response);
  });
  return forecastCalls;
}

describe("AirportDetail retry control", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // The stats drill is the request the error card belongs to. A URL-aware
  // mock keeps the auxiliary calls (checkpoints, forecasts) out of the way so
  // the test states exactly one thing: the stats request failed, then the
  // manual Retry recovered it (or did not).
  function mockStatsDrill(options: { recoverAfter?: number } = {}) {
    let statsCalls = 0;
    return vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      if (url.includes("/wait-stats")) {
        statsCalls += 1;
        const recovered = options.recoverAfter !== undefined && statsCalls > options.recoverAfter;
        if (!recovered) {
          return Promise.resolve({
            ok: false,
            status: 503,
            statusText: "Service Unavailable",
            json: () => Promise.resolve({ error: "cold" }),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(stats),
        } as Response);
      }
      const payload = url.includes("/checkpoints/airport/") ? { data: checkpoints } : { data: { forecasts: [] } };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(payload),
      } as Response);
    });
  }

  it("renders a Retry button in the error state when the stats fetch fails", async () => {
    mockStatsDrill();
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Could not load stats for DEN/)).toBeDefined();
    }, { timeout: 5000 });
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });

  it("re-fetches and renders stats when Retry is clicked after a failure", async () => {
    // The automatic retry exhausts its attempts first, so the manual Retry
    // lands on the attempt after them.
    const spy = mockStatsDrill({ recoverAfter: 5 });
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Could not load stats for DEN/)).toBeDefined();
    }, { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByText(/Based on 12 crowd reports/)).toBeDefined();
    });
    expect(screen.queryByText(/Could not load stats for DEN/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(spy.mock.calls.length).toBeGreaterThan(3);
  });

  it("keeps the error state when a retried fetch also fails", async () => {
    const spy = mockStatsDrill();
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Could not load stats for DEN/)).toBeDefined();
    }, { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      // Every load retries a transient failure before it gives up, so the
      // stats request is attempted more than once per load.
      expect(spy.mock.calls.length).toBeGreaterThan(3);
      expect(screen.getByText(/Could not load stats for DEN/)).toBeDefined();
    }, { timeout: 5000 });
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });
});

describe("AirportDetail airport freshness state", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function mockDetail(
    statsPayload: typeof stats,
    checkpointPayload: typeof checkpoints,
  ) {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      const payload = url.includes("/wait-stats")
        ? statsPayload
        : url.includes("/checkpoints/airport/")
          ? { data: checkpointPayload }
          : { data: { forecasts: [] } };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(payload),
      } as Response);
    });
  }

  it("shows Live now when the airport has a recent report", async () => {
    const reportedAt = new Date().toISOString();
    mockDetail(
      { ...stats, latestReportedAt: reportedAt },
      [{ ...checkpoints[0], latestReportedAt: reportedAt }],
    );
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("airport-stats-freshness-badge");
    await waitFor(() => {
      expect(badge.textContent).toContain("Live now");
    });
    expect(badge.textContent).not.toContain("Waiting for first report");
  });

  it("shows Historical instead of waiting when the airport has old reports", async () => {
    const reportedAt = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    mockDetail(
      { ...stats, latestReportedAt: reportedAt },
      [{ ...checkpoints[0], latestReportedAt: reportedAt }],
    );
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("airport-stats-freshness-badge");
    await waitFor(() => {
      expect(badge.textContent).toContain("Historical");
    });
    expect(badge.textContent).not.toContain("Waiting for first report");
  });

  it("shows Waiting for first report only when the airport has no reports", async () => {
    mockDetail(
      {
        ...stats,
        sampleSize: 0,
        latestReportedAt: null,
        overall: { averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 0 },
        byHourOfDay: [],
        byDayOfWeek: [],
      },
      [],
    );
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("airport-stats-freshness-badge");
    await waitFor(() => {
      expect(badge.textContent).toContain("Waiting for first report");
    });
  });

  it("falls back to the newest checkpoint reading when the stats payload carries no timestamp", async () => {
    const reportedAt = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    mockDetail(
      { ...stats, latestReportedAt: undefined } as unknown as typeof stats,
      [{ ...checkpoints[0], latestReportedAt: reportedAt }],
    );
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("airport-stats-freshness-badge");
    await waitFor(() => {
      expect(badge.textContent).toContain("Historical");
    });
    expect(badge.textContent).not.toContain("Waiting for first report");
  });

  it("does not wait for a first report when no payload carries a timestamp", async () => {
    // The deployed API answers the airport wait-stats without latestReportedAt
    // (the field was added to the candidate API later), so the drill can load
    // a page that prints "Based on 10 crowd reports." with no timestamp
    // anywhere in it. The badge has to classify from the page's own report
    // count, or it contradicts the statistics printed next to it - the
    // contradiction QA found on staging (TIR-2123).
    mockDetail(
      { ...stats, sampleSize: 10, latestReportedAt: undefined } as unknown as typeof stats,
      [],
    );
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("airport-stats-freshness-badge");
    await waitFor(() => {
      expect(badge.textContent).toContain("Historical");
    });
    expect(badge.textContent).not.toContain("Waiting for first report");
    expect(screen.getByText(/Based on 10 crowd reports/)).toBeDefined();
  });
});

describe("AirportDetail forecast enrichment", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the best-time chip and consensus line with at least 100 reports", async () => {
    const forecastCalls = mockDetailWithForecast(100);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    const chip = await screen.findByTestId("best-time-chip");
    expect(chip.textContent).toContain("Best ~6 AM · 9 min");
    expect(screen.getByTestId("crowd-consensus-line").textContent).toContain(
      "Crowd consensus ~19 min (100 reports)",
    );
    expect(forecastCalls).toHaveLength(1);
  });

  it("renders neither enrichment element below threshold reports", async () => {
    mockDetailWithForecast(29);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByTestId("best-time-skeleton")).toBeNull();
    });
    expect(screen.queryByTestId("best-time-chip")).toBeNull();
    expect(screen.queryByTestId("crowd-consensus-line")).toBeNull();
  });
});

describe("AirportDetail checkpoint drill-in links", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders checkpoint links with latest wait data when both fetches succeed", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: checkpoints } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Based on 12 crowd reports/)).toBeDefined();
    });
    expect(screen.getByTestId("checkpoint-links")).toBeDefined();
    expect(screen.getByText("Bridge Security")).toBeDefined();
    expect(screen.getByText("North Security")).toBeDefined();
    expect(screen.getByText("Terminal A")).toBeDefined();
    // TIR-465: latest waits are whole minutes plus observation metadata.
    expect(screen.getByText("25 min")).toBeDefined();
    const latest = screen.getByTestId("checkpoint-latest-ck-den-bridge").textContent;
    expect(latest).toContain("observed");
    expect(latest).toContain("just now");
    expect(latest).toContain("7 reports");
    expect(screen.getByText("No reports yet")).toBeDefined();
    expect(
      screen.getByRole("link", { name: /Bridge Security/ }).getAttribute("href")
    ).toBe("/checkpoint/ck-den-bridge");
  });

  it("hides the checkpoint section when the checkpoint fetch fails (stats still render)", async () => {
    mockFetchSequence([{ ok: true, json: stats }, { ok: false }]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Based on 12 crowd reports/)).toBeDefined();
    });
    expect(screen.queryByTestId("checkpoint-links")).toBeNull();
  });

  it("renders no checkpoint section when the airport has no checkpoints", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Based on 12 crowd reports/)).toBeDefined();
    });
    expect(screen.queryByTestId("checkpoint-links")).toBeNull();
  });
});

// TIR-465 display conventions on the checkpoint cards: whole-minute latest
// waits, shared severity color coding (color + text label, never color alone),
// and staleness de-emphasis with the report age.
describe("AirportDetail checkpoint card display conventions (TIR-465)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function checkpointFixture(overrides: Partial<typeof checkpoints[number]>) {
    return { ...checkpoints[0], ...overrides };
  }

  it("renders the severity chip per the shared wait-color thresholds with a text label", async () => {
    // 25 min -> severityFor = 'moderate' (15 <= x < 30) -> amber chip + label.
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [checkpointFixture({ latestWaitTimeMinutes: 25 })] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("25 min")).toBeDefined();
    });
    const chip = screen.getByTestId("checkpoint-severity-moderate");
    expect(chip.textContent).toContain("Moderate");
    expect(chip.className).toContain("bg-amber-100");
    expect(chip.className).toContain("text-amber-800");
    // Color is never the sole signal: the link's accessible name carries the
    // severity label too.
    expect(
      // The visible terminal is part of the accessible name (TIR-1962 a11y).
      screen.getByRole("link", { name: /Bridge Security Terminal A: Moderate, latest wait 25 min/ })
    ).toBeDefined();
  });

  it("renders short waits on the green chip band", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [checkpointFixture({ latestWaitTimeMinutes: 10 })] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("10 min")).toBeDefined();
    });
    const chip = screen.getByTestId("checkpoint-severity-short");
    expect(chip.textContent).toContain("Short");
    expect(chip.className).toContain("bg-emerald-100");
  });

  it("renders very long waits on the red chip band", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [checkpointFixture({ latestWaitTimeMinutes: 60 })] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("60 min")).toBeDefined();
    });
    const chip = screen.getByTestId("checkpoint-severity-very-long");
    expect(chip.textContent).toContain("Very long");
    expect(chip.className).toContain("bg-red-100");
  });

  it("renders latest waits as whole minutes (crowd-report convention), not averages", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      {
        ok: true,
        json: {
          data: [checkpointFixture({ latestWaitTimeMinutes: 12.4 })],
        },
      },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("12 min")).toBeDefined();
    });
    // A fractional report value must not leak through as "12.4 min".
    expect(screen.queryByText(/12\.4/)).toBeNull();
  });

  it("de-emphasizes stale waits: badge, muted value, and report age", async () => {
    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [checkpointFixture({ latestReportedAt: fourHoursAgo })] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("checkpoint-latest-ck-den-bridge").textContent).toContain(
        "4h ago",
      );
    });
    const latest = screen.getByTestId("checkpoint-latest-ck-den-bridge").textContent;
    expect(latest).toContain("observed");
    expect(latest).toContain("7 reports");
    expect(screen.getByTestId("checkpoint-freshness-badge").textContent).toContain("Historical");
    expect(screen.getByRole("link", { name: /historical/ })).toBeDefined();
    expect(screen.getByRole("link", { name: /7 reports/ })).toBeDefined();
  });

  it("shows no severity chip or stale badge for checkpoints without reports", async () => {
    mockFetchSequence([
      { ok: true, json: stats },
      { ok: true, json: { data: [checkpoints[1]] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No reports yet")).toBeDefined();
    });
    expect(screen.queryByTestId(/checkpoint-severity-/)).toBeNull();
    expect(screen.getByTestId("checkpoint-freshness-badge").textContent).toContain(
      "Waiting for first report",
    );
  });
});
