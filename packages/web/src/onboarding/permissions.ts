// Real permission requests for the onboarding prompts.
//
// The onboarding's "Allow Location" / "Allow Alerts" buttons used to only
// flip a local label, so the app claimed a permission it never asked for.
// These helpers ask the browser and report what actually happened, so the
// prompt can say the truth.

export type PermissionOutcome = 'granted' | 'denied' | 'unavailable'

const LOCATION_TIMEOUT_MS = 10_000

/**
 * Asks the browser for the location permission. The browser's own prompt
 * appears; the traveler can allow or refuse, and the outcome says which.
 */
export function requestLocationPermission(): Promise<PermissionOutcome> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve('unavailable')
      return
    }
    let settled = false
    const settle = (outcome: PermissionOutcome) => {
      if (settled) return
      settled = true
      resolve(outcome)
    }
    try {
      navigator.geolocation.getCurrentPosition(
        () => settle('granted'),
        () => settle('denied'),
        { timeout: LOCATION_TIMEOUT_MS, maximumAge: 60_000 },
      )
    } catch {
      settle('unavailable')
    }
  })
}

/**
 * Asks the browser for the notification permission. Unsupported browsers and
 * a broken promise both resolve to a definite outcome - never a silent
 * "granted".
 */
export function requestNotificationPermission(): Promise<PermissionOutcome> {
  if (typeof Notification === 'undefined' || !Notification.requestPermission) {
    return Promise.resolve('unavailable')
  }
  try {
    const asked = Notification.requestPermission()
    if (!asked || typeof asked.then !== 'function') {
      return Promise.resolve('unavailable')
    }
    return asked
      .then((result) => (result === 'granted' ? 'granted' : 'denied'))
      .catch(() => 'denied' as PermissionOutcome)
  } catch {
    return Promise.resolve('unavailable')
  }
}
