import { describe, expect, it } from 'vitest'
import appSource from '../App.tsx?raw'
import dashboardSource from '../components/Dashboard.tsx?raw'
import airportDetailSource from '../components/AirportDetail.tsx?raw'
import summarySource from '../api/summary.ts?raw'
import liveRefreshSource from '../hooks/useLiveRefresh.ts?raw'

// TIR-2035: "Each polling cycle sends only necessary requests to
// /api/wait-times/summary and /api/health."
//
// The defect class this guards is duplicate polling: two consumers asking for
// the same aggregate at the same time, a timer per view instead of a timer per
// route, or a health ping riding along with every refresh. The deployed
// smoke (scripts/live-web-smoke.mjs) measures the traffic; these source
// guards fail the build the moment the shape that makes it duplicate comes
// back.

// Every source file, as raw text.
const rawModules = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

function sourceFiles(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(rawModules).filter(([path]) => !/\.test\.tsx?$/.test(path)),
  )
}

describe('TIR-2035: the app never polls /api/health', () => {
  it('has no /api/health call in any non-test source file', () => {
    const offenders = Object.entries(sourceFiles()).filter(([, source]) =>
      source.includes('/api/health'),
    )
    expect(offenders).toEqual([])
  })
})

describe('TIR-2035: the summary is fetched through one sharing helper', () => {
  it('routes both summary consumers through getWaitTimesSummary', () => {
    expect(appSource).toContain('getWaitTimesSummary()')
    expect(dashboardSource).toContain('getWaitTimesSummary()')
  })

  it('shares the in-flight request and releases it once it settles', () => {
    expect(summarySource).toContain('pendingSummary')
    expect(summarySource).toMatch(/if \(!pendingSummary\)/)
    expect(summarySource).toMatch(/finally\(\(\) => \{ pendingSummary = null \}\)/)
  })
})

describe('TIR-2035: one timer per polling route', () => {
  it('gives the dashboard exactly one 60s timer', () => {
    expect(dashboardSource.match(/setInterval\(/g) ?? []).toHaveLength(1)
    expect(dashboardSource).toMatch(/const AUTO_REFRESH_MS = 60_000/)
  })

  it('skips the dashboard refresh while the device is offline', () => {
    expect(dashboardSource).toContain('if (!online) return')
  })

  it('never starts a timer in the app shell', () => {
    expect(appSource).not.toMatch(/setInterval\(/)
    // The shell loads the summary once per mount - the effect is not
    // re-triggered by a timer.
    expect(appSource).toMatch(
      /useEffect\(\(\) => \{\s*void loadSummaries\(\)\s*\}, \[loadSummaries\]\)/,
    )
  })

  it('gives the airport drill exactly one 60s refresh cycle', () => {
    expect(airportDetailSource.match(/useLiveRefresh\(/g) ?? []).toHaveLength(1)
    expect(liveRefreshSource).toMatch(/const REFRESH_MS = 60_000/)
  })
})

describe('TIR-2035: one request per endpoint per cycle', () => {
  it('refreshes the drill view with one stats request and one wait-times request', () => {
    const start = airportDetailSource.indexOf('const refresh = useCallback')
    const end = airportDetailSource.indexOf('useLiveRefresh(refresh)')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const refreshBody = airportDetailSource.slice(start, end)
    expect(refreshBody.match(/getAirportWaitStats\(/g) ?? []).toHaveLength(1)
    expect(refreshBody.match(/getWaitTimes\(/g) ?? []).toHaveLength(1)
  })
})
