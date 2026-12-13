import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { TestBrowserRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import Signup from "../src/pages/Signup";
import Login from "../src/pages/Login";
import Search from "../src/pages/Search";
import { ReportSheet } from "../src/components/ReportSheet";
import { SubscriptionCheckout } from "../src/components/SubscriptionCheckout";
import ApiUnavailableState from "../src/components/states/ApiUnavailableState";
import EmptyState from "../src/components/states/EmptyState";
import MalformedResponseState from "../src/components/states/MalformedResponseState";
import NetworkErrorState from "../src/components/states/NetworkErrorState";
import NoCheckpointsState from "../src/components/states/NoCheckpointsState";
import NoReportsState from "../src/components/states/NoReportsState";
import OfflineState from "../src/components/states/OfflineState";
import PermissionDeniedState from "../src/components/states/PermissionDeniedState";
import RateLimitedState from "../src/components/states/RateLimitedState";

// TIR-1946: fading a brand-filled button with `opacity` fades the white label
// with it. The audit against the deployed app measured the label of the auth
// submit buttons at 2.64:1 while disabled, the report sheet's submit at
// 2.67:1, and every brand-gradient CTA at 4.28:1 while hovered - all under
// the 4.5:1 floor.
//
// The contrast checks read the real brand palette out of the Tailwind config,
// so changing a shade in tailwind.config.cjs breaks this test instead of
// silently shipping a CTA that cannot be read.

const require = createRequire(import.meta.url);
const tailwind = require("../tailwind.config.cjs");

const brand = tailwind.theme.extend.colors.brand;
const slate = {
  200: "#e2e8f0",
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

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) ? [full] : [];
  });

const WEB_SRC = join(__dirname, "..", "src");

describe("TIR-1946: no control fades its own label", () => {
  // The defect class, not a single instance: `opacity` on a control fades the
  // label as well as the fill. Nothing in packages/web may use it on a
  // control again.
  it("uses no opacity fade on any hover or disabled control", () => {
    const offenders = sourceFiles(WEB_SRC).filter((file) => {
      const source = readFileSync(file, "utf8");
      return /hover:opacity-|disabled:opacity-/.test(source);
    });

    expect(offenders.map((f) => f.replace(WEB_SRC, "src"))).toEqual([]);
  });
});

describe("TIR-1946: brand-gradient CTAs keep their label in the hover state", () => {
  const states: Array<[string, JSX.Element]> = [
    [
      "ApiUnavailableState",
      <ApiUnavailableState onRetry={vi.fn()} />,
    ],
    [
      "EmptyState",
      <EmptyState
        illustration="no-data"
        headline="No wait times yet"
        subhead="Be the first to report."
        primaryAction={{ label: "Report a wait time", onClick: vi.fn() }}
        onPrimary={vi.fn()}
      />,
    ],
    [
      "MalformedResponseState",
      <MalformedResponseState onRetry={vi.fn()} onReportIssue={vi.fn()} />,
    ],
    [
      "NetworkErrorState",
      <NetworkErrorState onRetry={vi.fn()} onReportAnyway={vi.fn()} />,
    ],
    [
      "NoCheckpointsState",
      <NoCheckpointsState onSearchAgain={vi.fn()} onBrowsePopular={vi.fn()} />,
    ],
    ["NoReportsState", <NoReportsState onReport={vi.fn()} />],
    ["OfflineState", <OfflineState onRetry={vi.fn()} queuedCount={0} />],
    [
      "PermissionDeniedState",
      <PermissionDeniedState
        type="location"
        onRetry={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismiss={vi.fn()}
      />,
    ],
    [
      "RateLimitedState",
      <RateLimitedState minutesRemaining={4} onDismiss={vi.fn()} />,
    ],
  ];

  for (const [name, element] of states) {
    it(`${name} darkens its gradient on hover instead of fading the label`, () => {
      const { container } = render(element);
      const cta = Array.from(container.querySelectorAll("button")).find((b) =>
        /\bfrom-brand-\d+\b/.test(classOf(b)),
      );
      expect(cta).not.toBeNull();

      const cls = classOf(cta);
      expect(cls).not.toMatch(/hover:opacity-/);
      expect(cls).toContain("hover:from-brand-700");
      expect(cls).toContain("hover:to-brand-900");
      expect(cls).toContain("transition-colors");
    });
  }

  it("keeps the white label above 4.5:1 on every gradient stop a CTA uses", () => {
    const white = "#ffffff";
    for (const shade of [brand[600], brand[700], brand[900]]) {
      expect(contrastRatio(white, shade)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("TIR-1946: disabled CTAs paint an explicit label colour", () => {
  it("keeps the signup submit label readable while it is disabled", () => {
    render(
      <TestBrowserRouter>
        <AuthProvider>
          <Signup />
        </AuthProvider>
      </TestBrowserRouter>,
    );
    const cls = classOf(screen.getByRole("button", { name: "Sign up" }));

    expect(cls).not.toMatch(/disabled:opacity-/);
    expect(cls).toContain("disabled:bg-slate-300");
    expect(cls).toContain("disabled:text-slate-700");
    expect(cls).toContain("dark:disabled:bg-slate-700");
    expect(cls).toContain("dark:disabled:text-slate-300");
  });

  it("keeps the login submit label readable while it is disabled", () => {
    render(
      <TestBrowserRouter>
        <AuthProvider>
          <Login />
        </AuthProvider>
      </TestBrowserRouter>,
    );
    const cls = classOf(screen.getByRole("button", { name: "Log in" }));

    expect(cls).not.toMatch(/disabled:opacity-/);
    expect(cls).toContain("disabled:bg-slate-300");
    expect(cls).toContain("disabled:text-slate-700");
  });

  it("keeps the report sheet submit label readable while it is disabled", () => {
    render(
      <ReportSheet open airportCode="DEN" onClose={vi.fn()} onReported={vi.fn()} />,
    );
    const submit = screen
      .getAllByRole("button")
      .find((b) => /Submit report|Pick a checkpoint first|Pick a wait time/.test(b.textContent ?? ""));
    expect(submit).not.toBeUndefined();

    const cls = classOf(submit);
    expect(cls).not.toMatch(/disabled:opacity-/);
    expect(cls).toContain("disabled:bg-slate-300");
    expect(cls).toContain("disabled:text-slate-700");
    expect(cls).toContain("dark:disabled:bg-slate-700");
    expect(cls).toContain("dark:disabled:text-slate-300");
  });

  it("keeps the geolocation button label readable while it is disabled", () => {
    render(
      <TestBrowserRouter>
        <Search />
      </TestBrowserRouter>,
    );
    const cls = classOf(screen.getByRole("button", { name: /Find nearby airports/ }));

    expect(cls).not.toMatch(/disabled:opacity-/);
    expect(cls).toContain("disabled:bg-slate-200");
    expect(cls).toContain("disabled:text-slate-700");
  });

  it("keeps the subscription pay button label readable while it is processing", () => {
    render(<SubscriptionCheckout onSubmit={vi.fn()} isLoading />);
    const cls = classOf(screen.getByRole("button", { name: /Processing/ }));

    expect(cls).not.toMatch(/opacity-/);
    expect(cls).toContain("bg-slate-300");
    expect(cls).toContain("text-slate-700");
  });

  it("keeps the disabled label above 4.5:1 in light and dark mode", () => {
    expect(contrastRatio(slate[700], slate[300])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(slate[300], slate[700])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(slate[700], slate[200])).toBeGreaterThanOrEqual(4.5);
  });
});
