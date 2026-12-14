import type { AirportCheckpointEntry } from '../lib/airportCheckpoints'
import type { BestHourLookup } from '../lib/forecastChip'
import type { ConsensusLookup } from '../lib/crowdConsensus'
import { countReported } from '../lib/airportCheckpoints'
import { CheckpointCard } from './CheckpointCard'
import { SkeletonCard } from './SkeletonCard'

interface AirportCheckpointsProps {
  airportCode: string
  entries: AirportCheckpointEntry[]
  bestByCheckpoint: BestHourLookup
  consensusByCheckpoint: ConsensusLookup
  forecastsLoading: boolean
  loading: boolean
  offline: boolean
  error: boolean
  onReport: (checkpoint?: string) => void
  onRetry: () => void
}

// Per-checkpoint cards on the airport drill view (TIR-2041).
//
// The checkpoint cards used to live only in the search view, which unmounts as
// soon as a traveler picks an airport - so the cards (and the 4-hour history
// behind them) were unreachable from the canonical /airport/:code route. This
// section is that list, rendered where the traveler actually lands.
//
// Every checkpoint the airport has gets an entry: one with a report shows the
// reported wait and its history, one without shows an honest "no reports yet"
// card with the report action - never a fabricated wait.
export function AirportCheckpoints({
  airportCode,
  entries,
  bestByCheckpoint,
  consensusByCheckpoint,
  forecastsLoading,
  loading,
  offline,
  error,
  onReport,
  onRetry,
}: AirportCheckpointsProps) {
  const reported = countReported(entries)

  return (
    <section
      className="mt-8"
      aria-labelledby="airport-checkpoints-heading"
      data-testid="airport-checkpoints"
    >
      <h2 id="airport-checkpoints-heading" className="text-lg font-semibold text-slate-900">
        Checkpoints
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Current wait at each checkpoint at {airportCode}, from traveler reports.
      </p>

      {loading && (
        <div
          className="mt-4 space-y-3"
          role="status"
          aria-live="polite"
          data-testid="airport-checkpoints-loading"
        >
          <p className="text-xs text-slate-500">Loading checkpoints…</p>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}

      {offline && (
        <div
          className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
          data-testid="airport-checkpoints-offline"
        >
          <p className="text-sm font-semibold text-slate-900">You appear to be offline.</p>
          <p className="mt-1 text-xs text-slate-500">
            Reconnect to load the current waits at {airportCode}.
          </p>
        </div>
      )}

      {error && (
        <div
          className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
          data-testid="airport-checkpoints-error"
        >
          <p className="text-sm font-semibold text-slate-900">
            Could not load the checkpoints at {airportCode}.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            The API may be waking up. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !offline && !error && entries.length === 0 && (
        <div
          className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          data-testid="airport-checkpoints-empty"
        >
          <p className="text-sm font-semibold text-slate-900">
            No checkpoints reported at {airportCode} yet.
          </p>
          <p className="mt-1 text-xs text-slate-500">Be the first to report a wait time.</p>
          <button
            type="button"
            onClick={() => onReport()}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
          >
            Report a wait time
          </button>
        </div>
      )}

      {!loading && !offline && !error && entries.length > 0 && (
        <div className="mt-4 space-y-3">
          {entries.map((entry) =>
            entry.waitTime ? (
              <CheckpointCard
                key={entry.name.toLowerCase()}
                waitTime={entry.waitTime}
                onReport={onReport}
                best={bestByCheckpoint.bestFor(entry.waitTime.checkpoint)}
                bestLoading={forecastsLoading}
                consensus={consensusByCheckpoint.consensusFor(entry.waitTime.checkpoint)}
                reportCount={entry.reportCount}
              />
            ) : (
              <EmptyCheckpointCard
                key={entry.name.toLowerCase()}
                name={entry.name}
                onReport={onReport}
              />
            ),
          )}
          <p className="text-xs text-slate-500" data-testid="airport-checkpoints-summary">
            {reported} of {entries.length} checkpoint{entries.length === 1 ? '' : 's'} reported a wait
            time.
          </p>
        </div>
      )}
    </section>
  )
}

// A checkpoint that exists but has no report yet. The absence of data is
// stated plainly - a traveller must never read a missing reading as a zero
// wait.
function EmptyCheckpointCard({
  name,
  onReport,
}: {
  name: string
  onReport: (checkpoint?: string) => void
}) {
  return (
    <article
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      data-testid="checkpoint-empty-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900">{name}</h3>
          <p className="mt-0.5 text-xs text-slate-500" data-testid="checkpoint-no-reports">
            No reports yet
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
          No wait reported
        </span>
      </div>
      <div className="mt-4">
        <button
          type="button"
          onClick={() => onReport(name)}
          className="inline-flex h-12 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Report wait time
        </button>
      </div>
    </article>
  )
}
