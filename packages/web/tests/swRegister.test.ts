import { describe, expect, it, vi, afterEach } from "vitest";
import {
  createControllerChangeHandler,
  getServiceWorkerRegistrationStatus,
  registerServiceWorker,
  retryServiceWorkerRegistration,
} from "../src/lib/swRegister";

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

    handle();
    handle();

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("service worker registration recovery", () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");

  afterEach(() => {
    vi.useRealTimers();
    if (originalServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", originalServiceWorker);
    } else {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker;
    }
  });

  it("reports a timeout and retries registration without a reload", async () => {
    vi.useFakeTimers();
    const registration = {
      addEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const register = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(registration);
    const serviceWorker = {
      controller: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      register,
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: serviceWorker,
    });

    const handle = registerServiceWorker({ timeoutMs: 50 });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(51);

    expect(getServiceWorkerRegistrationStatus()).toBe("timeout");

    retryServiceWorkerRegistration();
    await vi.advanceTimersByTimeAsync(0);

    expect(register).toHaveBeenCalledTimes(2);
    expect(getServiceWorkerRegistrationStatus()).toBe("registered");
    handle.dispose();
  });

  it("reports a registration failure", async () => {
    const register = vi.fn().mockRejectedValue(new Error("registration failed"));
    const serviceWorker = {
      controller: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      register,
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: serviceWorker,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const handle = registerServiceWorker({ timeoutMs: 100 });

    await vi.waitFor(() => {
      expect(getServiceWorkerRegistrationStatus()).toBe("failed");
    });
    handle.dispose();
    warn.mockRestore();
  });
});
