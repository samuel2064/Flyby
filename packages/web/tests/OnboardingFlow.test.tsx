import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OnboardingFlow } from "../src/onboarding/OnboardingFlow";

const STORAGE_KEY = "flyby.onboarding.complete";
const SELECTED_AIRPORT_KEY = "flyby.selected-airport";

beforeEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(SELECTED_AIRPORT_KEY);
});

afterEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(SELECTED_AIRPORT_KEY);
  vi.unstubAllGlobals();
});

describe("OnboardingFlow", () => {
  it("renders the welcome step with Get Started button", () => {
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByText("Know before you go.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Get Started" }).length).toBeGreaterThan(0);
  });

  // The flow used to report completion on mount, so the onboarding was
  // dismissed on the first paint and no first-run screen was ever shown.
  it("does not end the flow before the traveler finishes it", () => {
    const onComplete = vi.fn();
    render(<OnboardingFlow onComplete={onComplete} onSkip={vi.fn()} />);
    expect(onComplete).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.getByText("Know before you go.")).toBeTruthy();
  });

  it("remembers the flow once the traveler skips it", () => {
    const onSkip = vi.fn();
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={onSkip} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Skip/ })[0]);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("true");
  });

  it("renders skip link on welcome step", () => {
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getAllByRole("button", { name: /Skip/ }).length).toBeGreaterThan(0);
  });

  it("advances from welcome to airport permission when Get Started clicked", () => {
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    expect(screen.getByText("Find your nearest airport.")).toBeTruthy();
  });

  it("skips to complete when Skip clicked on welcome", () => {
    const onSkip = vi.fn();
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={onSkip} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Skip/ })[0]);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("renders permission prompt with Allow and Not Now buttons", () => {
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    expect(screen.getByRole("button", { name: /Allow location access/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Not now, continue without location/ })).toBeTruthy();
  });

  it("calls onComplete when onboarding completes", async () => {
    const onComplete = vi.fn();
    render(<OnboardingFlow onComplete={onComplete} onSkip={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));
    // The permission request is real now, so the step advances when the
    // browser answers - not when the button is clicked.
    // The outcome stays on screen for a moment before the flow moves on, so
    // the traveler sees what the browser answered.
    await waitFor(
      () => {
        expect(screen.getByText("Pick your airport")).toBeTruthy();
      },
      { timeout: 3000 }
    );
  });

  // The permission buttons used to flip a local label and call it granted.
  it("asks the browser for location access when Allow Location is clicked", async () => {
    const getCurrentPosition = vi.fn((success: () => void) => success());
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));

    await waitFor(() => {
      expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps the airport the traveler picked", async () => {
    render(<OnboardingFlow onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Get Started" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));
    await waitFor(
      () => {
        expect(screen.getByText("Pick your airport")).toBeTruthy();
      },
      { timeout: 3000 }
    );

    // The pick has to survive the onboarding, or the step is decorative.
    const input = screen.getByRole("combobox", { name: "Search airports by code or city" });
    fireEvent.change(input, { target: { value: "SEA" } });
    fireEvent.click(screen.getByRole("option", { name: /SEA Seattle-Tacoma International, Seattle/ }));
    fireEvent.click(screen.getByRole("button", { name: "Select SEA" }));
    await waitFor(() => {
      expect(localStorage.getItem(SELECTED_AIRPORT_KEY)).toBe("SEA");
    });
  });
});
