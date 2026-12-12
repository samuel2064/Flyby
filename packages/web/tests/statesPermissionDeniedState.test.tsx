import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { states } from "../src/components";

describe("states.PermissionDeniedState", () => {
  it("renders location denied headline and actions", () => {
    const onRetry = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <states.PermissionDeniedState
        type="location"
        onRetry={onRetry}
        onOpenSettings={onOpenSettings}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText("Location access denied.")).toBeTruthy();
    expect(screen.getByText("Search airports")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
  });

  it("calls onRetry when Try again clicked", () => {
    const onRetry = vi.fn();
    render(
      <states.PermissionDeniedState
        type="location"
        onRetry={onRetry}
        onOpenSettings={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("calls onOpenSettings when Search airports clicked", () => {
    const onOpenSettings = vi.fn();
    render(
      <states.PermissionDeniedState
        type="location"
        onRetry={vi.fn()}
        onOpenSettings={onOpenSettings}
        onDismiss={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Search airports"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
