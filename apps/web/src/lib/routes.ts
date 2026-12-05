export type AppView = 'dashboard' | 'search' | 'airport' | 'reporter'

export interface RouteMatch {
  view: AppView
  airportCode?: string
  // TIR-1779: airport code whose report sheet should open on arrival, set
  // when the URL carries `?report=1` (the recruitment funnel deep link).
  openReport?: string
}

const AIRPORT_ROUTE = /^\/airports?\/([A-Za-z0-9]+)\/?$/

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
  const airport = AIRPORT_ROUTE.exec(path)
  if (airport) {
    const airportCode = airport[1].toUpperCase()
    if (wantsReportSheet(search)) return { view: 'airport', airportCode, openReport: airportCode }
    return { view: 'airport', airportCode }
  }
  return { view: 'dashboard' }
}
