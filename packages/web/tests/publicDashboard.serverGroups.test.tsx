import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PublicDashboard } from '../src/components/PublicDashboard'

// The API classifies every airport with one shared freshness cutoff and ships
// the result as `groups` plus a per-row `freshnessCategory` (TIR-2360). The
// dashboard renders the server's grouping so the API and the UI can never
// disagree about what is live; responses from an older deployment (no groups)
// still fall back to the client-side classifier.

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

beforeEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('the dashboard renders the server freshness groups', () => {
  it('puts an airport in the group the API classified it into', async () => {
    const row = summaryRow({ freshnessCategory: 'historical' })
    mockedSummary.mockResolvedValue({
      airports: [row],
      airportCount: 1,
      groups: { live: [], historical: [row], waiting: [] },
    } as never)

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText(/^Historical reports \(1\)$/)).toBeInTheDocument()
    })
    expect(screen.queryByText(/^Live now/)).not.toBeInTheDocument()
    expect(screen.getByTestId('dashboard-freshness-badge')).toHaveTextContent('Historical')
  })

  it('keeps a waiting airport out of the live and historical groups', async () => {
    const row = summaryRow({ airport: 'BOS', latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 })
    mockedSummary.mockResolvedValue({
      airports: [row],
      airportCount: 1,
      groups: { live: [], historical: [], waiting: [row] },
    } as never)

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText(/^Waiting for first report \(1\)$/)).toBeInTheDocument()
    })
    expect(screen.queryByText(/^Live now/)).not.toBeInTheDocument()
  })

  it('falls back to the client classifier when the API sends no groups', async () => {
    mockedSummary.mockResolvedValue({
      airports: [summaryRow()],
      airportCount: 1,
    } as never)

    render(<PublicDashboard onSelectAirport={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText(/^Live now \(1\)$/)).toBeInTheDocument()
    })
    expect(screen.getByTestId('dashboard-freshness-badge')).toHaveTextContent('Live now')
  })
})
