import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { apiFetch, RequestTimeoutError, DEFAULT_API_TIMEOUT_MS } from '../src/api/client'

// TIR-1663: a held-open edge connection never settles, which used to strand
// API-backed routes on an infinite loading state. Every apiFetch call must
// settle within the client-side budget - success, HTTP error, or timeout.

const originalFetch = globalThis.fetch

beforeEach(() => {
  globalThis.fetch = vi.fn() as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// Mimics real fetch abort semantics: the promise rejects with AbortError when
// the controller aborts, and never settles on its own otherwise.
function neverSettlingFetch() {
  return vi.fn((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    }),
  ) as unknown as typeof fetch
}

describe('apiFetch client-side timeout', () => {
  it('rejects with RequestTimeoutError when the request never settles', async () => {
    vi.useFakeTimers()
    globalThis.fetch = neverSettlingFetch()

    const pending = apiFetch('/api/airports/JFK/wait-stats')
    // Attach immediately so the rejection is never momentarily unhandled.
    const settled = pending.catch((err) => err)
    // Still pending before the budget elapses.
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS - 1)
    let resolved = false
    void settled.then(() => {
      resolved = true
    })
    expect(resolved).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await expect(settled).resolves.toBeInstanceOf(RequestTimeoutError)
  })

  it('carries the timeout budget on the error for caller copy', async () => {
    vi.useFakeTimers()
    globalThis.fetch = neverSettlingFetch()

    const pending = apiFetch('/api/checkpoints/airport/JFK', undefined, 5_000)
    // Attach immediately so the rejection is never momentarily unhandled.
    const settled = pending.catch((err) => err)
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(settled).resolves.toMatchObject({
      name: 'RequestTimeoutError',
      timeoutMs: 5_000,
    })
  })

  it('does not leave a timer running after a successful response', async () => {
    vi.useFakeTimers()
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () => Promise.resolve({ ok: true }),
    } as Response) as unknown as typeof fetch

    await expect(apiFetch<{ ok: boolean }>('/api/health')).resolves.toEqual({ ok: true })
    // No pending timers means no late abort of a completed request.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rethrows the caller abort instead of masking it as a timeout', async () => {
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
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('forwards a caller abort to the in-flight request', async () => {
    const controller = new AbortController()
    let sawSignal: AbortSignal | null | undefined
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) => {
      sawSignal = init?.signal
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    }) as unknown as typeof fetch

    const pending = apiFetch('/api/test', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(sawSignal?.aborted).toBe(true)
  })
})