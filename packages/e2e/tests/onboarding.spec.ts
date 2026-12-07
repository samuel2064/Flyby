import { test, expect } from "@playwright/test";

/**
 * First-run onboarding gate (browser-verified).
 *
 * The flow used to report completion on mount, so App swapped straight to the
 * dashboard and no first-run screen was ever shown. The unit tests catch that,
 * but this spec proves it in a real browser: a first-time visitor must meet
 * the onboarding, and a returning visitor must not.
 *
 * These specs deliberately do NOT use the shared fixture (which seeds the
 * onboarding key) - they need a genuinely fresh browser.
 */

const ONBOARDING_KEY = "flyby.onboarding.complete";
const SELECTED_AIRPORT_KEY = "flyby.selected-airport";

test.describe("First-run onboarding", () => {
  test("a first-time visitor meets the onboarding, not the dashboard", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    // The app behind the gate is not rendered yet.
    await expect(
      page.getByRole("heading", { name: "Wait-time dashboard" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("app-footer")).toHaveCount(0);
  });

  test("the flow is not dismissed before the traveler finishes it", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    // Still on the first screen after the app has had time to settle - the
    // old bug dismissed the flow on the very first paint.
    await page.waitForTimeout(1500);
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Wait-time dashboard" }),
    ).toHaveCount(0);
  });

  test("the location prompt asks the browser and does not promise a Settings screen", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Get Started" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Find your nearest airport." }),
    ).toBeVisible();

    // The copy points at the browser's site settings, which is where a
    // permission can actually be changed - the app has no Settings screen.
    await expect(page.getByText(/browser’s site settings/)).toBeVisible();
    await expect(page.getByText(/in Settings/)).toHaveCount(0);
  });

  test("the airport picker offers the mission airports, not six hardcoded ones", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Get Started" }).first().click();
    await page.getByRole("button", { name: /Allow location access/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your airport" }),
    ).toBeVisible({ timeout: 15_000 });

    const picker = page.getByRole("combobox", {
      name: "Search airports by code or city",
    });
    await picker.fill("MIA");
    await expect(page.getByRole("option", { name: /MIA/ })).toBeVisible();
  });

  test("a skipped onboarding is remembered, so the next visit starts at the app", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Skip onboarding/ }).click();
    await expect(
      page.getByRole("heading", { name: "Wait-time dashboard" }),
    ).toBeVisible({ timeout: 15_000 });

    const stored = await page.evaluate(
      (key) => window.localStorage.getItem(key),
      ONBOARDING_KEY,
    );
    expect(stored).toBe("true");
  });

  test("the airport the traveler picked is kept", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Get Started" }).first().click();
    await page.getByRole("button", { name: /Allow location access/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your airport" }),
    ).toBeVisible({ timeout: 15_000 });

    await page
      .getByRole("combobox", { name: "Search airports by code or city" })
      .fill("SEA");
    await page.getByRole("option", { name: /SEA/ }).click();
    await page.getByRole("button", { name: "Select SEA" }).click();

    await expect
      .poll(
        async () =>
          page.evaluate(
            (key) => window.localStorage.getItem(key),
            SELECTED_AIRPORT_KEY,
          ),
        { timeout: 15_000 },
      )
      .toBe("SEA");
  });

  test("the flow renders without broken graphics or console errors", async ({
    page,
  }) => {
    // A malformed SVG path only shows up as a browser console error, and the
    // airport-selected checkmark shipped with one ("a1 0 01-1.414 0"). The
    // flow never rendered before, so the bug stayed invisible.
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Know before you go." }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Get Started" }).first().click();
    await page.getByRole("button", { name: /Allow location access/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your airport" }),
    ).toBeVisible({ timeout: 15_000 });

    // Select an airport so the checkmark graphic is actually painted.
    await page
      .getByRole("combobox", { name: "Search airports by code or city" })
      .fill("SEA");
    await page.getByRole("option", { name: /SEA/ }).click();
    await page.getByRole("button", { name: "Select SEA" }).click();

    await page.waitForTimeout(500);

    const graphicsErrors = consoleErrors.filter((text) =>
      /attribute d|Expected arc flag|Invalid|not a valid/i.test(text),
    );
    expect(graphicsErrors).toEqual([]);
  });
});
