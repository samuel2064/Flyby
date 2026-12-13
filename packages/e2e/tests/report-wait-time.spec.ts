import { test, expect } from "./fixtures";

/**
 * Report flow E2E (converged to the shared report surface, TIR-1432).
 *
 * The routed report path is the checkpoint page (/checkpoint/:id, "Report
 * wait time" button -> the app-level ReportSheet, one report surface per
 * TIR-368 - not the retired per-page ReportModal). Checkpoint ids are Prisma
 * UUIDs in the seeded E2E database, so the test discovers one through the
 * public airport-detail API instead of hardcoding an id.
 *
 * The POST is intercepted so the test is deterministic (rate limits and DB
 * contention from other workers must not flap the suite).
 */

test.describe("Report wait time", () => {
  test("opens the shared report sheet from a checkpoint page and submits successfully", async ({ page }) => {
    // Discover a seeded checkpoint id for JFK through the public API.
    const detail = await page.request.get("/api/airports/JFK");
    expect(detail.ok()).toBeTruthy();
    const payload = await detail.json();
    const checkpointId = payload?.data?.checkpoints?.[0]?.id;
    expect(checkpointId, "seeded JFK airport detail must expose checkpoints").toBeTruthy();

    // Deterministic POST: the shared sheet reports through the
    // deploy-compat /api/wait-times/report endpoint. Fulfill with its 201
    // contract shape (raw confirmation, no data envelope).
    await page.route("**/api/wait-times/report", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "mock-wait-time-id",
            airport: "JFK",
            checkpoint: "Main",
            waitMinutes: 15,
            reportType: "standard",
            receivedAt: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(`/checkpoint/${checkpointId}`);

    // Open the shared report sheet from the page's single report action.
    const reportButton = page.getByRole("button", { name: "Report a wait time", exact: true });
    await expect(reportButton).toHaveCount(1);
    await expect(reportButton).toBeVisible();
    await reportButton.click();

    // The app-level sheet (dialog), not a per-page modal.
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(page.getByRole("heading", { name: "Report wait time" })).toBeVisible();

    // Preset wait-time options — none preselected per TIR-2019 (the reporter
    // must choose the wait they actually stood in).
    await expect(page.getByRole("radio", { name: "15", exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: "15", exact: true })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByRole("button", { name: "Pick a wait time", exact: true })).toBeDisabled();

    // Select 15 minutes so the form can be submitted.
    await page.getByRole("radio", { name: "15", exact: true }).click();
    await expect(page.getByRole("radio", { name: "15", exact: true })).toHaveAttribute("aria-checked", "true");

    // Lane picker (TIR-367): three choices, Standard preselected.
    const standard = page.getByRole("radio", { name: "Standard" });
    await expect(standard).toBeVisible();
    await expect(standard).toHaveAttribute("aria-checked", "true");

    // Submit and observe the success feedback.
    await page.getByRole("button", { name: "Submit report" }).click();
    await expect(page.getByText(/Thanks! Your report is live/)).toBeVisible({ timeout: 10_000 });

    // The sheet auto-closes after the success flash.
    await expect(page.getByRole("dialog")).not.toBeVisible({ timeout: 10_000 });
  });

  test("report sheet is cancellable without submitting", async ({ page }) => {
    const detail = await page.request.get("/api/airports/JFK");
    const payload = await detail.json();
    const checkpointId = payload?.data?.checkpoints?.[0]?.id;
    expect(checkpointId).toBeTruthy();

    await page.goto(`/checkpoint/${checkpointId}`);
    await page.getByRole("button", { name: "Report a wait time", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Report wait time" })).toBeVisible();

    // The sheet closes from its labeled close control.
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Report wait time" })).not.toBeVisible();
  });
});