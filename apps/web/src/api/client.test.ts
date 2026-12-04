import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  apiFetch,
  AbortError,
  ApiError,
  isAbortError,
  NetworkError,
  RequestTimeoutError,
  DEFAULT_API_TIMEOUT_MS,
} from './client'

const originalFetch = globalThis.fetch

beforeEach(() => {
  globalThis.fetch = vi.fn() as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// A held-open edge connection: rejects only when the client aborts, never
// settles on its own (TIR-1663).
function neverSettlingFetch() {
  return vi.fn((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }),
  ) as unknown as typeof fetch
}

describe('apiFetch', () => {
  it('throws NetworkError when fetch rejects (network failure / cold start)', async () => {
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(
      new TypeError('Failed to fetch'),
    )

    await expect(apiFetch('/api/wait-times/summary')).rejects.toBeInstanceOf(NetworkError)
  })

  it('throws ApiError when the response is not ok (4xx/5xx)', async () => {
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(null, { status: 500, statusText: 'Internal Server Error' }),
    )

    await expect(apiFetch('/api/wait-times/summary')).rejects.toBeInstanceOf(ApiError)
  })

  it('parses JSON on successful response', async () => {
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    )

    const result = await apiFetch<{ ok: boolean }>('/api/health')
    expect(result).toEqual({ ok: true })
  })

  // TIR-1663: a request that never settles must abort at the client-side
  // budget instead of stranding a route on an infinite loading state.
  it('rejects with RequestTimeoutError when the request never settles', async () => {
    vi.useFakeTimers()
    globalThis.fetch = neverSettlingFetch()

    const pending = apiFetch('/api/airports/JFK/wait-stats')
    // Attach immediately so the rejection is never momentarily unhandled.
    const settled = pending.catch((err) => err)
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS)
    await expect(settled).resolves.toBeInstanceOf(RequestTimeoutError)
  })

  it('treats the timeout as a NetworkError subclass so the cold-start retry still applies', async () => {
    vi.useFakeTimers()
    globalThis.fetch = neverSettlingFetch()

    const pending = apiFetch('/api/airports/JFK/wait-stats', undefined, 5_000)
    const settled = pending.catch((err) => err)
    await vi.advanceTimersByTimeAsync(5_000)
    const err = await settled
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as RequestTimeoutError).timeoutMs).toBe(5_000)
  })

  it('rethrows a caller-supplied abort instead of masking it as a timeout', async () => {
    const controller = new AbortController()
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }),
    ) as unknown as typeof fetch

    const pending = apiFetch('/api/test', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(NetworkError)
    await expect(pending.catch((err) => (err as NetworkError).cause)).resolves.toMatchObject({
      name: 'AbortError',
    })
  })

  // TIR-1683: the navigation-abort path must be recognisable as a
  // cancellation (and not a timeout) by the callers that swallow it.
  it('surfaces a caller-supplied abort as an abort, not a RequestTimeoutError', async () => {
    const controller = new AbortController()
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }),
    ) as unknown as typeof fetch

    const pending = apiFetch('/api/test', { signal: controller.signal }).catch((err) => err)
    controller.abort()
    const err = await pending
    expect(err).not.toBeInstanceOf(RequestTimeoutError)
    expect(isAbortError(err)).toBe(true)
  })

  it('AbortError is a NetworkError carrying an AbortError cause', () => {
    const err = new AbortError()
    expect(err).toBeInstanceOf(NetworkError)
    expect(isAbortError(err)).toBe(true)
    expect((err.cause as Error).name).toBe('AbortError')
  })

  it('isAbortError is false for timeouts, HTTP and generic errors', () => {
    expect(isAbortError(new RequestTimeoutError(30_000))).toBe(false)
    expect(isAbortError(new ApiError(500, null))).toBe(false)
    expect(isAbortError(new NetworkError('Network request failed', new TypeError('failed')))).toBe(
      false,
    )
    expect(isAbortError('nope')).toBe(false)
  })

  it('aborts the underlying fetch when the caller signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    let fetchSignal: AbortSignal | null | undefined
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) => {
      fetchSignal = init?.signal
      return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
    }) as unknown as typeof fetch

    const pending = apiFetch('/api/test', { signal: controller.signal }).catch((err) => err)
    const err = await pending
    expect(isAbortError(err)).toBe(true)
    expect(fetchSignal?.aborted).toBe(true)
  })
})
