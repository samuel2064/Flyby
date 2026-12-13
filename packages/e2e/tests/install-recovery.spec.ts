import { test, expect } from "./fixtures";

const FIREFOX_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0";

test.describe("install recovery", () => {
  test("retries a cancelled install without leaving the screen", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => {
      const event = new Event("beforeinstallprompt");
      let attempts = 0;
      (event as Event & { prompt: () => Promise<void> }).prompt = async () => {
        attempts += 1;
      };
      Object.defineProperty(event, "userChoice", {
        get: () => Promise.resolve({ outcome: attempts === 1 ? "dismissed" : "accepted" }),
      });
      window.dispatchEvent(event);
    });

    const prompt = page.getByTestId("install-prompt");
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Install", exact: true }).click();

    const cancelled = page.getByTestId("install-cancelled");
    await expect(cancelled).toBeVisible();
    await expect(cancelled.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await cancelled.getByRole("button", { name: "Try again", exact: true }).click();

    await expect(prompt).toBeHidden();
  });

  test.describe("browser without native install prompt", () => {
    test.use({ userAgent: FIREFOX_USER_AGENT });

    test("keeps core functionality available with fallback guidance", async ({ page }) => {
      await page.goto("/");

      await expect(page.getByText("Flyby works best in Chrome/Edge/Firefox/Safari")).toBeVisible({
        timeout: 5_000,
      });
      await expect(page.getByText(/still use wait times and reports/i)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Wait-time dashboard" })).toBeVisible();
    });
  });
});
