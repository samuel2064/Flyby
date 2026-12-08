// TIR-1953: audit the primary call-to-action contrast across the app surfaces
// outside the onboarding. The onboarding sweep (TIR-1937) found that fading a
// brand-filled button with `opacity` fades the white label with it, dropping the
// label under 4.5:1. The same class pattern is still used by the error/empty
// states, the report sheet and the auth pages.
//
//   node scripts/audit-cta-contrast.mjs [--base <url>] [--out <file>]
//
// Writes a JSON report and exits non-zero if any label is under its required
// ratio, so it can be used as a gate.
import { chromium } from '@playwright/test'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1]
}

const BASE = argValue('--base', 'https://flyby-web-staging.onrender.com')
const OUT = argValue('--out', 'tmp/cta-contrast-audit.json')

// Measure the contrast of a control's own label against the surface it is
// actually painted on: the gradient (if any) faded by the element's opacity,
// painted over the page background; the text then composites on top of that.
const MEASURE_EL = (selector) => {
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

  const el = document.querySelector(selector)
  if (!el) return null

  // The label is the first non-empty text node inside the control.
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node
  let textEl = el
  let raw = ''
  while ((node = walker.nextNode())) {
    const t = (node.textContent || '').trim()
    if (t) {
      textEl = node.parentElement || el
      raw = t
      break
    }
  }
  if (!raw) return null

  // The surface the label sits on is the nearest ancestor that paints one.
  let surfaceEl = textEl
  while (surfaceEl && surfaceEl !== document.documentElement) {
    const img = getComputedStyle(surfaceEl).backgroundImage
    if (img && img !== 'none') break
    surfaceEl = surfaceEl.parentElement
  }
  if (!surfaceEl || surfaceEl === document.documentElement) surfaceEl = textEl

  const st = getComputedStyle(textEl)
  const fgRaw = parse(st.color)
  if (!fgRaw) return null

  // `opacity` fades everything the element paints - label and surface alike.
  let opacity = 1
  for (let n = textEl; n && n !== document.documentElement; n = n.parentElement) {
    const v = parseFloat(getComputedStyle(n).opacity)
    if (!Number.isNaN(v)) opacity *= v
  }

  // The page background behind the surface.
  const stack = []
  for (let n = surfaceEl; n && n !== document.documentElement; n = n.parentElement) {
    const bg = parse(getComputedStyle(n).backgroundColor)
    if (bg && bg.a > 0) {
      stack.push(bg)
      if (bg.a === 1) break
    }
  }
  let page = { r: 255, g: 255, b: 255, a: 1 }
  for (let i = stack.length - 1; i >= 0; i -= 1) page = blend(stack[i], page)

  const img = getComputedStyle(surfaceEl).backgroundImage
  const stops =
    img && img !== 'none'
      ? (img.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean)
      : []

  const surfaces = stops.length
    ? stops.map((s) => blend({ ...s, a: s.a * opacity }, page))
    : [page]

  const worst = Math.min(
    ...surfaces.map((s) => ratio(blend({ ...fgRaw, a: fgRaw.a * opacity }, s), s)),
  )

  const size = parseFloat(st.fontSize)
  const bold = Number(st.fontWeight) >= 700
  const large = size >= 24 || (size >= 18.66 && bold)

  return {
    text: raw.replace(/\s+/g, ' ').slice(0, 60),
    ratio: Math.round(worst * 100) / 100,
    required: large ? 3 : 4.5,
    pass: worst >= (large ? 3 : 4.5),
    opacity: Math.round(opacity * 1000) / 1000,
    gradient: stops.length > 0,
    fg: st.color,
    surface: `rgb(${Math.round(page.r)}, ${Math.round(page.g)}, ${Math.round(page.b)})`,
    className: el.className,
  }
}

// Put a control with an exact class string into the live app so the deployed
// stylesheet - not a local build - decides how it renders. The reference
// control carries no classes, so comparing the two tells us whether this build
// ships these utilities at all.
const INJECT = ({ className, label }) => {
  document.querySelector('#cta-probe')?.remove()
  document.querySelector('#cta-probe-ref')?.remove()
  const el = document.createElement('button')
  el.id = 'cta-probe'
  el.type = 'button'
  el.className = className
  el.textContent = label
  el.style.margin = '24px'
  const ref = document.createElement('button')
  ref.id = 'cta-probe-ref'
  ref.type = 'button'
  ref.textContent = label
  document.body.appendChild(el)
  document.body.appendChild(ref)
  return true
}

// True when this build ships the utilities in the probe's class string. The
// two trees disagree here - the converged tree has brand-gradient CTAs, the
// deploy tree has solid ones - so a probe that this build does not ship is
// skipped instead of being reported as a contrast failure.
const PROBE_APPLICABLE = () => {
  const el = document.querySelector('#cta-probe')
  const ref = document.querySelector('#cta-probe-ref')
  if (!el || !ref) return false
  const a = getComputedStyle(el)
  const b = getComputedStyle(ref)
  return (
    a.backgroundImage !== b.backgroundImage ||
    a.backgroundColor !== b.backgroundColor
  )
}

// The class strings below are copied verbatim from the components under audit.
const PROBES = [
  {
    name: 'NetworkErrorState retry (deployed stylesheet)',
    source: 'packages/web/src/components/states/NetworkErrorState.tsx:27',
    className:
      'w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-3 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px]',
    label: 'Try again',
  },
  {
    name: 'EmptyState primary action (deployed stylesheet)',
    source: 'packages/web/src/components/states/EmptyState.tsx:43',
    className:
      'w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-3 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px]',
    label: 'Report a wait time',
  },
  {
    name: 'deploy tree report sheet submit (deployed stylesheet)',
    source: 'apps/web/src/components/ReportSheet.tsx:367',
    className:
      'mt-5 inline-flex h-12 w-full items-center justify-center rounded-xl bg-brand-500 text-base font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white disabled:bg-slate-300 disabled:text-slate-700',
    label: 'Submit report',
  },
  {
    name: 'deploy tree install prompt (deployed stylesheet)',
    source: 'apps/web/src/components/InstallPrompt.tsx:126',
    className:
      'h-11 flex-1 rounded-xl bg-brand-500 px-3 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white disabled:bg-slate-300 disabled:text-slate-700',
    label: 'Install',
  },
]

const run = async () => {
  const browser = await chromium.launch()
  const findings = []
  const results = []
  const notes = []

  const record = async (page, name, selector, state) => {
    const m = await page.evaluate(MEASURE_EL, selector)
    if (!m) {
      // A surface this build does not have is not a defect - the two trees
      // ship different screens.
      notes.push({ name, state, selector, note: 'not in this build' })
      return
    }
    const row = { name, state, selector, ...m }
    if (!m.pass) findings.push(row)
    results.push(row)
  }

  const openApp = async (context, route) => {
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => localStorage.setItem('flyby.onboarding.complete', 'true'))
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    return page
  }

  // --- the report sheet: the app's primary traveler action -----------------
  {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
    const page = await openApp(context, '/airports/SEA')

    const report = page.getByRole('button', { name: /^Report wait time/ }).first()
    if (await report.count()) {
      await report.click()
      await page.waitForTimeout(800)
      const submit = '[role="dialog"] button.h-12.w-full'
      await record(page, 'report-sheet submit', submit, 'enabled')
      await page.hover(submit)
      await page.waitForTimeout(400)
      await record(page, 'report-sheet submit', submit, 'hover')
      // The sheet's own submit is `disabled:opacity-60`; force the disabled
      // property on the live element so the deployed CSS applies it.
      await page.mouse.move(0, 0)
      await page.evaluate((s) => {
        const el = document.querySelector(s)
        if (el) el.disabled = true
      }, submit)
      await page.waitForTimeout(300)
      await record(page, 'report-sheet submit', submit, 'disabled')

      const picker = page.locator('select[data-testid="checkpoint-picker"]')
      if (await picker.count()) {
        const options = await picker.locator('option').all()
        if (options.length > 1) {
          await picker.selectOption({ index: 1 })
          await page.waitForTimeout(300)
        }
      }
      const minutes = page.getByRole('radio').first()
      if (await minutes.count()) {
        await page.evaluate((s) => {
          const el = document.querySelector(s)
          if (el) el.disabled = false
        }, submit)
        await minutes.click()
        await page.waitForTimeout(300)
        await record(page, 'report-sheet submit (picked)', submit, 'enabled')
      }
    }
    await context.close()
  }

  // --- the auth pages -----------------------------------------------------
  for (const route of ['/signup', '/login']) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
    const page = await openApp(context, route)
    const cta = 'form button[type="submit"]'
    await record(page, `${route} submit`, cta, 'enabled')
    if (await page.locator(cta).count()) {
      await page.hover(cta)
      await page.waitForTimeout(400)
      await record(page, `${route} submit`, cta, 'hover')
      // The real stylesheet keys the disabled look off the `disabled` property,
      // so flipping it on the live element exercises the deployed CSS.
      await page.evaluate((s) => {
        const el = document.querySelector(s)
        if (el) el.disabled = true
      }, cta)
      await page.waitForTimeout(300)
      await record(page, `${route} submit`, cta, 'disabled')
    }
    await context.close()
  }

  // --- the auth-gated state surfaces, measured through the deployed CSS ----
  {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
    const page = await openApp(context, '/')
    for (const probe of PROBES) {
      await page.mouse.move(0, 0)
      await page.waitForTimeout(300)
      await page.evaluate(INJECT, probe)
      await page.waitForTimeout(300)
      if (!(await page.evaluate(PROBE_APPLICABLE))) {
        notes.push({
          name: probe.name,
          note: 'this build does not ship these utilities - skipped',
          source: probe.source,
        })
        continue
      }
      await record(page, probe.name, '#cta-probe', 'enabled')
      await page.hover('#cta-probe')
      await page.waitForTimeout(400)
      await record(page, probe.name, '#cta-probe', 'hover')
      await page.mouse.move(0, 0)
      await page.evaluate(() => {
        const el = document.querySelector('#cta-probe')
        if (el) el.disabled = true
      })
      await page.waitForTimeout(300)
      await record(page, probe.name, '#cta-probe', 'disabled')
      const row = results.find((r) => r.name === probe.name && r.state === 'enabled')
      if (row) row.source = probe.source
    }
    await context.close()
  }

  await browser.close()

  const report = {
    base: BASE,
    generatedAt: new Date().toISOString(),
    results,
    findings,
    notes,
  }
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, JSON.stringify(report, null, 2))

  for (const r of results) {
    console.log(
      `${r.pass ? 'PASS' : 'FAIL'}  ${r.name} [${r.state}]  ${r.ratio}:1 (need ${r.required})  "${r.text}"`,
    )
  }
  for (const n of notes) {
    console.log(`SKIP  ${n.name}${n.state ? ` [${n.state}]` : ''} - ${n.note}`)
  }
  console.log(`\n${findings.length} finding(s) -> ${OUT}`)
  if (findings.length) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
