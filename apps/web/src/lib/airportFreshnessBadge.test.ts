import { describe, expect, it } from 'vitest'
// @ts-expect-error - plain ESM module shared with the live smoke script.
import { classifyAirportFreshnessBadge } from '../../scripts/airportFreshnessBadge.mjs'

// TIR-2123: the airport drill renders the freshness badge next to the report
// count it prints. The badge must never deny reports while the page shows
// them - that contradiction is the defect QA reported.
describe('classifyAirportFreshnessBadge (TIR-2123)', () => {
  it('flags a badge that denies reports while the page prints them', () => {
    const result = classifyAirportFreshnessBadge({
      badgeText: 'Waiting for first report',
      reportCount: 10,
    })
    expect(result.state).toBe('contradiction')
    expect(result.resolved).toBe(false)
    expect(result.detail).toContain('Waiting for first report')
    expect(result.detail).toContain('10 crowd report(s)')
  })

  it('accepts a waiting badge when the page reports no reports', () => {
    const result = classifyAirportFreshnessBadge({
      badgeText: 'Waiting for first report',
      reportCount: 0,
    })
    expect(result.state).toBe('no-reports')
    expect(result.resolved).toBe(true)
  })

  it('accepts a live or historical badge next to a report count', () => {
    for (const badgeText of ['Live now', 'Historical']) {
      const result = classifyAirportFreshnessBadge({ badgeText, reportCount: 3 })
      expect(result.state).toBe('data')
      expect(result.resolved).toBe(true)
    }
  })

  it('stays silent when the badge or the report count is missing', () => {
    expect(classifyAirportFreshnessBadge({ badgeText: '', reportCount: 4 }).resolved).toBe(true)
    expect(classifyAirportFreshnessBadge({ reportCount: null }).resolved).toBe(true)
  })
})
