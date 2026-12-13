import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicDashboard } from "../src/components/PublicDashboard";

// TIR-2011 (P2 Finding 12, airport card readability): the card must stay
// scannable at a glance - full airport name (wrapped, not truncated),
// severity-colored wait value with a "min" unit, uppercase severity chip,
// and the observation time / age / sample size in >=14px slate-600 text
// (>= 4.5:1 contrast on the white card). The whole card is one >=44px
// touch target.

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

const summaryRow = (overrides: Record<string, unknown> = {}) => ({
  airport: "JFK",
  airportName: "John F. Kennedy International Airport",
  timezone: "America/New_York",
  latestWaitMinutes: 8,
  latestReportedAt: minutesAgo(4),
  sampleSize: 12,
  trend: null,
  ...overrides,
});

const cardFor = (code: string) =>
  screen.getByRole("button", { name: new RegExp(`^${code} `) });

describe("airport card readability (TIR-2011)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the full airport name visible (wraps instead of truncating)", async () => {
    mockFetchJson({ airports: [summaryRow()], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);
    const card = await screen.findByRole("button", { name: /^JFK / });
    const name = card.querySelector("p.line-clamp-2");
    expect(name).not.toBeNull();
    expect(name!.textContent).toBe("John F. Kennedy International Airport");
    expect(name!.className).not.toContain("truncate");
    expect(card.className).toContain("min-h-11");
  });

  it("renders the wait value in the severity color with a min unit", async () => {
    mockFetchJson({ airports: [summaryRow({ latestWaitMinutes: 8 })], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);
    const card = await screen.findByRole("button", { name: /^JFK / });
    const wait = card.querySelector("p.text-2xl");
    expect(wait).not.toBeNull();
    expect(wait!.textContent).toBe("8 min");
    // short wait -> emerald severity text (>= 4.5:1 on white), not plain grey
    expect(wait!.className).toContain("text-emerald-800");
  });

  it("shows an uppercase severity chip and >=14px observation/sample text", async () => {
    mockFetchJson({ airports: [summaryRow()], airportCount: 1 });
    render(<PublicDashboard onSelectAirport={() => {}} />);
    const card = await screen.findByRole("button", { name: /^JFK / });
    const chip = card.querySelector("span.uppercase");
    expect(chip).not.toBeNull();
    expect(chip!.textContent).toContain("Short");
    expect(card.textContent).toContain("12 reports");
    const meta = Array.from(card.querySelectorAll("p")).find((p) =>
      p.textContent!.includes("reports")
    );
    expect(meta!.className).toContain("text-sm");
    await waitFor(() => {
      expect(card.textContent).toMatch(/observed \d{1,2}:\d{2}/);
      expect(card.textContent).toContain("4m ago");
    });
  });
});
