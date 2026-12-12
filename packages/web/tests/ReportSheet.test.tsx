import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import '@testing-library/jest-dom'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ReportSheet } from '../src/components/ReportSheet'

const originalFetch = globalThis.fetch

beforeEach(() => {
  vi.restoreAllMocks()
  globalThis.fetch = vi.fn()
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('ReportSheet (checkpoint picker / first-report flow)', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<ReportSheet open={false} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('shows the checkpoint picker when no fixed checkpoint is given', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(screen.getByTestId('checkpoint-picker')).toBeInTheDocument()
    expect(screen.getByText('Report wait time')).toBeInTheDocument()
    expect(screen.getByText('JFK · Main')).toBeInTheDocument()
  })

  it('does not show the checkpoint picker when a fixed checkpoint is given', () => {
    render(<ReportSheet open={true} airportCode="JFK" checkpoint="Terminal 4 Security" onClose={() => {}} onReported={() => {}} />)
    expect(screen.queryByTestId('checkpoint-picker')).toBeNull()
    expect(screen.getByText('JFK · Terminal 4 Security')).toBeInTheDocument()
  })

  it('disables submit when no checkpoint is available', () => {
    render(<ReportSheet open={true} airportCode="ZZZ" onClose={() => {}} onReported={() => {}} />)
    const button = screen.getByRole('button', { name: /Pick a checkpoint first/i })
    expect(button).toBeDisabled()
  })

  it('submits a report and calls onReported', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ id: 'rep-1', airport: 'JFK', checkpoint: 'Main', waitMinutes: 15, receivedAt: '2026-09-23T12:00:00Z' }),
    } as Response)

    const onReported = vi.fn()
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={onReported} />)

    // Select a wait time
    fireEvent.click(screen.getByRole('radio', { name: /^15$/ }))
    // Submit
    fireEvent.click(screen.getByRole('button', { name: /Submit report/i }))

    await waitFor(() => {
      expect(onReported).toHaveBeenCalled()
    })

    // TIR-1663: every apiFetch call now carries an AbortSignal so a held-open
    // connection cannot strand the request forever.
    expect(fetch).toHaveBeenCalledWith('/api/wait-times/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: 15 }),
      signal: expect.any(AbortSignal),
      // TIR-1796: never serve an API response out of the HTTP cache.
      cache: 'no-store',
    })
  })

  it('shows the submitted confirmation after reporting', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ id: 'rep-1', airport: 'JFK', checkpoint: 'Main', waitMinutes: 15, receivedAt: '2026-09-23T12:00:00Z' }),
    } as Response)

    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)

    fireEvent.click(screen.getByRole('radio', { name: /^15$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Submit report/i }))

    await waitFor(() => {
      expect(screen.getByText(/Thanks! Your report is live./)).toBeInTheDocument()
    })

    await waitFor(() => {
      expect(screen.getByText(/Thanks! Your report is live./)).toHaveAttribute('role', 'status')
    })
  })

  it('labels the "60" preset as 60 not 60+', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(screen.getByRole('radio', { name: /^60$/ })).toBeInTheDocument()
  })

  it('validates custom minutes range and shows inline error', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }))
    const input = screen.getByLabelText(/Custom wait time in minutes/i)
    fireEvent.change(input, { target: { value: '999' } })
    expect(screen.getByText(/Enter 1–120 minutes/)).toBeInTheDocument()
  })

  // The trust contract: the number in the field is the number that gets
  // reported. An out-of-range custom value used to leave the submit button
  // enabled and sent the previously selected preset (15) while the field
  // showed 999.
  it('blocks the submit while the custom value is out of range', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }))
    const input = screen.getByLabelText(/Custom wait time in minutes/i)
    fireEvent.change(input, { target: { value: '999' } })

    expect(screen.getByRole('button', { name: /Enter a valid wait time/i })).toBeDisabled()
  })

  it('blocks the submit while the custom field is empty', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }))

    expect(screen.getByRole('button', { name: /Enter a valid wait time/i })).toBeDisabled()
    expect(screen.getByText(/Enter 1–120 minutes/)).toBeInTheDocument()
  })

  it('never submits a number other than the typed custom value', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ id: 'rep-1', airport: 'JFK', checkpoint: 'Main', waitMinutes: 45, receivedAt: '2026-09-23T12:00:00Z' }),
    } as Response)
    globalThis.fetch = fetchMock

    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }))
    const input = screen.getByLabelText(/Custom wait time in minutes/i)
    fireEvent.change(input, { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: /Submit report/i }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
    expect(body.waitMinutes).toBe(45)
  })

  it('announces lane options as a radiogroup', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(screen.getByRole('radiogroup', { name: /Security lane/i })).toBeInTheDocument()
  })

  it('renders presets up to 120 minutes', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(screen.getByRole('radio', { name: /^90$/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^120$/ })).toBeInTheDocument()
  })

  it('resets form state when reopened after a prior report', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ id: 'rep-1', airport: 'JFK', checkpoint: 'Main', waitMinutes: 15, receivedAt: '2026-09-23T12:00:00Z' }),
    } as Response)

    const { rerender } = render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)

    // Select a non-default preset
    fireEvent.click(screen.getByRole('radio', { name: /^120$/ }))

    // Toggle closed then open via prop; form should reset - and TIR-2019 says
    // the reset state is "nothing picked", not a default preset.
    rerender(<ReportSheet open={false} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    rerender(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)

    expect(screen.getByRole('radio', { name: /^120$/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('radio', { name: /^15$/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('button', { name: /Pick a wait time/i })).toBeDisabled()
  })

  // TIR-2019 (P2 finding 20) / TIR-2017: the biased report dialog. A
  // preselected wait value skews every report toward the default and
  // misreports the queue the traveler actually stood in. The reporter must
  // explicitly pick the wait time before the report can be submitted.
  it('preselects no wait time and keeps submit disabled until one is picked', () => {
    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)

    // No preset is pre-checked.
    for (const option of ['5', '10', '15', '20', '30', '45', '60', '90', '120']) {
      expect(screen.getByRole('radio', { name: new RegExp(`^${option}$`) })).toHaveAttribute('aria-checked', 'false')
    }
    expect(screen.getByRole('radio', { name: /Custom/i })).toHaveAttribute('aria-checked', 'false')

    // The submit button names the missing step and stays disabled.
    expect(screen.getByRole('button', { name: /Pick a wait time/i })).toBeDisabled()
    expect(screen.getByText(/Pick a wait time to see the estimated traffic level/i)).toBeInTheDocument()

    // An explicit pick unlocks the submit.
    fireEvent.click(screen.getByRole('radio', { name: /^15$/ }))
    expect(screen.getByRole('button', { name: /Submit report/i })).toBeEnabled()
    expect(screen.getByRole('radio', { name: /^15$/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('never submits a report without an explicit wait-time selection', () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock

    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)

    // Nothing picked: the submit is disabled and the API is never called.
    const submit = screen.getByRole('button', { name: /Pick a wait time/i })
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// The focus bookkeeping used to live in state, which put the effect's own
// dependency in its dependency array: every re-run captured the focused
// element back into state, re-triggering the effect. The loop never settled -
// the sheet burned CPU, focus ping-ponged between the trigger and the dialog,
// and the post-submit auto-close timer never got to run, so the sheet stayed
// open over its own confirmation.
describe('ReportSheet focus management (no re-render loop)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('restores focus to the element that opened the sheet when it closes', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const { rerender } = render(
      <ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />
    )
    const dialog = screen.getByRole('dialog')
    expect(document.activeElement).toBe(dialog)

    rerender(<ReportSheet open={false} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('keeps focus inside the dialog when the form re-renders', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    render(<ReportSheet open={true} airportCode="JFK" onClose={() => {}} onReported={() => {}} />)
    const dialog = screen.getByRole('dialog')

    // A form update re-renders the sheet. Focus must stay in the dialog
    // instead of being yanked back to the trigger by a runaway effect.
    fireEvent.click(screen.getByRole('radio', { name: /^120$/ }))
    expect(dialog.contains(document.activeElement)).toBe(true)
    trigger.remove()
  })

  it('closes itself two seconds after a successful report', async () => {
    vi.useFakeTimers()
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ id: 'rep-1', airport: 'JFK', checkpoint: 'Main', waitMinutes: 15, receivedAt: '2026-09-23T12:00:00Z' }),
    } as Response)

    const onClose = vi.fn()
    render(<ReportSheet open={true} airportCode="JFK" onClose={onClose} onReported={() => {}} />)

    fireEvent.click(screen.getByRole('radio', { name: /^15$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Submit report/i }))

    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText(/Thanks! Your report is live./)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
