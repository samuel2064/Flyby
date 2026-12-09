// TIR-1937: accessibility sweep of the first-run onboarding against the
// deployed app.
//
// Every check runs in a real browser on the deployed build, because the
// onboarding was invisible until 3c0db62 and none of it had ever been
// audited in a browser.
//
//   node scripts/onboarding-a11y-sweep.mjs [--base <url>] [--out <file>]
//
// Checks, per flow state and per viewport:
//   1. touch targets   - every visible interactive element is >= 44 x 44 px
//   2. contrast        - every visible text node clears 4.5:1 (3:1 for large)
//                         against the surface it sits on; a gradient CTA is
//                         measured against the worst of its gradient stops
//   3. focus           - every Tab stop paints a visible focus indicator and
//                         every tabbable element is reachable by Tab
//   4. nested inter.   - zero button/button, a/button, button/a, a/a
//   5. mojibake        - no malformed characters in the rendered strings

import { chromium } from '@playwright/test'
import { MOJIBAKE, PAGE_MEASURE, PAGE_TABBABLES, measureFocus } from './lib/a11y-measure.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}

const BASE = argValue('--base', 'https://flyby-web-staging.onrender.com')
const OUT = argValue('--out', 'tmp/onboarding-a11y-sweep.json')

const VIEWPORTS = [
  { name: 'mobile-375', width: 375, height: 812, colorScheme: 'light' },
  { name: 'tablet-768', width: 768, height: 1024, colorScheme: 'light' },
  { name: 'desktop-1440', width: 1440, height: 900, colorScheme: 'light' },
  { name: 'mobile-375-dark', width: 375, height: 812, colorScheme: 'dark' },
  { name: 'desktop-1440-dark', width: 1440, height: 900, colorScheme: 'dark' },
]


const run = async () => {
  const browser = await chromium.launch()
  const report = { base: BASE, generatedAt: new Date().toISOString(), results: [] }

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      colorScheme: vp.colorScheme || 'light',
    })
    const page = await context.newPage()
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
      const focusStops = await measureFocus(page)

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
          .map((t) => ({ label: t.label, tag: t.tag, w: t.w, h: t.h, disabled: t.disabled })),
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
        interactive: measured.interactive.map((t) => ({
          label: t.label,
          tag: t.tag,
          w: t.w,
          h: t.h,
          small: t.small,
          disabled: t.disabled,
        })),
        focusStops: focusStops.map((s) => s.label),
        focusNoIndicator: noIndicator,
        unreachableByTab: unreachable,
      })
    }

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)

    await capture('welcome')

    await page.getByRole('button', { name: 'Get Started' }).click()
    await page.waitForTimeout(200)
    await capture('location-permission')

    await page.getByRole('button', { name: 'Not now, continue without location' }).click()
    await page.waitForTimeout(300)
    await capture('airport-picker')

    // Empty-result state: the Retry control only exists here.
    await page
      .getByRole('combobox', { name: 'Search airports by code or city' })
      .fill('ZZZZ')
    await page.waitForTimeout(300)
    await capture('airport-picker-no-results')

    await page
      .getByRole('combobox', { name: 'Search airports by code or city' })
      .fill('SEA')
    await page.waitForTimeout(300)
    await page.getByRole('option', { name: /SEA Seattle/ }).click()
    await page.waitForTimeout(200)
    await capture('airport-picker-selected')

    await page.getByRole('button', { name: 'Select SEA' }).click()
    await page.waitForTimeout(400)
    await capture('reporting-tutorial-1')

    await page.getByRole('button', { name: /Next, tutorial slide/ }).click()
    await page.waitForTimeout(250)
    await capture('reporting-tutorial-2')

    await page.getByRole('button', { name: /Next, tutorial slide/ }).click()
    await page.waitForTimeout(250)
    await capture('reporting-tutorial-3')

    await page.getByRole('button', { name: 'I Got It, finish tutorial' }).click()
    await page.waitForTimeout(400)
    await capture('notification-permission')

    await page.getByRole('button', { name: 'Not now, continue without alerts' }).click()
    await page.waitForTimeout(400)
    await capture('complete')

    report.results.push({ viewport: vp.name, consoleErrors, pageErrors, states })
    await context.close()
  }

  await browser.close()

  const failures = report.results.flatMap((v) =>
    v.states
      .filter(
        (s) =>
          s.smallTargets.length ||
          s.lowContrast.length ||
          s.nested ||
          s.mojibake ||
          s.focusNoIndicator.length ||
          s.unreachableByTab.length ||
          s.labelInName.length,
      )
      .map((s) => ({
        viewport: s.viewport,
        state: s.state,
        smallTargets: s.smallTargets,
        lowContrast: s.lowContrast,
        nested: s.nested,
        mojibake: s.mojibake,
        focusNoIndicator: s.focusNoIndicator,
        unreachableByTab: s.unreachableByTab,
        labelInName: s.labelInName,
      })),
  )

  report.failures = failures
  report.pass = failures.length === 0

  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, JSON.stringify(report, null, 2))
  console.log(
    JSON.stringify(
      {
        base: BASE,
        pass: report.pass,
        failureCount: failures.length,
        failures,
      },
      null,
      2,
    ),
  )

  // A sweep that found defects has to fail the run, or nobody would look at
  // the report.
  if (!report.pass) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
