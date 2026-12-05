import { describe, expect, it } from 'vitest'
import { parseRoute } from './routes'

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

  it('falls back to the dashboard for unknown paths', () => {
    expect(parseRoute('/nope')).toEqual({ view: 'dashboard' })
    expect(parseRoute('/airports/')).toEqual({ view: 'dashboard' })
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
})
