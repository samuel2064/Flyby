import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PublicDashboard } from '../src/components/PublicDashboard'

// TIR-1757 D-5: the dashboard error card rendered "Could not load the
// dashboard." with no announcement hook. The only live region on the page
// was the status line, which goes EMPTY on error, so the failure was silent
// to a screen reader (live surface sweep, 2026-12-04). AirportDetail already
// announces its failure card with role="alert"; the public dashboard must
// match it, and this test pins that.

vi.mock('../src/api/summary', () => ({
  getWaitTimesSummary: vi.fn(),
}))

import { getWaitTimesSummary } from '../src/api/summary'

const mockedSummary = vi.mocked(getWaitTimesSummary)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PublicDashboard error announcement (TIR-1757 D-5)', () => {
  it('announces the error card with role="alert" when the summary request fails', async () => {
    mockedSummary.mockRejectedValue(new Error('network down'))

    render(<PublicDashboard onSelectAirport={() => {}} />)

    expect(await screen.findByText('Could not load the dashboard.')).toBeInTheDocument()
    const card = screen.getByRole('alert')
    expect(card).toHaveTextContent('Could not load the dashboard.')
    expect(card).toHaveTextContent('Retry')
  })

  it('the error card is the only element carrying role="alert" in the failure state', async () => {
    mockedSummary.mockRejectedValue(new Error('503'))

    const { container } = render(<PublicDashboard onSelectAirport={() => {}} />)
    await screen.findByText('Could not load the dashboard.')

    const alerts = container.querySelectorAll('[role="alert"]')
    expect(alerts.length).toBe(1)
    expect(alerts[0]).toHaveTextContent('Could not load the dashboard.')
  })
})