import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchWithColdStartRetry, isOffline } from './coldStart'
import { AbortError, ApiError, isAbortError, NetworkError } from '../api/client'

// Node < 21 has no global `navigator`, so never touch it directly: the
// browser build always has one, CI may not.
const globalRef = globalThis as unknown as { navigator?: { onLine: boolean } }
const hadNavigator = Boolean(globalRef.navigator)
const originalOnLine = globalRef.navigator
  ? Object.getOwnPropertyDescriptor(globalRef.navigator, 'onLine')
  : undefined

function setOnLine(value: boolean) {
  if (!globalRef.navigator) {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
      writable: true,
    })
  }
  Object.defineProperty(globalRef.navigator as { onLine: boolean }, 'onLine', {
    value,
    configurable: true,
  })
}

beforeEach(() => {
  setOnLine(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (originalOnLine && globalRef.navigator) {
    Object.defineProperty(globalRef.navigator, 'onLine', originalOnLine)
  } else if (!hadNavigator && globalRef.navigator) {
    delete globalRef.navigator
  }
})

describe('isOffline', () => {
  it('returns false when navigator.onLine is true', () => {
    expect(isOffline()).toBe(false)
  })

  it('returns true when navigator.onLine is false', () => {
    setOnLine(false)
    expect(isOffline()).toBe(true)
  })
})

describe('fetchWithColdStartRetry', () => {
  it('returns the result on first success', async () => {
    const fn = vi.fn().mockResolvedValue('data')
    const result = await fetchWithColdStartRetry(fn)
    expect(result).toBe('data')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('retries on NetworkError and succeeds on second attempt', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new NetworkError('fail', new TypeError('fetch failed')))
      .mockResolvedValue('data')

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    setTimeoutSpy.mockImplementation((cb: unknown) => {
      ;(cb as () => void)()
      return 0 as unknown as ReturnType<typeof setTimeout>
    })

    const result = await fetchWithColdStartRetry(fn)
    expect(result).toBe('data')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

    setTimeoutSpy.mockRestore()
  })

  it('throws ApiError immediately without retry', async () => {
    const fn = vi.fn().mockRejectedValue(new ApiError(500, 'server error'))
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await expect(fetchWithColdStartRetry(fn)).rejects.toBeInstanceOf(ApiError)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(setTimeoutSpy).not.toHaveBeenCalled()

    setTimeoutSpy.mockRestore()
  })

  it('does not retry when device is offline', async () => {
    setOnLine(false)
    const fn = vi.fn().mockRejectedValue(new NetworkError('fail', new TypeError('fetch failed')))
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await expect(fetchWithColdStartRetry(fn)).rejects.toBeInstanceOf(NetworkError)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(setTimeoutSpy).not.toHaveBeenCalled()

    setTimeoutSpy.mockRestore()
  })

  it('retries up to 3 times then throws the last error', async () => {
    const error = new NetworkError('fail', new TypeError('fetch failed'))
    const fn = vi.fn().mockRejectedValue(error)

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    setTimeoutSpy.mockImplementation((cb: unknown) => {
      ;(cb as () => void)()
      return 0 as unknown as ReturnType<typeof setTimeout>
    })

    await expect(fetchWithColdStartRetry(fn)).rejects.toBe(error)
    expect(fn).toHaveBeenCalledTimes(3)
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2)

    setTimeoutSpy.mockRestore()
  })

  // TIR-1683: a cancelled load (route change) must surface as a normal abort,
  // never as a cold start that keeps retrying.
  it('surfaces a caller abort immediately without retrying', async () => {
    const controller = new AbortController()
    controller.abort()
    const fn = vi.fn().mockResolvedValue('data')
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await expect(fetchWithColdStartRetry(fn, controller.signal)).rejects.toBeInstanceOf(AbortError)
    expect(fn).not.toHaveBeenCalled()
    expect(setTimeoutSpy).not.toHaveBeenCalled()

    setTimeoutSpy.mockRestore()
  })

  it('treats a fetch rejection carrying an AbortError as a cancellation, not a cold start', async () => {
    const controller = new AbortController()
    const abortErr = new NetworkError('Network request failed', new DOMException('aborted', 'AbortError'))
    const fn = vi.fn().mockRejectedValue(abortErr)
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await expect(fetchWithColdStartRetry(fn, controller.signal)).rejects.toBe(abortErr)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(setTimeoutSpy).not.toHaveBeenCalled()

    setTimeoutSpy.mockRestore()
  })

  it('cuts a retry backoff short when the caller aborts mid-sleep', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const error = new NetworkError('fail', new TypeError('fetch failed'))
    const fn = vi.fn().mockRejectedValue(error)

    const pending = fetchWithColdStartRetry(fn, controller.signal).catch((err) => err)
    // First attempt failed; the 15s backoff is running.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fn).toHaveBeenCalledTimes(1)

    controller.abort()
    await vi.advanceTimersByTimeAsync(15_000)

    const err = await pending
    expect(isAbortError(err)).toBe(true)
    expect(fn).toHaveBeenCalledTimes(1) // the aborted load never retried
    vi.useRealTimers()
  })
})
