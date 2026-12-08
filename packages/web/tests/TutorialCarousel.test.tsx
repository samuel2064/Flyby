import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import TutorialCarousel from "../src/onboarding/TutorialCarousel";

describe("TutorialCarousel", () => {
  it("renders slide 1 with headline and body", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByText("Report a wait in 10 seconds.")).toBeTruthy();
    expect(screen.getByText("Tap Report, pick your wait time, submit. No typing, no signup.")).toBeTruthy();
  });

  it("renders pagination dots", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    const dots = document.querySelectorAll('[aria-label^="Slide"]');
    expect(dots.length).toBe(3);
  });

  it("advances to slide 2 when Next clicked", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Next, tutorial slide 2/ }));
    expect(screen.getByText("Choose Standard or PreCheck.")).toBeTruthy();
  });

  it("renders I Got It on final slide and calls onComplete", () => {
    const onComplete = vi.fn();
    render(<TutorialCarousel onComplete={onComplete} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Next, tutorial slide 2/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next, tutorial slide 3/ }));
    expect(screen.getByRole("button", { name: /I Got It/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /I Got It/ }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("calls onSkip when Skip clicked", () => {
    const onSkip = vi.fn();
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={onSkip} />);
    fireEvent.click(screen.getByRole("button", { name: /Skip tutorial/ }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  // TIR-1933: the slide indicators were 8x8 <button>s, so the hit area was
  // the dot itself - a third of the 44px minimum in both axes.
  it("gives every slide indicator a 44px touch target in both dimensions", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    const indicators = Array.from(
      document.querySelectorAll('[data-testid="tutorial-slide-indicator"]'),
    ) as HTMLElement[];
    expect(indicators.length).toBe(3);
    for (const indicator of indicators) {
      const cls = indicator.getAttribute("class") ?? "";
      expect(cls.includes("min-h-[44px]") || cls.includes("min-h-11")).toBe(true);
      expect(cls.includes("min-w-[44px]") || cls.includes("min-w-11")).toBe(true);
    }
  });

  it("keeps the visible slide dot small while the hit area grows", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    const indicator = document.querySelector(
      '[data-testid="tutorial-slide-indicator"]',
    ) as HTMLElement;
    const dot = indicator.querySelector("span") as HTMLElement;
    expect(dot).not.toBeNull();
    const dotClass = dot.getAttribute("class") ?? "";
    expect(dotClass.includes("w-2")).toBe(true);
    expect(dotClass.includes("h-2")).toBe(true);
  });

  it("keeps a visible focus indicator on the slide indicators", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    const indicator = document.querySelector(
      '[data-testid="tutorial-slide-indicator"]',
    ) as HTMLElement;
    expect(indicator.getAttribute("class") ?? "").toContain("focus-visible:ring-2");
  });

  it("still switches slides when an indicator is clicked", () => {
    render(<TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Slide 2 of 3" }));
    expect(screen.getByText("Choose Standard or PreCheck.")).toBeTruthy();
    const indicators = Array.from(
      document.querySelectorAll('[data-testid="tutorial-slide-indicator"]'),
    ) as HTMLElement[];
    expect(indicators[1].getAttribute("aria-current")).toBe("true");
    expect(indicators[0].getAttribute("aria-current")).toBeNull();
  });
});
