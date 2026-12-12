interface PermissionDeniedStateProps {
  // TIR-2145 (P0 Finding 5): only the location variant survives - push
  // alerts are not deliverable in this release, so there is no notification
  // permission to deny and nothing to point at.
  type: 'location'
  onRetry: () => void
  onOpenSettings: () => void
  onDismiss: () => void
}

export default function PermissionDeniedState({
  onRetry,
  onOpenSettings,
}: PermissionDeniedStateProps) {
  const headline = 'Location access denied.'
  const subhead =
    "We can't suggest your nearest airport without location. Search for an airport manually instead."
  const primaryLabel = 'Search airports'
  const secondaryLabel = 'Try again'

  return (
    <section className="flex flex-col items-center justify-center text-center py-12 px-4 max-w-xl mx-auto" role="alert" aria-live="polite">
      <div className="mb-8" aria-hidden="true">
        <svg className="h-32 w-auto mx-auto text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10 13a2 2 0 012-2h4a2 2 0 012 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-2">
        {headline}
      </h2>
      <p className="text-slate-600 dark:text-slate-300 mb-8 max-w-lg mx-auto leading-relaxed">
        {subhead}
      </p>
      <button
        type="button"
        onClick={onOpenSettings}
        className="w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-3 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px]"
        aria-label="Search airports"
      >
        {primaryLabel}
      </button>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 w-full text-sm text-slate-500 dark:text-slate-400 underline hover:no-underline px-8 py-2 rounded-xl min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
        aria-label={secondaryLabel}
      >
        {secondaryLabel}
      </button>
    </section>
  )
}
