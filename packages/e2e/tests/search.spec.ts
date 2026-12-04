import { test, expect } from "@playwright/test";

/**
 * Search E2E tests — verifies searching for airports by code,
 * displaying results, and navigating to an airport detail page.
 */

test.describe("Search page", () => {
  test("searches airports by code and navigates to detail", async ({ page }) => {
    await page.goto("/search");

    // Page heading
    await expect(page.getByRole("heading", { name: "Search Airports" })).toBeVisible();

    // Search input (AirportSearch component with debounced autocomplete)
    const searchInput = page.getByPlaceholder("Airport code, name, city...");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("JFK");

    // Wait for autocomplete dropdown results. TIR-1757 (design Screen D): the
    // option row IS the interactive node - no nested link - so the row is
    // addressed as an option, not as a link.
    const airportOption = page.getByRole("option", { name: /John F. Kennedy/ });
    await expect(airportOption.first()).toBeVisible({ timeout: 10_000 });

    // Navigate to the airport detail (onSelect -> navigate)
    await airportOption.first().click();

    // Verify we're on the airport detail page (canonical plural route, lowercase code)
    await expect(page).toHaveURL(/\/airports\/jfk/);
  });

  test("displays empty state when no results", async ({ page }) => {
    await page.goto("/search");

    await page.getByPlaceholder("Airport code, name, city...").fill("ZZZZ");

    // Should show no results message in the autocomplete dropdown
    await expect(page.getByText("No airports found.")).toBeVisible({ timeout: 10_000 });
  });
});
