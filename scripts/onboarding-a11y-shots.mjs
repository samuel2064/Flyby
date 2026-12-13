// TIR-1937: capture the onboarding states that the accessibility sweep
// changed, so the issue can carry before/after evidence.
//
//   node scripts/onboarding-a11y-shots.mjs --base <url> --out <dir>

import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}

const BASE = argValue('--base', 'https://flyby-web-staging.onrender.com')
const OUT = argValue('--out', 'tmp/onboarding-shots')

mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()

for (const scheme of ['light', 'dark']) {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    colorScheme: scheme,
  })
  const page = await context.newPage()
  const suffix = scheme === 'dark' ? '-dark' : ''

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.screenshot({ path: `${OUT}/1-welcome${suffix}.png` })

  await page.getByRole('button', { name: 'Get Started' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/2-location-permission${suffix}.png` })

  await page
    .getByRole('button', { name: 'Not now, continue without location' })
    .click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/3-airport-picker${suffix}.png` })

  await page
    .getByRole('combobox', { name: 'Search airports by code or city' })
    .fill('ZZZZ')
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/4-airport-picker-no-results${suffix}.png` })

  await page
    .getByRole('combobox', { name: 'Search airports by code or city' })
    .fill('SEA')
  await page.waitForTimeout(400)
  await page.getByRole('option', { name: /SEA Seattle/ }).click()
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${OUT}/5-airport-picker-selected${suffix}.png` })

  await page.getByRole('button', { name: 'Select SEA' }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${OUT}/6-reporting-tutorial${suffix}.png` })

  for (let i = 0; i < 3; i += 1) {
    const gotIt = page.getByRole('button', { name: 'I Got It, finish tutorial' })
    if (await gotIt.isVisible().catch(() => false)) break
    await page.getByRole('button', { name: /Next, tutorial slide/ }).click()
    await page.waitForTimeout(250)
  }
  await page.getByRole('button', { name: 'I Got It, finish tutorial' }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${OUT}/7-notification-permission${suffix}.png` })

  await context.close()
}

await browser.close()
console.log(`screenshots written to ${OUT}`)
