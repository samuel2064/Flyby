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

const MOJIBAKE = /[ÂÃÂ¢Â¬Â°ÅÆäåæçèéêëìíîïðñòóôõöøùúûüýþÿ]|â€|Ã©|Ã¡|Ã¢|Ã¯|ï¿½|�/

const PAGE_MEASURE = () => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const p = m[1].split(',').map((x) => parseFloat(x.trim()))
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
  }
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const ratio = (a, b) => {
    const l1 = lum(a)
    const l2 = lum(b)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }
  const blend = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  })
  const effectiveBg = (el) => {
    let node = el
    const stack = []
    while (node && node !== document.documentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor)
      if (bg && bg.a > 0) {
        stack.push(bg)
        if (bg.a === 1) break
      }
      node = node.parentElement
    }
    let base = { r: 255, g: 255, b: 255, a: 1 }
    for (let i = stack.length - 1; i >= 0; i -= 1) base = blend(stack[i], base)
    return base
  }
  // `opacity` on an ancestor (or on the element itself) fades everything the
  // element paints - its text and its background - so the effective alpha of
  // both has to be scaled by it before anything is composited.
  const effectiveOpacity = (el) => {
    let node = el
    let o = 1
    while (node && node !== document.documentElement) {
      const v = parseFloat(getComputedStyle(node).opacity)
      if (!Number.isNaN(v)) o *= v
      node = node.parentElement
    }
    return o
  }
  const gradientStops = (el) => {
    const img = getComputedStyle(el).backgroundImage
    if (!img || img === 'none') return []
    return (img.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean)
  }

  const isVisible = (el) => {
    const r = el.getBoundingClientRect()
    const st = getComputedStyle(el)
    return (
      r.width > 0 &&
      r.height > 0 &&
      st.visibility !== 'hidden' &&
      st.display !== 'none' &&
      Number(st.opacity) > 0
    )
  }

  const labelOf = (el) =>
    (
      el.getAttribute('aria-label') ||
      el.textContent ||
      el.tagName
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)

  // --- touch targets -----------------------------------------------------
  const interactiveSelector =
    'button, a[href], input, select, textarea, [role="option"], [role="button"], [role="link"], [onclick]'
  const interactive = Array.from(document.querySelectorAll(interactiveSelector))
    .filter(isVisible)
    .map((el) => {
      const r = el.getBoundingClientRect()
      const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true'
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || '',
        label: labelOf(el),
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        disabled,
        small: r.width < 44 || r.height < 44,
        tabbable: el.tabIndex >= 0 && !disabled,
      }
    })

  // --- contrast ----------------------------------------------------------
  const texts = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const raw = (node.textContent || '').trim()
    if (!raw) continue
    const el = node.parentElement
    if (!el || !isVisible(el)) continue
    const st = getComputedStyle(el)
    const fgRaw = parse(st.color)
    if (!fgRaw) continue
    const opacity = effectiveOpacity(el)
    const bg = effectiveBg(el)
    const stops = gradientStops(el)
    // The surface the text sits on: the gradient (faded by the element's own
    // opacity) painted over the page background.
    const surfaces = stops.length
      ? stops.map((s) => blend({ ...s, a: s.a * opacity }, bg))
      : [bg]
    // The text is painted on top of that surface, so it composites against
    // each surface - not against the page background behind the gradient.
    const worst = Math.min(
      ...surfaces.map((s) => {
        const fg = blend({ ...fgRaw, a: fgRaw.a * opacity }, s)
        return ratio(fg, s)
      }),
    )
    const size = parseFloat(st.fontSize)
    const bold = Number(st.fontWeight) >= 700
    const large = size >= 24 || (size >= 18.66 && bold)
    const disabled =
      el.closest('button, a, input, select, textarea')?.disabled === true
    texts.push({
      text: raw.replace(/\s+/g, ' ').slice(0, 70),
      fg: st.color,
      bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
      gradient: stops.length > 0,
      opacity,
      disabled,
      size,
      ratio: Math.round(worst * 100) / 100,
      required: large ? 3 : 4.5,
      pass: worst >= (large ? 3 : 4.5),
    })
  }

  // --- nested interactive ------------------------------------------------
  const nested = document.querySelectorAll(
    'button button, button a, a button, a a',
  ).length

  // --- label in name (WCAG 2.5.3) ---------------------------------------
  // A control whose visible text is not part of its accessible name breaks
  // voice control: saying what is on screen does not activate the control.
  const labelInName = []
  for (const el of Array.from(
    document.querySelectorAll('button, a[href], input, select, textarea'),
  )) {
    if (!isVisible(el)) continue
    const visibleText = (el.innerText || '').replace(/\s+/g, ' ').trim()
    if (!visibleText) continue
    const name = (
      el.getAttribute('aria-label') ||
      el.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
    if (!name) continue
    if (!name.toLowerCase().includes(visibleText.toLowerCase())) {
      labelInName.push({ visibleText, name })
    }
  }

  return {
    interactive,
    texts,
    nested,
    labelInName,
    bodyText: document.body.innerText,
  }
}

const PAGE_TABBABLES = () => {
  // Every control gets a unique marker: two controls can share an accessible
  // name (the picker's x button and its bottom Skip button both say "Skip
  // airport selection"), so names cannot identify a tab stop.
  let n = 0
  return Array.from(
    document.querySelectorAll(
      'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  )
    .filter((el) => {
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      return (
        r.width > 0 &&
        r.height > 0 &&
        st.visibility !== 'hidden' &&
        st.display !== 'none' &&
        el.tabIndex >= 0 &&
        el.disabled !== true
      )
    })
    .map((el) => {
      const id = `sweep-${n}`
      n += 1
      el.setAttribute('data-sweep-id', id)
      return {
        id,
        label:
          (el.getAttribute('aria-label') || el.textContent || el.tagName)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60),
        tag: el.tagName.toLowerCase(),
      }
    })
}

const measureFocus = async (page) => {
  const stops = []
  const seen = new Set()

  const collect = async () => {
    const stop = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return {
        id: el.getAttribute('data-sweep-id') || '',
        tag: el.tagName.toLowerCase(),
        label:
          (el.getAttribute('aria-label') || el.textContent || el.tagName)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60),
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        outlineVisible:
          s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0,
        boxShadow: s.boxShadow,
        shadowVisible: s.boxShadow !== 'none',
        borderColor: s.borderColor,
        visible: r.width > 0 && r.height > 0,
      }
    })
    if (!stop) return 'leave'
    const key = stop.id || `${stop.tag}|${stop.label}`
    if (seen.has(key)) return 'repeat'
    seen.add(key)
    stops.push(stop)
    return 'new'
  }

  // Forward pass: Tab from wherever the last interaction left the focus.
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab')
    const state = await collect()
    if (state !== 'new') break
  }

  // Backward pass: Chromium leaves the document at the end of the forward
  // pass, so Shift+Tab walks back in from the last control and covers
  // everything the forward pass started past. A repeat is not the end here -
  // only leaving the document is.
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Shift+Tab')
    const state = await collect()
    if (state === 'leave') break
  }

  return stops
}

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
