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

export const DEFAULT_MAX_RETRIES = 3
export const RETRY_BACKOFF_BASE_MS = 250

const RETRYABLE_STATUS = new Set([502, 503, 504])
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD'])

export interface ClientCacheEntry<T> {
  cachedAt: number
  value: T
}

export function readClientCache<T>(
  key: string,
  maxAgeMs: number,
  now: number = Date.now(),
): ClientCacheEntry<T> | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ClientCacheEntry<T>>
    if (
      typeof parsed?.cachedAt !== 'number' ||
      !Number.isFinite(parsed.cachedAt) ||
      !('value' in parsed)
    ) {
      return null
    }
    const age = now - parsed.cachedAt
    if (age < 0 || age > maxAgeMs) return null
    return { cachedAt: parsed.cachedAt, value: parsed.value as T }
  } catch {
    return null
  }
}

export function writeClientCache<T>(
  key: string,
  value: T,
  now: number = Date.now(),
): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify({ cachedAt: now, value }))
  } catch {
    return
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

function isTransientFailure(err: unknown): boolean {
  if (err instanceof RequestTimeoutError) return false
  return err instanceof Error && err.name !== 'AbortError'
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort)
  })
}

async function fetchOnce(
  path: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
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
      cache: 'no-store',
      ...init,
      signal: controller.signal,
      headers: init?.headers,
    })
  } catch (err) {
    if (timedOut) throw new RequestTimeoutError(timeoutMs)
    throw err
  } finally {
    clearTimeout(timer)
    if (callerSignal) callerSignal.removeEventListener('abort', forwardAbort)
  }
  return response
}

export async function fetchWithRetry(
  path: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_API_TIMEOUT_MS,
): Promise<Response> {
  const callerSignal = init?.signal ?? undefined
  const method = (init?.method ?? 'GET').toUpperCase()
  const maxAttempts = IDEMPOTENT_METHODS.has(method) ? 1 + DEFAULT_MAX_RETRIES : 1

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetchOnce(path, init, timeoutMs)
      if (
        !RETRYABLE_STATUS.has(response.status) ||
        attempt + 1 >= maxAttempts
      ) {
        return response
      }
      await response.body?.cancel()
    } catch (err) {
      if (isAbortError(err)) throw err
      if (!isTransientFailure(err) || attempt + 1 >= maxAttempts) throw err
    }
    await sleepAbortable(RETRY_BACKOFF_BASE_MS * 2 ** attempt, callerSignal)
  }

  throw new Error('API request retry loop exited unexpectedly')
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_API_TIMEOUT_MS,
): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(init?.headers ?? {}),
  }
  const response = await fetchWithRetry(path, { ...init, headers }, timeoutMs)
  if (!response.ok) {
    let body: unknown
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
