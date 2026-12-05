export type AppView = 'dashboard' | 'search' | 'airport' | 'reporter'

export interface RouteMatch {
  view: AppView
  airportCode?: string
}

const AIRPORT_ROUTE = /^\/airports?\/([A-Za-z0-9]+)\/?$/

export function parseRoute(pathname: string): RouteMatch {
  const path = pathname.trim() || '/'
  // TIR-1779: the reporter recruitment landing page (the /join path matches
  // the converged tree so social links work in both repos).
  if (path === '/join' || path === '/join/' || path === '/reporter' || path === '/reporter/') {
    return { view: 'reporter' }
  }
  if (path === '/search' || path === '/search/') return { view: 'search' }
  const airport = AIRPORT_ROUTE.exec(path)
  if (airport) return { view: 'airport', airportCode: airport[1].toUpperCase() }
  return { view: 'dashboard' }
}
