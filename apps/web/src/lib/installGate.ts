// Install-prompt gating. Pure: no DOM, no events - all decisions come from
// the signal snapshot. Show the native prompt only when the browser actually
// offered one and the traveler is not installed and did not dismiss recently.
// Manual guidance (unsupported browsers) follows the same trust rules plus a
// support check, so Chrome visitors who simply have not triggered the event
// yet are not nagged with instructions.

export const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000 // 3 days
export const UNSUPPORTED_DETECT_MS = 3000 // grace window for beforeinstallprompt
export const PROMPT_TIMEOUT_MS = 10000 // hung prompt()/userChoice fallback

export interface InstallSignals {
  // beforeinstallprompt fired and the event is stored (browser agrees we are installable)
  promptCaptured: boolean
  // already running standalone / display-mode: standalone (don't nag the installed)
  installed: boolean
  // epoch ms when a dismissal stops nagging; null = never dismissed
  dismissedUntil: number | null
  now: number
}

export function shouldShowInstall(signals: InstallSignals): boolean {
  if (signals.installed) return false
  if (!signals.promptCaptured) return false
  if (signals.dismissedUntil !== null && signals.now < signals.dismissedUntil) return false
  return true
}

export interface ManualGuidanceSignals extends InstallSignals {
  // browser cannot fire beforeinstallprompt (iOS Safari, Firefox, ...)
  browserSupported: boolean
}

export function shouldShowManualGuidance(signals: ManualGuidanceSignals): boolean {
  if (signals.installed) return false
  if (signals.browserSupported) return false
  if (signals.promptCaptured) return false
  if (signals.dismissedUntil !== null && signals.now < signals.dismissedUntil) return false
  return true
}

// Detect browsers that can fire beforeinstallprompt (Chromium-based with the
// event implemented). Everything else (iOS Safari, Firefox, ...) gets manual
// add-to-home-screen instructions instead of a dead end.
export function browserSupportsInstallPrompt(userAgent: string, hasChromeObj: boolean): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return false
  if (/FxiOS|Firefox/i.test(userAgent)) return false
  return hasChromeObj
}

// Race a promise against a timeout; resolves null on timeout instead of hanging.
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}
