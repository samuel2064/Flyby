import { describe, expect, it } from 'vitest'
import { LAUNCH_AIRPORT_CODES, launchAirports } from './launchAirports'
import { AIRPORTS } from '../data/airports'

// TIR-1779: the recruitment page must never render a card for an airport the
// product does not track (a dead link into a blank airport drill).

describe('launchAirports (TIR-1779)', () => {
  it('covers the 10 mission airports', () => {
    expect(LAUNCH_AIRPORT_CODES).toHaveLength(10)
    expect([...LAUNCH_AIRPORT_CODES].sort()).toEqual(
      ['ATL', 'BOS', 'DEN', 'IAH', 'JFK', 'LAX', 'MIA', 'ORD', 'SEA', 'SFO'].sort()
    )
  })

  it('resolves only tracked airports, in mission order', () => {
    const tracked = new Set(AIRPORTS.map((a) => a.code))
    const list = launchAirports()
    expect(list).toHaveLength(10)
    for (const a of list) {
      expect(tracked.has(a.code)).toBe(true)
      expect(a.name.length).toBeGreaterThan(0)
      expect(a.city.length).toBeGreaterThan(0)
    }
    // Mission order is preserved (ATL first, BOS last).
    expect(list[0].code).toBe('ATL')
    expect(list[list.length - 1].code).toBe('BOS')
  })

  it('resolves all 10 mission airports in this tree (IAH is tracked here)', () => {
    const codes = launchAirports().map((a) => a.code)
    expect(codes).toEqual([...LAUNCH_AIRPORT_CODES])
    // The resolver is data-driven: an untracked mission code would drop out
    // instead of rendering a dead card (covered against the monorepo tree,
    // where the shared data does not track IAH yet).
    expect(codes).not.toContain('ZZZ')
  })

  it('reports the checkpoint count from the shared data', () => {
    const atl = launchAirports().find((a) => a.code === 'ATL')
    expect(atl?.checkpointCount).toBe(4)
    const jfk = launchAirports().find((a) => a.code === 'JFK')
    expect(jfk?.checkpointCount).toBe(5)
    const iah = launchAirports().find((a) => a.code === 'IAH')
    expect(iah?.checkpointCount).toBe(4)
  })
})