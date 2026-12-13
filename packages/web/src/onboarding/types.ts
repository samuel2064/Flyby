export type OnboardingStepKey =
  | 'welcome'
  | 'airport-permission'
  | 'checkpoint-selection'
  | 'reporting-tutorial'
  | 'complete'

export interface OnboardingStepConfig {
  key: OnboardingStepKey
  title: string
  subhead: string
  primaryCta: string
  secondaryCta?: string
  skipAllowed: boolean
}

export const ONBOARDING_STEPS: OnboardingStepConfig[] = [
  {
    key: 'welcome',
    title: 'Know before you go.',
    subhead: 'Airport checkpoint wait times, reported by travelers like you.',
    primaryCta: 'Get Started',
    secondaryCta: 'Skip',
    skipAllowed: true,
  },
  {
    key: 'airport-permission',
    title: 'Search airports near you.',
    subhead: 'Allow location access for nearby airport searches when you need them. You can still pick your airport manually. You can change this anytime in your browser’s site settings.',
    primaryCta: 'Allow Location',
    secondaryCta: 'Not Now',
    skipAllowed: true,
  },
  {
    key: 'checkpoint-selection',
    title: 'Pick your airport',
    subhead: "We'll show wait times for your checkpoints and let you report in a few taps.",
    primaryCta: 'Select Airport',
    secondaryCta: 'Skip',
    skipAllowed: true,
  },
  {
    key: 'reporting-tutorial',
    title: 'Report a wait in a few taps.',
    subhead: 'Tap Report, pick your wait time, and submit. No typing, no signup.',
    primaryCta: 'Next',
    secondaryCta: 'Skip',
    skipAllowed: true,
  },
  {
    key: 'complete',
    title: "You're all set.",
    subhead: 'Your airport wait times are one tap away.',
    primaryCta: 'Go to App',
    secondaryCta: 'Settings',
    skipAllowed: false,
  },
]

export interface OnboardingFlowProps {
  onComplete: () => void
  onSkip: () => void
  initialStep?: OnboardingStepKey
}

export interface OnboardingStepProps {
  step: OnboardingStepConfig
  onNext: () => void
  onSkip: () => void
  data?: Record<string, unknown>
}

export interface AirportSelectorProps {
  onSelect: (code: string) => void
  onSkip: () => void
  preselected?: string
}

export interface PermissionPromptProps {
  type: 'location'
  onAllow: () => void
  onDeny: () => void
}

export interface TutorialCarouselProps {
  onComplete: () => void
  onSkip: () => void
}
