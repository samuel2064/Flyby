import { describe, expect, it, vi } from "vitest";
import { createControllerChangeHandler } from "../src/lib/swRegister";

// The worker claims a page for the first time on the page's first visit.
// Reloading there bounced the traveler off the page they had just opened
// (and lost whatever they had typed - a half-filled report sheet, a search
// query). The reload is only correct when an UPDATE takes over a page that
// was already controlled.

describe("service worker controller-change handling", () => {
  it("does not reload when the worker claims the page for the first time", () => {
    const reload = vi.fn();
    const handle = createControllerChangeHandler(reload, false);

    handle();

    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads when an update takes over an already controlled page", () => {
    const reload = vi.fn();
    const handle = createControllerChangeHandler(reload, true);

    handle();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads only once, even if the change is reported repeatedly", () => {
    const reload = vi.fn();
    const handle = createControllerChangeHandler(reload, true);

    handle();
    handle();
    handle();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("treats a second change after the first claim as an update", () => {
    const reload = vi.fn();
    const handle = createControllerChangeHandler(reload, false);

    handle(); // first claim - no reload
    handle(); // an update took over - reload

    expect(reload).toHaveBeenCalledTimes(1);
  });
});
