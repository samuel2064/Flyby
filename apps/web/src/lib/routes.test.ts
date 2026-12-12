import { describe, expect, it } from 'vitest'
import { parseRoute, resolveAirportSummary } from './routes'
import type { AirportSummary } from '../api/summary'

describe('parseRoute', () => {
  it('maps the root path to the dashboard', () => {
    expect(parseRoute('/')).toEqual({ view: 'dashboard' })
    expect(parseRoute('')).toEqual({ view: 'dashboard' })
  })

  it('maps the search path to the search view', () => {
    expect(parseRoute('/search')).toEqual({ view: 'search' })
    expect(parseRoute('/search/')).toEqual({ view: 'search' })
  })

  it('maps the singular airport path to the airport view', () => {
    expect(parseRoute('/airport/JFK')).toEqual({ view: 'airport', airportCode: 'JFK' })
  })

  it('accepts the plural airport path so shared /airports/JFK links work', () => {
    expect(parseRoute('/airports/JFK')).toEqual({ view: 'airport', airportCode: 'JFK' })
    expect(parseRoute('/airports/JFK/')).toEqual({ view: 'airport', airportCode: 'JFK' })
  })

  it('uppercases the airport code', () => {
    expect(parseRoute('/airports/jfk')).toEqual({ view: 'airport', airportCode: 'JFK' })
  })

  // TIR-1804 tripwire: the fallthrough must be notFound, never dashboard.
  // A silent dashboard fallthrough hid wrong/stale deep links behind the
  // dashboard with HTTP 200 and no explanation.
  it('falls back to the not-found view for unknown paths', () => {
    expect(parseRoute('/nope')).toEqual({ view: 'notFound', pathname: '/nope' })
    expect(parseRoute('/airports/')).toEqual({ view: 'notFound', pathname: '/airports/' })
  })

  it('renders not-found (not the dashboard) for checkpoint deep links that only exist in the converged tree', () => {
    expect(parseRoute('/checkpoint/ckpt-sea-1')).toEqual({
      view: 'notFound',
      pathname: '/checkpoint/ckpt-sea-1',
    })
    expect(parseRoute('/checkpoint/sea-main')).toEqual({
      view: 'notFound',
      pathname: '/checkpoint/sea-main',
    })
    expect(parseRoute('/checkpoint/1')).toEqual({ view: 'notFound', pathname: '/checkpoint/1' })
    expect(parseRoute('/nonsense')).toEqual({ view: 'notFound', pathname: '/nonsense' })
  })

  it('keeps the dashboard for the root path only', () => {
    expect(parseRoute('/')).toEqual({ view: 'dashboard' })
    expect(parseRoute('')).toEqual({ view: 'dashboard' })
    expect(parseRoute('/', '?report=1')).toEqual({ view: 'dashboard' })
  })

  it('maps the reporter recruitment paths to the reporter view (TIR-1779)', () => {
    expect(parseRoute('/join')).toEqual({ view: 'reporter' })
    expect(parseRoute('/join/')).toEqual({ view: 'reporter' })
    expect(parseRoute('/reporter')).toEqual({ view: 'reporter' })
  })

  it('opens the report sheet on arrival for ?report=1 on an airport route (TIR-1779)', () => {
    expect(parseRoute('/airports/SEA', '?report=1')).toEqual({
      view: 'airport',
      airportCode: 'SEA',
      openReport: 'SEA',
    })
    // Plural/singular and lowercase codes keep working with the flag.
    expect(parseRoute('/airport/atl', '?report=1')).toEqual({
      view: 'airport',
      airportCode: 'ATL',
      openReport: 'ATL',
    })
    // Real funnel links carry campaign params alongside the flag.
    expect(parseRoute('/airports/SEA', '?report=1&utm_source=reddit')).toEqual({
      view: 'airport',
      airportCode: 'SEA',
      openReport: 'SEA',
    })
    // The raw search string without the leading '?' also parses.
    expect(parseRoute('/airports/SEA', 'report=1')).toEqual({
      view: 'airport',
      airportCode: 'SEA',
      openReport: 'SEA',
    })
  })

  it('only opens the sheet for the exact report=1 flag', () => {
    expect(parseRoute('/airports/SEA', '?report=0')).toEqual({ view: 'airport', airportCode: 'SEA' })
    expect(parseRoute('/airports/SEA', '?report=true')).toEqual({ view: 'airport', airportCode: 'SEA' })
    expect(parseRoute('/airports/SEA')).toEqual({ view: 'airport', airportCode: 'SEA' })
  })

  it('ignores the report flag anywhere but an airport route', () => {
    expect(parseRoute('/', '?report=1')).toEqual({ view: 'dashboard' })
    expect(parseRoute('/search', '?report=1')).toEqual({ view: 'search' })
    expect(parseRoute('/join', '?report=1')).toEqual({ view: 'reporter' })
  })

  // TIR-2004: each static info page has a canonical path; trailing slashes
  // are tolerated like the other views.
  it('maps the static info pages to their views (TIR-2004)', () => {
    expect(parseRoute('/about')).toEqual({ view: 'about' })
    expect(parseRoute('/about/')).toEqual({ view: 'about' })
    expect(parseRoute('/privacy')).toEqual({ view: 'privacy' })
    expect(parseRoute('/privacy/')).toEqual({ view: 'privacy' })
    expect(parseRoute('/terms')).toEqual({ view: 'terms' })
    expect(parseRoute('/terms/')).toEqual({ view: 'terms' })
    expect(parseRoute('/contact')).toEqual({ view: 'contact' })
    expect(parseRoute('/contact/')).toEqual({ view: 'contact' })
  })

  it('keeps unknown paths not-found even when they start like an info page', () => {
    expect(parseRoute('/about-us')).toEqual({ view: 'notFound', pathname: '/about-us' })
    expect(parseRoute('/privacy-policy')).toEqual({
      view: 'notFound',
      pathname: '/privacy-policy',
    })
  })

  it('routes unknown airport codes to the airport not-found view (TIR-2040)', () => {
    expect(parseRoute('/airports/ZZZ')).toEqual({
      view: 'notFound',
      pathname: '/airports/ZZZ',
      airportCode: 'ZZZ',
    })
    expect(parseRoute('/airport/zzz')).toEqual({
      view: 'notFound',
      pathname: '/airport/zzz',
      airportCode: 'ZZZ',
    })
  })

  it('never opens the report sheet for an unknown airport code (TIR-2040)', () => {
    expect(parseRoute('/airports/ZZZ', '?report=1')).toEqual({
      view: 'notFound',
      pathname: '/airports/ZZZ',
      airportCode: 'ZZZ',
    })
  })
})

describe('resolveAirportSummary', () => {
  const summary: AirportSummary = {
    airport: 'SEA',
    airportName: 'Seattle-Tacoma International',
    timezone: 'America/Los_Angeles',
    latestWaitMinutes: 12,
    latestReportedAt: '2026-01-01T00:00:00.000Z',
    reportAgeMinutes: 30,
    sampleSize: 4,
    trend: {
      direction: 'up',
      currentAverageMinutes: 12,
      previousAverageMinutes: 10,
      currentSampleSize: 2,
      previousSampleSize: 2,
      windowHours: 4,
    },
  }

  it('returns the API summary when the airport has one', () => {
    expect(resolveAirportSummary('SEA', [summary])).toEqual(summary)
  })

  it('falls back to a zero-report summary when the API has no data for a known airport', () => {
    expect(resolveAirportSummary('SEA', [])).toEqual({
      airport: 'SEA',
      airportName: 'Seattle-Tacoma International',
      timezone: 'America/Los_Angeles',
      latestWaitMinutes: null,
      latestReportedAt: null,
      reportAgeMinutes: null,
      sampleSize: 0,
      trend: null,
    })
  })

  it('returns null for an unknown airport code', () => {
    expect(resolveAirportSummary('ZZZ', [])).toBeNull()
  })
})
