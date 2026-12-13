import { FRESHNESS_LABELS, type FreshnessState } from '../lib/dashboard'

// Freshness badge (TIR-1962): the one label that says whether a wait time is
// live, historical, or not reported at all. Every surface that shows a wait
// uses this component, so the app cannot show "Live" on one page and
// "Stale" on another for the same reading.
//
// The wording carries the meaning - color never does - so the label still
// reads correctly in grayscale, at 200% zoom, and to a screen reader.
const STYLES: Record<FreshnessState, string> = {
  live: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  historical: 'border-amber-300 bg-amber-50 text-amber-900',
  'awaiting-first-report': 'border-slate-300 bg-slate-100 text-slate-700',
}

export function FreshnessBadge({
  state,
  testId,
  label,
}: {
  state: FreshnessState
  testId?: string
  label?: string
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STYLES[state]}`}
    >
      {label ?? FRESHNESS_LABELS[state]}
    </span>
  )
}
