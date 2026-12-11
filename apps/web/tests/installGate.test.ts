import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  DISMISS_COOLDOWN_MS,
  UNSUPPORTED_DETECT_MS,
  PROMPT_TIMEOUT_MS,
  browserSupportsInstallPrompt,
  shouldShowInstall,
  shouldShowManualGuidance,
  withTimeout,
} from '../src/lib/installGate'

afterEach(() => {
  vi.useRealTimers()
})

describe('shouldShowInstall', () => {
  const base = { promptCaptured: true, installed: false, dismissedUntil: null, now: 1000 }

  it('shows when the browser offered a prompt and nothing blocks', () => {
    expect(shouldShowInstall(base)).toBe(true)
  })

  it('never nags an installed (standalone) app', () => {
    expect(shouldShowInstall({ ...base, installed: true })).toBe(false)
  })

  it('shows nothing when no prompt was captured', () => {
    expect(shouldShowInstall({ ...base, promptCaptured: false })).toBe(false)
  })

  it('hides during the dismiss cooldown and shows again after it', () => {
    const dismissedUntil = 1000 + DISMISS_COOLDOWN_MS
    expect(shouldShowInstall({ ...base, dismissedUntil, now: 1000 + 1 })).toBe(false)
    expect(shouldShowInstall({ ...base, dismissedUntil, now: dismissedUntil + 1 })).toBe(true)
  })
})

describe('shouldShowManualGuidance', () => {
  const base = {
    promptCaptured: false,
    installed: false,
    dismissedUntil: null,
    now: 1000,
    browserSupported: false,
  }

  it('shows for unsupported browsers with no prompt', () => {
    expect(shouldShowManualGuidance(base)).toBe(true)
  })

  it('never shows in supporting browsers', () => {
    expect(shouldShowManualGuidance({ ...base, browserSupported: true })).toBe(false)
  })

  it('never shows when installed or a prompt was captured', () => {
    expect(shouldShowManualGuidance({ ...base, installed: true })).toBe(false)
    expect(shouldShowManualGuidance({ ...base, promptCaptured: true })).toBe(false)
  })

  it('respects the dismiss cooldown', () => {
    const dismissedUntil = 1000 + DISMISS_COOLDOWN_MS
    expect(shouldShowManualGuidance({ ...base, dismissedUntil, now: 1001 })).toBe(false)
    expect(shouldShowManualGuidance({ ...base, dismissedUntil, now: dismissedUntil + 1 })).toBe(true)
  })
})

describe('browserSupportsInstallPrompt', () => {
  it('treats iOS Safari as unsupported', () => {
    expect(
      browserSupportsInstallPrompt(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        true,
      ),
    ).toBe(false)
  })

  it('treats Firefox as unsupported', () => {
    expect(
      browserSupportsInstallPrompt('Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0', false),
    ).toBe(false)
  })

  it('treats Chromium with the chrome object as supported', () => {
    expect(
      browserSupportsInstallPrompt(
        'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
        true,
      ),
    ).toBe(true)
  })

  it('treats non-Chromium without the chrome object as unsupported', () => {
    expect(browserSupportsInstallPrompt('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/17.0', false)).toBe(false)
  })
})

describe('withTimeout', () => {
  it('resolves with the value when the promise settles in time', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42)
  })

  it('resolves null on timeout instead of hanging', async () => {
    vi.useFakeTimers()
    const pending = withTimeout(new Promise(() => {}), 1000)
    vi.advanceTimersByTime(1001)
    await expect(pending).resolves.toBeNull()
  })

  it('resolves null when the promise rejects', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 1000)).resolves.toBeNull()
  })
})

describe('constants', () => {
  it('uses a multi-day dismiss cooldown so the prompt does not repeat every visit', () => {
    expect(DISMISS_COOLDOWN_MS).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000)
    expect(UNSUPPORTED_DETECT_MS).toBeGreaterThan(0)
    expect(PROMPT_TIMEOUT_MS).toBeGreaterThan(0)
  })
})
