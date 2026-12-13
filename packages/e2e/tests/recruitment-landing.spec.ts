import { test, expect } from "./fixtures";

/**
 * Reporter recruitment landing E2E (TIR-1779).
 *
 * The /join page is the public surface the social funnel points at. Airport
 * cards deep-link to `/airports/:code?report=1`, which opens the report
 * sheet on arrival. The submit POST is intercepted so the run is
 * deterministic and writes nothing.
 */

test.describe("Reporter recruitment landing", () => {
  test("renders the recruiter copy and the launch-airport grid", async ({ page }) => {
    await page.goto("/join");

    await expect(
      page.getByRole("heading", { name: /One report at the checkpoint helps the traveler behind you/i })
    ).toBeVisible();

    // The trade + how-it-works sections the UX spec requires.
    await expect(page.getByRole("heading", { name: "The trade" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
    await expect(page.getByText(/Pick your checkpoint, tap the wait you just stood, submit/i)).toBeVisible();

    // Launch airports resolve against the shared data (this tree tracks 9 of
    // the 10 mission codes; an untracked code renders no card).
    const cards = page.locator('[data-testid="launch-airports"] a');
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThanOrEqual(9);

    const hrefs = await cards.evaluateAll((els) =>
      els.map((el) => el.getAttribute("href"))
    );
    for (const href of hrefs) {
      expect(href).toMatch(/^\/airports\/[A-Z]{3}\?report=1$/);
    }
    // Every card carries the report promise into the report sheet.
    await expect(cards.first()).toHaveAttribute("aria-label", /Open the report sheet/i);
  });

  test("airport card deep-links into an open report sheet and submits (intercepted)", async ({ page }) => {
    // Deterministic POST: the deploy-compat report endpoint. Fulfilled with
    // its 201 contract shape so nothing is written.
    await page.route("**/api/wait-times/report", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "mock-wait-time-id",
            airport: "ATL",
            checkpoint: "Domestic North Checkpoint A",
            waitMinutes: 15,
            reportType: "standard",
            receivedAt: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/join");
    const atlCard = page.getByRole("link", { name: /Hartsfield-Jackson Atlanta International \(ATL\)/i });
    await expect(atlCard).toBeVisible();
    await atlCard.click();

    // The deep link landed on the airport drill AND opened the report sheet.
    await expect(page).toHaveURL(/\/airports\/ATL\?report=1$/);
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Report wait time" })).toBeVisible();
    // Sheet is scoped to the deep-linked airport (defaults to its first
    // checkpoint - the web catalog is generated from the seed catalog, so
    // that is "Main").
    await expect(sheet.getByText("ATL · Main")).toBeVisible();

    // The report flow: wait preset -> lane -> submit.
    await sheet.getByRole("radio", { name: "15" }).click();
    await sheet.getByRole("button", { name: "Submit report" }).click();
    // The confirmation is a role="status" region; it carries text, not an
    // accessible name, so match on content.
    await expect(sheet.getByText("Thanks! Your report is live.")).toBeVisible();

    // Closing the sheet leaves the airport drill (no re-open loop).
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
});