import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  apiFetch,
  ApiError,
  DEFAULT_MAX_RETRIES,
  RequestTimeoutError,
  RETRY_BACKOFF_BASE_MS,
} from '../src/api/client'

// TIR-2148: cold-start safety net. Render's free tier can briefly 502 or drop
// the connection while an instance wakes, so idempotent GETs retry transient
// failures with capped exponential backoff. Retries must never fire for
// caller aborts, 4xx responses (including 429), non-idempotent methods like
// the report POST, or a timeout - a timeout already consumed the caller's
// whole budget, so the call has to settle (TIR-1663).

const originalFetch = globalThis.fetch

function okResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: () => Promise.resolve(body),
  } as unknown as Response
}

function errorResponse(status: number, body: unknown = null): Response {
  return {
    ok: false,
    status,
    statusText: `status ${status}`,
    headers: new Headers(),
    json: () => Promise.resolve(body),
  } as unknown as Response
}

beforeEach(() => {
  globalThis.fetch = vi.fn() as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('apiFetch automatic retry', () => {
  it('retries a GET after a transient 502', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(502))
      .mockResolvedValueOnce(okResponse({ ok: true }))

    await expect(apiFetch<{ ok: boolean }>('/api/wait-times/summary')).resolves.toEqual({
      ok: true,
    })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('retries a GET after a transient 503', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(503))
      .mockResolvedValueOnce(okResponse({ ok: true }))

    await expect(apiFetch('/api/wait-times/summary')).resolves.toEqual({ ok: true })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('retries a network rejection on a GET', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(okResponse({ ok: true }))

    await expect(apiFetch('/api/wait-times/summary')).resolves.toEqual({ ok: true })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('does not retry a caller abort', async () => {
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }),
    ) as unknown as typeof fetch

    const controller = new AbortController()
    const pending = apiFetch('/api/airports/JFK/wait-stats', { signal: controller.signal })
    const settled = pending.catch((err) => err)
    controller.abort()

    await expect(settled).resolves.toMatchObject({ name: 'AbortError' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry 4xx responses', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(errorResponse(404))
    await expect(apiFetch('/api/missing')).rejects.toBeInstanceOf(ApiError)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)

    globalThis.fetch = vi.fn().mockResolvedValue(errorResponse(429))
    await expect(apiFetch('/api/wait-times/summary')).rejects.toBeInstanceOf(ApiError)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('never retries a POST', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(
      apiFetch('/api/wait-times/report', { method: 'POST', body: '{}' }),
    ).rejects.toBeInstanceOf(TypeError)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('caps a GET at three retries', async () => {
    vi.useFakeTimers()
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

    const pending = apiFetch('/api/wait-times/summary')
    const settled = pending.catch((err) => err)
    void settled.then(() => {}, () => {})
    const totalBackoffMs = RETRY_BACKOFF_BASE_MS * (2 ** DEFAULT_MAX_RETRIES - 1)
    await vi.advanceTimersByTimeAsync(totalBackoffMs + 10)

    await expect(settled).resolves.toBeInstanceOf(TypeError)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1 + DEFAULT_MAX_RETRIES)
  })

  it('does not retry a timeout - the call settles inside the caller budget', async () => {
    vi.useFakeTimers()
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }),
    ) as unknown as typeof fetch

    const pending = apiFetch('/api/wait-times/summary', undefined, 1_000)
    const settled = pending.catch((err) => err)
    await vi.advanceTimersByTimeAsync(1_100)

    await expect(settled).resolves.toBeInstanceOf(RequestTimeoutError)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })
})
