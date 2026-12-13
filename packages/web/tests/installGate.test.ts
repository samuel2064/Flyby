import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  DISMISS_COOLDOWN_MS,
  PROMPT_TIMEOUT_MS,
  UNSUPPORTED_BROWSER_MESSAGE,
  UNSUPPORTED_DETECT_MS,
  browserSupportsInstallPrompt,
  isUnsupportedBrowser,
  runInstallFlow,
  shouldShowInstall,
  shouldShowManualGuidance,
  settleWithTimeout,
  withTimeout,
} from '../src/lib/installGate'

// The install prompt must not nag. These decisions are pure, so they are
// locked here: the browser only offers an install when the PWA criteria
// pass, an installed app is never nagged, and a dismissal silences the
// prompt for the cooldown.
describe('install prompt gate', () => {
  const now = Date.parse('2026-12-07T00:00:00Z')

  it('shows only when the browser offered an install', () => {
    expect(shouldShowInstall({ promptCaptured: true, installed: false, dismissedUntil: null, now })).toBe(true)
    expect(shouldShowInstall({ promptCaptured: false, installed: false, dismissedUntil: null, now })).toBe(false)
  })

  it('never nags an app that is already installed', () => {
    expect(shouldShowInstall({ promptCaptured: true, installed: true, dismissedUntil: null, now })).toBe(false)
  })

  it('stays silent for the dismissal cooldown, then may ask again', () => {
    const dismissedUntil = now + DISMISS_COOLDOWN_MS
    expect(shouldShowInstall({ promptCaptured: true, installed: false, dismissedUntil, now })).toBe(false)
    expect(
      shouldShowInstall({ promptCaptured: true, installed: false, dismissedUntil, now: dismissedUntil }),
    ).toBe(true)
  })

  it('uses a three-day cooldown', () => {
    expect(DISMISS_COOLDOWN_MS).toBe(3 * 24 * 60 * 60 * 1000)
  })
})

describe('manual install guidance', () => {
  const base = {
    promptCaptured: false,
    installed: false,
    dismissedUntil: null,
    now: 1000,
    browserSupportsPrompt: false,
    unsupportedBrowser: false,
  }

  it('shows for browsers without the native install prompt', () => {
    expect(shouldShowManualGuidance(base)).toBe(true)
  })

  it('shows for an unsupported browser', () => {
    expect(shouldShowManualGuidance({ ...base, unsupportedBrowser: true })).toBe(true)
  })

  it('does not show in a supporting browser without an unsupported-browser warning', () => {
    expect(shouldShowManualGuidance({ ...base, browserSupportsPrompt: true })).toBe(false)
  })

  it('never shows when installed, prompted, or cooling down', () => {
    expect(shouldShowManualGuidance({ ...base, installed: true })).toBe(false)
    expect(shouldShowManualGuidance({ ...base, promptCaptured: true })).toBe(false)
    expect(shouldShowManualGuidance({ ...base, dismissedUntil: 2000, now: 1001 })).toBe(false)
  })
})

describe('browser support detection', () => {
  it('recognizes supported browser families', () => {
    expect(isUnsupportedBrowser('Mozilla/5.0 Chrome/120.0 Safari/537.36')).toBe(false)
    expect(isUnsupportedBrowser('Mozilla/5.0 Chrome/120.0 Safari/537.36 Edg/120.0')).toBe(false)
    expect(isUnsupportedBrowser('Mozilla/5.0 Firefox/121.0')).toBe(false)
    expect(isUnsupportedBrowser('Mozilla/5.0 Version/17.0 Safari/605.1.15')).toBe(false)
  })

  it('recognizes an unsupported browser', () => {
    expect(isUnsupportedBrowser('Mozilla/5.0 Trident/7.0 rv:11.0')).toBe(true)
  })

  it('detects browsers without a native install prompt', () => {
    expect(browserSupportsInstallPrompt('Mozilla/5.0 Chrome/120.0 Safari/537.36', true)).toBe(true)
    expect(browserSupportsInstallPrompt('Mozilla/5.0 Firefox/121.0', false)).toBe(false)
    expect(browserSupportsInstallPrompt('Mozilla/5.0 iPhone Safari/605.1.15', true)).toBe(false)
  })

  it('uses the required unsupported-browser message', () => {
    expect(UNSUPPORTED_BROWSER_MESSAGE).toBe('Flyby works best in Chrome/Edge/Firefox/Safari')
  })
})

describe('install flow recovery', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reports an accepted install', async () => {
    const source = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    }
    await expect(runInstallFlow(source, 100)).resolves.toBe('accepted')
  })

  it('reports a cancelled install without throwing', async () => {
    const source = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    }
    await expect(runInstallFlow(source, 100)).resolves.toBe('dismissed')
  })

  it('reports a timed-out install', async () => {
    vi.useFakeTimers()
    const source = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: new Promise<{ outcome: 'accepted' | 'dismissed' }>(() => {}),
    }
    const result = runInstallFlow(source, 50)
    await vi.advanceTimersByTimeAsync(51)
    await expect(result).resolves.toBe('timeout')
  })

  it('reports an unavailable prompt', async () => {
    const source = {
      prompt: vi.fn().mockRejectedValue(new Error('consumed')),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    }
    await expect(runInstallFlow(source, 100)).resolves.toBe('unavailable')
  })
})

describe('timeout helpers', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('settles a value before the timeout', async () => {
    await expect(settleWithTimeout(Promise.resolve('ok'), 100)).resolves.toEqual({
      status: 'fulfilled',
      value: 'ok',
    })
  })

  it('settles a rejection without throwing', async () => {
    const reason = new Error('boom')
    await expect(settleWithTimeout(Promise.reject(reason), 100)).resolves.toEqual({
      status: 'rejected',
      reason,
    })
  })

  it('returns null after the timeout', async () => {
    vi.useFakeTimers()
    const result = withTimeout(new Promise(() => {}), 50)
    await vi.advanceTimersByTimeAsync(51)
    await expect(result).resolves.toBeNull()
  })

  it('exposes bounded recovery timings', () => {
    expect(UNSUPPORTED_DETECT_MS).toBeGreaterThan(0)
    expect(PROMPT_TIMEOUT_MS).toBeGreaterThan(UNSUPPORTED_DETECT_MS)
  })
})
