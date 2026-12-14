#!/usr/bin/env node
/**
 * Live-PWA DOM smoke (live-smoke.yml -> live-web-smoke job).
 *
 * Verifies the deployed web app against the live API at DOM level - the class
 * of breakage status-code probes cannot see (stale bundles, JS runtime errors,
 * missing states, chips never resolving). These defects have only ever been
 * caught by hand; this script makes the next TIR-312-style regression fail CI.
 *
 * Design rules (both directions matter):
 *  - Real failures MUST fail the job (a broken PWA is not launch-quality).
 *  - Trust-contract variation (an airport having no data yet, so no chips)
 *    must NOT fail the job - that is a data state, not a defect.
 *  - Render cold starts / transient deploys are tolerated with 3 attempts
 *    (45s apart), matching the existing probe cushioning.
 */
import { chromium } from 'playwright'
import { classifyAirportFreshnessBadge } from './airportFreshnessBadge.mjs'

const BASE = process.env.LIVE_WEB_URL || 'https://flyby-web.onrender.com'
const REQUIRE_DEPLOYED_CONTRACT = process.env.LIVE_WEB_REQUIRE_DEPLOYED_CONTRACT === 'true'
const HISTORY_ENDPOINT = /\/api\/checkpoints\/[^/]+\/history/
const ATTEMPTS = 3
const ATTEMPT_DELAY_MS = 45_000
const SEA_FORECAST_FIXTURE = {
  data: {
    airportCode: 'SEA',
    airportName: 'Seattle-Tacoma International Airport',
    timezone: 'America/Los_Angeles',
    historyDays: 30,
    horizon: 12,
    forecasts: [
      {
        checkpointId: 'ck-sea-main',
        code: null,
        name: 'Main',
        terminal: null,
        timezone: 'America/Los_Angeles',
        sampleCount: 5,
        overallAverageMinutes: 12,
        currentConsensusMinutes: 12,
        liveConsensusMinutes: 12,
        predictions: [
          {
            hour: 6,
            forecastFor: '2026-12-10T14:00:00.000Z',
            predictedMinutes: 7,
            confidence: 0.5,
            sampleCount: 5,
            source: 'pattern',
          },
        ],
        bestHours: [
          { hour: 6, forecastFor: '2026-12-10T14:00:00.000Z', predictedMinutes: 7 },
        ],
      },
    ],
  },
}

const fail = (msg) => {
  console.error(`::error::${msg}`)
  throw new Error(msg)
}

// The PWA's default landing view is the Dashboard; the search + report flow
// lives on its own "Search & Report" tab (TIR-317). Selectors such as
// #airport-search only exist once that tab is active, and a reload resets the
// SPA back to the Dashboard - so navigate here before probing the search UI.
async function openSearchTab(page) {
  const tab = page.getByRole('button', { name: 'Search & Report' })
  await tab.waitFor({ state: 'visible', timeout: 60_000 })
  await tab.click()
}

async function verifyPwaAssets(page) {
  const manifestResponse = await page.request.get(`${BASE}/manifest.webmanifest`)
  if (!manifestResponse.ok()) fail(`manifest.webmanifest returned HTTP ${manifestResponse.status()}`)
  const manifest = await manifestResponse.json()
  const icons = Array.isArray(manifest.icons) ? manifest.icons : []
  const requiredIcons = [
    { sizes: '192x192', purpose: 'any' },
    { sizes: '512x512', purpose: 'any' },
    { sizes: '512x512', purpose: 'maskable' },
  ]
  for (const required of requiredIcons) {
    if (!icons.some((icon) => icon.sizes === required.sizes && icon.purpose === required.purpose)) {
      fail(`manifest is missing a ${required.sizes} ${required.purpose} icon`)
    }
  }
  for (const icon of icons.filter((entry) => entry.type === 'image/png')) {
    const response = await page.request.get(new URL(icon.src, BASE).href)
    if (!response.ok()) fail(`manifest PNG icon ${icon.src} returned HTTP ${response.status()}`)
    if (!(response.headers()['content-type'] || '').startsWith('image/png')) {
      fail(`manifest PNG icon ${icon.src} has an invalid content type`)
    }
  }
  const appleTouch = await page.request.get(`${BASE}/apple-touch-icon.png`)
  if (!appleTouch.ok()) fail(`apple-touch-icon.png returned HTTP ${appleTouch.status()}`)
  console.log('  PWA icons: 192px, 512px, maskable, and apple-touch are deployed')
}

async function verifyReportSheetLifecycle(page) {
  const trigger = page.locator('[data-testid="detail-report-button"]')
  await trigger.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  const customMinutes = dialog.locator('#custom-minutes')
  const min = await customMinutes.getAttribute('min')
  const max = await customMinutes.getAttribute('max')
  if (min !== '1' || max !== '120') {
    fail(`report sheet custom minutes bounds are ${min}-${max}, expected 1-120`)
  }

  await customMinutes.fill('999')
  if ((await customMinutes.inputValue()) !== '120') {
    fail(`report sheet custom minutes did not clamp 999 to 120`)
  }
  if (!(await page.getByText('Maximum is 120 minutes.', { exact: true }).count())) {
    fail('report sheet custom minutes did not show the maximum-range error')
  }
  await customMinutes.fill('75')

  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press('Tab')
    const focusInside = await page.evaluate(() => {
      const reportDialog = document.querySelector('[role="dialog"]')
      return Boolean(reportDialog && reportDialog.contains(document.activeElement))
    })
    if (!focusInside) fail(`focus escaped the report dialog after ${i + 1} Tab presses`)
  }

  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached', timeout: 15_000 })
  if (!(await trigger.evaluate((element) => document.activeElement === element))) {
    fail('focus did not return to the report trigger after Escape')
  }

  await trigger.click()
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  if ((await customMinutes.inputValue()) !== '') {
    fail(`report sheet retained custom minutes "${await customMinutes.inputValue()}" after reopen`)
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached', timeout: 15_000 })

  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt')
    Object.defineProperty(event, 'prompt', { value: async () => {} })
    Object.defineProperty(event, 'userChoice', { value: Promise.resolve({ outcome: 'dismissed' }) })
    window.dispatchEvent(event)
  })
  await page.locator('[data-testid="install-prompt"]').waitFor({ state: 'visible', timeout: 15_000 })
  await trigger.click()
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  if (await page.locator('[data-testid="install-prompt"]').count()) {
    fail('install prompt remained visible while the report dialog was open')
  }

  await page.route('**/api/wait-times/report', async (route) => {
    const payload = JSON.parse(route.request().postData() || '{}')
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'live-web-smoke',
        airport: payload.airport,
        checkpoint: payload.checkpoint,
        waitMinutes: payload.waitMinutes,
        receivedAt: new Date().toISOString(),
      }),
    })
  })
  try {
    await dialog.getByRole('button', { name: '10', exact: true }).click()
    await dialog.getByRole('button', { name: 'Submit report', exact: true }).click()
    await page.getByText('Thanks! Your report is live.', { exact: true }).waitFor({
      state: 'visible',
      timeout: 3_000,
    })
    if (await page.locator('[data-testid="install-prompt"]').count()) {
      fail('install prompt preempted the report submission result')
    }
    await dialog.waitFor({ state: 'detached', timeout: 5_000 })
  } finally {
    await page.unroute('**/api/wait-times/report')
  }
  console.log('  report sheet: range clamp, focus trap, install isolation, form reset verified')
}

// --- TIR-2035: the polling contract -------------------------------------------
// "Each polling cycle sends only necessary requests to /api/wait-times/summary
// and /api/health." Two rules, measured on the deployed app:
//  1. no duplicate concurrent fetches (the app shell and the dashboard ask for
//     the same summary at mount - they must share one in-flight request);
//  2. exactly one request per endpoint per 60s cycle, and never /api/health.
const DUPLICATE_WINDOW_MS = 2_000
const CYCLE_WINDOW_START_MS = 30_000
const CYCLE_WINDOW_END_MS = 80_000
const SUMMARY_PATH = '/api/wait-times/summary'
const WAIT_STATS_PATH = '/wait-stats'
const WAIT_TIMES_PATH = '/api/wait-times?airport='

function firstSuccessAt(responses, path) {
  const hit = responses.find((r) => r.status === 200 && r.url.includes(path))
  return hit ? hit.at : null
}

// Requests issued after the endpoint first answered: the steady-state polling
// traffic. Everything up to that first success is the initial load, where a
// cold-start retry is legitimate and must not be counted as a poll.
function steadyRequests(requests, responses, path) {
  const settled = firstSuccessAt(responses, path)
  if (settled === null) return null
  return requests.filter((r) => r.url.includes(path) && r.at > settled)
}

// Two summary requests inside the same 2s window are the concurrent-duplicate
// signature (both consumers asking at the same time instead of sharing).
function assertNoDuplicateSummary(requests, where) {
  const summaries = requests.filter((r) => r.url.includes(SUMMARY_PATH))
  for (let i = 1; i < summaries.length; i += 1) {
    const gap = summaries[i].at - summaries[i - 1].at
    if (gap < DUPLICATE_WINDOW_MS) {
      fail(`${where}: two ${SUMMARY_PATH} requests ${gap}ms apart - duplicate polling`)
    }
  }
}

function assertNoHealthPolling(requests, where) {
  const health = requests.filter((r) => r.url.includes('/api/health'))
  if (health.length > 0) {
    fail(`${where}: ${health.length} /api/health request(s) - the web app must not poll health`)
  }
}

// One polling cycle of an endpoint: exactly one request. Returns false when
// the cycle cannot be measured (the endpoint never answered, or the initial
// load only settled after the window opened - a cold start), so a slow API
// never fails the check for the wrong reason.
function assertOneRequestPerCycle(requests, responses, path, label, mountedAt) {
  const settled = firstSuccessAt(responses, path)
  if (settled === null) {
    console.log(`  ${label}: never answered - polling cycle not measurable`)
    return false
  }
  if (settled - mountedAt > CYCLE_WINDOW_START_MS) {
    console.log(`  ${label}: initial load settled late (cold start) - polling cycle not measurable`)
    return false
  }
  const steady = steadyRequests(requests, responses, path) ?? []
  const inCycle = steady.filter(
    (r) => r.at > mountedAt + CYCLE_WINDOW_START_MS && r.at <= mountedAt + CYCLE_WINDOW_END_MS,
  )
  if (inCycle.length !== 1) {
    fail(`${label}: polling cycle sent ${inCycle.length} requests (expected exactly 1)`)
  }
  return true
}

// One dashboard polling cycle: exactly one summary request.
async function assertSummaryPollingCycle(page, requests, responses, mountedAt) {
  await page.waitForTimeout(Math.max(0, mountedAt + CYCLE_WINDOW_END_MS - Date.now()))
  const measured = assertOneRequestPerCycle(requests, responses, SUMMARY_PATH, 'dashboard summary', mountedAt)
  assertNoDuplicateSummary(requests, 'dashboard polling cycle')
  assertNoHealthPolling(requests, 'dashboard polling cycle')
  if (measured) {
    console.log('  dashboard summary: exactly 1 request per 60s cycle, no /api/health')
  }
}

// One airport drill polling cycle: exactly one wait-stats request and one
// wait-times request, and no re-poll of the airport summary (the drill view
// refreshes the airport it is showing, not the whole overview).
async function assertDrillPollingCycle(page, requests, responses, mountedAt) {
  await page.waitForTimeout(Math.max(0, mountedAt + CYCLE_WINDOW_END_MS - Date.now()))
  const statsMeasured = assertOneRequestPerCycle(requests, responses, WAIT_STATS_PATH, 'drill wait-stats', mountedAt)
  const waitsMeasured = assertOneRequestPerCycle(requests, responses, WAIT_TIMES_PATH, 'drill wait-times', mountedAt)
  const summaries = requests.filter(
    (r) =>
      r.url.includes(SUMMARY_PATH) &&
      r.at > mountedAt + CYCLE_WINDOW_START_MS &&
      r.at <= mountedAt + CYCLE_WINDOW_END_MS,
  )
  if (summaries.length > 0) {
    fail(`drill polling cycle re-polled the airport summary ${summaries.length} time(s)`)
  }
  assertNoHealthPolling(requests, 'drill polling cycle')
  if (statsMeasured && waitsMeasured) {
    console.log('  drill cycle: exactly 1 wait-stats + 1 wait-times request, no summary, no /api/health')
  }
}

async function attempt(n) {
  const browser = await chromium.launch()
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  let seaForecastRequests = 0
  // The TIR-2040 history-failure check aborts the history request on purpose
  // so the error state can be proven; the browser logs that deliberate network
  // failure as a console error.
  let deliberateAbortActive = false
  await page.route('**/api/airports/SEA/forecasts*', async (route) => {
    seaForecastRequests += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(SEA_FORECAST_FIXTURE),
    })
  })
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const location = m.location()?.url ?? ''
    // The TIR-2040 history-failure check aborts the history request on purpose
    // so the error state can be proven. Chromium logs that deliberate network
    // failure as a resource error, which is the check doing it - not the app -
    // so it must not fail the smoke.
    if (deliberateAbortActive && HISTORY_ENDPOINT.test(location)) return
    errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  // TIR-2035: request accounting for the polling contract.
  const apiRequests = []
  const apiResponses = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) apiRequests.push({ url: r.url(), at: Date.now() })
  })
  page.on('response', (r) => {
    if (r.url().includes('/api/')) apiResponses.push({ url: r.url(), status: r.status(), at: Date.now() })
  })

  try {
        console.log(`[attempt ${n}] loading ${BASE} ...`)
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 120_000 })
    await page.waitForFunction(
      () => document.getElementById('root') !== null,
      { timeout: 60_000 }
    )
    // TIR-379 acceptance: prove the Dashboard actually mounted (not just that
    // the nav button exists) before navigating away from it.
    await page.waitForSelector('#dashboard-filter', { state: 'visible', timeout: 60_000 })
    const dashboardMountedAt = Date.now()

    // TIR-2035: the dashboard mounts the route resolver and the dashboard
    // itself at the same time - one shared summary request, and no health
    // polling anywhere.
    await page.waitForTimeout(3_000)
    assertNoDuplicateSummary(apiRequests, 'dashboard mount')
    assertNoHealthPolling(apiRequests, 'dashboard mount')
    if (REQUIRE_DEPLOYED_CONTRACT) {
      await assertSummaryPollingCycle(page, apiRequests, apiResponses, dashboardMountedAt)
    }

    if (REQUIRE_DEPLOYED_CONTRACT) await verifyPwaAssets(page)
    await openSearchTab(page)
    await page.waitForSelector('#airport-search', { state: 'visible', timeout: 60_000 })

    // TIR-2008 removed the hardcoded SEA default, so select an airport
    // explicitly; picking a result navigates to its URL-based drill view.
    await page.fill('#airport-search', 'SEA')
    await page.click('#airport-option-0', { timeout: 30_000 })
    await page.waitForURL(/\/airports?\/SEA$/, { timeout: 45_000 })
    await page.waitForSelector('#detail-heading', { state: 'visible', timeout: 60_000 })
    const drillMountedAt = Date.now()
    const seaHeading = (await page.locator('#detail-heading').textContent()) ?? ''
    if (!seaHeading.includes('SEA')) {
      fail(`SEA drill view rendered "${seaHeading}" instead of the SEA heading`)
    }
    console.log('  SEA: search result -> /airport/SEA, detail view mounted')

    // TIR-2035: the drill view polls exactly the two endpoints it renders -
    // one wait-stats request and one wait-times request per 60s cycle - and
    // never the airport summary it is not showing.
    if (REQUIRE_DEPLOYED_CONTRACT) {
      await assertDrillPollingCycle(page, apiRequests, apiResponses, drillMountedAt)
    }

    // TIR-2123: the freshness badge must agree with the report count the page
    // prints. QA found the detail page claiming "Waiting for first report"
    // next to live stats. Deployed-contract check: it holds only once the
    // bundle that carries the fix is live, so it runs on the scheduled smoke
    // (REQUIRE_DEPLOYED_CONTRACT), not on pull requests that probe the
    // currently deployed bundle (same rule as the TIR-2041/TIR-377 checks).
    if (REQUIRE_DEPLOYED_CONTRACT) {
      const statsLine = page.getByText(/Based on \d+ crowd report/i)
      await statsLine
        .first()
        .waitFor({ state: 'visible', timeout: 60_000 })
        .catch(() => {})
      const badge = page.locator('[data-testid="airport-stats-freshness-badge"]')
      const badgeText = (await badge.count()) > 0 ? ((await badge.first().innerText()) || '').trim() : ''
      const statsBody = (await statsLine.count()) > 0 ? ((await statsLine.first().innerText()) || '') : ''
      const reportMatch = statsBody.match(/Based on (\d+) crowd report/i)
      const freshness = classifyAirportFreshnessBadge({
        badgeText,
        reportCount: reportMatch ? Number(reportMatch[1]) : null,
      })
      if (!freshness.resolved) {
        fail(`SEA drill freshness badge contradicts the page: ${freshness.detail}`)
      }
      console.log(`  SEA freshness badge: ${freshness.detail}`)
    }

    // TIR-2041: the per-checkpoint cards - and the 4-hour history behind them
    // - must be reachable from the canonical drill view. They used to be
    // rendered only by the search view, which unmounts as soon as an airport
    // is picked, so /airport/:code showed no cards at all. This is a
    // deployed-contract check: it only holds once the bundle that carries the
    // fix is live, so it runs on the scheduled smoke
    // (REQUIRE_DEPLOYED_CONTRACT), not on pull requests that probe the
    // currently deployed bundle (same rule as the TIR-377 deep-link check).
    if (REQUIRE_DEPLOYED_CONTRACT) {
      await page.waitForSelector('[data-testid="airport-checkpoints"]', {
        state: 'visible',
        timeout: 60_000,
      })
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="airport-checkpoints-loading"]'),
        { timeout: 60_000 },
      )
      const checkpointCards = await page
        .locator('[data-testid="airport-checkpoints"] article')
        .count()
      if (checkpointCards < 1) {
        fail(`SEA drill view rendered ${checkpointCards} checkpoint cards (expected at least 1)`)
      }
      // A reported checkpoint carries the collapsible 4-hour history. The
      // panel must resolve to a real state (chart, empty or error) instead of
      // staying on its loading skeleton.
      const historyButtons = await page.getByRole('button', { name: '4-hour history' }).count()
      if (historyButtons > 0) {
        await page.getByRole('button', { name: '4-hour history' }).first().click()
        await page.waitForSelector('[data-testid="checkpoint-history-panel"]', {
          state: 'visible',
          timeout: 30_000,
        })
        await page.waitForFunction(
          () => {
            const panel = document.querySelector('[data-testid="checkpoint-history-panel"]')
            return panel && !panel.querySelector('[data-testid="wait-history-loading"]')
          },
          { timeout: 30_000 },
        )
        // TIR-2040: the panel must settle on a terminal state (chart, empty,
        // offline or error) - never linger on the loading skeleton.
        const terminalStates = await page
          .locator(
            '[data-testid="wait-history-chart"], [data-testid="wait-history-empty"], [data-testid="wait-history-error"], [data-testid="wait-history-offline"]',
          )
          .count()
        if (terminalStates < 1) {
          fail('4-hour history never reached a terminal state (chart, empty, offline or error)')
        }
        // TIR-2040: a failing history API must surface the error state instead
        // of an endless loading skeleton. Force the request to fail, reopen the
        // panel and require the error state.
        await page.route('**/api/checkpoints/*/history*', (route) => route.abort('failed'))
        deliberateAbortActive = true
        try {
          const hideHistory = page.getByRole('button', { name: 'Hide history' })
          if (await hideHistory.count()) await hideHistory.first().click()
          await page.getByRole('button', { name: '4-hour history' }).first().click()
          await page.waitForSelector('[data-testid="wait-history-error"]', {
            state: 'visible',
            timeout: 30_000,
          })
          if (await page.locator('[data-testid="wait-history-loading"]').count()) {
            fail('4-hour history stayed in the loading state after the API failed')
          }
        } finally {
          await page.unroute('**/api/checkpoints/*/history*')
          deliberateAbortActive = false
        }
        console.log('  4-hour history: terminal state reached, API failure shows the error state')
      }
      console.log(
        `  SEA checkpoints: ${checkpointCards} card(s), ${historyButtons} history button(s)`,
      )
    }

    // Forecast enrichment must settle: after the batched forecasts call the
    // UI either shows chips (data exists) or has resolved to no skeletons and
    // no crash (data honestly absent).
    const skelDeadline = Date.now() + 45_000
    let skeletons = -1
    for (;;) {
      skeletons = await page.locator('[data-testid="best-time-skeleton"]').count()
      if (skeletons === 0) break
      if (Date.now() > skelDeadline) fail(`${skeletons} best-time skeleton(s) never resolved`)
      await page.waitForTimeout(500)
    }
    const chips = await page.locator('[data-testid="best-time-chip"]').count()
    console.log(`  chips settled: ${chips} chip(s), 0 skeleton(s) left`)
    if (chips > 0) {
      const text = (await page.locator('[data-testid="best-time-chip"]').first().textContent()) ?? ''
      if (!/^Best ~\d+ (AM|PM) · \d+ min$/.test(text.trim())) {
        fail(`chip text off-contract: ${JSON.stringify(text)}`)
      }
    }
    if (REQUIRE_DEPLOYED_CONTRACT) {
      if (seaForecastRequests !== 1) {
        fail(`SEA drill view made ${seaForecastRequests} forecast requests (expected exactly 1)`)
      }
      if (chips < 1) fail('SEA drill view rendered no best-time chip for the 5-report fixture')
      const consensus = await page.locator('[data-testid="crowd-consensus-line"]').count()
      if (consensus < 1) fail('SEA drill view rendered no crowd-consensus line for the 5-report fixture')
    }
    await page.unroute('**/api/airports/SEA/forecasts*')

    // Zero unsupported-airport gap: ATL search yields a result and the drill
    // view it opens carries a working Report entry point (first report
    // anywhere). TIR-405 Task 7 made the airport drill URL-based: picking a
    // search result navigates to /airport/:code instead of staying in the
    // search list, so the report entry point is the detail view's button.
    await openSearchTab(page)
    await page.waitForSelector('#airport-search', { state: 'visible', timeout: 60_000 })
    await page.fill('#airport-search', 'ATL')
    await page.click('text=Hartsfield-Jackson', { timeout: 30_000 })
    await page.waitForURL(/\/airports?\/ATL$/, { timeout: 45_000 })
    await page.waitForSelector('[data-testid="detail-report-button"]', {
      timeout: 45_000,
      state: 'visible',
    })
    console.log('  ATL: search result -> /airport/ATL, detail report button present')

    // TIR-326 companion: the report sheet must offer the airport's real
    // checkpoints so a traveler knows what to report on - the funnel
    // affordance, not a dead end.
    await page.click('[data-testid="detail-report-button"]')
    await page.waitForSelector('[data-testid="checkpoint-picker"]', { timeout: 15_000, state: 'visible' })
    const pickerOptions = await page.locator('[data-testid="checkpoint-picker"] option').allTextContents()
    if (pickerOptions.length < 1) fail('checkpoint picker opened with zero options')
    if (!pickerOptions.some((o) => o.includes('Domestic'))) {
      fail(`checkpoint picker options mismatch ATL data: ${JSON.stringify(pickerOptions.slice(0, 3))}`)
    }
    console.log(`  ATL picker: ${pickerOptions.length} options (write path usable, no report written)`)
    await page.locator('[aria-label="Close"]').click()
    await page.waitForSelector('[data-testid="checkpoint-picker"]', { state: 'detached', timeout: 15_000 })
    if (REQUIRE_DEPLOYED_CONTRACT) await verifyReportSheetLifecycle(page)

    // TIR-377 Task 7 acceptance: a shared airport link must open that
    // airport, not the dashboard shell. The plural /airports/:code form is
    // accepted alongside /airport/:code. This is a deployed-contract check:
    // it only holds once the bundle that carries the route fix is live, so it
    // runs on the scheduled smoke (REQUIRE_DEPLOYED_CONTRACT), not on pull
    // requests that probe the currently deployed bundle.
    if (REQUIRE_DEPLOYED_CONTRACT) {
      await page.goto(`${BASE}/airports/JFK`, { waitUntil: 'networkidle', timeout: 120_000 })
      await page.waitForSelector('#detail-heading', { timeout: 60_000, state: 'visible' })
      const detailHeading = (await page.locator('#detail-heading').textContent()) ?? ''
      if (!detailHeading.includes('JFK')) {
        fail(`plural airport deep link rendered "${detailHeading}" instead of JFK`)
      }
      console.log('  deep link /airports/JFK renders the JFK detail view')

      // TIR-2040: an unknown airport code must render the airport not-found
      // page - not the dashboard shell - and must offer a way back to search.
      await page.goto(`${BASE}/airports/ZZZ`, { waitUntil: 'networkidle', timeout: 120_000 })
      await page.waitForSelector('[data-testid="airport-not-found"]', {
        state: 'visible',
        timeout: 60_000,
      })
      const notFoundHeading =
        (await page.locator('[data-testid="airport-not-found"] h1').textContent()) ?? ''
      if (!notFoundHeading.includes('ZZZ')) {
        fail(`unknown airport rendered "${notFoundHeading}" instead of a ZZZ not-found heading`)
      }
      await page.getByRole('button', { name: 'Search airports' }).click()
      await page.waitForURL(/\/search$/, { timeout: 15_000 })
      await page.waitForSelector('#airport-search', { state: 'visible', timeout: 30_000 })
      console.log('  unknown airport /airports/ZZZ: not-found page with a return to search')

      await page.goto(BASE, { waitUntil: 'networkidle', timeout: 120_000 })
      await page.waitForSelector('#dashboard-filter', { state: 'visible', timeout: 60_000 })
    }

    if (errors.length > 0) fail(`console errors: ${errors.join(' | ')}`)

    // PWA contract (TIR-323 follow-on): the manifest is only half of
    // installability; the shell must keep loading with the network gone -
    // airport WiFi is exactly that. A service worker only caches what it was
    // CONTROLLING during (the first load predates control), so model the real
    // traveler's second visit: activate, reload once online (assets cached
    // under SW control), then reload offline and require the shell to mount.
    await page.waitForFunction(
      () => navigator.serviceWorker?.controller != null,
      { timeout: 30_000 },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    // A reload resets the SPA to the Dashboard tab; re-enter Search & Report.
    await openSearchTab(page)
    // TIR-2008: no default airport anymore - select one, then expect its
    // drill view to mount (the SW-cached shell must render it offline below).
    await page.fill('#airport-search', 'SEA')
    await page.click('#airport-option-0', { timeout: 30_000 })
    await page.waitForURL(/\/airports?\/SEA$/, { timeout: 45_000 })
    await page.waitForSelector('#detail-heading', { state: 'visible', timeout: 60_000 })
    await page.context().setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    // Offline: the SW-cached shell must mount. Navigating the shell offline is
    // the real airport-WiFi assertion; the search UI follows once it is up.
    await openSearchTab(page)
    await page.waitForSelector('#airport-search', { timeout: 30_000 })
    if (REQUIRE_DEPLOYED_CONTRACT) {
      // TIR-2008: with no default airport the bare search view has no offline
      // banner, so select one (the airport list is local) and assert the drill
      // view shows the honest offline state - not a cold start or fake live.
      await page.fill('#airport-search', 'SEA')
      await page.click('#airport-option-0', { timeout: 15_000 })
      await page.waitForURL(/\/airports?\/SEA$/, { timeout: 15_000 })
      await page.getByText(/You (appear to be|are) offline\./i).first().waitFor({
        state: 'visible',
        timeout: 30_000,
      })
      if ((await page.getByText(/Waking up the service/i).count()) > 0) {
        fail('offline state was represented as a cold start')
      }
      if ((await page.getByText('Live', { exact: true }).count()) > 0) {
        fail('offline data was represented as live')
      }
      if ((await page.locator('article').count()) > 0) {
        fail('offline data rendered checkpoint cards without a live response')
      }
    }
    console.log('  offline: shell cached by the SW, mounted with the network down')
    await page.context().setOffline(false)

    // Mobile viewport (TIR-379 acceptance): at 375px the app must still land
    // on the Dashboard, reach Search & Report, and mount the search UI.
    const mobile = await browser.newPage({ viewport: { width: 375, height: 812 } })
    try {
      await mobile.goto(BASE, { waitUntil: 'networkidle', timeout: 120_000 })
      await mobile.waitForSelector('#dashboard-filter', { state: 'visible', timeout: 60_000 })
      await openSearchTab(mobile)
      await mobile.waitForSelector('#airport-search', { state: 'visible', timeout: 60_000 })
      if (REQUIRE_DEPLOYED_CONTRACT) {
        const horizontalOverflow = await mobile.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        if (horizontalOverflow > 1) {
          fail(`mobile viewport overflows horizontally by ${horizontalOverflow}px`)
        }
      }
      console.log('  mobile 375px: dashboard lands, Search & Report reachable, search UI mounts')
    } finally {
      await mobile.close()
    }

    console.log(`[attempt ${n}] all live web checks passed`)
    return
  } finally {
    await browser.close()
  }
}

for (let n = 1; n <= ATTEMPTS; n++) {
  try {
    await attempt(n)
    process.exit(0)
  } catch (err) {
    console.error(`attempt ${n} failed: ${err.message}`)
    if (n < ATTEMPTS) await new Promise((r) => setTimeout(r, ATTEMPT_DELAY_MS))
  }
}
console.error('::error::live web smoke check failed after all attempts')
process.exit(1)
