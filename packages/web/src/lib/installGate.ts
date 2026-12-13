// Install-prompt gating. Pure: no DOM, no events - all decisions come from
// the signal snapshot. Rule set (same trust style as the chip libs): show
// only when the browser actually offered one and the traveler is not already
// installed and did not dismiss us recently.
export const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000 // 3 days
export const UNSUPPORTED_DETECT_MS = 3000
export const PROMPT_TIMEOUT_MS = 10000
export const UNSUPPORTED_BROWSER_MESSAGE = 'Flyby works best in Chrome/Edge/Firefox/Safari'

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
  browserSupportsPrompt: boolean
  unsupportedBrowser: boolean
}

export function shouldShowManualGuidance(signals: ManualGuidanceSignals): boolean {
  if (signals.installed) return false
  if (signals.promptCaptured) return false
  if (signals.dismissedUntil !== null && signals.now < signals.dismissedUntil) return false
  return !signals.browserSupportsPrompt || signals.unsupportedBrowser
}

export function isUnsupportedBrowser(userAgent: string): boolean {
  if (!userAgent || /jsdom|vitest/i.test(userAgent)) return false
  if (/Edg\//i.test(userAgent)) return false
  if (/Chrome\/|Chromium\/|CriOS\//i.test(userAgent)) return false
  if (/Firefox\/|FxiOS\//i.test(userAgent)) return false
  if (/Safari\//i.test(userAgent)) return false
  return true
}

export function browserSupportsInstallPrompt(userAgent: string, hasChromiumSignal: boolean): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return false
  if (/FxiOS|Firefox/i.test(userAgent)) return false
  return hasChromiumSignal
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'timeout' | 'unavailable' | 'error'

export interface InstallPromptSource {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type SettledResult<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }
  | { status: 'timeout' }

export function settleWithTimeout<T>(promise: Promise<T>, ms: number): Promise<SettledResult<T>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ status: 'timeout' }), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve({ status: 'fulfilled', value })
      },
      (reason: unknown) => {
        clearTimeout(timer)
        resolve({ status: 'rejected', reason })
      },
    )
  })
}

export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  const result = await settleWithTimeout(promise, ms)
  return result.status === 'fulfilled' ? result.value : null
}

export async function runInstallFlow(
  source: InstallPromptSource | null,
  timeoutMs = PROMPT_TIMEOUT_MS,
): Promise<InstallOutcome> {
  if (!source || typeof source.prompt !== 'function') return 'unavailable'

  const promptResult = await settleWithTimeout(Promise.resolve().then(() => source.prompt()), timeoutMs)
  if (promptResult.status === 'timeout') return 'timeout'
  if (promptResult.status === 'rejected') return 'unavailable'

  let userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
  try {
    userChoice = Promise.resolve(source.userChoice)
  } catch {
    return 'error'
  }
  const choiceResult = await settleWithTimeout(userChoice, timeoutMs)
  if (choiceResult.status === 'timeout') return 'timeout'
  if (choiceResult.status === 'rejected') return 'error'
  return choiceResult.value.outcome
}
