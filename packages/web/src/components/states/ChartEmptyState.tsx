interface ChartEmptyStateAction {
  label: string
  onClick?: () => void
  href?: string
}

interface ChartEmptyStateProps {
  headline: string
  description: string
  action?: ChartEmptyStateAction
  testId?: string
  // "compact" is for inline surfaces (a card in a list, a chip row) where the
  // full centred card would dominate its container. Same words, same design
  // language, less padding and no icon.
  variant?: 'default' | 'compact'
}

// TIR-2150: the one empty-state shape every chart surface uses.
//
// Before this, a chart with no data either rendered an empty box or a
// permanent skeleton, so a traveler could not tell "no reports yet" from
// "the app is broken". Every empty chart now says why it is empty and what
// the traveler can do about it, and sharing one component keeps the look
// consistent across the dashboard, the airport drill and the history views.
export default function ChartEmptyState({
  headline,
  description,
  action,
  testId,
  variant = 'default',
}: ChartEmptyStateProps) {
  const compact = variant === 'compact'
  return (
    <div
      data-testid={testId}
      className={
        compact
          ? 'flex flex-col gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-left'
          : 'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center'
      }
    >
      {!compact && (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="h-6 w-6 text-slate-500"
        >
          <path
            d="M4 19h16M7 15V9m5 6V5m5 10v-4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      <p className={compact ? 'text-xs font-semibold text-slate-900' : 'text-sm font-semibold text-slate-900'}>
        {headline}
      </p>
      <p className={compact ? 'text-xs text-slate-600' : 'max-w-md text-xs text-slate-600'}>
        {description}
      </p>
      {action && (
        action.href ? (
          <a
            href={action.href}
            className="mt-1 inline-flex min-h-11 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {action.label}
          </a>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className="mt-1 inline-flex min-h-11 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {action.label}
          </button>
        )
      )}
    </div>
  )
}
