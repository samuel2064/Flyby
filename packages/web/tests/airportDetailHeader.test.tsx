import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { AirportDetail } from "../src/components/AirportDetail";
import { ReportSheetProvider } from "../src/contexts/ReportSheetContext";

// TIR-2016 (P2 Finding 17, airport detail header): the header must read
// clearly on mobile and desktop - full airport name as the h1 with the
// code in a chip, back + report actions in a wrapping flex row with
// >=44px targets, and the sample-size subtitle in >=14px slate-600.

vi.mock("../src/api/summary", () => ({
  getAirportWaitStats: vi.fn(),
  getAirportCheckpoints: vi.fn(),
}));

import { getAirportWaitStats, getAirportCheckpoints } from "../src/api/summary";

const stats = {
  airport: "JFK",
  airportName: "John F. Kennedy International",
  timezone: "America/New_York",
  sampleSize: 12,
  overall: { averageMinutes: 20, p50Minutes: 18, p90Minutes: 35, sampleSize: 12 },
  byHourOfDay: [],
  byDayOfWeek: [],
  generatedAt: new Date().toISOString(),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("airport detail header (TIR-2016)", () => {
  it("shows the full airport name as heading with the code chip, and 44px actions", async () => {
    vi.mocked(getAirportWaitStats).mockResolvedValue(stats as never);
    vi.mocked(getAirportCheckpoints).mockResolvedValue([] as never);

    render(
      <ReportSheetProvider>
        <AirportDetail code="JFK" onBack={() => {}} />
      </ReportSheetProvider>
    );

    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.textContent).toContain("John F. Kennedy International");
    const codeChip = heading.querySelector("span");
    expect(codeChip).not.toBeNull();
    expect(codeChip!.textContent).toBe("JFK");
    expect(codeChip!.className).toContain("uppercase");

    const back = screen.getByRole("button", { name: /All airports/ });
    const report = screen.getByRole("button", { name: /Report wait time/ });
    expect(back.className).toContain("min-h-11");
    expect(report.className).toContain("min-h-11");
    // both actions live in one wrapping flex row
    expect(back.parentElement).toBe(report.parentElement);
    expect(back.parentElement!.className).toContain("flex");
    expect(back.parentElement!.className).toContain("flex-wrap");

    await waitFor(() => {
      expect(screen.getByText(/Based on 12 crowd reports/)).toBeDefined();
    });
    const subtitle = screen.getByText(/Based on 12 crowd reports/);
    expect(subtitle.className).toContain("text-sm");
    expect(subtitle.className).toContain("text-slate-600");
  });
});
