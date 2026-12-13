import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import AirportSelector from "../src/onboarding/AirportSelector";
import { trackedAirports } from "../src/data/airports";

describe("AirportSelector", () => {
  it("renders popular airport chips", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("button", { name: /JFK John F. Kennedy International, New York, not selected/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /LAX Los Angeles International, Los Angeles, not selected/ })).toBeTruthy();
  });

  it("selects an airport chip and enables confirm", () => {
    const onSelect = vi.fn();
    render(<AirportSelector onSelect={onSelect} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /JFK John F. Kennedy International, New York, not selected/ }));
    expect(screen.getByRole("button", { name: "Select JFK" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Select JFK" }));
    expect(onSelect).toHaveBeenCalledWith("JFK");
  });

  it("renders search input and filters results", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByLabelText("Search airports by code or city");
    fireEvent.change(input, { target: { value: "LAX" } });
    expect(screen.getByRole("button", { name: /LAX Los Angeles International, Los Angeles, not selected/ })).toBeTruthy();
  });

  // The picker used to offer six hardcoded airports, so a traveler at SEA,
  // SFO, MIA, BOS or IAH had no way to pick their own airport.
  it("lists every airport the app tracks, so no traveler is left out", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const options = screen.getAllByRole("option");
    const codes = options.map((o) =>
      o.getAttribute("id")?.replace("airport-selector-option-", ""),
    );
    // Derived from the shared data, so the expectation follows the airports
    // the product actually serves instead of freezing a list here.
    const tracked = trackedAirports().map((a) => a.code);
    expect(tracked.length).toBeGreaterThan(10);
    for (const code of tracked) {
      expect(codes).toContain(code);
    }
  });

  it("finds a mission airport that used to be missing", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });
    fireEvent.change(input, { target: { value: "SEA" } });
    const option = screen.getByRole("option", { name: /SEA Seattle-Tacoma International, Seattle/ });
    fireEvent.click(option);
    fireEvent.click(screen.getByRole("button", { name: "Select SEA" }));
  });

  it("calls onSkip when Skip clicked", () => {
    const onSkip = vi.fn();
    render(<AirportSelector onSelect={vi.fn()} onSkip={onSkip} />);
    fireEvent.click(screen.getByText("Skip"));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

// TIR-1774 / design Pattern L: the first-run picker is the first screen every
// new user sees, so the option list must be operable by keyboard (the previous
// implementation had no combobox semantics, no key handling and no activedescendant).
describe("AirportSelector option list (design Pattern L)", () => {
  it("exposes the input as a combobox that owns the listbox", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });
    expect(input.getAttribute("aria-controls")).toBe("airport-selector-results");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("listbox", { name: "Airport search results" })).toBeTruthy();
  });

  it("moves the keyboard highlight with arrows/Home/End and tracks aria-activedescendant", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("airport-selector-option-JFK");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("airport-selector-option-LAX");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe("airport-selector-option-JFK");
    // End jumps to the last option in the list, which is the last tracked
    // airport - the picker now covers every airport the app serves.
    const trackedCodes = trackedAirports().map((a) => a.code);
    fireEvent.keyDown(input, { key: "End" });
    expect(input.getAttribute("aria-activedescendant")).toBe(
      `airport-selector-option-${trackedCodes[trackedCodes.length - 1]}`,
    );
    fireEvent.keyDown(input, { key: "Home" });
    expect(input.getAttribute("aria-activedescendant")).toBe("airport-selector-option-JFK");
  });

  it("selects the highlighted option with Enter and keeps the input focused", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });
    input.focus();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" }); // LAX
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Select LAX" })).toBeTruthy();
    expect(document.activeElement).toBe(input);
  });

  it("closes the list on Escape and reopens it when typing", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });
    input.focus();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: "DEN" } });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("listbox", { name: "Airport search results" })).toBeTruthy();
  });

  it("options are not tab stops and their aria-label carries no selected suffix", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const option = screen.getByRole("option", { name: "JFK John F. Kennedy International, New York" });
    expect(option.getAttribute("tabindex")).toBe("-1");
    expect(option.getAttribute("aria-selected")).toBe("false");
  });
});
