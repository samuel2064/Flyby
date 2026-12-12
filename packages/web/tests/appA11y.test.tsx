import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";
import NotFound from "../src/pages/NotFound";
import { AirportDetail } from "../src/components/AirportDetail";

// TIR-1974: the app-wide accessibility sweep found two defects outside the
// onboarding that the onboarding sweep never looked for.
//
// 1. The 404 heading was text-gray-300 on the gray-50 page background: a
//    measured 1.41:1, far under the 3:1 that large text needs. The number
//    that tells the traveler the page does not exist was almost invisible.
//
// 2. A checkpoint link showed "Latest: 22 min - reported 18m ago" but its
//    accessible name did not contain the word "reported", so saying what is
//    on screen did not match the control (WCAG 2.5.3).
//
// The third defect the sweep found - the notify toggle naming itself
// "Toggle notifications for SEA" while showing "Notify me" - is gone with
// the notify toggle itself: TIR-2145 removed the toggle because push alerts
// are not deliverable in this release.

// WCAG relative luminance and contrast ratio.
function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const c = hex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(c.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe("not-found page contrast (TIR-1974)", () => {
  it("renders the 404 heading at 3:1 or better against the page background", async () => {
    render(
      <MemoryRouter initialEntries={["/nonexistent"]}>
        <NotFound />
      </MemoryRouter>,
    );

    const heading = await screen.findByText("404");
    // The heading is text-gray-600 on the app shell's gray-50 background.
    expect(heading).toHaveClass("text-gray-600");
    expect(heading).not.toHaveClass("text-gray-300");
    expect(contrastRatio("#4b5563", "#f9fafb")).toBeGreaterThanOrEqual(3);
    // It also clears AA for normal text, so the number stays readable.
    expect(contrastRatio("#4b5563", "#f9fafb")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("checkpoint link accessible name (TIR-1974)", () => {
  const stats = {
    airport: "DEN",
    airportName: "Denver International Airport",
    timezone: "America/Denver",
    sampleSize: 4,
    overall: { averageMinutes: 20, p50Minutes: 20, p90Minutes: 25, sampleSize: 4 },
    byHourOfDay: [],
    byDayOfWeek: [],
    generatedAt: new Date().toISOString(),
  };

  const checkpoints = [
    {
      id: "ck-den-bridge",
      airportCode: "DEN",
      airportName: "Denver International Airport",
      code: "DEN-BRIDGE",
      name: "Bridge Security",
      terminal: "A",
      latestWaitTimeMinutes: 22,
      latestReportedAt: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
      source: "crowd",
      reportType: "in_line",
      accuracy: 0.8,
      estimatedWaitTimeMinutes: 22,
    },
  ];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the visible terminal and the word reported in the accessible name", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation((url: string) => {
      const body = url.includes("checkpoints") ? { data: checkpoints } : stats;
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(body),
      });
    });

    render(
      <MemoryRouter>
        <AirportDetail code="DEN" onBack={() => {}} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Bridge Security/ })).toBeDefined();
    });

    const link = screen.getByRole("link", { name: /Bridge Security/ });
    const name = link.getAttribute("aria-label") ?? "";
    const visible = (link.innerText || "").replace(/\s+/g, " ").trim();

    // Every visible word is in the accessible name.
    const words = (text: string) =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 1);
    const haystack = name.toLowerCase();
    const missing = words(visible).filter((w) => !haystack.includes(w));
    expect(missing).toEqual([]);

    // The two the sweep found missing.
    expect(name).toContain("Terminal A");
    expect(name).toContain("reported");
  });
});
