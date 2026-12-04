const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'https://flyby-api.onrender.com'

export { API_BASE_URL }

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown
  // 429s carry Retry-After; the lib extracts a countdown from it.
  readonly retryAfterSeconds: number | null

  constructor(status: number, body: unknown, retryAfterSeconds: number | null = null) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    this.retryAfterSeconds = retryAfterSeconds
  }
}

// Thrown when the fetch itself fails at the network level (rejected promise,
// timeout, abort) - as opposed to an HTTP 4xx/5xx application response which
// surfaces as ApiError. Network errors are the signal that the Render API
// instance may be sleeping (cold start).
export class NetworkError extends Error {
  readonly cause: unknown

  constructor(message: string, cause?: unknown) {
    super(message)
    this.name = 'NetworkError'
    this.cause = cause
  }
}

// Client-side budget for a single API call (TIR-1663): a held-open edge
// connection never settles, which used to strand API-backed routes on an
// infinite loading state. Every apiFetch call aborts after this budget.
export const DEFAULT_API_TIMEOUT_MS = 30_000

// A request that never settled within the budget. Extends NetworkError so the
// cold-start retry loop (fetchWithColdStartRetry) treats it as a retryable
// network-level failure rather than an API response.
export class RequestTimeoutError extends NetworkError {
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(`API request timed out after ${timeoutMs} ms`)
    this.name = 'RequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

// A request cancelled by a caller-supplied signal (TIR-1683): a route change,
// an abandoned load. Distinct from RequestTimeoutError - a cancelled load is
// not a cold start, so it must never trigger the retry backoff.
export class AbortError extends NetworkError {
  constructor(message = 'Request aborted') {
    super(message, new DOMException('The operation was aborted.', 'AbortError'))
    this.name = 'AbortError'
  }
}

// True when err is a cancellation (caller-supplied signal), not a timeout.
export function isAbortError(err: unknown): boolean {
  if (err instanceof AbortError) return true
  const cause = (err as NetworkError | undefined)?.cause
  return cause instanceof Error && cause.name === 'AbortError'
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_API_TIMEOUT_MS,
): Promise<T> {
  // A held-open connection must never strand a route: abort after the budget.
  // A caller-supplied signal still aborts normally and is not masked as a
  // timeout.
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
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
  } catch (err) {
    if (timedOut) throw new RequestTimeoutError(timeoutMs)
    throw new NetworkError('Network request failed', err)
  } finally {
    clearTimeout(timer)
    if (callerSignal) callerSignal.removeEventListener('abort', forwardAbort)
  }
  if (!response.ok) {
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    const retryHeader = response.headers.get('Retry-After')
    const retryAfterSeconds =
      response.status === 429 && retryHeader !== null && /^\d+$/.test(retryHeader.trim())
        ? parseInt(retryHeader.trim(), 10)
        : null
    throw new ApiError(response.status, body, retryAfterSeconds)
  }
  return (await response.json()) as T
}
