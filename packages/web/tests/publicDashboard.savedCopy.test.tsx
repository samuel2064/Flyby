import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PublicDashboard, DASHBOARD_SUMMARY_CACHE_KEY } from '../src/components/PublicDashboard'

// The dashboard keeps a copy of the last successful summary so a cold start
// or an offline airport still shows something useful. That copy is a copy of
// an earlier response: nobody has confirmed the readings in it since it was
// taken, so it must never claim to be live.
//
// The bug this pins: offline (or after a failed refresh) the dashboard kept
// the "Live now" badge and the "Live now (n)" group for airports whose report
// was minutes old, because the freshness state was computed from the report
// timestamp alone and knew nothing about where the data came from. A traveler
// on airport WiFi was told a wait time was live when it was a saved reading.

vi.mock('../src/api/summary', () => ({
  getWaitTimesSummary: vi.fn(),
}))

import { getWaitTimesSummary } from '../src/api/summary'

const mockedSummary = vi.mocked(getWaitTimesSummary)

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000).toISOString()

function summaryRow(overrides: Record<string, unknown> = {}) {
  return {
    airport: 'JFK',
    airportName: 'John F Kennedy International',
    timezone: 'America/New_York',
    latestWaitMinutes: 12,
    latestReportedAt: minutesAgo(4),
    reportAgeMinutes: 4,
    sampleSize: 6,
    trend: null,
    ...overrides,
  }
}

function seedSavedCopy() {
  window.localStorage.setItem(
    DASHBOARD_SUMMARY_CACHE_KEY,
    JSON.stringify({
      cachedAt: Date.now(),
      value: { airports: [summaryRow()], airportCount: 1 },
    }),
  )
}

beforeEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('a saved copy is never presented as live', () => {
  it('labels a reading from the saved copy "Last known" when the refresh fails', async () => {
    seedSavedCopy()
    mockedSummary.mockRejectedValue(new Error('offline'))

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-freshness-badge')).toHaveTextContent('Last known')
    })
    expect(screen.queryByTestId('dashboard-freshness-badge')?.textContent).not.toBe('Live now')
    expect(screen.getByText(/showing the last saved copy/i)).toBeInTheDocument()
    expect(screen.getByText(/Could not refresh/i)).toBeInTheDocument()
  })

  it('titles the saved-copy group "Last known reports" instead of "Live now"', async () => {
    seedSavedCopy()
    mockedSummary.mockRejectedValue(new Error('offline'))

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText(/^Last known reports \(1\)$/)).toBeInTheDocument()
    })
    expect(screen.queryByText(/^Live now/)).not.toBeInTheDocument()
  })

  it('keeps "Live now" for a reading that came from a live response', async () => {
    mockedSummary.mockResolvedValue({
      airports: [summaryRow()],
      airportCount: 1,
    } as never)

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-freshness-badge')).toHaveTextContent('Live now')
    })
    expect(screen.getByText(/^Live now \(1\)$/)).toBeInTheDocument()
  })
})
