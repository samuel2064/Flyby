import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { TestMemoryRouter } from "./testRouter";
import { AuthProvider } from "../src/contexts/AuthContext";
import App from "../src/App";
import About from "../src/pages/About";
import Privacy from "../src/pages/Privacy";
import Terms from "../src/pages/Terms";
import Contact from "../src/pages/Contact";
import { INFO_CONTENT, INFO_VIEWS, type InfoView } from "../src/lib/infoContent";
import { PAGE_META } from "../src/lib/pageMeta";
import { missionAirports } from "../src/data/airports";
import { findBannedClaims } from "./bannedClaims";

const PAGES: { view: InfoView; Component: () => JSX.Element }[] = [
  { view: "about", Component: About },
  { view: "privacy", Component: Privacy },
  { view: "terms", Component: Terms },
  { view: "contact", Component: Contact },
];

const ONBOARDING_KEY = "flyby.onboarding.complete";

function renderPage(Component: () => JSX.Element) {
  return render(
    <TestMemoryRouter>
      <Component />
    </TestMemoryRouter>
  );
}

function pageText(view: InfoView): string {
  const page = INFO_CONTENT[view];
  const parts: string[] = [page.title, page.intro];
  for (const section of page.sections) {
    parts.push(section.title);
    for (const block of section.blocks) {
      if (block.kind === "paragraph" || block.kind === "note") parts.push(block.text);
      else if (block.kind === "bullets") parts.push(...block.items);
      else if (block.kind === "link") parts.push(block.label);
    }
  }
  return parts.join("\n");
}

describe("info pages (TIR-2004)", () => {
  it("renders every page with its heading and sections", () => {
    for (const { view, Component } of PAGES) {
      const { unmount } = renderPage(Component);
      const page = INFO_CONTENT[view];
      expect(screen.getByRole("heading", { level: 1, name: page.title })).toBeDefined();
      for (const section of page.sections) {
        expect(screen.getByRole("heading", { level: 2, name: section.title })).toBeDefined();
      }
      unmount();
    }
  });

  it("sets the browser title per page", () => {
    for (const { view, Component } of PAGES) {
      const { unmount } = renderPage(Component);
      expect(document.title).toBe(PAGE_META[view].title);
      unmount();
    }
  });

  it("keeps the meta description in step with the page", () => {
    const tag = document.createElement("meta");
    tag.setAttribute("name", "description");
    document.head.appendChild(tag);

    const { unmount } = renderPage(Privacy);

    expect(tag.getAttribute("content")).toBe(PAGE_META.privacy.description);
    tag.remove();
    unmount();
  });

  it("never claims something the QA gates ban", () => {
    for (const { view, Component } of PAGES) {
      const { container, unmount } = renderPage(Component);
      expect(findBannedClaims(container.textContent ?? "")).toEqual([]);
      unmount();
    }
  });

  it("does not promise issue labels the repository does not have", () => {
    for (const { view, Component } of PAGES) {
      const { container, unmount } = renderPage(Component);
      const text = container.textContent ?? "";
      expect(text).not.toMatch(/label it/i);
      expect(text).not.toMatch(/the label "/i);
      unmount();
    }
  });

  it("does not invent an email address", () => {
    for (const { view } of PAGES) {
      expect(pageText(view)).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    }
  });

  it("describes what this build actually does", () => {
    const privacy = pageText("privacy");
    expect(privacy).toMatch(/account/i);
    expect(privacy).toMatch(/location/i);
    expect(privacy).toMatch(/notification/i);
    // The candidate build has accounts and a location prompt - it must not
    // claim the production build's "no accounts, no location" story.
    expect(privacy).not.toMatch(/no accounts/i);
    expect(privacy).not.toMatch(/never asks for your location/i);
  });

  it("lists the airports the reporter campaign targets", () => {
    const { container } = renderPage(About);
    const text = container.textContent ?? "";
    for (const airport of missionAirports()) {
      expect(text).toContain(airport.code);
    }
  });

  it("covers the four information pages", () => {
    expect(INFO_VIEWS.map(([view]) => view)).toEqual(["about", "privacy", "terms", "contact"]);
  });
});

describe("info routes and footer (TIR-2004)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    localStorage.setItem(ONBOARDING_KEY, "true");
    vi.spyOn(globalThis, "fetch" as any).mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal("EventSource", function () {
      return { onmessage: null, onopen: null, onerror: null, close: vi.fn() };
    });
  });

  function renderApp(initialEntries?: string[]) {
    return render(
      <TestMemoryRouter initialEntries={initialEntries}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </TestMemoryRouter>
    );
  }

  it("links to every info page from the footer", () => {
    renderApp();
    const footer = screen.getByTestId("app-footer");
    for (const [view, label] of INFO_VIEWS) {
      const link = footer.querySelector(`a[href="/${view}"]`);
      expect(link).not.toBeNull();
      expect(link?.textContent).toBe(label);
    }
  });

  it("renders the info page for its route", () => {
    renderApp(["/privacy"]);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy" })).toBeDefined();
  });
});
