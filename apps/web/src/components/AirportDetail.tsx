import { useCallback, useEffect, useMemo, useState } from 'react'
import { getAirportWaitStats } from '../api/summary'
import { getWaitTimes } from '../api/waitTimes'
import { ApiError, RequestTimeoutError } from '../api/client'
import type { AirportStats, AirportSummary, StatsBucket } from '../api/summary'
import type { WaitTime } from '../api/types'
import { fetchWithColdStartRetry } from '../lib/coldStart'
import { phaseAfterNetworkFailure } from '../lib/connectivity'
import { checkpointOptions } from '../data/airports'
import { buildAirportCheckpointEntries } from '../lib/airportCheckpoints'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import {
  airportFreshness,
  formatAge,
  formatAverage,
  formatMinutes,
  formatObservationTime,
  MIN_REPORTS_FOR_STATS,
} from '../lib/dashboard'
import { AirportCheckpoints } from './AirportCheckpoints'
import { ChartEmptyState } from './ChartEmptyState'
import { FreshnessBadge } from './FreshnessBadge'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useForecasts } from '../hooks/useForecasts'
import { buildBestByCheckpoint } from '../lib/forecastChip'
import { buildConsensusByCheckpoint } from '../lib/crowdConsensus'

interface AirportDetailProps {
  // Summary row carries the mount-time snapshot (latestReportedAt, sample
  // size) for the staleness indicator (TIR-343). Once the wait-stats payload
  // has loaded, the page uses its own timestamps instead (TIR-2123).
  summary: AirportSummary
  onBack: () => void
  // Optional checkpoint: a per-checkpoint report (TIR-2041) preselects that
  // checkpoint in the sheet; without one the sheet asks which checkpoint.
  onReportWaitTime: (checkpoint?: string) => void
}

// Same load lifecycle as the dashboard (TIR-1663): the cold-start gate must
// exist on every API-backed route, not just the landing view.
type LoadState = 'loading' | 'waking' | 'offline' | 'ready' | 'error'

// The checkpoint list has its own lifecycle: a failing stats endpoint must
// not take the per-checkpoint cards down with it (and vice versa).
type CheckpointState = 'loading' | 'offline' | 'ready' | 'error'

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
  // Raw report rows for this airport: one row per report, reduced to the
  // freshest one per checkpoint on the client.
  const [checkpointRows, setCheckpointRows] = useState<WaitTime[]>([])
  const [checkpointState, setCheckpointState] = useState<CheckpointState>('loading')
  const { forecasts, loading: forecastsLoading } = useForecasts(code, null)
  const bestByCheckpoint = useMemo(() => buildBestByCheckpoint(forecasts), [forecasts])
  const consensusByCheckpoint = useMemo(
    () => buildConsensusByCheckpoint(forecasts),
    [forecasts],
  )
  const online = useOnlineStatus()

  // TIR-2123: the badge must agree with the data this page renders. The
  // summary row is a snapshot from when the app mounted, so a report from
  // another traveler leaves it stale - the badge would claim "waiting for
  // first report" next to the statistics the page just fetched. The page's
  // own wait-stats payload wins once it has loaded.
  const freshness = useMemo(
    () =>
      airportFreshness({
        summaryReportedAt: summary.latestReportedAt,
        statsReportedAt: stats?.latestReportedAt,
        sampleSize: stats?.sampleSize,
      }),
    [summary.latestReportedAt, stats?.latestReportedAt, stats?.sampleSize],
  )

  // Initial load: retry with backoff on network-level failures (cold start),
  // showing the "waking up" state instead of an error. A device without a
  // connection is never a cold start - it gets its own offline state.
  const loadWithRetry = useCallback(async () => {
    if (!online) {
      setStats(null)
      setFailure(null)
      setState('offline')
      return
    }
    setFailure(null)
    setStats(null)
    setState('waking')
    try {
      const s = await fetchWithColdStartRetry(() => getAirportWaitStats(code))
      setStats(s)
      setState('ready')
    } catch (err) {
      setStats(null)
      setFailure(describeFailure(err))
      setState(phaseAfterNetworkFailure(online))
    }
  }, [code, online])

  useEffect(() => {
    void loadWithRetry()
  }, [loadWithRetry])

  // TIR-2041: the per-checkpoint cards live on this route, so this route
  // loads the raw reports for the airport. Same cold-start contract as the
  // stats load: retry with backoff on network-level failures, and an offline
  // device gets its own state instead of a request.
  const loadCheckpoints = useCallback(async () => {
    if (!online) {
      setCheckpointState('offline')
      return
    }
    setCheckpointState('loading')
    try {
      const rows = await fetchWithColdStartRetry(() => getWaitTimes(code))
      setCheckpointRows(rows)
      setCheckpointState('ready')
    } catch {
      setCheckpointState('error')
    }
  }, [code, online])

  useEffect(() => {
    void loadCheckpoints()
  }, [loadCheckpoints])

  // Pick up new crowd data every 60s, in step with the dashboard refresh.
  // One refresh cycle, two endpoints: the airport aggregates and the airport's
  // checkpoint rows.
  const refresh = useCallback(() => {
    getAirportWaitStats(code)
      .then(setStats)
      .catch(() => {})
    getWaitTimes(code)
      .then((rows) => {
        setCheckpointRows(rows)
        setCheckpointState('ready')
      })
      .catch(() => {})
  }, [code])

  useLiveRefresh(refresh)

  // The checkpoint list: every checkpoint the airport has (shared reference
  // data, no request), each carrying its freshest report when there is one.
  const checkpointEntries = useMemo(
    () => buildAirportCheckpointEntries(checkpointOptions(code), checkpointRows),
    [code, checkpointRows],
  )

  // The per-checkpoint cards (and the 4-hour history behind them) belong to
  // this route: the search view unmounts the moment an airport is picked,
  // which used to leave them unreachable (TIR-2041).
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
          onClick={() => onReportWaitTime()}
          data-testid="detail-report-button"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-brand-500 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
        >
          Report a wait time
        </button>
      </div>

      <h1 id="detail-heading" className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
        {summary.airport} · {summary.airportName}
      </h1>
      <p className="mt-1 text-xs text-slate-500">
        {freshness.latestReportedAt
          ? `${formatObservationTime(freshness.latestReportedAt)} · ${formatAge(freshness.latestReportedAt)}.`
          : freshness.hasReports
            ? 'Report times unavailable.'
            : 'No traveler reports for this airport yet.'}
        <span className="ml-2 inline-flex align-middle">
          <FreshnessBadge
            state={freshness.state}
            testId="airport-stats-freshness-badge"
          />
        </span>
      </p>

      <AirportCheckpoints
        airportCode={code}
        entries={checkpointEntries}
        bestByCheckpoint={bestByCheckpoint}
        consensusByCheckpoint={consensusByCheckpoint}
        forecastsLoading={forecastsLoading}
        loading={checkpointState === 'loading'}
        offline={checkpointState === 'offline'}
        error={checkpointState === 'error'}
        onReport={onReportWaitTime}
        onRetry={() => void loadCheckpoints()}
      />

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
          <p className="mt-6 text-xs text-slate-500">
            Based on {stats.sampleSize} crowd report{stats.sampleSize === 1 ? '' : 's'}.
          </p>

          {stats.sampleSize >= MIN_REPORTS_FOR_STATS ? (
            <dl className="mt-5 grid grid-cols-3 gap-3">
              <Stat label="Average" value={formatAverage(stats.overall.averageMinutes)} />
              <Stat label="Median (P50)" value={formatAverage(stats.overall.p50Minutes)} />
              <Stat label="Worst case (P90)" value={formatAverage(stats.overall.p90Minutes)} />
            </dl>
          ) : (
            <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">Insufficient data for statistics</p>
              <p className="mt-1 text-xs text-slate-500">
                Percentile statistics need at least {MIN_REPORTS_FOR_STATS} reports. This airport has{' '}
                {stats.sampleSize} report{stats.sampleSize === 1 ? '' : 's'} so far.
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Latest observed wait:{' '}
                {stats.latestWaitMinutes !== null ? formatMinutes(stats.latestWaitMinutes) : '—'}
              </p>
            </div>
          )}

          {/* TIR-2150: the charts always render, so a traveler always sees what
              the page would show. Below the reporting threshold each chart
              explains what it needs instead of leaving an empty box. */}
          <BarChart
            title="Busiest hours"
            buckets={stats.byHourOfDay.map((h) => ({
              key: String(h.hour),
              label: `${h.hour}`,
              bucket: h,
            }))}
            emptyHeadline="Need 5+ reports to show busiest hour pattern"
            emptyDescription="This chart compares average waits by hour of the day. It needs 5 reports for this airport before a pattern can appear."
            onReport={() => onReportWaitTime()}
          />
          <BarChart
            title="By day of week"
            buckets={stats.byDayOfWeek.map((d) => ({
              key: String(d.day),
              label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.day] ?? String(d.day),
              bucket: d,
            }))}
            emptyHeadline="Need 5+ reports to show day-of-week trends"
            emptyDescription="This chart compares average waits by day of the week. It needs 5 reports for this airport before a pattern can appear."
            onReport={() => onReportWaitTime()}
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

interface BarChartProps {
  title: string
  buckets: BarDatum[]
  emptyHeadline: string
  emptyDescription: string
  onReport?: () => void
}

function BarChart({ title, buckets, emptyHeadline, emptyDescription, onReport }: BarChartProps) {
  const max = Math.max(1, ...buckets.map((b) => b.bucket.averageMinutes ?? 0))
  const AREA_PX = 128 // matches h-32
  const summaryText = buckets
    .filter((b) => b.bucket.averageMinutes !== null)
    .map((b) => `${b.label}: ${formatAverage(b.bucket.averageMinutes)}`)
    .join(', ')
  // TIR-2150: a chart with no plottable bucket is an empty state, not an
  // empty box - the bars below the threshold would be flat stubs that read
  // as "this is the pattern".
  const hasData = buckets.some((b) => b.bucket.averageMinutes !== null)
  return (
    <figure className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <figcaption className="text-sm font-semibold text-slate-900">{title}</figcaption>
      <p className="sr-only">
        {title}. {summaryText === '' ? 'No data yet.' : summaryText}
      </p>
      {hasData ? (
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
      ) : (
        <div className="mt-3">
          <ChartEmptyState
            headline={emptyHeadline}
            description={emptyDescription}
            action={onReport ? { label: 'Report a wait time', onClick: onReport } : undefined}
          />
        </div>
      )}
    </figure>
  )
}
