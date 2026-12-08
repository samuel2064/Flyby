import { useState, useCallback, useEffect, useRef } from 'react'
import {
  ONBOARDING_STEPS,
  type OnboardingFlowProps,
} from './types'
import OnboardingStep from './OnboardingStep'
import AirportSelector from './AirportSelector'
import PermissionPrompt from './PermissionPrompt'
import TutorialCarousel from './TutorialCarousel'

const STORAGE_KEY = 'flyby.onboarding.complete'
// The airport the traveler picks here has to survive the onboarding, or the
// step is decorative: the app's dashboard reads this key for the reporter's
// airport.
const SELECTED_AIRPORT_KEY = 'flyby.selected-airport'

export function OnboardingFlow({
  onComplete,
  onSkip,
  initialStep,
}: OnboardingFlowProps) {
  const [stepIndex, setStepIndex] = useState<number>(
    initialStep ? ONBOARDING_STEPS.findIndex((s) => s.key === initialStep) : 0
  )
  const [airportCode, setAirportCode] = useState<string | null>(null)
  // The flow reports completion exactly once, no matter how many renders or
  // prop identities happen along the way.
  const notified = useRef(false)

  const currentStep = ONBOARDING_STEPS[stepIndex]
  const finished = stepIndex >= ONBOARDING_STEPS.length

  // The onboarding only ends when the traveler reaches the last step. The
  // effect used to run on mount, which dismissed the whole flow on the first
  // paint - so the first-run screens were never actually shown.
  useEffect(() => {
    if (!finished || notified.current) return
    notified.current = true
    try {
      localStorage.setItem(STORAGE_KEY, 'true')
    } catch {
      // private mode etc. - the flow still ends, it just cannot be remembered
    }
    void onComplete()
  }, [finished, onComplete])

  const handleNext = useCallback(() => {
    if (!currentStep) return
    setStepIndex((i) => i + 1)
  }, [currentStep])

  const handleSkip = useCallback(() => {
    // Skipping ends the flow too - and it must be remembered, or the next
    // visit puts the traveler back in a flow they already declined.
    notified.current = true
    try {
      localStorage.setItem(STORAGE_KEY, 'true')
    } catch {
      // private mode etc.
    }
    void onSkip()
    setStepIndex(ONBOARDING_STEPS.length)
  }, [onSkip])

  const handleAirportSelect = useCallback((code: string) => {
    setAirportCode(code)
    try {
      localStorage.setItem(SELECTED_AIRPORT_KEY, code)
    } catch {
      // private mode etc. - the pick is session-only, acceptable.
    }
    setStepIndex((i) => i + 1)
  }, [])

  const handleLocationAllow = useCallback(() => {
    setStepIndex((i) => i + 1)
  }, [])

  const handleLocationDeny = useCallback(() => {
    setStepIndex((i) => i + 1)
  }, [])

  const handleNotificationAllow = useCallback(() => {
    setStepIndex((i) => i + 1)
  }, [])

  const handleNotificationDeny = useCallback(() => {
    setStepIndex((i) => i + 1)
  }, [])

  if (stepIndex >= ONBOARDING_STEPS.length) return null

  const stepConfig = currentStep

  return (
    <section
      className="fixed inset-0 z-50 bg-slate-50 dark:bg-slate-900 min-h-screen"
      role="dialog"
      aria-modal="true"
      aria-label="Onboarding"
    >
      <div className="max-w-xl mx-auto h-full flex flex-col py-6">
        <button
          type="button"
          onClick={handleSkip}
          className="self-end inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-slate-500 dark:text-slate-400 text-sm underline hover:no-underline px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
          aria-label="Skip onboarding"
          data-testid="onboarding-skip"
        >
          Skip
        </button>
        <main className="flex-1 flex flex-col items-center justify-center p-4 space-y-8">
          {stepConfig.key === 'checkpoint-selection' && (
            <AirportSelector
              onSelect={handleAirportSelect}
              onSkip={handleNext}
              preselected={airportCode || undefined}
            />
          )}
          {(stepConfig.key === 'airport-permission' ||
            stepConfig.key === 'notification-permission') && (
            <PermissionPrompt
              type={stepConfig.key === 'airport-permission' ? 'location' : 'notification'}
              onAllow={
                stepConfig.key === 'airport-permission'
                  ? handleLocationAllow
                  : handleNotificationAllow
              }
              onDeny={
                stepConfig.key === 'airport-permission'
                  ? handleLocationDeny
                  : handleNotificationDeny
              }
            />
          )}
          {stepConfig.key === 'reporting-tutorial' && (
            <TutorialCarousel onComplete={handleNext} onSkip={handleNext} />
          )}
          {stepConfig.key === 'welcome' ||
            stepConfig.key === 'complete' ? (
            <OnboardingStep
              step={stepConfig}
              onNext={handleNext}
              onSkip={handleSkip}
            />
          ) : null}
        </main>
      </div>
    </section>
  )
}
