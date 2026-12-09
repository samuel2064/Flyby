// Install-prompt gating. Pure: no DOM, no events - all decisions come from
// the signal snapshot. Rule set (same trust style as the chip libs): show
// only when the browser actually offered one and the traveler is not already
// installed and did not dismiss us recently.
export const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000 // 3 days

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

// How long we wait for the browser to resolve userChoice after prompt() is
// called. The native dialog can legally stay open while the traveler thinks,
// so this is generous - but a browser that never resolves must not leave the
// button stuck on "Opening..." forever (TIR-2000).
export const USER_CHOICE_TIMEOUT_MS = 60 * 1000

export type InstallOutcome =
  | 'accepted'
  | 'dismissed'
  | 'timeout'
  | 'unavailable'
  | 'error'

// The shape of the captured BeforeInstallPromptEvent we actually rely on.
export interface InstallPromptSource {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface InstallFlowOptions {
  timeoutMs?: number
  // Injectable wait so tests can force the timeout path deterministically.
  delay?: (ms: number) => Promise<void>
}

const defaultDelay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

// Runs one install attempt against a captured prompt event and maps every
// failure mode to an outcome the UI can recover from:
// - unavailable: no event, no callable prompt(), or prompt() rejects (event
//   already consumed, criteria dropped, restricted webview). The chip must
//   go away - keeping it would be a dead button.
// - timeout: prompt() accepted but userChoice never resolved. The event is
//   spent either way; the UI recovers instead of hanging on "Opening...".
// - error: userChoice rejected.
// - dismissed: the traveler said no in the NATIVE dialog - same respect as
//   the chip's own "Not now" button (cooldown applies).
export async function runInstallFlow(
  source: InstallPromptSource | null,
  options: InstallFlowOptions = {},
): Promise<InstallOutcome> {
  const timeoutMs = options.timeoutMs ?? USER_CHOICE_TIMEOUT_MS
  const delay = options.delay ?? defaultDelay

  if (!source || typeof source.prompt !== 'function') return 'unavailable'

  try {
    await source.prompt()
  } catch {
    return 'unavailable'
  }

  try {
    const winner = await Promise.race([
      source.userChoice,
      delay(timeoutMs).then(() => null as null),
    ])
    if (winner === null) return 'timeout'
    return winner.outcome
  } catch {
    return 'error'
  }
}
