// Probe: does the visible airport card text match its accessible name?
//
// The production dashboard renders the card content in a sibling of the
// interactive overlay button, so a generic "the control's own visible text"
// check cannot see the mismatch. This probe reads the card container and the
// control that sits on it.
//
//   node scripts/probe-card-names.mjs --base <url>
//
// What each control's visible label is:
//
//   - A control with text of its own ("Report") is labelled by that text. The
//     rest of the card - the severity chip, the wait time, the airport name -
//     belongs to the card, not to that control, so it must NOT have to appear
//     in the control's accessible name. Comparing the whole card against
//     every control in it reports all of them as broken.
//   - A control with no text of its own (the transparent overlay button that
//     selects the airport) presents the whole card, so its label is the card's
//     text minus the labels of the controls that sit on it. "Report" belongs
//     to the Report button: a voice-control user saying "Report" activates
//     that button, so the overlay must not claim the word as well.
//
// A control's accessible name therefore has to contain the words that name
// THAT control.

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
      const ownVisible = (c.innerText || '').replace(/\s+/g, ' ').trim()
      // The label this control has to carry: its own text when it has some,
      // otherwise the card's text minus the labels of the controls that sit
      // on the card.
      let label = ownVisible
      if (!label) {
        // The card's text, skipping the text inside the other controls. The
        // text is collected node by node: removing a sibling's label from the
        // card's string would also cut the letters out of any other word
        // that happens to contain it.
        const others = new Set(
          Array.from(controls).filter((o) => o !== c),
        )
        const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT)
        const parts = []
        let node
        while ((node = walker.nextNode())) {
          let parent = node.parentElement
          let insideOther = false
          while (parent && parent !== li) {
            if (others.has(parent)) {
              insideOther = true
              break
            }
            parent = parent.parentElement
          }
          if (insideOther) continue
          const text = (node.textContent || '').trim()
          if (text) parts.push(text)
        }
        label = parts.join(' ').replace(/\s+/g, ' ').trim()
      }
      const words = (t) =>
        t
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 1)
      const hay = name.toLowerCase()
      const missing = words(label).filter((w) => !hay.includes(w))
      out.push({
        visible,
        name,
        ownVisible,
        label,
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
console.log(`controls whose name misses their own label: ${bad.length}`)
for (const r of bad.slice(0, 12)) {
  console.log(
    `\n  card:    ${r.visible}\n  label:   ${r.label}\n  name:    ${r.name}\n  missing: ${JSON.stringify(r.missing)}`,
  )
}
if (bad.length) process.exitCode = 1
