import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { StrictMode } from 'react'
import '@testing-library/jest-dom'
import { AirportDetail } from '../src/components/AirportDetail'

// TIR-1683: QA observed (2.5s latency, CDP) that both airport-detail requests
// ran to completion after the user tapped Back, and that the route issued
// wait-stats twice per mount. These tests pin the fix: the detail view scopes
// an AbortController to its load, a new load/unmount aborts the previous
// in-flight request (so a StrictMode double-invoke leaves exactly one flight),
// and a caller abort surfaces as an abort - never as a RequestTimeoutError,
// so the TIR-1663 failure gate is unchanged.

const statsPayload = (name: string) => ({
  airport: 'JFK',
  airportName: name,
  timezone: 'America/New_York',
  sampleSize: 9,
  overall: { averageMinutes: 18, p50Minutes: 16, p90Minutes: 31, sampleSize: 9 },
  byHourOfDay: [],
  byDayOfWeek: [],
  generatedAt: new Date().toISOString(),
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Captures every request's signal; the n-th wait-stats call resolves with a
// distinguishable airport name so "which flight settled" is observable.
// hangBothDetailRequests: hold BOTH detail requests open (QA's exact
// reproduction) instead of only the first wait-stats call.
function trackingFetch(hangFirst: boolean, hangBothDetailRequests = false) {
  const calls: Array<{ url: string; signal: AbortSignal | undefined }> = []
  const hang = (signal: AbortSignal | undefined) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted.', 'AbortError')),
      )
    })
  const impl = (url: string, init?: RequestInit) => {
    const signal = init?.signal ?? undefined
    calls.push({ url, signal })
    const settle = (payload: unknown) =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payload) })
    if (url.includes('/wait-stats')) {
      const n = calls.filter((c) => c.url.includes('/wait-stats')).length
      // First call never settles on its own (held-open edge connection);
      // later calls answer immediately.
      if (hangFirst && n === 1) return hang(signal)
      return settle(statsPayload(n === 1 ? 'First Flight' : `Flight ${n}`))
    }
    if (url.includes('/checkpoints/airport/')) {
      if (hangBothDetailRequests) return hang(signal)
      return settle({ data: [] })
    }
    if (url.includes('/forecasts')) {
      if (hangBothDetailRequests) return hang(signal)
      return settle({ data: { forecasts: [] } })
    }
    return settle({})
  }
  const spy = vi.fn(impl as never)
  return { spy, calls }
}

function renderDetail(strict = false) {
  const tree = (
    <MemoryRouter>
      <AirportDetail code="JFK" onBack={() => {}} />
    </MemoryRouter>
  )
  return strict ? render(<StrictMode>{tree}</StrictMode>) : render(tree)
}

describe('AirportDetail in-flight abort (TIR-1683)', () => {
  it('threads a caller signal into every detail request', async () => {
    const { spy, calls } = trackingFetch(false)
    vi.spyOn(globalThis, 'fetch').mockImplementation(spy)

    renderDetail()

    await act(async () => { await Promise.resolve() })

    const statsCall = calls.find((c) => c.url.includes('/wait-stats'))
    const checkpointsCall = calls.find((c) => c.url.includes('/checkpoints/airport/'))
    const forecastsCall = calls.find((c) => c.url.includes('/forecasts'))
    expect(statsCall?.signal).toBeInstanceOf(AbortSignal)
    expect(checkpointsCall?.signal).toBeInstanceOf(AbortSignal)
    expect(forecastsCall?.signal).toBeInstanceOf(AbortSignal)
  })

  it('aborts in-flight requests when the route unmounts (Back / navigation away)', async () => {
    // In-flight (held-open) requests, exactly the condition QA reproduced with
    // 2.5s latency: both detail requests were still running after Back.
    const { spy, calls } = trackingFetch(true, true)
    vi.spyOn(globalThis, 'fetch').mockImplementation(spy)

    const { unmount } = renderDetail()
    await act(async () => { await Promise.resolve() })
    expect(calls.some((c) => c.signal?.aborted)).toBe(false)

    unmount()
    await act(async () => { await Promise.resolve() })

    const aborted = calls.filter((c) => c.signal?.aborted)
    expect(aborted.length).toBe(calls.length)
  })

  it('retry aborts the previous in-flight request instead of stacking flights', async () => {
    const { spy, calls } = trackingFetch(true)
    vi.spyOn(globalThis, 'fetch').mockImplementation(spy)

    const { rerender } = renderDetail()
    await act(async () => { await Promise.resolve() })
    // First flight is held open (hangFirst); navigating to a new airport code
    // starts a new load, which must abort the previous in-flight request.
    rerender(
      <MemoryRouter>
        <AirportDetail code="LAX" onBack={() => {}} />
      </MemoryRouter>,
    )
    await act(async () => { await Promise.resolve() })

    const statsSignals = calls
      .filter((c) => c.url.includes('/wait-stats'))
      .map((c) => c.signal)
    expect(statsSignals.length).toBeGreaterThanOrEqual(2)
    expect(statsSignals[0]?.aborted).toBe(true)
    expect(statsSignals[statsSignals.length - 1]?.aborted).toBe(false)
  })

  it('StrictMode double-invoke leaves exactly one settled wait-stats flight', async () => {
    const { spy, calls } = trackingFetch(true)
    vi.spyOn(globalThis, 'fetch').mockImplementation(spy)

    renderDetail(true)
    await act(async () => { await Promise.resolve() })

    const statsCalls = calls.filter((c) => c.url.includes('/wait-stats'))
    // StrictMode mounts twice: the first mount's request is aborted by the
    // remount's load, so only the second flight settles.
    expect(statsCalls.length).toBeGreaterThanOrEqual(2)
    const aborted = statsCalls.filter((c) => c.signal?.aborted).length
    const live = statsCalls.filter((c) => !c.signal?.aborted).length
    expect(aborted).toBe(1)
    expect(live).toBe(1)

    // The settled flight renders - not the aborted one.
    expect(screen.getByText(/Flight 2/)).toBeDefined()
    expect(screen.queryByText(/First Flight/)).toBeNull()
  })

  it('an aborted flight never renders the API-failure card', async () => {
    const { spy } = trackingFetch(true)
    vi.spyOn(globalThis, 'fetch').mockImplementation(spy)

    const { rerender } = renderDetail()
    await act(async () => { await Promise.resolve() })

    rerender(
      <MemoryRouter>
        <AirportDetail code="LAX" onBack={() => {}} />
      </MemoryRouter>,
    )
    await act(async () => { await Promise.resolve() })

    // The aborted JFK flight must not surface as a failure (no "Could not
    // load stats"), and the new flight's data renders instead.
    expect(screen.queryByText(/Could not load stats/)).toBeNull()
    expect(screen.getByText(/Flight 2/)).toBeDefined()
  })
})