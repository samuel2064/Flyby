import { describe, it, expect, vi } from 'vitest'
import {
  shouldShowInstall,
  runInstallFlow,
  DISMISS_COOLDOWN_MS,
  type InstallPromptSource,
} from './installGate'

const base = { promptCaptured: true, installed: false, dismissedUntil: null, now: 1_000_000 }

describe('shouldShowInstall', () => {
  it('shows only when the browser offered a prompt and the app is not yet installed', () => {
    expect(shouldShowInstall(base)).toBe(true)
    expect(shouldShowInstall({ ...base, promptCaptured: false })).toBe(false)
    expect(shouldShowInstall({ ...base, installed: true })).toBe(false)
    expect(shouldShowInstall({ ...base, promptCaptured: false, installed: true })).toBe(false)
  })

  it('respects the dismissal cooldown window', () => {
    expect(shouldShowInstall({ ...base, dismissedUntil: base.now - 1 })).toBe(true)
    // Boundary: cooldown has expired at the exact timestamp (cache TTL convention).
    expect(shouldShowInstall({ ...base, dismissedUntil: base.now })).toBe(true)
    expect(shouldShowInstall({ ...base, dismissedUntil: base.now + DISMISS_COOLDOWN_MS })).toBe(false)
  })

  it('installed wins over everything', () => {
    expect(shouldShowInstall({ promptCaptured: true, installed: true, dismissedUntil: null, now: 0 })).toBe(false)
  })
})

// TIR-2000: one install attempt must never dead-end the chip - no callable
// prompt, a rejecting prompt(), a hanging userChoice, or a rejecting
// userChoice all map to an outcome the UI can recover from.
function makeSource(overrides: Partial<InstallPromptSource> = {}): InstallPromptSource {
  return {
    prompt: vi.fn(async () => {}),
    userChoice: Promise.resolve({ outcome: 'accepted' }),
    ...overrides,
  }
}

const noDelay = () => Promise.resolve()

describe('runInstallFlow', () => {
  it('resolves accepted / dismissed from the browser choice', async () => {
    await expect(runInstallFlow(makeSource(), { delay: noDelay })).resolves.toBe('accepted')
    await expect(
      runInstallFlow(makeSource({ userChoice: Promise.resolve({ outcome: 'dismissed' }) }), { delay: noDelay }),
    ).resolves.toBe('dismissed')
  })

  it('unavailable: no captured event', async () => {
    await expect(runInstallFlow(null, { delay: noDelay })).resolves.toBe('unavailable')
  })

  it('unavailable: event without a callable prompt() (restricted webview)', async () => {
    const source = makeSource()
    // Simulate a webview where the event exists but prompt is missing.
    const broken = source as unknown as Record<string, unknown>
    delete broken.prompt
    await expect(runInstallFlow(broken as unknown as InstallPromptSource, { delay: noDelay })).resolves.toBe(
      'unavailable',
    )
  })

  it('unavailable: prompt() rejects (event consumed or criteria dropped) and userChoice is never awaited', async () => {
    const userChoice = new Promise<{ outcome: 'accepted' | 'dismissed' }>(() => {})
    const prompt = vi.fn(async () => {
      throw new Error('NotAllowedError')
    })
    await expect(runInstallFlow({ prompt, userChoice }, { delay: noDelay })).resolves.toBe('unavailable')
    expect(prompt).toHaveBeenCalledTimes(1)
  })

  it('error: userChoice rejects after a successful prompt()', async () => {
    await expect(
      runInstallFlow(
        makeSource({ userChoice: Promise.reject(new Error('aborted')) }),
        { delay: noDelay },
      ),
    ).resolves.toBe('error')
  })

  it('timeout: userChoice that never resolves recovers instead of hanging', async () => {
    const hang = new Promise<{ outcome: 'accepted' | 'dismissed' }>(() => {})
    await expect(
      runInstallFlow(makeSource({ userChoice: hang }), { delay: () => Promise.resolve() }),
    ).resolves.toBe('timeout')
  })

  it('timeout waits out the window before firing (real setTimeout path)', async () => {
    vi.useFakeTimers()
    try {
      let settled = false
      const flow = runInstallFlow(
        makeSource({ userChoice: new Promise(() => {}) }),
        { timeoutMs: 5_000 },
      )
      flow.then(() => { settled = true }, () => {})
      await vi.advanceTimersByTimeAsync(4_999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toBe(true)
      await expect(flow).resolves.toBe('timeout')
    } finally {
      vi.useRealTimers()
    }
  })
})
