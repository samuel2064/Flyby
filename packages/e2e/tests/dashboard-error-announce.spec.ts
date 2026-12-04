import { test, expect } from "@playwright/test";

/**
 * Dashboard error announcement E2E (TIR-1757 D-5).
 *
 * The landing dashboard used to render "Could not load the dashboard." with no
 * announcement hook: the only live region on the page is the status line,
 * which goes empty on error, so the failure was silent to a screen reader
 * (live surface sweep, 2026-12-04). AirportDetail already announces its
 * failure card with role="alert"; the public dashboard now matches it.
 */

test.describe("Dashboard error card announcement (TIR-1757 D-5)", () => {
  test("error card carries role=alert when the summary API fails (500)", async ({ page }) => {
    await page.route("**/api/wait-times/summary", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }),
    );

    await page.goto("/");

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toContainText("Could not load the dashboard.");
    await expect(alert).toContainText("Retry");
  });

  test("error card carries role=alert when the summary request is aborted", async ({ page }) => {
    await page.route("**/api/wait-times/summary", (route) => route.abort("failed"));

    await page.goto("/");

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toContainText("Could not load the dashboard.");
  });
});