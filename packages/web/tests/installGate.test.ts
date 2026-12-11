import { describe, it, expect } from 'vitest'
import { shouldShowInstall, DISMISS_COOLDOWN_MS } from '../src/lib/installGate'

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
