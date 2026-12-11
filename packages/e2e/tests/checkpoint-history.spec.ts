import { test, expect } from "./fixtures";

/**
 * TIR-2128 M4 UI parity: the per-checkpoint 4-hour wait-time history expander
 * on the airport drill view (/airports/:code), ported from the deploy tree.
 * Covers the deployed-contract selectors: button labels "4-hour history" /
 * "Hide history" and the wait-history-* terminal states (chart / empty /
 * error). The loading skeleton must never linger.
 */

test.describe("Per-checkpoint 4-hour history expander", () => {
  test("opens on a checkpoint card and shows the chart or empty state", async ({ page }) => {
    const historyResponse = page.waitForResponse(
      (res) => res.url().includes("/api/checkpoints/") && res.url().includes("/history") && res.status() === 200,
      { timeout: 30_000 },
    );
    await page.goto("/airports/JFK");
    await expect(page.getByTestId("checkpoint-links")).toBeVisible({ timeout: 30_000 });

    const expander = page.getByRole("button", { name: "4-hour history" }).first();
    await expander.click();
    await historyResponse;

    const panel = page.getByTestId("checkpoint-history-panel").first();
    await expect(panel).toBeVisible();
    // Terminal state: chart with data, or the explained empty state — never
    // stuck on the loading skeleton.
    await expect(
      panel.getByTestId("wait-history-chart").or(panel.getByTestId("wait-history-empty")),
    ).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId("wait-history-loading")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide history" }).first()).toBeVisible();

    // Collapse hides the panel again.
    await page.getByRole("button", { name: "Hide history" }).first().click();
    await expect(page.getByTestId("checkpoint-history-panel")).toHaveCount(0);
  });

  test("renders the error state (not a cold start) when the history request fails", async ({ page }) => {
    await page.route(/\/api\/checkpoints\/[^/]+\/history/, (route) => route.abort("failed"));
    await page.goto("/airports/JFK");
    await expect(page.getByTestId("checkpoint-links")).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: "4-hour history" }).first().click();

    const panel = page.getByTestId("checkpoint-history-panel").first();
    await expect(panel.getByTestId("wait-history-error")).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId("wait-history-loading")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Retry history" })).toBeVisible();
  });
});
