import { ApiError, AbortError, isAbortError, NetworkError } from '../api/client'
import { isOffline } from './connectivity'

export { isOffline }

// 3 attempts over ~45s: attempt 1 at t=0, retry after 15s, retry after 30s.
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [15_000, 30_000]

// Wraps an async API call with retry-with-backoff for network-level failures
// (fetch rejected / timeout / abort), which are the signal that the Render API
// instance may be sleeping after a cold start.
//
// Retries ONLY on NetworkError. 4xx/5xx responses (ApiError) surface immediately.
// If the device itself is offline, throws immediately - never shows "waking up"
// for a real network outage.
//
// TIR-1683: an optional caller signal (e.g. the route-level AbortController in
// AirportDetail) makes a cancelled load surface as a normal abort: it never
// enters the retry backoff, and a backoff already underway is cut short.
export async function fetchWithColdStartRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal?.aborted) throw new AbortError()
    try {
      return await fn()
    } catch (err) {
      lastError = err
      // 4xx/5xx application responses are not cold starts - surface immediately
      if (err instanceof ApiError) throw err
      // Only network-level failures (fetch rejected / timeout / abort) can be cold starts
      if (!(err instanceof NetworkError)) throw err
      // A cancelled load is not a cold start - surface the abort immediately
      if (isAbortError(err) || signal?.aborted) throw err
      // A real device outage is not a cold start - keep existing offline behaviour
      if (isOffline()) throw err
      // No more retries left
      if (attempt === MAX_ATTEMPTS - 1) break
      await sleep(RETRY_DELAYS_MS[attempt], signal)
    }
  }
  throw lastError
}

// Backoff sleep that a caller abort cuts short, so an abandoned load never
// keeps a retry timer alive.
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AbortError('Backoff aborted'))
    }
    if (signal?.aborted) {
      clearTimeout(timer)
      reject(new AbortError('Backoff aborted'))
      return
    }
    signal?.addEventListener('abort', onAbort)
  })
}
