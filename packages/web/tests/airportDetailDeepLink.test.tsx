import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TestMemoryRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import App from "../src/App";

// TIR-1779: the recruitment page sends travelers to
// `/airports/ATL?report=1` — the airport detail must open the 10-second
// report sheet on arrival without a manual tap, and must NOT open it when the
// param is absent.

const ONBOARDING_KEY = "flyby.onboarding.complete";

function renderApp(initialEntry: string) {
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
  localStorage.setItem(ONBOARDING_KEY, "true");
  // The airport detail fetch may settle before assertions run; keep it pending
  // so the shell renders deterministically and the report sheet is the only
  // interactive surface under test.
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(
    () => new Promise(() => {})
  );
  vi.stubGlobal("EventSource", function () {
    return { onmessage: null, onopen: null, onerror: null, close: vi.fn() };
  });
});

describe("airport detail report deep-link (TIR-1779)", () => {
  it("opens the report sheet on /airports/:code?report=1", async () => {
    renderApp("/airports/ATL?report=1");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeDefined();
    expect(within(dialog).getByText("Report wait time")).toBeDefined();
    // The sheet is scoped to the deep-linked airport and its checkpoints
    // (defaults to the first configured checkpoint for that airport - the
    // web catalog is generated from the seed catalog, so that is "Main").
    expect(within(dialog).getByText("ATL · Main")).toBeDefined();
    const picker = within(dialog).getByTestId("checkpoint-picker") as HTMLSelectElement;
    const options = Array.from(picker.querySelectorAll("option")).map((o) => o.value);
    expect(options).toContain("Main");
    expect(options).toContain("Domestic North Checkpoint A");
  });

  it("does not open the report sheet without the report param", async () => {
    renderApp("/airports/ATL");
    // Give any accidental auto-open effect a chance to fire.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The manual report control is still available on the page.
    expect(screen.getByRole("button", { name: "Report a wait time" })).toBeDefined();
  });
});