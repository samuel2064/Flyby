// OnboardingFlow stub — minimal component for App routing tests.
interface OnboardingFlowProps {
  onComplete: () => void;
  onSkip: () => void;
}

export function OnboardingFlow({ onComplete, onSkip }: OnboardingFlowProps) {
  return (
    <div data-testid="onboarding-flow">
      <button onClick={onComplete}>Complete onboarding</button>
      <button onClick={onSkip}>Skip onboarding</button>
    </div>
  );
}
