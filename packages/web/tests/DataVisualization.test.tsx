import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DataVisualization } from "../src/components/DataVisualization";

describe("DataVisualization", () => {
  it("renders an explanatory empty state instead of a permanent skeleton", () => {
    render(<DataVisualization type="bar" data={[]} />);
    expect(screen.getByText("No chart data yet")).toBeTruthy();
    expect(
      screen.getByText("This chart fills in once there are wait-time reports to plot."),
    ).toBeTruthy();
    // TIR-2150: an empty chart is not a loading skeleton that never resolves.
    expect(document.querySelector("div.animate-pulse")).toBeNull();
  });

  it("renders stat type with latest value", () => {
    const data = [{ label: "Wait", value: 15 }, { label: "Wait", value: 20 }];
    render(<DataVisualization type="stat" data={data} showLabels />);
    expect(screen.getByText("20")).toBeTruthy();
    expect(screen.getByText("Wait")).toBeTruthy();
  });

  it("renders stat type without labels when showLabels is false", () => {
    const data = [{ label: "Wait", value: 15 }];
    render(<DataVisualization type="stat" data={data} showLabels={false} />);
    expect(screen.getByText("15")).toBeTruthy();
    expect(screen.queryByText("Wait")).toBeNull();
  });

  it("renders line type with placeholder", () => {
    render(<DataVisualization type="line" data={[{ x: 1, y: 2 }]} />);
    const el = document.querySelector("p");
    expect(el?.textContent).toContain("line chart visualization");
  });

  it("shows the values instead of a placeholder that pulses forever", () => {
    render(<DataVisualization type="bar" data={[{ label: "JFK T1-A", value: 15 }]} />);
    // TIR-2150: with data in hand the surface must never look like a chart
    // that is still loading and never will be.
    expect(document.querySelector("div.animate-pulse")).toBeNull();
    expect(screen.getByText("JFK T1-A")).toBeTruthy();
    expect(screen.getByText("15")).toBeTruthy();
  });

  it("renders pie type with placeholder", () => {
    render(<DataVisualization type="pie" data={[{ x: 1, y: 2 }]} />);
    const el = document.querySelector("p");
    expect(el?.textContent).toContain("pie chart visualization");
  });

  it("applies custom width and height", () => {
    render(<DataVisualization data={[{ v: 1 }]} width={400} height={300} />);
    const divWithStyle = document.querySelector("div[style]");
    expect(divWithStyle?.getAttribute("style")).toContain("400px");
    expect(divWithStyle?.getAttribute("style")).toContain("300px");
  });
});
