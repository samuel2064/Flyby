import { useCallback, useEffect, useRef, useState } from 'react'
import { getAirportWaitStats } from '../api/summary'
import { ApiError, isAbortError, RequestTimeoutError } from '../api/client'
import type { AirportStats, AirportSummary, StatsBucket } from '../api/summary'
import { fetchWithColdStartRetry } from '../lib/coldStart'
import { singleFlight } from '../lib/singleFlight'
import { phaseAfterNetworkFailure } from '../lib/connectivity'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { formatAge, formatAverage, isStale } from '../lib/dashboard'
import { useLiveRefresh } from '../hooks/useLiveRefresh'

interface AirportDetailProps {
  // Summary row carries latestReportedAt (stats endpoint does not) - needed
  // for the staleness indicator (TIR-343).
  summary: AirportSummary
  onBack: () => void
  onReportWaitTime: () => void
}

// Same load lifecycle as the dashboard (TIR-1663): the cold-start gate must
// exist on every API-backed route, not just the landing view.
type LoadState = 'loading' | 'waking' | 'offline' | 'ready' | 'error'

interface LoadFailure {
  // 'http' = the API answered non-2xx; 'timeout' = the request never settled
  // (aborted at the client-side budget, including after the retry cap);
  // 'network' = fetch rejected at the network level.
  kind: 'http' | 'timeout' | 'network'
  status?: number
}

function describeFailure(err: unknown): LoadFailure {
  if (err instanceof ApiError) return { kind: 'http', status: err.status }
  if (err instanceof RequestTimeoutError) return { kind: 'timeout' }
  return { kind: 'network' }
}

function failureDetail(failure: LoadFailure): string {
  if (failure.kind === 'http') {
    return `The API responded with an error (HTTP ${failure.status}). Try again in a moment.`
  }
  if (failure.kind === 'timeout') {
    return 'The request timed out. The API may be waking up. Try again in a moment.'
  }
  return 'The API may be waking up. Try again in a moment.'
}

// Per-airport drill (TIR-317): Avg / Median / P90 strip plus busiest-hours and
// day-of-week CSS bar charts. Bars are divs, not a chart lib, per the
// WaitHistoryChart no-dependency convention; color is never the sole signal
// (values are printed next to every bar).
export function AirportDetail({ summary, onBack, onReportWaitTime }: AirportDetailProps) {
  const code = summary.airport
  const [stats, setStats] = useState<AirportStats | null>(null)
  const [state, setState] = useState<LoadState>('loading')
  const [failure, setFailure] = useState<LoadFailure | null>(null)
  const online = useOnlineStatus()

  // Initial load: retry with backoff on network-level failures (cold start),
  // showing the "waking up" state instead of an error. A device without a
  // connection is never a cold start - it gets its own offline state.
  //
  // TIR-1683: the load runs single-flight per airport code (a mount whose
  // effect runs twice issues one request, not two) and the flight is released
  // on unmount/route change, which aborts the underlying request instead of
  // leaving it to settle in the background.
  const flight = useRef<ReturnType<typeof singleFlight<AirportStats>> | null>(null)

  const loadWithRetry = useCallback(async () => {
    if (!online) {
      flight.current?.release()
      flight.current = null
      setStats(null)
      setFailure(null)
      setState('offline')
      return
    }
    setFailure(null)
    setStats(null)
    setState('waking')
    // A fresh load supersedes any flight still in progress (Retry pressed
    // while a request was running): release it before acquiring a new one.
    flight.current?.release()
    const current = singleFlight(code, (signal) =>
      fetchWithColdStartRetry(() => getAirportWaitStats(code, { signal }), signal),
    )
    flight.current = current
    try {
      const s = await current.promise
      setStats(s)
      setState('ready')
    } catch (err) {
      // The user navigated away mid-load: the route is gone, so there is no
      // state to transition and no failure to show.
      if (isAbortError(err)) return
      setStats(null)
      setFailure(describeFailure(err))
      setState(phaseAfterNetworkFailure(online))
    }
  }, [code, online])

  useEffect(() => {
    void loadWithRetry()
    // Route change / unmount: cancel the in-flight detail request instead of
    // letting it run to completion in the background.
    return () => {
      flight.current?.release()
      flight.current = null
    }
  }, [loadWithRetry])

  // Pick up new crowd data every 60s, in step with the dashboard refresh.
  // Each tick owns its own AbortController so a navigation (or the next tick)
  // cancels a refresh that is still in flight.
  const refreshController = useRef<AbortController | null>(null)
  useLiveRefresh(() => {
    refreshController.current?.abort()
    const controller = new AbortController()
    refreshController.current = controller
    getAirportWaitStats(code, { signal: controller.signal })
      .then((s) => {
        if (!controller.signal.aborted) setStats(s)
      })
      .catch(() => {})
  })
  useEffect(() => () => refreshController.current?.abort(), [])

  return (
    <section className="pt-8" aria-labelledby="detail-heading">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          ← All airports
        </button>
        <button
          type="button"
          onClick={onReportWaitTime}
          data-testid="detail-report-button"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-brand-500 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
        >
          Report a wait time
        </button>
      </div>

      {state === 'error' && failure && (
        <div
          className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
        >
          <p className="text-sm font-semibold text-slate-900">Could not load stats for {code}.</p>
          <p className="mt-1 text-xs text-slate-500">{failureDetail(failure)}</p>
          <button
            type="button"
            onClick={() => void loadWithRetry()}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Retry
          </button>
        </div>
      )}

      {state === 'offline' && (
        <div
          className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
        >
          <p className="text-sm font-semibold text-slate-900">You appear to be offline.</p>
          <p className="mt-1 text-xs text-slate-500">
            Reconnect to load {code} stats, then try again.
          </p>
          <button
            type="button"
            onClick={() => void loadWithRetry()}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Retry
          </button>
        </div>
      )}

      {(state === 'loading' || state === 'waking') && (
        <p className="mt-6 text-sm text-slate-500" role="status" aria-live="polite">
          Waking up the service — this can take a few seconds on first load. Loading {code} stats…
        </p>
      )}

      {state === 'ready' && stats && (
        <>
          <h1 id="detail-heading" className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            {stats.airport} · {stats.airportName}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Based on {stats.sampleSize} crowd report{stats.sampleSize === 1 ? '' : 's'}; latest reported{' '}
            {formatAge(summary.latestReportedAt)}.
            {isStale(summary.latestReportedAt) && summary.latestReportedAt && (
              <span
                data-testid="stale-badge"
                className="ml-2 inline-flex items-center rounded-full border border-slate-300 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500"
              >
                Stale - treat as historical
              </span>
            )}
          </p>

          <dl className="mt-5 grid grid-cols-3 gap-3">
            <Stat label="Average" value={formatAverage(stats.overall.averageMinutes)} />
            <Stat label="Median (P50)" value={formatAverage(stats.overall.p50Minutes)} />
            <Stat label="Worst case (P90)" value={formatAverage(stats.overall.p90Minutes)} />
          </dl>

          <BarChart
            title="Busiest hours"
            buckets={stats.byHourOfDay.map((h) => ({
              key: String(h.hour),
              label: `${h.hour}`,
              bucket: h,
            }))}
          />
          <BarChart
            title="By day of week"
            buckets={stats.byDayOfWeek.map((d) => ({
              key: String(d.day),
              label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.day] ?? String(d.day),
              bucket: d,
            }))}
          />
        </>
      )}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 text-lg font-bold text-slate-900">{value}</dd>
    </div>
  )
}

interface BarDatum {
  key: string
  label: string
  bucket: StatsBucket
}

function BarChart({ title, buckets }: { title: string; buckets: BarDatum[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.bucket.averageMinutes ?? 0))
  const AREA_PX = 128 // matches h-32
  const summaryText = buckets
    .filter((b) => b.bucket.averageMinutes !== null)
    .map((b) => `${b.label}: ${formatAverage(b.bucket.averageMinutes)}`)
    .join(', ')
  return (
    <figure className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <figcaption className="text-sm font-semibold text-slate-900">{title}</figcaption>
      <p className="sr-only">
        {title}. {summaryText === '' ? 'No data yet.' : summaryText}
      </p>
      <div aria-hidden="true" className="mt-3">
        <div className="flex items-end gap-1" style={{ height: `${AREA_PX}px` }}>
          {buckets.map((b) => {
            const v = b.bucket.averageMinutes
            const heightPx = v === null ? 3 : Math.max(4, Math.round((v / max) * AREA_PX))
            return (
              <div
                key={b.key}
                title={`${b.label}: ${formatAverage(v)}`}
                className={`min-w-0 flex-1 rounded-t ${v === null ? 'bg-slate-100' : 'bg-brand-500/80'}`}
                style={{ height: `${heightPx}px` }}
              />
            )
          })}
        </div>
        <div className="mt-1 flex gap-1">
          {buckets.map((b) => {
            const v = b.bucket.averageMinutes
            return (
              <div key={b.key} className="min-w-0 flex-1 text-center">
                <p className="truncate text-[10px] text-slate-500">
                  {v === null ? '' : formatAverage(v).replace(' min', '')}
                </p>
                <p className="truncate text-[10px] text-slate-500">{b.label}</p>
              </div>
            )
          })}
        </div>
      </div>
    </figure>
  )
}
