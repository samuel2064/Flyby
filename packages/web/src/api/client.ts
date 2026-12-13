import { apiUrl } from '../lib/apiUrl'

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown
  readonly retryAfterSeconds: number | null

  constructor(status: number, body: unknown, retryAfterSeconds: number | null = null) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    this.retryAfterSeconds = retryAfterSeconds
  }
}

// Client-side budget for a single API call (TIR-1663): a held-open edge
// connection (sleeping Render instance, flaky network) never settles, which
// used to leave API-backed routes on an infinite loading state. Every apiFetch
// call aborts after this budget and rejects with RequestTimeoutError so the
// caller can render a recoverable error state instead of hanging.
export const DEFAULT_API_TIMEOUT_MS = 30_000

// A request that never settled within the client-side budget. Distinct from
// ApiError (the API answered) and from a plain fetch rejection (the network
// refused), so callers can copy the "may be waking up" wording.
export class RequestTimeoutError extends Error {
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(`API request timed out after ${timeoutMs} ms`)
    this.name = 'RequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_API_TIMEOUT_MS,
): Promise<T> {
  // Honour a caller-supplied signal: it still aborts the request; only the
  // absence of a caller abort after the budget turns into RequestTimeoutError.
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1, timeoutMs))

  const callerSignal = init?.signal
  const forwardAbort = () => controller.abort()
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort()
    else callerSignal.addEventListener('abort', forwardAbort)
  }

  let response: Response
  try {
    response = await fetch(apiUrl(path), {
      // TIR-1796: never serve a live wait time out of the HTTP cache. The API
      // can answer GETs with `Cache-Control: public, max-age=60`, which made
      // an SSE-triggered refetch re-render a pre-report value as if it were
      // current. no-store keeps the network authoritative; the offline path
      // is the service worker's job (it serves its own cache only offline).
      cache: 'no-store',
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
  } catch (err) {
    if (timedOut) throw new RequestTimeoutError(timeoutMs)
    throw err
  } finally {
    clearTimeout(timer)
    if (callerSignal) callerSignal.removeEventListener('abort', forwardAbort)
  }
  if (!response.ok) {
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = null
    }
    const retryHeader = response.headers?.get('Retry-After')
    const retryAfterSeconds =
      response.status === 429 && retryHeader !== null && /^\d+$/.test(retryHeader.trim())
        ? parseInt(retryHeader.trim(), 10)
        : null
    throw new ApiError(response.status, body, retryAfterSeconds)
  }
  return (await response.json()) as T
}
