#!/usr/bin/env node
/**
 * TIR-1683 deterministic browser verification (zero writes, no prod traffic).
 *
 * QA observed on the deployed route (2.5s latency, CDP): both airport-detail
 * requests ran to completion after Back, and the detail route issued
 * wait-stats twice. This harness reproduces that exact condition against a
 * LOCAL fixture API (never the live API) and asserts the fixed behaviour:
 *
 *   1. one `wait-stats` request per mount of /airport/:code
 *   2. navigating away (Back) aborts the in-flight detail requests
 *      (protocol-level `net::ERR_ABORTED`, not a settled response)
 *   3. the healthy path still renders stats (success path unchanged)
 *   4. the TIR-1663 failure gate still recovers: HTTP 500 -> error card,
 *      Retry loads stats once the fixture is healthy again
 *
 * Usage:
 *   node apps/web/scripts/tir1683-abort-verify.mjs
 *
 * The script builds apps/web against the fixture base URL, serves the build
 * with `vite preview`, drives a real Chromium at the QA mobile viewport, and
 * exits non-zero if any criterion fails. dist/ is gitignored; nothing here
 * writes to any environment but the local machine.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

// .../apps/web (this script lives in apps/web/scripts)
const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url))

const FIXTURE_PORT = Number(process.env.TIR1683_FIXTURE_PORT || 4599)
const PREVIEW_PORT = Number(process.env.TIR1683_PREVIEW_PORT || 4600)
const LATENCY_MS = Number(process.env.TIR1683_LATENCY_MS || 2500)
const FIXTURE_BASE = `http://127.0.0.1:${FIXTURE_PORT}`
const PREVIEW_BASE = `http://127.0.0.1:${PREVIEW_PORT}`

const fail = (msg) => {
  console.error(`::error::${msg}`)
  process.exitCode = 1
}

// --- fixture API (deterministic; parity with the live shapes, no DB) -------
const summary = {
  airports: [
    {
      airport: 'JFK',
      airportName: 'John F. Kennedy International',
      timezone: 'America/New_York',
      latestWaitMinutes: 18,
      latestReportedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      sampleSize: 42,
      trend: null,
    },
  ],
  airportCount: 1,
}

const stats = (airport = 'JFK') => ({
  airport,
  airportName: 'John F. Kennedy International',
  timezone: 'America/New_York',
  sampleSize: 42,
  overall: { averageMinutes: 18, p50Minutes: 16, p90Minutes: 31, sampleSize: 42 },
  byHourOfDay: [],
  byDayOfWeek: [],
  generatedAt: new Date().toISOString(),
})

// Fixture modes: 'healthy' answers after the latency; 'hold' never settles
// (the held-open edge connection QA reproduced); 'http500' answers 500.
let mode = 'healthy'
let fixtureServer = null

function startFixture() {
  return new Promise((resolve) => {
fixtureServer = createServer((req, res) => {
    const url = new URL(req.url, FIXTURE_BASE)
    // The preview origin differs from the fixture origin, so the fixture is
    // CORS-open (local-only; no prod traffic ever reaches it).
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors)
      res.end()
      return
    }
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...cors })
      res.end(JSON.stringify(body))
    }
      const route = () => {
        if (url.pathname === '/api/wait-times/summary') {
          return send(200, summary)
        }
        if (url.pathname === '/api/airports/JFK/wait-stats') {
          if (mode === 'http500') return send(500, { message: 'fixture error' })
          return send(200, stats())
        }
        if (url.pathname === '/api/checkpoints/airport/JFK') {
          return send(200, { data: [] })
        }
        return send(404, { message: 'not found' })
      }
      // QA's reproduction held the DETAIL requests open (2.5s latency, then
      // run to completion after Back). The summary must answer, or the SPA
      // never reaches the detail view at all. Only the detail requests are
      // held open: never respond, never close - the request stays in flight
      // until the client aborts it (or its own timeout budget fires).
      if (mode === 'hold' && url.pathname.startsWith('/api/airports/')) return
      // The summary is app-boot data and answers immediately in every mode;
      // only the detail requests carry the injected latency.
      const latency = url.pathname === '/api/wait-times/summary' ? 0 : LATENCY_MS
      setTimeout(route, latency)
    })
    fixtureServer.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
}

// --- build + preview --------------------------------------------------------
function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: WEB_ROOT,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true,
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(out))))
  })
}

async function waitForPort(port, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' })
      return true
    } catch {
      await delay(500)
    }
  }
  return false
}

// --- the verification itself ------------------------------------------------
async function main() {
  await startFixture()
  console.log(`fixture API on ${FIXTURE_BASE} (latency ${LATENCY_MS}ms, mode ${mode})`)

  const webRoot = WEB_ROOT
  console.log('building apps/web against the fixture base URL...')
  await run('npm', ['run', 'build'], {
    VITE_API_BASE_URL: FIXTURE_BASE,
  })

  const preview = spawn(
    'npx',
    ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: webRoot, env: { ...process.env }, stdio: 'ignore', shell: true },
  )
  try {
    if (!(await waitForPort(PREVIEW_PORT))) throw new Error('vite preview did not start')
    await verify()
  } finally {
    preview.kill()
    fixtureServer.close()
  }
}

async function verify() {
  const browser = await chromium.launch()
  const results = []
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`)
  }

  // 1 + 2: held-open detail requests; Back must abort them.
  {
    mode = 'hold'
    const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
    const page = await context.newPage()
    const statsRequests = []
    page.on('request', (r) => {
      if (r.url().includes('/wait-stats')) statsRequests.push({ url: r.url(), failed: false })
    })
    page.on('requestfinished', (r) => {
      if (r.url().includes('/wait-stats')) {
        const entry = statsRequests.find((s) => s.url === r.url() && !s.settled)
        if (entry) entry.settled = true
      }
    })
    page.on('requestfailed', (r) => {
      if (r.url().includes('/wait-stats')) {
        const entry = statsRequests.find((s) => s.url === r.url())
        if (entry) entry.failed = r.failure()?.errorText ?? 'failed'
      }
    })

    await page.goto(`${PREVIEW_BASE}/airport/JFK`, { waitUntil: 'domcontentloaded' })
    // The detail route's waking copy proves the load effect ran while the
    // fixture holds the request open (scoped to the detail view; the
    // dashboard renders the same copy on the landing view).
    await page.getByText(/Loading JFK stats/).waitFor({ timeout: 15_000 })
    await delay(300) // let any duplicate mount request issue
    record('one wait-stats request per mount', statsRequests.length === 1,
      `${statsRequests.length} request(s) issued on mount`)

    // QA's exact interaction: tap Back while the requests are in flight.
    await page.getByRole('button', { name: /All airports/ }).click()
    await page.waitForURL(`${PREVIEW_BASE}/`, { timeout: 10_000 })
    await delay(500)
    const aborted = statsRequests.filter((s) => /ERR_ABORTED/.test(s.failed)).length
    const settled = statsRequests.filter((s) => s.settled).length
    record('Back aborts the in-flight wait-stats request',
      aborted === statsRequests.length && settled === 0,
      `${aborted}/${statsRequests.length} aborted at protocol level, ${settled} settled`)

    await context.close()
  }

  // 3: healthy path renders the stats (success path unchanged).
  {
    mode = 'healthy'
    const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
    const page = await context.newPage()
    await page.goto(`${PREVIEW_BASE}/airport/JFK`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: /JFK/ }).waitFor({ timeout: 15_000 })
    await page.getByText('Average').waitFor({ timeout: 5_000 })
    record('healthy path renders the airport stats', true, 'heading + Average stat visible')
    await context.close()
  }

  // 4: TIR-1663 failure gate unchanged - 500 -> recoverable error + Retry.
  {
    mode = 'http500'
    const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
    const page = await context.newPage()
    await page.goto(`${PREVIEW_BASE}/airport/JFK`, { waitUntil: 'domcontentloaded' })
    await page.getByText(/Could not load stats/).waitFor({ timeout: 20_000 })
    record('API failure still renders the recoverable error card', true)

    mode = 'healthy'
    await page.getByRole('button', { name: 'Retry' }).click()
    await page.getByRole('heading', { name: /JFK/ }).waitFor({ timeout: 15_000 })
    record('Retry recovers once the API is healthy again', true)
    await context.close()
  }

  await browser.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length > 0) {
    fail(`${failed.length} check(s) failed`)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})