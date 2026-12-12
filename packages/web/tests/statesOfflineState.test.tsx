import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { states } from "../src/components";

describe("states.OfflineState", () => {
  it("renders offline headline and Retry button", () => {
    const onRetry = vi.fn();
    render(<states.OfflineState onRetry={onRetry} />);
    expect(screen.getByText("You're offline.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retry loading wait times/ })).toBeTruthy();
  });

  it("does not promise offline report queuing", () => {
    render(<states.OfflineState onRetry={vi.fn()} />);
    expect(screen.getByText(/Wait times and reports need a connection/)).toBeTruthy();
    expect(screen.queryByText(/queued for sync/i)).toBeNull();
    expect(screen.queryByText(/sync when you're back online/i)).toBeNull();
  });

  it("calls onRetry when clicked", () => {
    const onRetry = vi.fn();
    render(<states.OfflineState onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: /Retry loading wait times/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
