import { AIRPORTS } from '../data/airports'
import type { AirportSummary } from '../api/summary'

export type AppView =
  | 'dashboard'
  | 'search'
  | 'airport'
  | 'reporter'
  | 'about'
  | 'privacy'
  | 'terms'
  | 'contact'
  | 'notFound'

export interface RouteMatch {
  view: AppView
  airportCode?: string
  // TIR-1804: the attempted path on a not-found match, so the view can show
  // the traveler which link is wrong or stale.
  pathname?: string
  // TIR-1779: airport code whose report sheet should open on arrival, set
  // when the URL carries `?report=1` (the recruitment funnel deep link).
  openReport?: string
}

const AIRPORT_ROUTE = /^\/airports?\/([A-Za-z0-9]+)\/?$/

// TIR-2004: static information pages, each at its canonical path. Listed
// here (not inline in parseRoute) so the App footer can reuse the same
// path list without the two drifting apart.
export const INFO_PATHS: ReadonlyArray<readonly [string, AppView]> = [
  ['/about', 'about'],
  ['/privacy', 'privacy'],
  ['/terms', 'terms'],
  ['/contact', 'contact'],
]

// TIR-1779: `?report=1` on an airport route opens the 10-second report sheet
// on arrival — the link the Reddit/Instagram funnel shares. Only the exact
// flag counts; anything else (absent, report=0, report=true) is ignored.
function wantsReportSheet(search: string): boolean {
  const query = search.replace(/^\?/, '')
  if (!query) return false
  return new URLSearchParams(query).get('report') === '1'
}

export function parseRoute(pathname: string, search = ''): RouteMatch {
  const path = pathname.trim() || '/'
  // TIR-1779: the reporter recruitment landing page (the /join path matches
  // the converged tree so social links work in both repos).
  if (path === '/join' || path === '/join/' || path === '/reporter' || path === '/reporter/') {
    return { view: 'reporter' }
  }
  if (path === '/search' || path === '/search/') return { view: 'search' }
  // TIR-2004: static info pages (about / privacy / terms / contact).
  for (const [infoPath, infoView] of INFO_PATHS) {
    if (path === infoPath || path === `${infoPath}/`) return { view: infoView }
  }
  // TIR-1804: the root is the dashboard explicitly now that the fallthrough
  // is notFound, so `/` never depends on fallthrough behaviour.
  if (path === '/' || path === '') return { view: 'dashboard' }
  const airport = AIRPORT_ROUTE.exec(path)
  if (airport) {
    const airportCode = airport[1].toUpperCase()
    if (!AIRPORTS.some((candidate) => candidate.code === airportCode)) {
      return { view: 'notFound', pathname: path, airportCode }
    }
    if (wantsReportSheet(search)) return { view: 'airport', airportCode, openReport: airportCode }
    return { view: 'airport', airportCode }
  }
  // TIR-1804: unknown or stale deep links (e.g. /checkpoint/:id, which only
  // exists in the converged tree) must not silently render the dashboard.
  // They get a not-found view that explains itself and links back.
  return { view: 'notFound', pathname: path }
}

export function resolveAirportSummary(
  code: string,
  summaries: AirportSummary[],
): AirportSummary | null {
  const airportCode = code.trim().toUpperCase()
  const airport = AIRPORTS.find((candidate) => candidate.code === airportCode)
  if (!airport) return null

  const summary = summaries.find((candidate) => candidate.airport === airportCode)
  if (summary) return summary

  return {
    airport: airport.code,
    airportName: airport.name,
    timezone: airport.timezone,
    latestWaitMinutes: null,
    latestReportedAt: null,
    reportAgeMinutes: null,
    sampleSize: 0,
    trend: null,
  }
}
