import { describe, it, expect, vi } from 'vitest'
import { singleFlight, __resetFlightsForTest } from './singleFlight'

// A run() that only settles when told to, so tests control flight lifetime.
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// A run() that behaves like a fetch: rejects on abort, never settles otherwise.
function neverSettling(signal: AbortSignal): Promise<string> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError')),
    )
  })
}

describe('singleFlight', () => {
  it('runs one request for concurrent callers and shares the result', async () => {
    __resetFlightsForTest()
    const d = deferred<string>()
    const run = vi.fn(() => d.promise)

    const a = singleFlight('JFK', run)
    const b = singleFlight('JFK', run)
    expect(run).toHaveBeenCalledTimes(1)

    d.resolve('stats')
    await expect(a.promise).resolves.toBe('stats')
    await expect(b.promise).resolves.toBe('stats')
  })

  it('passes the flight signal so callers can observe cancellation', async () => {
    __resetFlightsForTest()
    const d = deferred<string>()
    let seen: AbortSignal | undefined
    const run = vi.fn((signal: AbortSignal) => {
      seen = signal
      return d.promise
    })

    const a = singleFlight('JFK', run)
    expect(seen).toBeInstanceOf(AbortSignal)
    expect(seen?.aborted).toBe(false)

    a.release()
    expect(seen?.aborted).toBe(true)

    d.resolve('late result')
    await expect(a.promise).resolves.toBe('late result')
  })

  it('aborts the underlying request when the last caller releases', async () => {
    __resetFlightsForTest()
    let seen: AbortSignal | undefined
    // A real fetch rejects when its signal aborts and never settles otherwise.
    const run = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          seen = signal
          signal.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          )
        }),
    )

    const a = singleFlight('JFK', run)
    const settled = a.promise.catch((err) => err)
    a.release()
    expect(seen?.aborted).toBe(true)

    const err = await settled
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).name).toBe('AbortError')
  })

  it('keeps the request alive while at least one caller remains', async () => {
    __resetFlightsForTest()
    let seen: AbortSignal | undefined
    const d = deferred<string>()
    const run = vi.fn((signal: AbortSignal) => {
      seen = signal
      return d.promise
    })

    const a = singleFlight('JFK', run)
    const b = singleFlight('JFK', run)
    a.release()
    expect(seen?.aborted).toBe(false)

    d.resolve('stats')
    await expect(b.promise).resolves.toBe('stats')
  })

  it('starts a fresh request after the previous flight was cancelled', async () => {
    __resetFlightsForTest()
    const run = vi.fn(neverSettling)

    const a = singleFlight('JFK', run)
    const aSettled = a.promise.catch(() => {})
    a.release()
    expect(run).toHaveBeenCalledTimes(1)

    // The cancelled entry must not be joined by a new caller.
    const b = singleFlight('JFK', run)
    expect(run).toHaveBeenCalledTimes(2)
    const bSettled = b.promise.catch(() => {})
    b.release()
    await Promise.all([aSettled, bSettled])
  })

  it('starts a fresh request after the previous flight settled', async () => {
    __resetFlightsForTest()
    const run = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second')

    const a = singleFlight('JFK', run)
    await expect(a.promise).resolves.toBe('first')

    const b = singleFlight('JFK', run)
    await expect(b.promise).resolves.toBe('second')
  })

  it('does not share across different keys', async () => {
    __resetFlightsForTest()
    const run = vi.fn().mockResolvedValue('stats')

    const a = singleFlight('JFK', run)
    const b = singleFlight('ATL', run)
    expect(run).toHaveBeenCalledTimes(2)
    await Promise.all([a.promise, b.promise])
  })

  it('release is idempotent per caller', async () => {
    __resetFlightsForTest()
    let seen: AbortSignal | undefined
    const d = deferred<string>()
    const run = vi.fn((signal: AbortSignal) => {
      seen = signal
      return d.promise
    })

    const a = singleFlight('JFK', run)
    const b = singleFlight('JFK', run)
    a.release()
    a.release()
    a.release()
    expect(seen?.aborted).toBe(false)

    b.release()
    expect(seen?.aborted).toBe(true)
    d.resolve('unused')
    await a.promise.catch(() => {})
    await b.promise.catch(() => {})
  })
})