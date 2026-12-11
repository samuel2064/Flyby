import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PermissionPrompt from "../src/onboarding/PermissionPrompt";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PermissionPrompt", () => {
  it("renders location permission prompt", () => {
    render(
      <PermissionPrompt
        type="location"
        onAllow={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.getByText("Find your nearest airport.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Allow location access/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Not now, continue without location/ })).toBeTruthy();
  });

  it("renders notification permission prompt", () => {
    render(
      <PermissionPrompt
        type="notification"
        onAllow={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.getByText("Get alerted when waits spike.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /allow push notifications for wait-time alerts/i })).toBeTruthy();
  });

  // The old copy pointed at a Settings screen the app does not have.
  it("points the traveler at the browser's site settings, not a Settings screen", () => {
    render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );
    expect(screen.getByText(/browser’s site settings/)).toBeTruthy();
    expect(screen.queryByText(/in Settings/)).toBeNull();
  });

  // The prompt used to claim a permission it never asked for: clicking
  // Allow flipped a local label and reported "granted".
  it("asks the browser and reports the real answer before moving on", async () => {
    const getCurrentPosition = vi.fn((success: () => void) => success());
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    const onAllow = vi.fn();
    render(
      <PermissionPrompt type="location" onAllow={onAllow} onDeny={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));

    await waitFor(() => {
      expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("Location access granted")).toBeTruthy();
    // The outcome stays on screen before the flow advances.
    expect(onAllow).not.toHaveBeenCalled();
    await waitFor(
      () => {
        expect(onAllow).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 }
    );
  });

  it("says so when the browser refuses the location", async () => {
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (_success: () => void, failure: () => void) => failure(),
      },
    });
    render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));

    await waitFor(() => {
      expect(screen.getByText("Location access denied")).toBeTruthy();
    });
    expect(screen.queryByText("Location access granted")).toBeNull();
  });

  it("never claims a location permission a browser without geolocation cannot give", async () => {
    vi.stubGlobal("navigator", {});
    render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Allow location access/ }));

    await waitFor(() => {
      expect(
        screen.getByText(/This browser will not share your location/),
      ).toBeTruthy();
    });
    expect(screen.queryByText("Location access granted")).toBeNull();
  });

  it("never claims notifications are enabled when the browser cannot ask", async () => {
    vi.stubGlobal("Notification", undefined);
    render(
      <PermissionPrompt type="notification" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /allow push notifications/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/This browser cannot show alerts/)).toBeTruthy();
    });
    expect(screen.queryByText("Notifications enabled")).toBeNull();
  });

  it("calls onDeny when Not Now button clicked", () => {
    const onDeny = vi.fn();
    render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={onDeny} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Not now, continue without location/ }));
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  // "Not Now" never asks the browser, so it must not report a refusal.
  it("does not call a refusal a denial when the traveler declines to be asked", () => {
    const getCurrentPosition = vi.fn();
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    render(
      <PermissionPrompt type="location" onAllow={vi.fn()} onDeny={vi.fn()} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Not now, continue without location/ }),
    );

    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.queryByText("Location access denied")).toBeNull();
    expect(screen.queryByText("Location access granted")).toBeNull();
  });
});
