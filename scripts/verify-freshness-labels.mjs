// Verify the deployed freshness labels (TIR-1962) in a real browser.
//
//   node scripts/verify-freshness-labels.mjs --base <url>

import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}
const BASE = argValue('--base', 'https://flyby-web-staging.onrender.com')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
await page.evaluate(() =>
  localStorage.setItem('flyby.onboarding.complete', 'true'),
)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
// The staging API can take a while to wake up; wait for real cards, not the
// skeleton.
await page
  .waitForFunction(
    () =>
      document.querySelectorAll(
        '[data-testid="dashboard-list"] > li > button',
      ).length > 0,
    { timeout: 90000 },
  )
  .catch(() => {})
await page.waitForTimeout(1500)

const report = await page.evaluate(() => {
  const cards = Array.from(
    document.querySelectorAll('[data-testid="dashboard-list"] > li'),
  )
  return {
    header: document.querySelector('[role="status"]')?.textContent?.trim() ?? '',
    cards: cards.slice(0, 12).map((li) => {
      const button = li.querySelector('button')
      const badge = li.querySelector('[data-testid="dashboard-freshness-badge"]')
      return {
        code: button?.querySelector('span')?.textContent?.trim() ?? '',
        badge: badge?.textContent?.trim() ?? '(none)',
        text: (li.innerText || '').replace(/\s+/g, ' ').trim(),
        name: button?.getAttribute('aria-label') ?? '',
      }
    }),
  }
})

await browser.close()

console.log(`base: ${BASE}`)
console.log(`header: ${report.header}`)
console.log('')
for (const c of report.cards) {
  console.log(`${c.code.padEnd(4)} ${c.badge.padEnd(26)} ${c.text}`)
  console.log(`     name: ${c.name}`)
}
