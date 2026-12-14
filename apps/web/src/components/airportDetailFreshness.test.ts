import { describe, expect, it } from 'vitest'
import airportDetailSource from './AirportDetail.tsx?raw'

// TIR-2123: the airport drill renders the freshness badge next to the
// statistics from the page's own wait-stats payload. The summary row is a
// mount-time snapshot, so a badge derived from it alone can claim "waiting
// for first report" next to a freshly rendered report count. These tripwires
// fail if the component ever goes back to the summary-only badge.
describe('airport detail freshness badge (TIR-2123)', () => {
  it('derives the badge from the page stats payload, not the summary row alone', () => {
    expect(airportDetailSource).toContain('statsReportedAt: stats?.latestReportedAt')
    expect(airportDetailSource).toContain('sampleSize: stats?.sampleSize')
    expect(airportDetailSource).toContain('airportFreshness(')
  })

  it('never renders the badge from the summary timestamp', () => {
    expect(airportDetailSource).not.toContain('freshnessState(summary.latestReportedAt')
    expect(airportDetailSource).not.toContain('state={freshnessState(')
  })

  it('renders the resolved freshness state and the matching observation line', () => {
    expect(airportDetailSource).toContain('state={freshness.state}')
    expect(airportDetailSource).toContain('formatObservationTime(freshness.latestReportedAt)')
    expect(airportDetailSource).toContain('formatAge(freshness.latestReportedAt)')
  })
})
