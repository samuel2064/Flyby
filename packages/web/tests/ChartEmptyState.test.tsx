import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import ChartEmptyState from "../src/components/states/ChartEmptyState";

// TIR-2150: one empty-state shape for every chart surface. The contract is
// that an empty chart says WHY it is empty, WHAT the traveler can do, and
// offers the action that fills it - never a blank container.

describe("ChartEmptyState", () => {
  it("states why the chart is empty and what the traveler can do", () => {
    render(
      <ChartEmptyState
        headline="Need 5+ reports to show busiest hour pattern"
        description="This chart compares average waits by hour of the day."
      />,
    );

    expect(
      screen.getByText("Need 5+ reports to show busiest hour pattern"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This chart compares average waits by hour of the day."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("runs the action the traveler chooses", () => {
    const onClick = vi.fn();
    render(
      <ChartEmptyState
        headline="No chart data yet"
        description="Reports fill this chart."
        action={{ label: "Report a wait time", onClick }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Report a wait time" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the action a 44px control with a visible focus ring", () => {
    render(
      <ChartEmptyState
        headline="No chart data yet"
        description="Reports fill this chart."
        action={{ label: "Report a wait time", onClick: vi.fn() }}
      />,
    );

    const cta = screen.getByRole("button", { name: "Report a wait time" });
    expect(cta.className).toContain("min-h-11");
    expect(cta.className).toContain("focus:ring-2");
    expect(cta.className).toContain("focus:ring-brand-500");
    expect(cta.className).not.toMatch(/hover:opacity-|disabled:opacity-/);
  });

  it("renders a link action that points at the page's single report action", () => {
    render(
      <ChartEmptyState
        headline="No chart data yet"
        description="Reports fill this chart."
        action={{ label: "Report a wait time", href: "#report-wait-time-action" }}
      />,
    );

    const cta = screen.getByRole("link", { name: "Report a wait time" });
    expect(cta).toHaveAttribute("href", "#report-wait-time-action");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never renders an empty container", () => {
    const { container } = render(
      <ChartEmptyState
        headline="No chart data yet"
        description="Reports fill this chart."
      />,
    );
    expect(container.textContent?.trim()).not.toBe("");
  });
});
