import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TestBrowserRouter } from "./testRouter";
import { AirportSearch, AirportResult } from "../src/components/AirportSearch";
import "@testing-library/jest-dom";

// TIR-2014 (P2 Finding 15): autocomplete quality on the airport search.
// - suggestions must track the live query even after Enter (no stale submit)
// - Enter with nothing highlighted keeps the list open
// - aria-expanded reflects the open state while loading
// - a 44px clear button empties the query and closes the list
// - option rows keep a 44px touch target

const mockAirports: AirportResult[] = [
  {
    id: "1",
    code: "JFK",
    name: "John F. Kennedy International Airport",
    city: "New York",
    state: "NY",
    country: "USA",
  },
  {
    id: "2",
    code: "LAX",
    name: "Los Angeles International Airport",
    city: "Los Angeles",
    state: "CA",
    country: "USA",
  },
];

function mockFetch() {
  const calls: string[] = [];
  vi.spyOn(globalThis, "fetch" as any).mockImplementation((input: any) => {
    calls.push(String(input));
    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ data: mockAirports }),
    });
  });
  return calls;
}

describe("AirportSearch autocomplete (TIR-2014)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("re-queries with the latest typed text after Enter (no stale submitted query)", async () => {
    const calls = mockFetch();
    render(
      <TestBrowserRouter>
        <AirportSearch />
      </TestBrowserRouter>
    );

    const input = screen.getByPlaceholderText(/Search airport/);
    fireEvent.change(input, { target: { value: "jfk" } });
    await waitFor(() => {
      expect(calls.some((c) => c.includes("q=jfk"))).toBe(true);
    });

    // Pressing Enter with nothing highlighted must not freeze the query.
    fireEvent.keyDown(input, { key: "Enter" });

    fireEvent.change(input, { target: { value: "lax" } });
    await waitFor(() => {
      expect(calls.some((c) => c.includes("q=lax"))).toBe(true);
    });
  });

  it("keeps the suggestion list open when Enter is pressed with no highlight", async () => {
    mockFetch();
    const { container } = render(
      <TestBrowserRouter>
        <AirportSearch />
      </TestBrowserRouter>
    );

    const input = screen.getByPlaceholderText(/Search airport/);
    fireEvent.change(input, { target: { value: "airport" } });
    await waitFor(() => {
      expect(screen.getByText(/John F. Kennedy/)).toBeInTheDocument();
    });

    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText(/John F. Kennedy/)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-expanded", "true");
  });

  it("reports aria-expanded=true while results are loading", async () => {
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(
      () => new Promise(() => {})
    );
    render(
      <TestBrowserRouter>
        <AirportSearch />
      </TestBrowserRouter>
    );

    const input = screen.getByPlaceholderText(/Search airport/);
    fireEvent.change(input, { target: { value: "jfk" } });

    await waitFor(() => {
      expect(input).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText("Searching...")).toBeInTheDocument();
    });
  });

  it("clear button is a 44px target that empties the query and closes the list", async () => {
    mockFetch();
    render(
      <TestBrowserRouter>
        <AirportSearch />
      </TestBrowserRouter>
    );

    const input = screen.getByPlaceholderText(/Search airport/);
    fireEvent.change(input, { target: { value: "jfk" } });
    await waitFor(() => {
      expect(screen.getByText(/John F. Kennedy/)).toBeInTheDocument();
    });

    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear.className).toContain("min-h-[44px]");
    expect(clear.className).toContain("min-w-[44px]");

    input.focus();
    fireEvent.click(clear);
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/John F. Kennedy/)).not.toBeInTheDocument();
    expect(input).toHaveAttribute("aria-expanded", "false");
    // the clear button never steals focus from the combobox input
    expect(document.activeElement).toBe(input);
  });

  it("option rows keep a 44px touch target", async () => {
    mockFetch();
    render(
      <TestBrowserRouter>
        <AirportSearch />
      </TestBrowserRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/Search airport/), {
      target: { value: "airport" },
    });
    await waitFor(() => {
      expect(screen.getByText(/John F. Kennedy/)).toBeInTheDocument();
    });

    for (const option of screen.getAllByRole("option")) {
      expect(option.className).toContain("min-h-[44px]");
    }
  });
});
