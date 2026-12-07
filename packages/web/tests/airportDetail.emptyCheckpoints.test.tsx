import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";

// PR #119 (converged port): an airport with zero checkpoints is a data state,
// not a defect - but the view has to SAY so. Before this the checkpoint
// section simply disappeared, so a traveler could not tell "no checkpoints
// yet" from "the checkpoint list failed to load", and the browser smoke could
// not accept the view as resolved.

const stats = {
  airport: "ZZZ",
  airportName: "No Checkpoint International",
  timezone: "America/Denver",
  sampleSize: 0,
  overall: { averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 0 },
  byHourOfDay: [],
  byDayOfWeek: [],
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

describe("AirportDetail honest no-checkpoints state (PR #119)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the honest empty state when the airport has zero checkpoints", async () => {
    mockFetches([
      { ok: true, json: stats },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No checkpoints found.")).toBeDefined();
    });
    // The link list stays absent - there are no checkpoints to link to.
    expect(screen.queryByTestId("checkpoint-links")).toBeNull();
    // The section heading still frames the empty state.
    expect(screen.getByText("Checkpoints")).toBeDefined();
  });

  it("offers the traveler a way out of the empty state", async () => {
    const onSearchAgain = vi.fn();
    const onBrowsePopular = vi.fn();
    mockFetches([
      { ok: true, json: stats },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail
          code="ZZZ"
          onBack={() => {}}
          onSearchAgain={onSearchAgain}
          onBrowsePopular={onBrowsePopular}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No checkpoints found.")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Search again"));
    fireEvent.click(screen.getByText("Browse popular airports"));
    expect(onSearchAgain).toHaveBeenCalledTimes(1);
    expect(onBrowsePopular).toHaveBeenCalledTimes(1);
  });

  it("falls back to the back control when no navigation callbacks are supplied", async () => {
    const onBack = vi.fn();
    mockFetches([
      { ok: true, json: stats },
      { ok: true, json: { data: [] } },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={onBack} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No checkpoints found.")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Search again"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("does not claim an empty state when the checkpoint request failed", async () => {
    mockFetches([
      { ok: true, json: stats },
      { ok: false },
    ]);
    render(
      <MemoryRouter>
        <AirportDetail code="ZZZ" onBack={() => {}} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Based on 0 crowd reports/)).toBeDefined();
    });
    // A failed list load is not "this airport has no checkpoints" - the view
    // must not fabricate that claim.
    expect(screen.queryByText("No checkpoints found.")).toBeNull();
  });
});
