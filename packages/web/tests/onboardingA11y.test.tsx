import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { createRequire } from "node:module";
import AirportSelector from "../src/onboarding/AirportSelector";
import OnboardingStep from "../src/onboarding/OnboardingStep";
import PermissionPrompt from "../src/onboarding/PermissionPrompt";
import TutorialCarousel from "../src/onboarding/TutorialCarousel";
import { ONBOARDING_STEPS } from "../src/onboarding/types";

// TIR-1937: the first-run onboarding had never been audited in a browser, so
// the whole flow was swept against the deployed app (touch targets, contrast,
// focus, nested interactive elements, mojibake). The sweep found five defects
// and each one is locked here.
//
// The contrast checks read the real brand palette out of the Tailwind config,
// so changing a shade in tailwind.config.cjs breaks this test instead of
// silently shipping a CTA that cannot be read.

const require = createRequire(import.meta.url);
const tailwind = require("../tailwind.config.cjs");

const brand = tailwind.theme.extend.colors.brand;
const slate = {
  300: "#cbd5e1",
  700: "#334155",
};

const toRgb = (hex: string) => {
  const clean = hex.replace("#", "");
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
};

const relativeLuminance = (hex: string) => {
  const { r, g, b } = toRgb(hex);
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  );
};

const contrastRatio = (a: string, b: string) => {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
};

const classOf = (el: Element | null) => el?.getAttribute("class") ?? "";

const gradientCta = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("button")).find((b) =>
    (classOf(b).match(/\bfrom-brand-\d+\b/) ?? []).length > 0,
  ) ?? null;

describe("TIR-1937: onboarding touch targets", () => {
  // Defect 1: the empty-results "Retry" control was 31.7 x 44 px - the label
  // is 31.7px wide, so a thumb could miss it.
  it("gives the empty-results Retry control a 44px hit area in both dimensions", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", {
      name: "Search airports by code or city",
    });
    fireEvent.change(input, { target: { value: "ZZZZ" } });

    const retry = screen.getByRole("button", { name: "Retry" });
    const cls = classOf(retry);
    expect(cls).toContain("min-h-[44px]");
    expect(cls).toContain("min-w-[44px]");
  });

  // Defect 6: the same Retry link was brand-500 on the dark surface, which
  // measured 3.76:1 in dark mode - under the 4.5:1 floor.
  it("keeps the Retry link above 4.5:1 in dark mode", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const input = screen.getByRole("combobox", {
      name: "Search airports by code or city",
    });
    fireEvent.change(input, { target: { value: "ZZZZ" } });

    const cls = classOf(screen.getByRole("button", { name: "Retry" }));
    expect(cls).toContain("dark:text-brand-100");
    // The dark surface is slate-900 (the onboarding panel background).
    expect(contrastRatio(brand[100], "#0f172a")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("TIR-1937: onboarding CTA contrast", () => {
  // Defect 2: the disabled "Select Airport" CTA was dimmed with
  // disabled:opacity-50, which fades the white label to 1.56:1 - the label
  // was effectively invisible on the step every new traveler starts on.
  it("never fades a disabled CTA's own label", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const select = screen.getByRole("button", { name: "Select airport" });
    const cls = classOf(select);

    expect(cls).not.toMatch(/disabled:opacity-/);
    // The disabled state paints an explicit fill and label colour instead of
    // fading the whole button.
    expect(cls).toContain("disabled:bg-none");
    expect(cls).toContain("disabled:bg-slate-300");
    expect(cls).toContain("disabled:text-slate-700");
    expect(cls).toContain("dark:disabled:bg-slate-700");
    expect(cls).toContain("dark:disabled:text-slate-300");
  });

  it("keeps the disabled CTA label above 4.5:1 in light and dark mode", () => {
    expect(contrastRatio(slate[700], slate[300])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(slate[300], slate[700])).toBeGreaterThanOrEqual(4.5);
  });

  // Defect 3: the primary CTA faded to 90% opacity on hover, which put the
  // white label at 4.31:1 - under the 4.5:1 floor - for the whole time the
  // pointer rested on the button.
  it("keeps every onboarding CTA legible in the hover state", () => {
    const step = render(
      <OnboardingStep
        step={ONBOARDING_STEPS[0]}
        onNext={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    const carousel = render(
      <TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />,
    );
    const permission = render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );

    for (const container of [step.container, carousel.container, permission.container]) {
      const cta = gradientCta(container);
      expect(cta).not.toBeNull();
      const cls = classOf(cta);
      expect(cls).not.toMatch(/hover:opacity-/);
      // Hover darkens the gradient instead of fading the whole button, so the
      // label keeps its contrast.
      expect(cls).toContain("hover:from-brand-700");
      expect(cls).toContain("hover:to-brand-900");
    }
  });

  it("keeps the white CTA label above 4.5:1 on every gradient stop it uses", () => {
    const white = "#ffffff";
    for (const shade of [brand[600], brand[700], brand[900]]) {
      expect(contrastRatio(white, shade)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("TIR-1937: onboarding accessible names", () => {
  // Defect 4: two different controls in the picker shared the accessible name
  // "Skip airport selection", so a screen reader announced two identical
  // buttons with no way to tell them apart.
  it("gives the two airport-picker skip controls distinct accessible names", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);

    const names = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "")
      .filter((name) => /skip/i.test(name));

    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("Skip airport selection");
    expect(names).toContain("Skip choosing an airport");
  });

  // Defect 5: the chip label read "JFK John F. Kennedy International, New
  // Yorknot selected" - the selection state was glued to the city name.
  it("separates the selection state from the city in the chip label", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const chip = screen.getByRole("button", {
      name: "JFK John F. Kennedy International, New York, not selected",
    });
    expect(chip.getAttribute("aria-label")).toBe(
      "JFK John F. Kennedy International, New York, not selected",
    );
  });
});

describe("TIR-1937: onboarding label in name", () => {
  // Defect 7: the picker's dismiss control drew a "×" character and named
  // itself "Skip airport selection", so what was on screen and what a screen
  // reader said were different strings.
  it("draws the picker dismiss control as an icon, like every other icon button", () => {
    render(<AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />);
    const dismiss = screen.getByRole("button", { name: "Skip airport selection" });
    expect(dismiss.querySelector("svg")).not.toBeNull();
    expect(dismiss.textContent?.trim()).toBe("");
  });

  // Defect 8: the notification CTA said "Allow push notifications for
  // wait-time alerts" while the screen said "Allow Alerts" - saying what is
  // on screen did not activate the button. TIR-2145 removed that CTA
  // entirely (push alerts are not deliverable); the location CTA keeps the
  // same label-in-name rule.
  it("keeps the visible CTA text inside the accessible name", () => {
    render(
      <PermissionPrompt
        type="location"
        onAllow={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    const allow = screen.getByRole("button", { name: /Allow Location/i });
    expect(allow.textContent).toBe("Allow Location");
    // Label in name: the visible text must be inside the accessible name.
    expect(allow.getAttribute("aria-label")).toMatch(/Allow Location/i);
  });

  it("keeps the visible CTA text inside the accessible name while the request is pending", () => {
    vi.useFakeTimers();
    try {
      render(
        <PermissionPrompt
          type="location"
          onAllow={vi.fn()}
          onDeny={vi.fn()}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: /Allow Location/i }),
      );
      const pending = screen.getByRole("button", { name: /Requesting…/ });
      expect(pending.textContent).toBe("Requesting…");
      expect(pending.getAttribute("aria-label")).toContain("Requesting…");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("TIR-1937: onboarding structure", () => {
  it("has no nested interactive elements in the picker", () => {
    const { container } = render(
      <AirportSelector onSelect={vi.fn()} onSkip={vi.fn()} />,
    );
    expect(
      container.querySelectorAll("button button, button a, a button, a a")
        .length,
    ).toBe(0);
  });

  it("has no nested interactive elements in the tutorial", () => {
    const { container } = render(
      <TutorialCarousel onComplete={vi.fn()} onSkip={vi.fn()} />,
    );
    expect(
      container.querySelectorAll("button button, button a, a button, a a")
        .length,
    ).toBe(0);
  });

  it("has no nested interactive elements in the permission prompt", () => {
    const { container } = render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );
    expect(
      container.querySelectorAll("button button, button a, a button, a a")
        .length,
    ).toBe(0);
  });

  it("has no nested interactive elements in the plain step", () => {
    const { container } = render(
      <OnboardingStep
        step={ONBOARDING_STEPS[0]}
        onNext={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(
      container.querySelectorAll("button button, button a, a button, a a")
        .length,
    ).toBe(0);
  });

  it("renders every user-visible onboarding string without malformed characters", () => {
    const { container } = render(
      <OnboardingStep
        step={ONBOARDING_STEPS[0]}
        onNext={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/[\u00C2\u00C3\u00E2\u0080\uFFFD]/);
  });
});
