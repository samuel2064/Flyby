import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TestMemoryRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import App from "../src/App";

// The first-run onboarding is the app's first impression. It used to report
// completion on mount, so App swapped straight to the dashboard and no
// first-run screen was ever shown - the flow's promises (allow location,
// pick your airport) were never made to anyone.

const ONBOARDING_KEY = "flyby.onboarding.complete";
const SELECTED_AIRPORT_KEY = "flyby.selected-airport";

function renderApp(initialEntry = "/") {
  return render(
    <TestMemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </TestMemoryRouter>
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(
    () => new Promise(() => {})
  );
  vi.stubGlobal("EventSource", function () {
    return { onmessage: null, onopen: null, onerror: null, close: vi.fn() };
  });
});

describe("first-run onboarding gate", () => {
  it("shows the onboarding to a first-time visitor instead of the dashboard", async () => {
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Know before you go.")).toBeTruthy();
    });
    expect(screen.queryByTestId("app-footer")).toBeNull();
    expect(localStorage.getItem(ONBOARDING_KEY)).toBeNull();
  });

  it("keeps the traveler in the onboarding until they skip or finish", async () => {
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Know before you go.")).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    expect(screen.getByText("Find your nearest airport.")).toBeTruthy();
    expect(screen.queryByTestId("app-footer")).toBeNull();
  });

  it("remembers a skipped onboarding so the next visit starts at the app", async () => {
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Know before you go.")).toBeTruthy();
    });
    fireEvent.click(screen.getAllByRole("button", { name: /Skip/ })[0]);

    await waitFor(() => {
      expect(localStorage.getItem(ONBOARDING_KEY)).toBe("true");
    });
    await waitFor(() => {
      expect(screen.getByTestId("app-footer")).toBeTruthy();
    });
  });

  it("goes straight to the app for a traveler who already onboarded", async () => {
    localStorage.setItem(ONBOARDING_KEY, "true");
    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId("app-footer")).toBeTruthy();
    });
    expect(screen.queryByText("Know before you go.")).toBeNull();
  });

  it("keeps the airport the traveler picked in onboarding", async () => {
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Know before you go.")).toBeTruthy();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));

    await waitFor(
      () => {
        expect(screen.getByText("Pick your airport")).toBeTruthy();
      },
      { timeout: 3000 }
    );

    const input = screen.getByRole("combobox", {
      name: "Search airports by code or city",
    });
    fireEvent.change(input, { target: { value: "SEA" } });
    fireEvent.click(
      screen.getByRole("option", {
        name: /SEA Seattle-Tacoma International, Seattle/,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Select SEA" }));

    await waitFor(() => {
      expect(localStorage.getItem(SELECTED_AIRPORT_KEY)).toBe("SEA");
    });
  });
});
