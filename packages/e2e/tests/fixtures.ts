import { test as base, expect, type Page } from "@playwright/test";

/**
 * The app boots behind the first-run onboarding gate. Specs that exercise an
 * app surface (the dashboard, the report sheet, the airport page) are about
 * that surface, not about the first-run flow, so they start as a traveler who
 * has already onboarded. The gate itself is covered by onboarding.spec.ts.
 */
export const ONBOARDING_KEY = "flyby.onboarding.complete";

export async function markOnboarded(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, "true");
  }, ONBOARDING_KEY);
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await markOnboarded(page);
    await use(page);
  },
});

export { expect };
