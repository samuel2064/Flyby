// Accessibility sweep of the app surfaces outside the first-run onboarding.
//
// The onboarding was swept in TIR-1937. Nothing else in the app has ever been
// audited in a browser, so a control can sit under the 44px touch-target
// floor, under the 4.5:1 contrast floor, behind an invisible focus ring, or
// inside another control and nobody would know.
//
//   node scripts/app-a11y-sweep.mjs [--base <url>] [--out <file>]
//
// Checks, per surface and per viewport:
//   1. touch targets   - every visible interactive element is >= 44 x 44 px
//   2. contrast        - every visible text node clears 4.5:1 (3:1 for large)
//                         against the surface it sits on; a gradient CTA is
//                         measured against the worst of its gradient stops
//   3. focus           - every Tab stop paints a visible focus indicator and
//                         every tabbable element is reachable by Tab
//   4. nested inter.   - zero button/button, a/button, button/a, a/a
//   5. mojibake        - no malformed characters in the rendered strings
//   6. label in name   - the visible text is inside the accessible name, so
//                         saying what is on screen activates the control
//
// The measurements come from scripts/lib/a11y-measure.mjs, the same code the
// onboarding sweep uses, so a defect cannot pass one sweep and fail the other.

import { chromium } from '@playwright/test'
import {
  MOJIBAKE,
  PAGE_MEASURE,
  PAGE_TABBABLES,
  measureFocus,
} from './lib/a11y-measure.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}

const BASE = argValue('--base', 'https://flyby-web-staging.onrender.com')
const OUT = argValue('--out', 'tmp/app-a11y-sweep.json')

const VIEWPORTS = [
  { name: 'mobile-375', width: 375, height: 812, colorScheme: 'light' },
  { name: 'tablet-768', width: 768, height: 1024, colorScheme: 'light' },
  { name: 'desktop-1440', width: 1440, height: 900, colorScheme: 'light' },
  { name: 'mobile-375-dark', width: 375, height: 812, colorScheme: 'dark' },
  { name: 'tablet-768-dark', width: 768, height: 1024, colorScheme: 'dark' },
  { name: 'desktop-1440-dark', width: 1440, height: 900, colorScheme: 'dark' },
]

// The public surfaces a traveler can reach without an account. Each one is
// visited with the onboarding already done, so the app renders the real page
// rather than the first-run flow.
const SURFACES = [
  { name: 'home', path: '/' },
  { name: 'search', path: '/search' },
  { name: 'join', path: '/join' },
  { name: 'signup', path: '/signup' },
  { name: 'login', path: '/login' },
  { name: 'airport-detail', path: '/airports/SEA' },
  { name: 'checkpoint' }, // Follow a real ID from the airport detail surface.
  { name: 'not-found', path: '/this-route-does-not-exist' },
]

const run = async (browser) => {
  const report = { base: BASE, generatedAt: new Date().toISOString(), results: [] }

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      colorScheme: vp.colorScheme || 'light',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const consoleErrors = []
    const pageErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text())
    })
    page.on('pageerror', (e) => pageErrors.push(String(e)))

    const states = []

    const capture = async (stateName) => {
      const measured = await page.evaluate(PAGE_MEASURE)
      const tabbables = await page.evaluate(PAGE_TABBABLES)
      const focusStops = await measureFocus(page, tabbables.length)

      const reached = new Set(focusStops.map((s) => s.id).filter(Boolean))
      const unreachable = tabbables
        .filter((t) => !reached.has(t.id))
        .map((t) => t.label)

      const noIndicator = focusStops
        .filter((s) => s.visible && !s.outlineVisible && !s.shadowVisible)
        .map((s) => s.label)

      states.push({
        viewport: vp.name,
        state: stateName,
        smallTargets: measured.interactive
          .filter((t) => t.small)
          .map((t) => ({
            label: t.label,
            tag: t.tag,
            w: t.w,
            h: t.h,
            disabled: t.disabled,
          })),
        lowContrast: measured.texts
          .filter((t) => !t.pass)
          .map((t) => ({
            text: t.text,
            ratio: t.ratio,
            required: t.required,
            fg: t.fg,
            gradient: t.gradient,
            opacity: t.opacity,
            disabled: t.disabled,
            size: t.size,
          })),
        nested: measured.nested,
        mojibake: MOJIBAKE.test(measured.bodyText),
        labelInName: measured.labelInName,
        focusNoIndicator: noIndicator,
        unreachableByTab: unreachable,
        interactive: measured.interactive.map((t) => ({
          label: t.label,
          tag: t.tag,
          w: t.w,
          h: t.h,
          small: t.small,
          disabled: t.disabled,
        })),
        textChecks: measured.texts.map((t) => ({
          text: t.text,
          fg: t.fg,
          bg: t.bg,
          gradient: t.gradient,
          size: t.size,
          ratio: t.ratio,
          required: t.required,
          pass: t.pass,
        })),
      })
    }

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
    await page.evaluate(() =>
      localStorage.setItem('flyby.onboarding.complete', 'true'),
    )

    for (const surface of SURFACES) {
      if (surface.name === 'checkpoint') {
        const checkpoint = page
          .getByTestId('checkpoint-links')
          .locator('a[href^="/checkpoint/"]')
          .first()
        await checkpoint.click()
        await page.getByTestId('checkpoint-view').waitFor({ state: 'visible' })
      } else {
        await page.goto(BASE + surface.path, { waitUntil: 'domcontentloaded' })
      }
      // The dashboard and the airport pages fill from the API. Measuring
      // before they land would silently skip half the page, so wait for the
      // network to go quiet and for the lists to exist.
      await page
        .waitForLoadState('networkidle', { timeout: 15000 })
        .catch(() => {})
      await page
        .waitForFunction(
          () =>
            document.querySelectorAll(
              '[data-testid="dashboard-list"], [data-testid="checkpoint-links"]',
            ).length > 0 ||
            document.body.innerText.trim().length > 40,
          { timeout: 10000 },
        )
        .catch(() => {})
      await page.waitForTimeout(1500)
      await capture(surface.name)
    }

    report.results.push({ viewport: vp.name, consoleErrors, pageErrors, states })
    await context.close()
  }

  const failures = report.results.flatMap((v) =>
    v.states
      .filter(
        (s) =>
          s.smallTargets.length ||
          s.lowContrast.length ||
          s.nested ||
          s.mojibake ||
          s.labelInName.length ||
          s.focusNoIndicator.length ||
          s.unreachableByTab.length,
      )
      .map((s) => ({
        viewport: s.viewport,
        state: s.state,
        smallTargets: s.smallTargets,
        lowContrast: s.lowContrast,
        nested: s.nested,
        mojibake: s.mojibake,
        labelInName: s.labelInName,
        focusNoIndicator: s.focusNoIndicator,
        unreachableByTab: s.unreachableByTab,
      })),
  )

  report.failures = failures
  report.pass = failures.length === 0
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, JSON.stringify(report, null, 2))

  const aggregate = new Map()
  for (const f of failures) {
    const key = (d) => `${d.label ?? d.text}: ${d.ratio ?? d.w ?? ''}`
    for (const d of f.smallTargets) {
      const k = `touch: ${d.label} ${d.w}x${d.h}`
      aggregate.set(k, (aggregate.get(k) || 0) + 1)
    }
    for (const d of f.lowContrast) {
      const k = `contrast: ${d.text} ${d.ratio}:1`
      aggregate.set(k, (aggregate.get(k) || 0) + 1)
    }
    for (const d of f.labelInName) {
      const k = `labelInName: missing ${JSON.stringify(d.missing)} in "${d.name}"`
      aggregate.set(k, (aggregate.get(k) || 0) + 1)
    }
    for (const d of f.focusNoIndicator) {
      const k = `focus: ${d}`
      aggregate.set(k, (aggregate.get(k) || 0) + 1)
    }
    for (const d of f.unreachableByTab) {
      const k = `unreachable: ${d}`
      aggregate.set(k, (aggregate.get(k) || 0) + 1)
    }
  }

  console.log(`base: ${BASE}`)
  console.log(`viewports: ${VIEWPORTS.map((v) => v.name).join(', ')}`)
  console.log(`surfaces: ${SURFACES.map((s) => s.name).join(', ')}`)
  console.log(`failing states: ${failures.length}`)
  console.log('\naggregated defects:')
  for (const [k, n] of [...aggregate.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${n}x ${k}`)
  }
  console.log(`\n${OUT}`)
  if (!report.pass) process.exitCode = 1
}

const main = async () => {
  const browser = await chromium.launch()
  try {
    await run(browser)
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
