import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom'
import { AirportDetail } from '../src/components/AirportDetail'
import { DEFAULT_API_TIMEOUT_MS } from '../src/api/client'

// TIR-1663: the checkpoint detail route had no API-failure state. When the
// wait-stats / checkpoint requests never settled (held-open edge connection),
// the route sat on "Loading JFK stats…" forever - no timeout, no error branch,
// no retry. These tests lock the gate: a client-side budget turns every request
// into a terminal state, and failure renders the recoverable error card.

const stats = {
  airport: 'JFK',
  airportName: 'John F. Kennedy International Airport',
  timezone: 'America/New_York',
  sampleSize: 9,
  overall: { averageMinutes: 18, p50Minutes: 16, p90Minutes: 31, sampleSize: 9 },
  byHourOfDay: [],
  byDayOfWeek: [],
  generatedAt: new Date().toISOString(),
}

const checkpoints = [
  {
    id: 'ck-jfk-1',
    airportCode: 'JFK',
    airportName: 'John F. Kennedy International Airport',
    code: 'JFK-T4',
    name: 'Terminal 4 Security',
    terminal: '4',
    latestWaitTimeMinutes: 12,
    latestReportedAt: new Date().toISOString(),
    source: 'crowd',
    reportType: 'in_line',
    accuracy: 0.8,
    estimatedWaitTimeMinutes: 12,
  },
]

// A held-open connection: rejects only when the client aborts, never settles
// on its own - the exact condition QA reproduced on staging.
function hangForever() {
  return vi.fn((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }),
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function renderDetail() {
  return render(
    <MemoryRouter>
      <AirportDetail code="JFK" onBack={() => {}} />
    </MemoryRouter>,
  )
}

describe('AirportDetail API-failure gate (TIR-1663)', () => {
  it('shows the cold-start copy while the stats request is pending', async () => {
    vi.useFakeTimers()
    const fetchSpy = hangForever()
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy as never)
    renderDetail()

    expect(
      screen.getByText(/Waking up the service — this can take a few seconds on first load\. Loading JFK stats/),
    ).toBeDefined()
    expect(screen.queryByText(/Could not load stats/)).toBeNull()
  })

  it('aborts a never-settling stats request and renders the recoverable error card', async () => {
    vi.useFakeTimers()
    const fetchSpy = hangForever()
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy as never)
    renderDetail()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS)
    })

    expect(screen.getByText(/Could not load stats for JFK\./)).toBeDefined()
    expect(screen.getByText(/The request timed out\. The API may be waking up\./)).toBeDefined()
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry).toBeDefined()
    expect(screen.queryByText(/Loading JFK stats/)).toBeNull()
    // All gated endpoints were aborted (wait-stats + checkpoints + forecasts).
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('retries from the error card and recovers when the API answers', async () => {
    vi.useFakeTimers()
    let calls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(((url: string, init?: RequestInit) => {
      const call = (calls += 1)
      if (call <= 3) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      }
      const payload = url.includes('/wait-stats')
        ? stats
        : url.includes('/checkpoints/airport/')
          ? { data: checkpoints }
          : { data: { forecasts: [] } }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: () => Promise.resolve(payload),
      } as Response)
    }) as never)
    renderDetail()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS)
    })
    expect(screen.getByText(/Could not load stats for JFK\./)).toBeDefined()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    })

    expect(screen.getByText(/Based on 9 crowd reports/)).toBeDefined()
    expect(screen.queryByText(/Could not load stats for JFK\./)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('names an explicit HTTP status when the API answers non-2xx', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      headers: new Headers(),
      json: () => Promise.resolve({ message: 'cold' }),
    } as Response)
    renderDetail()

    expect(await screen.findByText(/Could not load stats for JFK\./)).toBeDefined()
    expect(screen.getByText(/The API responded with an error \(HTTP 500\)\./)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
  })

  it('retries a transient 503 before surfacing the failure', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      headers: new Headers(),
      json: () => Promise.resolve({ message: 'cold' }),
    } as Response)
    renderDetail()

    expect(await screen.findByText(/Could not load stats for JFK\./, undefined, {
      timeout: 5000,
    })).toBeDefined()
    expect(screen.getByText(/The API responded with an error \(HTTP 503\)\./)).toBeDefined()
    // The stats request was retried before the error card appeared.
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(3)
  })

  it('says the airport does not exist when the API answers 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      headers: new Headers(),
      json: () => Promise.resolve({ error: 'Airport not found' }),
    } as Response)
    renderDetail()

    // A 404 is not a transient failure: "try again in a moment" would be a
    // promise the app cannot keep.
    expect(await screen.findByText(/couldn't find that airport/i)).toBeDefined()
    expect(screen.getByText(/ZZZ|JFK isn't in Flyby yet/)).toBeDefined()
    expect(screen.queryByText(/Could not load stats/)).toBeNull()
    expect(screen.queryByText(/Try again in a moment/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    // A way out, and no action the API cannot complete.
    expect(screen.getByRole('button', { name: /Search airports/i })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Report a wait time' })).toBeNull()
  })

  it('keeps the success path unchanged when both requests succeed', async () => {    let calls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(((_url: string) => {
      const call = (calls += 1)
      const payload = call === 1 ? stats : { data: checkpoints }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: () => Promise.resolve(payload),
      } as Response)
    }) as never)
    renderDetail()

    expect(await screen.findByText(/Based on 9 crowd reports/)).toBeDefined()
    expect(screen.getByText('Terminal 4 Security')).toBeDefined()
    expect(screen.queryByText(/Could not load stats/)).toBeNull()
  })

  it('hides only the checkpoint section when the checkpoint request times out', async () => {
    vi.useFakeTimers()
    let calls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(((_url: string, init?: RequestInit) => {
      calls += 1
      if (calls === 1) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: () => Promise.resolve(stats),
        } as Response)
      }
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    }) as never)
    renderDetail()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS)
    })

    // Stats still render; the auxiliary checkpoint list is simply absent.
    expect(screen.getByText(/Based on 9 crowd reports/)).toBeDefined()
    expect(screen.queryByTestId('checkpoint-links')).toBeNull()
    expect(screen.queryByText(/Could not load stats/)).toBeNull()
  })
})