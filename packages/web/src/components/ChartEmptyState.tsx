interface ChartEmptyStateProps {
  // The chart's own name, so the explanation reads as part of that chart
  // rather than as a page-level message. Optional: when the chart already
  // has a heading above it, the heading names it.
  title?: string
  // WHY the chart is empty - the condition the traveler is waiting on.
  reason: string
  // WHAT the traveler can do about it. Optional: an internal metrics chart
  // has nothing for the traveler to do.
  action?: string
  onAction?: () => void
}

// TIR-2150 (P1 Finding 9): a chart with nothing to draw used to render as
// blank space - a row of zero-height bars, or a fake zero-valued point in a
// line chart, which reads as "the average is 0" instead of "we do not know
// yet". Every empty chart now says why it is empty and what the traveler can
// do, in the same design everywhere.
export function ChartEmptyState({ title, reason, action, onAction }: ChartEmptyStateProps) {
  return (
    <div
      className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center"
      data-testid="chart-empty-state"
    >
      {title && <p className="text-sm font-semibold text-slate-900">{title}</p>}
      <p className={`text-xs text-slate-600${title ? ' mt-1' : ''}`}>{reason}</p>
      {action && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
        >
          {action}
        </button>
      )}
    </div>
  )
}
