import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { TestMemoryRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import App from "../src/App";

// P2 Finding 23 (TIR-2021): the nav must mark the current page. NavLink
// sets aria-current="page" automatically; the active style is an underline
// + semibold on top of the unchanged white-on-brand text (contrast kept).

const ONBOARDING_KEY = "flyby.onboarding.complete";

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  localStorage.setItem(ONBOARDING_KEY, "true");
  vi.spyOn(globalThis, "fetch" as any).mockImplementation(
    () => new Promise(() => {})
  );
  vi.stubGlobal("EventSource", function () {
    return { onmessage: null, onopen: null, onerror: null, close: vi.fn() };
  });
});

function renderAt(route: string) {
  return render(
    <TestMemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </TestMemoryRouter>
  );
}

function current(link: HTMLElement): string | null {
  return link.getAttribute("aria-current");
}

describe("active navigation (TIR-2021, P2 Finding 23)", () => {
  it("marks Home active on / and only Home", () => {
    renderAt("/");
    expect(current(screen.getByRole("link", { name: "Home" }))).toBe("page");
    expect(current(screen.getByRole("link", { name: "Search" }))).toBeNull();
    expect(current(screen.getByRole("link", { name: "Become a reporter" }))).toBeNull();
  });

  it("marks Search active on /search, not Home", () => {
    renderAt("/search");
    expect(current(screen.getByRole("link", { name: "Search" }))).toBe("page");
    expect(current(screen.getByRole("link", { name: "Home" }))).toBeNull();
  });

  it("marks Become a reporter active on /join", () => {
    renderAt("/join");
    expect(current(screen.getByRole("link", { name: "Become a reporter" }))).toBe("page");
    expect(current(screen.getByRole("link", { name: "Home" }))).toBeNull();
  });

  it("marks the matching footer info link active on /about", () => {
    renderAt("/about");
    expect(current(screen.getByRole("link", { name: "About" }))).toBe("page");
    expect(current(screen.getByRole("link", { name: "Privacy" }))).toBeNull();
    expect(current(screen.getByRole("link", { name: "Terms" }))).toBeNull();
    expect(current(screen.getByRole("link", { name: "Contact" }))).toBeNull();
  });

  it("keeps 44px touch targets on nav links", () => {
    renderAt("/search");
    for (const name of ["Home", "Search", "Become a reporter", "Log in", "Sign up"]) {
      expect(screen.getByRole("link", { name }).className).toContain("min-h-11");
    }
  });
});
