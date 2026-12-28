import { test, expect } from "./fixtures";

/**
 * Airport detail E2E (rewritten for the TIR-363 stats drill surface).
 * /airport/:code renders the per-airport stats page: Avg / Median / P90 strip,
 * busiest-hours and day-of-week CSS bar charts, all fed by the live
 * /api/airports/:code/wait-stats endpoint.
 *
 * NOTE: the previous spec asserted the retired checkpoint-list UI (checkpoint
 * cards, per-card report buttons, best-time chips). That surface was replaced
 * by this stats drill in the TIR-363 port; the forecast API contract itself
 * remains covered by the packages/api contract tests and the 32-probe
 * launch corpus.
 */

test.describe("Airport detail stats page", () => {
  test("renders airport stats fed by the live wait-stats endpoint", async ({ page }) => {
    const statsResponse = page.waitForResponse(
      (res) => res.url().includes("/api/airports/JFK/wait-stats") && res.status() === 200,
      { timeout: 30_000 },
    );
    await page.goto("/airport/JFK");
    await statsResponse;

    // Heading combines the code and the airport name from the stats payload.
    await expect(page.getByRole("heading", { name: /JFK · John F. Kennedy International/ })).toBeVisible();

    // Sample-size provenance line (no reporter identity exposed).
    await expect(page.getByText(/Based on \d+ crowd report/)).toBeVisible();

    // The seeded JFK sample (10 reports) clears the percentile gate (10) so the
    // Avg/Median/P90 strip renders, but stays below the busiest-hour (30) and
    // day-of-week (50) pattern gates, so both charts explain what they need.
    await expect(page.getByText("Average", { exact: true })).toBeVisible();

    // Scope the threshold copy to its chart: each per-checkpoint card carries
    // its own "need 30" headline, so a bare page-level text match is ambiguous.
    const busiestHours = page.locator("figure").filter({ hasText: "Busiest hours" });
    await expect(
      busiestHours.getByText(/Insufficient data for statistical analysis \(\d+ reports, need 30\)/),
    ).toBeVisible();
    await expect(busiestHours.getByText(/Busiest-hour patterns need at least 30 reports/)).toBeVisible();

    const byDayOfWeek = page.locator("figure").filter({ hasText: "By day of week" });
    await expect(
      byDayOfWeek.getByText(/Insufficient data for statistical analysis \(\d+ reports, need 50\)/),
    ).toBeVisible();
    await expect(byDayOfWeek.getByText(/Day-of-week patterns need at least 50 reports/)).toBeVisible();

    // Both CSS bar charts render with their titles (figcaption only — the
    // sr-only summary paragraph repeats the title text).
    await expect(page.locator("figure figcaption").filter({ hasText: "Busiest hours" })).toBeVisible();
    await expect(page.locator("figure figcaption").filter({ hasText: "By day of week" })).toBeVisible();
  });

  test("shows observation time, report age, and sample size on checkpoint cards", async ({ page }) => {
    await page.goto("/airports/JFK");

    const checkpoint = page
      .locator('[data-testid="checkpoint-links"] li')
      .filter({ hasText: "Latest:" })
      .first();
    await expect(checkpoint).toBeVisible({ timeout: 30_000 });
    await expect(checkpoint).toContainText(/observed .+ · (just now|\d+[mhd] ago)/);
    await expect(checkpoint).toContainText(/\d+ reports?/);
  });

  test("does not show the empty-state badge when the airport has reports", async ({ page }) => {
    await page.goto("/airports/JFK");

    const freshnessBadge = page.getByTestId("airport-stats-freshness-badge");
    await expect(freshnessBadge).toBeVisible({ timeout: 30_000 });
    await expect(freshnessBadge).toHaveText(/Live now|Historical/);
    await expect(freshnessBadge).not.toHaveText(/Waiting for first report/);
  });

  test("returns to the dashboard via the back control", async ({ page }) => {
    await page.goto("/airport/JFK");
    await expect(page.getByRole("heading", { name: /JFK · / })).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: /All airports/ }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Wait-time dashboard" })).toBeVisible();
  });

  test("says an unknown airport does not exist instead of offering a retry", async ({ page }) => {
    await page.goto("/airport/ZZZ");

    // The API answers 404 for an airport Flyby does not know, so the honest
    // state is "this does not exist" - not a retry that can never succeed.
    await expect(page.getByText(/couldn't find that airport/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/isn't in Flyby yet, or the link may be wrong/)).toBeVisible();
    // No retry that can never succeed, and no action the API cannot complete.
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Report a wait time" })).toHaveCount(0);
    // A way out.
    await expect(page.getByRole("button", { name: /Search airports/i })).toBeVisible();
  });
});
