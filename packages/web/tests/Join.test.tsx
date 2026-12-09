import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TestMemoryRouter } from "./testRouter";
import Join, { launchAirports } from "../src/pages/Join";
import { AIRPORTS } from "../src/data/airports";

// TIR-1779: reporter recruitment landing page. Locks the funnel copy, the
// launch-airport set (resolved against the shared data so an untracked code
// never renders a dead link), the 10-second report promise, and the touch
// targets on every interactive element.

function renderJoin() {
  return render(
    <TestMemoryRouter>
      <Join />
    </TestMemoryRouter>
  );
}

describe("Join landing page (TIR-1779)", () => {
  it("renders the hero and the 10-second report promise", () => {
    renderJoin();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /Ten seconds at the checkpoint keeps every traveler moving/i,
      })
    ).toBeDefined();
    expect(screen.getByText(/Report the wait while you walk through it/i)).toBeDefined();
    expect(screen.getByRole("heading", { name: "How it works" })).toBeDefined();
    expect(screen.getByText(/About 10 seconds: pick your checkpoint/i)).toBeDefined();
  });

  it("states the reporter trade without inventing coverage stats", () => {
    renderJoin();
    expect(screen.getByRole("heading", { name: "The trade" })).toBeDefined();
    expect(screen.getByText(/Reporting is free, forever/i)).toBeDefined();
    expect(
      screen.getByText(/You help every traveler behind you get an honest number/i)
    ).toBeDefined();
    // No fabricated reporter counts anywhere on the page.
    expect(screen.queryByText(/reporters already/i)).toBeNull();
    expect(screen.queryByText(/\d+ reporters/i)).toBeNull();
  });

  it("renders only launch airports the product actually tracks", () => {
    renderJoin();
    const tracked = new Set(AIRPORTS.map((a) => a.code));
    const expected = launchAirports();
    expect(expected.length).toBeGreaterThanOrEqual(9);
    for (const a of expected) {
      expect(tracked.has(a.code)).toBe(true);
      const card = screen.getByRole("link", {
        name: new RegExp(`${a.code}`, "i"),
      });
      expect(card).toHaveAttribute("href", `/airports/${a.code}?report=1`);
      expect(within(card).getByText(a.name)).toBeDefined();
      expect(within(card).getByText(`${a.checkpointCount} checkpoints`)).toBeDefined();
    }
    // TIR-1780: IAH is now in the shared data, so all 10 mission airports
    // render a card - and the card can report, because the shared data
    // carries its checkpoints.
    expect(expected.map((a) => a.code)).toEqual(
      expect.arrayContaining(["ATL", "LAX", "JFK", "ORD", "SFO", "DEN", "SEA", "MIA", "IAH", "BOS"]),
    );
    expect(screen.getByRole("link", { name: /IAH/i })).toBeDefined();
    // An airport the product tracks but that is not a mission airport must
    // not get a card.
    expect(screen.queryByRole("link", { name: /DFW/i })).toBeNull();
  });

  it("links every airport into the deep-linked report flow", () => {
    renderJoin();
    const links = screen.getAllByRole("link", { name: /Open the report sheet/i });
    expect(links.length).toBe(launchAirports().length);
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(/^\/airports\/[A-Z]{3}\?report=1$/);
    }
  });

  it("offers in-page CTAs that target the airport grid", () => {
    renderJoin();
    const ctas = screen.getAllByRole("link", { name: "Pick your airport" });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const cta of ctas) {
      expect(cta).toHaveAttribute("href", "#airports");
    }
    expect(document.getElementById("airports")).not.toBeNull();
  });

  it("does not promise spike alerts or an alert settings screen", () => {
    renderJoin();
    // TIR-1975: the alerts section promised pings that never arrive. It is
    // removed, so no alert surface may be advertised on this page.
    expect(
      screen.queryByRole("heading", { name: "Spike alerts that matter" })
    ).toBeNull();
    expect(screen.queryByText(/Quiet hours are on by default/i)).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Manage alert settings" })
    ).toBeNull();
  });

  it("answers reporter questions (anonymity, cadence)", () => {
    renderJoin();
    expect(screen.getByRole("heading", { name: "Reporter questions" })).toBeDefined();
    expect(screen.getByText("Do I need an account to report?")).toBeDefined();
    expect(screen.getByText(/Reports are anonymous and free/i)).toBeDefined();
    expect(screen.getByText(/no account needed/i)).toBeDefined();
    // TIR-1975: the offline-queue FAQ pair is gone - nothing queues offline.
    expect(
      screen.queryByText("What if I have no signal at the airport?")
    ).toBeNull();
    expect(screen.queryByText(/queues on your device/i)).toBeNull();
  });

  it("makes no claim the product cannot deliver (TIR-1975)", () => {
    renderJoin();
    const text = document.body.textContent ?? "";
    const forbidden = [
      /Premium/i,
      /\$4\.99/,
      /30-day trial/i,
      /free for active reporters/i,
      /spike alert/i,
      /ad-free/i,
      /live map/i,
      /journey planning/i,
      /leave-now/i,
      /pick your lane/i,
      /queues offline/i,
      /works offline/i,
      /sends when you reconnect/i,
      /offline/i,
    ];
    for (const pattern of forbidden) {
      expect(text, `unsupported claim matched ${pattern}`).not.toMatch(pattern);
    }
  });

  it("keeps every interactive element at a 44px touch target", () => {
    renderJoin();
    const interactive = screen.getAllByRole("link");
    expect(interactive.length).toBeGreaterThan(0);
    for (const el of interactive) {
      expect(el.className).toContain("min-h-11");
    }
  });

  it("uses AA-safe text classes on the hero and cards", () => {
    const { container } = renderJoin();
    // slate-400 fails AA on white and must never appear.
    expect(container.querySelector(".text-slate-400")).toBeNull();
    // Brand fill + brand ring is invisible (1:1); focus rings on the brand
    // hero are white, never brand.
    const heroLinks = Array.from(
      container.querySelectorAll("a")
    ).filter((a) => a.className.includes("focus:ring-white"));
    expect(heroLinks.length).toBeGreaterThanOrEqual(1);
    expect(
      container.querySelector("a.focus\\:ring-brand-500.bg-brand-600")
    ).toBeNull();
  });
});