// Probe: does the visible airport card text match its accessible name?
//
// The production dashboard renders the card content in a sibling of the
// interactive overlay button, so a generic "the control's own visible text"
// check cannot see the mismatch. This probe reads the card container and the
// control that sits on it.
//
//   node scripts/probe-card-names.mjs --base <url>

import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}
const BASE = argValue('--base', 'https://flyby-web.onrender.com')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
await page.waitForTimeout(2000)

const rows = await page.evaluate(() => {
  const out = []
  const items = document.querySelectorAll('li')
  for (const li of items) {
    const controls = li.querySelectorAll('button, a[href]')
    if (!controls.length) continue
    const visible = (li.innerText || '').replace(/\s+/g, ' ').trim()
    if (!visible) continue
    for (const c of controls) {
      const name = (
        c.getAttribute('aria-label') ||
        c.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
      if (!name) continue
      const words = (t) =>
        t
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 1)
      const hay = name.toLowerCase()
      const missing = words(visible).filter((w) => !hay.includes(w))
      out.push({
        visible,
        name,
        ownVisible: (c.innerText || '').replace(/\s+/g, ' ').trim(),
        missing,
      })
    }
  }
  return out
})

await browser.close()

const bad = rows.filter((r) => r.missing.length)
console.log(`base: ${BASE}`)
console.log(`controls inspected: ${rows.length}`)
console.log(`controls whose name misses visible words: ${bad.length}`)
for (const r of bad.slice(0, 12)) {
  console.log(
    `\n  visible: ${r.visible}\n  name:    ${r.name}\n  missing: ${JSON.stringify(r.missing)}`,
  )
}
