// Install-prompt gating. Pure: no DOM, no events - all decisions come from
// the signal snapshot.
export const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000 // 3 days
export const UNSUPPORTED_DETECT_MS = 3000
export const PROMPT_TIMEOUT_MS = 10000
export const UNSUPPORTED_BROWSER_MESSAGE = 'Flyby works best in Chrome/Edge/Firefox/Safari'

export interface InstallSignals {
  promptCaptured: boolean
  installed: boolean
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
  browserSupportsPrompt: boolean
  unsupportedBrowser: boolean
}

export function shouldShowManualGuidance(signals: ManualGuidanceSignals): boolean {
  if (signals.installed) return false
  return true
}

export function browserSupportsInstallPrompt(_userAgent: string, isChromium: boolean): boolean {
  return isChromium
}

export function isUnsupportedBrowser(userAgent: string): boolean {
  return /MSIE|Trident/i.test(userAgent)
}

export function runInstallFlow(deferredPrompt: { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }): Promise<'accepted' | 'dismissed'> {
  return deferredPrompt.prompt().then(() => deferredPrompt.userChoice).then((c) => c.outcome as 'accepted' | 'dismissed')
}
