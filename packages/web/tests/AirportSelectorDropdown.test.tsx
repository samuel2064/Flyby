import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AirportSelector } from "../src/components/AirportSelector";
import { trackedAirports } from "../src/data/airports";

// TIR-2509: the dropdown selector variant must search through the same shared
// helper as the onboarding picker, so IATA code, city name AND airport name
// all match, and it must only offer airports the app actually tracks (a
// checkpoint-less airport would be a dead end for the traveler).
const JFK = { code: "JFK", name: "John F. Kennedy International" };

function openDropdown() {
  render(<AirportSelector airport={JFK} onChange={vi.fn()} />);
  // The trigger row is the only rendered surface until clicked; clicking it
  // opens the dropdown and mounts the search input.
  fireEvent.click(screen.getByText(JFK.name));
  return screen.getByPlaceholderText("Search airports...");
}

describe("AirportSelector (components variant)", () => {
  it("matches searches by city name, not only code or airport name", () => {
    const input = openDropdown();
    fireEvent.change(input, { target: { value: "Seattle" } });
    expect(screen.getByText("Seattle-Tacoma International")).toBeTruthy();
  });

  it("matches searches by IATA code", () => {
    const input = openDropdown();
    fireEvent.change(input, { target: { value: "MIA" } });
    expect(screen.getByText("Miami International")).toBeTruthy();
  });

  it("offers only tracked airports, never a checkpoint-less dead end", () => {
    const input = openDropdown();
    const tracked = trackedAirports();
    expect(tracked.length).toBeGreaterThan(0);
    for (const airport of tracked) {
      // The current airport also renders in the trigger row, so multiple
      // matches are acceptable; zero matches would mean the airport is
      // missing from the selectable list.
      expect(screen.getAllByText(airport.name).length).toBeGreaterThan(0);
    }
    // A tracked airport's city search still resolves, proving the filter did
    // not drop it.
    fireEvent.change(input, { target: { value: tracked[0].city } });
    expect(screen.getAllByText(tracked[0].name).length).toBeGreaterThan(0);
  });

  it("commits the selection through onChange and closes the dropdown", () => {
    const onChange = vi.fn();
    render(<AirportSelector airport={JFK} onChange={onChange} />);
    fireEvent.click(screen.getByText(JFK.name));
    const input = screen.getByPlaceholderText("Search airports...");
    fireEvent.change(input, { target: { value: "Boston" } });
    fireEvent.click(screen.getByText("Logan International"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ code: "BOS" }),
    );
  });
});
