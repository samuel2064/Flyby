import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, RequestTimeoutError } from '../api/client'
import { getAirportWaitStats, getAirportCheckpoints } from '../api/summary'
import { getAirportForecasts } from '../api/forecasts'
import type { AirportForecastEntry } from '../api/forecasts'
import type {
  AirportStats,
  AirportSummary,
  StatsBucket,
  AirportCheckpointView,
} from '../api/summary'
import {
  formatAge,
  formatAverage,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  freshnessStateFor,
  isHistorical,
  latestTimestamp,
  hasEnoughReports,
  insufficientStatisticsMessage,
  resolveStatisticsThresholds,
  severityFor,
  SEVERITY_SPECS,
} from '../lib/dashboard'
import { FreshnessBadge } from './FreshnessBadge'
import { CheckpointHistory } from './CheckpointHistory'
import { useRefreshInterval } from '../hooks/useRefreshInterval'
import { REPORT_ACTION_ID, useReportSheet } from '../contexts/ReportSheetContext'
import NoCheckpointsState from './states/NoCheckpointsState'
import NotFoundState from './states/NotFoundState'
import ChartEmptyState from './states/ChartEmptyState'

interface AirportDetailProps {
  // Airport code (from the URL param). When arriving via the dashboard drill,
  // pass the full summary row so the staleness badge uses latestReportedAt.
  code: string
  summary?: AirportSummary
  onBack: () => void
  // The honest no-checkpoints state needs somewhere to send the traveler
  // (PR #119: a view that shows neither data nor an honest empty state is
  // the defect; a zero-checkpoint airport is a data state, not a failure).
  onSearchAgain?: () => void
  onBrowsePopular?: () => void
}

// API-failure gate (TIR-1663): every request now settles one way or the other
// (apiFetch aborts on a client-side timeout), and any failure - non-2xx
// (ApiError), timeout, or network rejection - lands in the recoverable error
// card with a Retry control instead of leaving "Loading {code} stats…" up
// forever on a held-open edge connection.
interface LoadFailure {
  // 'http' = API answered non-2xx; 'timeout' = the request never settled;
  // 'network' = fetch rejected (DNS/offline/connection reset).
  kind: 'http' | 'timeout' | 'network'
  status?: number
}

function formatBestHour(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12
  return `${h12} ${hour < 12 ? 'AM' : 'PM'}`
}

function describeFailure(err: unknown): LoadFailure {
  if (err instanceof ApiError) {
    return { kind: 'http', status: err.status }
  }
  if (err instanceof RequestTimeoutError) {
    return { kind: 'timeout' }
  }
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
// day-of-week CSS bar charts. Bars are divs, not a chart lib; color is never
// the sole signal (values are printed next to every bar).
export function AirportDetail({ code, summary, onBack, onSearchAgain, onBrowsePopular }: AirportDetailProps) {
  const { openReportSheet, setReportedHandler } = useReportSheet()
  const [stats, setStats] = useState<AirportStats | null>(null)
  const [checkpoints, setCheckpoints] = useState<AirportCheckpointView[] | null>(null)
  const [forecasts, setForecasts] = useState<AirportForecastEntry[] | null>(null)
  const [forecastsLoading, setForecastsLoading] = useState(true)
  const [forecastsFailed, setForecastsFailed] = useState(false)
  const [failure, setFailure] = useState<LoadFailure | null>(null)

  // One in-flight budget per detail view (TIR-1683): leaving the route, a
  // retry, or a refresh tick aborts the previous request instead of letting
  // it settle against an unmounted component - QA observed both detail calls
  // running to completion after Back, wasting bandwidth on a sleeping API.
  // The caller signal composes with apiFetch's timeout budget and surfaces as
  // a plain abort, never as RequestTimeoutError.
  const inFlightRef = useRef<AbortController | null>(null)
  const startRequests = useCallback(() => {
    inFlightRef.current?.abort()
    const controller = new AbortController()
    inFlightRef.current = controller
    return controller.signal
  }, [])

  useEffect(() => () => { inFlightRef.current?.abort() }, [])

  const load = useCallback(() => {
    // In-flight requests must not set state after a retry/unmount swap.
    let cancelled = false
    const signal = startRequests()
    setFailure(null)
    setStats(null)
    setCheckpoints(null)
    setForecasts(null)
    setForecastsLoading(true)
    setForecastsFailed(false)
    getAirportWaitStats(code, { signal })
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch((err) => {
        // A caller abort is navigation/retry housekeeping, not a failure.
        if (cancelled || (err as Error)?.name === 'AbortError') return
        setFailure(describeFailure(err))
      })
    // Checkpoint list is auxiliary navigation (links into /checkpoint/:id,
    // the per-checkpoint drill/report surface). Failure hides the section
    // instead of blocking the stats drill - same no-fabrication rule as the
    // forecast chips.
    getAirportCheckpoints(code, { signal })
      .then((c) => {
        if (!cancelled) setCheckpoints(c)
      })
      .catch(() => {
        if (!cancelled) setCheckpoints(null)
      })
    getAirportForecasts(code, { signal })
      .then((response) => {
        if (cancelled) return
        const entries = response?.data?.forecasts
        setForecasts(Array.isArray(entries) ? entries : null)
        setForecastsFailed(false)
        setForecastsLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setForecasts(null)
        setForecastsFailed(true)
        setForecastsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [code, startRequests])

  useEffect(() => load(), [load])

  useEffect(() => {
    setReportedHandler(() => {
      void load()
    })
    return () => {
      setReportedHandler(() => {})
    }
  }, [load, setReportedHandler])

  // Pick up new crowd data every 60s, in step with the dashboard refresh.
  useRefreshInterval(() => {
    const signal = startRequests()
    getAirportWaitStats(code, { signal })
      .then(setStats)
      .catch(() => {})
  }, 60_000)

  const airportName = summary?.airportName ?? stats?.airportName ?? code
  // The airport-level badge has to agree with the page's own data: "Waiting
  // for first report" is only true when the airport has NO reports at all
  // (P0 Finding 1: the three states are mutually exclusive). The routed app
  // never passes a summary row, so the timestamp comes from the stats payload
  // and, as a fallback, from the newest checkpoint reading the page already
  // loads - without one of those the badge contradicts the statistics printed
  // right next to it.
  const checkpointLatestReportedAt = useMemo(
    () => latestTimestamp((checkpoints ?? []).map((cp) => cp.latestReportedAt)),
    [checkpoints],
  )
  const latestReportedAt =
    stats?.latestReportedAt ?? summary?.latestReportedAt ?? checkpointLatestReportedAt
  const forecastByCheckpoint = useMemo(() => {
    const map = new Map<string, AirportForecastEntry>()
    for (const forecast of forecasts ?? []) {
      if (typeof forecast?.checkpointId === 'string') map.set(forecast.checkpointId, forecast)
    }
    return map
  }, [forecasts])
  // A 404 means the airport is not in Flyby, so offering "Report wait time"
  // for it would be offering an action the API cannot complete.
  const notFound = failure?.kind === 'http' && failure.status === 404
  const statisticsThresholds = resolveStatisticsThresholds(stats?.thresholds)

  return (
    <section className="pt-8" aria-labelledby="detail-heading">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
      >
        ← All airports
      </button>
      {!notFound && (
        <button
          type="button"
          id={REPORT_ACTION_ID}
          data-testid={REPORT_ACTION_ID}
          onClick={() => openReportSheet(code)}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500 ml-2"
        >
          Report a wait time
        </button>
      )}

      {failure && failure.kind === 'http' && failure.status === 404 && (
        <NotFoundState
          title="We couldn't find that airport."
          description={`${code} isn't in Flyby yet, or the link may be wrong. Search for an airport to report a wait time.`}
          onSearchAgain={onSearchAgain ?? onBack}
          onBrowsePopular={onBrowsePopular ?? onBack}
        />
      )}

      {failure && !(failure.kind === 'http' && failure.status === 404) && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm" role="alert">
          <p className="text-sm font-semibold text-slate-900">Could not load stats for {code}.</p>
          <p className="mt-1 text-xs text-slate-500">{failureDetail(failure)}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Retry
          </button>
        </div>
      )}

      {!failure && !stats && (
        <p className="mt-6 text-sm text-slate-500" role="status" aria-live="polite">
          Waking up the service — this can take a few seconds on first load. Loading {code} stats…
        </p>
      )}

      {stats && (
        <>
          <h1 id="detail-heading" className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            {code} · {airportName}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Based on {stats.sampleSize} crowd report{stats.sampleSize === 1 ? '' : 's'}{latestReportedAt ? `; ${formatObservationTime(latestReportedAt)} · ${formatAge(latestReportedAt)}` : ''}.
            <span className="ml-2 inline-flex align-middle">
              <FreshnessBadge
                state={freshnessStateFor({
                  reportedAt: latestReportedAt,
                  reportCount: stats.sampleSize,
                  hasReading: latestReportedAt !== null,
                })}
                testId="airport-stats-freshness-badge"
              />
            </span>
          </p>

          {hasEnoughReports(stats.sampleSize, statisticsThresholds.percentiles) ? (
            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Average" value={formatAverage(stats.overall.averageMinutes)} />
              <Stat label="Median (P50)" value={formatAverage(stats.overall.p50Minutes)} />
              <Stat label="Worst case (P90)" value={formatAverage(stats.overall.p90Minutes)} />
              <Stat label="Upper tail (P95)" value={formatAverage(stats.overall.p95Minutes ?? null)} />
            </dl>
          ) : (
            <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">
                {insufficientStatisticsMessage(stats.sampleSize, statisticsThresholds.percentiles)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Percentile statistics need at least {statisticsThresholds.percentiles} reports before they can be shown.
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Latest observed wait: {stats.latestWaitMinutes !== null ? formatMinutes(stats.latestWaitMinutes) : '—'}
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
            suppressed={!hasEnoughReports(stats.sampleSize, statisticsThresholds.patterns)}
            emptyHeadline="Need 5+ reports in the same hour"
            emptyDescription="This chart compares average waits by hour of the day. Each hour needs at least 5 reports before its average wait means anything."
            suppressedHeadline={insufficientStatisticsMessage(stats.sampleSize, statisticsThresholds.patterns)}
            suppressedDescription={`Busiest-hour patterns need at least ${statisticsThresholds.patterns} reports before they can be shown.`}
          />
          <BarChart
            title="By day of week"
            buckets={stats.byDayOfWeek.map((d) => ({
              key: String(d.day),
              label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.day] ?? String(d.day),
              bucket: d,
            }))}
            suppressed={!hasEnoughReports(stats.sampleSize, statisticsThresholds.dayOfWeek)}
            emptyHeadline="Need 5+ reports on the same day"
            emptyDescription="This chart compares average waits by day of the week. Each day needs at least 5 reports before its average wait means anything."
            suppressedHeadline={insufficientStatisticsMessage(stats.sampleSize, statisticsThresholds.dayOfWeek)}
            suppressedDescription={`Day-of-week patterns need at least ${statisticsThresholds.dayOfWeek} reports before they can be shown.`}
          />
        </>
      )}

      {checkpoints && checkpoints.length > 0 && (
        <section aria-labelledby="checkpoints-heading" className="mt-8">
          <h2 id="checkpoints-heading" className="text-lg font-semibold text-slate-900">
            Checkpoints
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="checkpoint-links">
            {checkpoints.map((cp) => {
              // TIR-465 display conventions (mirrors the PublicDashboard cards):
              // latest waits are crowd REPORTS, so they render as whole minutes
              // (formatMinutes, not formatAverage); the severity chip carries the
              // shared wait-color thresholds (color + text label, never color
              // alone); stale readings are de-emphasized with an age line.
              const hasData = cp.latestWaitTimeMinutes !== null
              const severity = severityFor(cp.latestWaitTimeMinutes)
              const spec = SEVERITY_SPECS[severity]
              const stale = isHistorical(cp.latestReportedAt)
              const age = formatAge(cp.latestReportedAt)
              const sampleSize = typeof cp.sampleSize === 'number' ? cp.sampleSize : null
              const freshness = freshnessState(cp.latestReportedAt, hasData)
              const terminalText = cp.terminal ? `Terminal ${cp.terminal}` : ''
              const forecast = forecastByCheckpoint.get(cp.id)
              const forecastThresholds = resolveStatisticsThresholds(forecast?.thresholds)
              const hasEnoughForecast =
                forecast !== undefined &&
                hasEnoughReports(forecast.sampleCount, forecastThresholds.patterns)
              const best =
                hasEnoughForecast &&
                Array.isArray(forecast?.bestHours) &&
                typeof forecast?.bestHours[0]?.hour === 'number' &&
                typeof forecast?.bestHours[0]?.predictedMinutes === 'number'
                  ? forecast.bestHours[0]
                  : undefined
              const consensusMinutes =
                hasEnoughForecast &&
                typeof forecast?.currentConsensusMinutes === 'number' &&
                Number.isFinite(forecast?.currentConsensusMinutes) &&
                forecast.currentConsensusMinutes >= 0
                  ? Math.round(forecast?.currentConsensusMinutes as number)
                  : undefined
              return (
                <li
                  key={cp.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-500"
                >
                  <Link
                    to={`/checkpoint/${cp.id}`}
                    aria-label={`${cp.name}${terminalText ? ` ${terminalText}` : ''}: ${
                      hasData
                        ? `${spec.label}, latest wait ${formatMinutes(cp.latestWaitTimeMinutes)}, ${
                            freshness === 'live' ? 'live now' : 'historical'
                          }, ${formatObservationTime(cp.latestReportedAt)} · reported ${age}${
                            sampleSize !== null
                              ? ` · ${sampleSize} report${sampleSize === 1 ? '' : 's'}`
                              : ''
                          }`
                        : 'no reports yet, waiting for first report'
                    }. Open checkpoint.`}
                    className="block focus:outline-none focus:ring-2 focus:ring-brand-500 rounded-2xl"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{cp.name}</span>
                      {hasData && (
                        <span
                          data-testid={`checkpoint-severity-${severity}`}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
                        >
                          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
                          {spec.label}
                        </span>
                      )}
                      <FreshnessBadge state={freshness} testId="checkpoint-freshness-badge" />
                    </span>
                    {forecastsLoading ? (
                      <span
                        className="mt-1 block h-4 w-24 animate-pulse rounded-full bg-gray-200"
                        aria-hidden="true"
                        data-testid="best-time-skeleton"
                      />
                    ) : best ? (
                      <span
                        className="mt-1 inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700"
                        data-testid="best-time-chip"
                        title="Quietest upcoming hour today, from crowd reports"
                      >
                        Best ~{formatBestHour(best.hour)} · {best.predictedMinutes} min
                      </span>
                    ) : null}
                    {consensusMinutes !== undefined && (
                      <span
                        className="mt-0.5 block text-xs text-slate-500"
                        data-testid="crowd-consensus-line"
                      >
                        Crowd consensus ~{consensusMinutes} min ({forecast?.sampleCount} reports)
                      </span>
                    )}
                    {cp.terminal && (
                      <span className="mt-0.5 block text-xs text-slate-500">Terminal {cp.terminal}</span>
                    )}
                    {hasData ? (
                      <span
                        data-testid={`checkpoint-latest-${cp.id}`}
                        className="mt-1 block text-xs text-slate-500"
                      >
                        Latest:{' '}
                        <span
                          className={`${
                            stale ? 'font-medium text-slate-500' : 'font-semibold text-slate-900'
                          }`}
                        >
                          {formatMinutes(cp.latestWaitTimeMinutes)}
                        </span>
                        {cp.latestReportedAt ? ` · ${formatObservationTime(cp.latestReportedAt)} · ${age}` : ''}
                        {sampleSize !== null
                          ? ` · ${sampleSize} report${sampleSize === 1 ? '' : 's'}`
                          : ''}
                      </span>
                    ) : (
                      <span className="mt-1 block text-xs text-slate-500">No reports yet</span>
                    )}
                  </Link>
                  {/* TIR-2150: the forecast is a chart surface too. When there
                      is no usable forecast the chip used to disappear without a
                      word, so a traveler could not tell "not enough reports
                      yet" from "the forecast is broken". It now says which of
                      the two it is. Rendered outside the Link so there are no
                      nested interactive elements. */}
                  {!forecastsLoading && !best && consensusMinutes === undefined && (
                    <ChartEmptyState
                      variant="compact"
                      testId="forecast-empty-state"
                      headline={forecastsFailed ? 'Forecast unavailable' : 'No forecast yet'}
                      description={
                        forecastsFailed
                          ? 'We could not load the forecast for this checkpoint. The reported wait times above are still current.'
                          : typeof forecast?.sampleCount === 'number'
                            ? `${insufficientStatisticsMessage(forecast.sampleCount, forecastThresholds.patterns)}. Reporting the wait you saw is what fills it in.`
                            : `Forecasts need at least ${forecastThresholds.patterns} reports from past weeks. Reporting the wait you saw is what fills it in.`
                      }
                    />
                  )}
                  {/* TIR-2128 M4 parity: per-checkpoint 4-hour history expander
                      (ported from the deploy tree). Rendered outside the Link so
                      there are no nested interactive elements. */}
                  <CheckpointHistory
                    checkpointId={cp.id}
                    reportActionHref={`#${REPORT_ACTION_ID}`}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* PR #119 (converged port): an airport with zero checkpoints is a data
          state, not a defect - but the view must say so honestly. Without this
          the section simply vanished, leaving a traveler with a stats drill
          and no way to tell "no checkpoints yet" from "the list failed". */}
      {checkpoints && checkpoints.length === 0 && (
        <section aria-labelledby="checkpoints-heading" className="mt-8">
          <h2 id="checkpoints-heading" className="text-lg font-semibold text-slate-900">
            Checkpoints
          </h2>
          <NoCheckpointsState
            onSearchAgain={onSearchAgain ?? onBack}
            onBrowsePopular={onBrowsePopular ?? onBack}
          />
        </section>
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
  suppressed?: boolean
  emptyHeadline: string
  emptyDescription: string
  suppressedHeadline?: string
  suppressedDescription?: string
}

function BarChart({
  title,
  buckets,
  suppressed = false,
  emptyHeadline,
  emptyDescription,
  suppressedHeadline,
  suppressedDescription,
}: BarChartProps) {
  const max = Math.max(1, ...buckets.map((b) => b.bucket.averageMinutes ?? 0))
  const AREA_PX = 128 // matches h-32
  // TIR-2309: a plotted bucket carries the number of reports behind it, so a
  // traveler can see how much of a pattern they are looking at.
  const summaryText = buckets
    .filter((b) => b.bucket.averageMinutes !== null)
    .map((b) => `${b.label}: ${formatAverage(b.bucket.averageMinutes)} (${b.bucket.sampleSize} reports)`)
    .join(', ')
  // TIR-2150: a chart with no plottable bucket is an empty state, not an
  // empty box - the bars below the threshold would be flat stubs that read
  // as "this is the pattern".
  const hasData = !suppressed && buckets.some((b) => b.bucket.averageMinutes !== null)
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
                  title={
                    v === null
                      ? `${b.label}: ${b.bucket.sampleSize === 0 ? 'no reports yet' : 'not enough reports yet'}`
                      : `${b.label}: ${formatAverage(v)} (${b.bucket.sampleSize} reports)`
                  }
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
            headline={suppressed ? (suppressedHeadline ?? emptyHeadline) : emptyHeadline}
            description={suppressed ? (suppressedDescription ?? emptyDescription) : emptyDescription}
            action={{ label: 'Report a wait time', href: `#${REPORT_ACTION_ID}` }}
          />
        </div>
      )}
    </figure>
  )
}
