import { useState, useEffect, useRef } from 'react'
import type { PermissionPromptProps } from './types'
import {
  requestLocationPermission,
  type PermissionOutcome,
} from './permissions'

const LOCATION_ILLUSTRATION = (
  <svg aria-hidden="true" className="h-16 w-16 mx-auto text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="12" cy="10" r="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

// How long the outcome stays on screen before the onboarding moves on.
const OUTCOME_VISIBLE_MS = 1200

export default function PermissionPrompt({
  onAllow,
  onDeny,
}: PermissionPromptProps) {
  const [status, setStatus] = useState<'default' | 'requesting' | PermissionOutcome>('default')
  // The outcome has to be on screen before the flow moves on, otherwise the
  // traveler never learns what the browser actually answered.
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (advanceTimer.current) clearTimeout(advanceTimer.current)
    }
  }, [])

  const illustration = LOCATION_ILLUSTRATION
  const headline = 'Search airports near you.'
  // The location promise used to point at a Settings screen the app does not
  // have. The browser's site settings is where a traveler really can change
  // it, so that is where the copy points.
  const subhead =
    'Allow location access for nearby airport searches when you need them. You can still pick your airport manually. You can change this anytime in your browser’s site settings.'
  const primaryLabel = 'Allow Location'
  const secondaryLabel = 'Not Now'

  // Ask the browser for the permission, then say what actually happened. A
  // local label is not a permission.
  const handleAllow = async () => {
    if (status === 'requesting') return
    setStatus('requesting')
    const outcome = await requestLocationPermission()
    setStatus(outcome)
    advanceTimer.current = setTimeout(onAllow, OUTCOME_VISIBLE_MS)
  }

  const handleDeny = () => {
    // "Not Now" is not a denial: the browser was never asked, so the prompt
    // must not claim the traveler refused a permission. The "denied" state
    // belongs to the browser's own refusal, and only that.
    onDeny()
  }

  return (
    <section className="flex flex-col items-center justify-center text-center space-y-6 w-full max-w-xl">
      <div className={`h-16 w-16 mx-auto ${status === 'granted' ? 'text-green-500' : 'text-slate-500'} transition-colors duration-300`}>
        {illustration}
        {status === 'granted' && (
          <svg className="absolute -right-1 -bottom-1 h-5 w-5 text-green-500" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
          </svg>
        )}
        {status === 'denied' && (
          <svg className="absolute -right-1 -bottom-1 h-5 w-5 text-slate-400" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
          </svg>
        )}
      </div>
      <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{headline}</h2>
      <p className="text-lg text-slate-600 dark:text-slate-300 max-w-lg mx-auto leading-relaxed">
        {subhead}
      </p>
      <div className="flex flex-col gap-3 w-full">
        <button
          type="button"
          onClick={handleAllow}
          disabled={status === 'requesting'}
          className={`w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-4 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px] disabled:bg-none disabled:bg-slate-300 disabled:text-slate-700 dark:disabled:bg-slate-700 dark:disabled:text-slate-300 ${status === 'granted' ? 'ring-2 ring-green-500' : ''}`}
          aria-label={
            status === 'requesting'
              ? 'Requesting… allow location access'
              : 'Allow location access'
          }
        >
          {status === 'requesting' ? 'Requesting…' : primaryLabel}
        </button>
        <button
          type="button"
          onClick={handleDeny}
          className={`w-full text-sm text-slate-500 dark:text-slate-400 underline hover:no-underline px-8 py-3 rounded-xl min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2 ${status === 'denied' ? 'opacity-100' : ''}`}
          aria-label="Not now, continue without location"
        >
          {secondaryLabel}
        </button>
      </div>
      <p
        className={`text-sm min-h-[1.25rem] ${
          status === 'granted'
            ? 'text-green-600 dark:text-green-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
        aria-live="polite"
      >
        {status === 'granted'
          ? 'Location access granted'
          : status === 'denied'
            ? 'Location access denied'
            : status === 'unavailable'
              ? 'This browser will not share your location - you can still search for airports by name.'
              : ''}
      </p>
    </section>
  )
}
