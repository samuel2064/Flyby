import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TestMemoryRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import App from "../src/App";

// TIR-2013 (P2 Finding 14): mobile navigation. Below the sm breakpoint the
// header must collapse into a hamburger menu with 44px targets; the inline nav
// stays desktop-only.
function renderApp(initialEntries: string[] = ["/"]) {
  return render(
    <TestMemoryRouter initialEntries={initialEntries}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </TestMemoryRouter>
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  localStorage.setItem("flyby.onboarding.complete", "true");
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(
    () => new Promise(() => {})
  );
  vi.stubGlobal("EventSource", function () {
    return { onmessage: null, onopen: null, onerror: null, close: vi.fn() };
  });
});

describe("App mobile navigation (TIR-2013)", () => {
  it("renders a 44px hamburger toggle with correct aria state, menu closed by default", () => {
    renderApp();
    const toggle = screen.getByRole("button", { name: "Open menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe("mobile-nav");
    expect(toggle.className).toContain("min-h-11");
    expect(toggle.className).toContain("min-w-11");
    expect(toggle.className).toContain("sm:hidden");
    expect(document.getElementById("mobile-nav")).toBeNull();
  });

  it("opens the mobile menu on toggle and lists all primary links as 44px rows", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const toggle = screen.getByRole("button", { name: "Close menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const menu = document.getElementById("mobile-nav");
    expect(menu).not.toBeNull();
    for (const label of ["Home", "Search", "Become a reporter", "Log in", "Sign up"]) {
      const link = screen.getAllByText(label).find((el) => el.closest("#mobile-nav"));
      expect(link, `mobile link ${label}`).toBeDefined();
      expect(link!.className).toContain("min-h-11");
    }
  });

  it("closes the menu on Escape", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(document.getElementById("mobile-nav")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.getElementById("mobile-nav")).toBeNull();
  });

  it("closes the menu after navigating via a menu link", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const searchLink = screen
      .getAllByText("Search")
      .find((el) => el.closest("#mobile-nav"))!;
    fireEvent.click(searchLink);
    expect(document.getElementById("mobile-nav")).toBeNull();
  });

  it("keeps the inline primary nav desktop-only and gives footer links 44px height", () => {
    const { container } = renderApp();
    const primary = screen.getByRole("navigation", { name: "Primary" });
    expect(primary.className).toContain("hidden");
    expect(primary.className).toContain("sm:flex");
    const footer = container.querySelector('[data-testid="app-footer"] nav')!;
    for (const link of Array.from(footer.querySelectorAll("a"))) {
      expect(link.className).toContain("min-h-11");
    }
  });
});
