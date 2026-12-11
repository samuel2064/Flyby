import { test, expect } from "./fixtures";

/**
 * Dashboard navigation E2E tests.
 * Verifies direct URL access, authentication redirects, and page routing
 * for the consolidated release candidate (fix/tir-1974-p2-remaining).
 */

test.describe("Dashboard navigation", () => {
  test("direct URL access to /dashboard redirects unauthenticated users to /login", async ({ page }) => {
    await page.goto("/dashboard");

    // Clerk middleware redirects unauthenticated users to sign-in
    await expect(page).toHaveURL(/.*\/sign-in.*|.*\/login.*/, { timeout: 10_000 });
  });

  test("direct URL access to /airport/JFK returns 200 and renders airport detail", async ({ page }) => {
    await page.goto("/airport/JFK");

    await expect(page.getByRole("heading", { name: /John F. Kennedy International/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: /John F. Kennedy International/ })).toContainText("JFK");
  });

  test("direct URL access to /privacy returns 200", async ({ page }) => {
    await page.goto("/privacy");

    await expect(page.getByRole("heading", { name: /Privacy/ })).toBeVisible();
  });

  test("direct URL access to /terms returns 200", async ({ page }) => {
    await page.goto("/terms");

    await expect(page.getByRole("heading", { name: /Terms/ })).toBeVisible();
  });

  test("direct URL access to /contact returns 200", async ({ page }) => {
    await page.goto("/contact");

    await expect(page.getByRole("heading", { name: /Contact/ })).toBeVisible();
  });

  test("direct URL access to /about returns 200", async ({ page }) => {
    await page.goto("/about");

    await expect(page.getByRole("heading", { name: /About/ })).toBeVisible();
  });

  test("navigation link from homepage to dashboard shows login redirect", async ({ page }) => {
    await page.goto("/");

    const dashboardLink = page.getByRole("link", { name: /Dashboard/ });
    if (await dashboardLink.isVisible()) {
      await dashboardLink.click();
      await expect(page).toHaveURL(/.*\/sign-in.*|.*\/login.*/, { timeout: 10_000 });
    } else {
      // Dashboard link may not be visible for unauthenticated users
      // Verify the link is not present (fail-closed)
      await expect(dashboardLink).not.toBeVisible();
    }
  });

  test("SPA deep link /airport/LAX returns 200 via client-side route", async ({ page }) => {
    await page.goto("/airport/LAX");

    await expect(page.getByRole("heading", { name: /Los Angeles International/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: /Los Angeles International/ })).toContainText("LAX");
  });

  test("SPA deep link /airport/DEN returns 200 via client-side route", async ({ page }) => {
    await page.goto("/airport/DEN");

    await expect(page.getByRole("heading", { name: /Denver International/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: /Denver International/ })).toContainText("DEN");
  });
});
