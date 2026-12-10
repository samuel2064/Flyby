import { useCallback, useEffect, useMemo, useState } from 'react'
import { getWaitTimesSummary } from '../api/summary'
import { fetchWithColdStartRetry } from '../lib/coldStart'
import { phaseAfterNetworkFailure } from '../lib/connectivity'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import type { AirportSummary } from '../api/summary'
import {
  filterAirports,
  formatAge,
  formatMinutes,
  formatObservationTime,
  FRESHNESS_LABELS,
  FRESHNESS_SECTIONS,
  groupByFreshness,
  severityFor,
  sortBySeverity,
  SEVERITY_SPECS,
} from '../lib/dashboard'
import { FreshnessBadge } from './FreshnessBadge'
import { SkeletonCard } from './SkeletonCard'

const AUTO_REFRESH_MS = 60_000

type FetchState = 'loading' | 'waking' | 'offline' | 'ready' | 'error'

interface DashboardProps {
  onSelectAirport: (airport: AirportSummary) => void
  onReportWaitTime: (airportCode: string) => void
}

// Landing dashboard: group tracked airports by report freshness, with
// 60s auto-refresh. Data comes from the live
// aggregate endpoint; no row ever exposes a reporter identity (TIR-309).
export function Dashboard({ onSelectAirport, onReportWaitTime }: DashboardProps) {
  const [airports, setAirports] = useState<AirportSummary[]>([])
  const [state, setState] = useState<FetchState>('loading')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('wait')
  // The time the API answered - kept apart from the age of the reports behind
  // it (TIR-1962). A dashboard can be fetched seconds ago and still be
  // showing a three-day-old reading.
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)
  const online = useOnlineStatus()

  // Initial load: retry with backoff on network-level failures (cold start),
  // showing a "waking up" state instead of an error. A device without a
  // connection is never a cold start: it gets its own offline state.
  const loadWithRetry = useCallback(async () => {
    if (!online) {
      setState('offline')
      return
    }
    setState('waking')
    try {
      const data = await fetchWithColdStartRetry(() => getWaitTimesSummary())
      setAirports(data.airports)
      setCheckedAt(new Date())
      setState('ready')
    } catch {
      setState(phaseAfterNetworkFailure(online))
    }
  }, [online])

  // Background auto-refresh: try once, silent on failure - keep old data
  // visible rather than disrupting the view with a transient cold start.
  const load = useCallback(async () => {
    if (!online) return
    try {
      const data = await getWaitTimesSummary()
      setAirports(data.airports)
      setCheckedAt(new Date())
      setState('ready')
    } catch {
      // Silent on background refresh
    }
  }, [online])

  useEffect(() => {
    void loadWithRetry()
    const timer = setInterval(() => void load(), AUTO_REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadWithRetry, load])

  const visible = useMemo(
    () => {
      const matches = filterAirports(airports, query)
      return sort === 'code'
        ? [...matches].sort((a, b) => a.airport.localeCompare(b.airport))
        : sortBySeverity(matches)
    },
    [airports, query, sort],
  )
  const groups = groupByFreshness(visible, Date.now())

  return (
    <section className="pt-8" aria-labelledby="dashboard-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1
            id="dashboard-heading"
            className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
          >
            Wait-time dashboard
          </h1>
          <p className="mt-2 max-w-xl text-sm text-slate-600 sm:text-base">
            See recent crowdsourced security waits and find airports that still need reports.
          </p>
        </div>
        <button
          type="button"
          data-testid="dashboard-report-button"
          onClick={() => onReportWaitTime('')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-700 focus:ring-offset-2 focus:ring-offset-slate-50"
        >
          Report a wait time
        </button>
      </div>

      <p aria-live="polite" className="text-xs text-slate-500">
        {state === 'ready'
          ? `Checked ${checkedAt ? checkedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'} · checks for new reports every 60s · each card shows when its report was observed`
          : state === 'waking'
            ? 'Waking up the service…'
            : state === 'offline'
              ? 'You are offline'
              : state === 'loading'
                ? 'Loading…'
                : ''}
      </p>

      {/* Prominent airport search: large input at the top of results (TIR-405 Task 5). */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <label htmlFor="dashboard-filter" className="sr-only">
          Filter airports by code or name
        </label>
        <input
          id="dashboard-filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search airports (e.g. JFK, Denver, LAX)…"
          // TIR-1672: placeholder text is text, so WCAG 1.4.3 applies (>= 4.5:1).
          // slate-400 measured 2.56:1; slate-600 is 7.58:1 on white.
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-600 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500 sm:text-base"
        />
        <label htmlFor="dashboard-sort" className="sr-only">Sort airports within each section</label>
        <select
          id="dashboard-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="wait">Longest wait first</option>
          <option value="code">Airport code A–Z</option>
        </select>
      </div>

      {/* TIR-1999: skeleton cards while the first fetch is in flight, so a
          cold Render instance shows an app-shaped loading state instead of a
          bare "Loading…" line. Offline keeps text-only: nothing is loading. */}
      {(state === 'loading' || state === 'waking') && (
        <>
          <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2" aria-hidden="true">
            <li><SkeletonCard /></li>
            <li><SkeletonCard /></li>
            <li><SkeletonCard /></li>
            <li><SkeletonCard /></li>
          </ul>
          <p className="mt-4 text-sm text-slate-500">
            {state === 'waking' ? 'Waking up the service…' : 'Loading airport wait times…'}
          </p>
        </>
      )}
      {state === 'offline' && (
        <p className="mt-6 text-sm text-slate-500">
          You are offline. Wait for a connection, then try again.
        </p>
      )}
      {state === 'offline' && (
        <button
          type="button"
          onClick={() => void loadWithRetry()}
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Try again
        </button>
      )}
      {state === 'error' && (
        <div
          className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
        >
          <p className="text-sm font-semibold text-slate-900">
            {online ? 'Could not load the dashboard.' : 'You are offline.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {online
              ? 'The API may be waking up. Try again in a moment.'
              : 'Wait for a connection, then try again.'}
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

      {online && state === 'ready' && (
        <div className="mt-5 space-y-4" data-testid="dashboard-list">
          {visible.length === 0 && query.trim() ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
              No airports match “{query.trim()}”.
            </p>
          ) : groups.live.length === 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="font-semibold text-slate-900">No live wait reports{query.trim() ? ' for these airports' : ' right now'}</h2>
              <p className="mt-1 text-sm text-slate-600">
                Live waits need a traveler report from the last 30 minutes. At the airport? Share your wait to help the next traveler.
              </p>
            </section>
          )}
          {FRESHNESS_SECTIONS.map((freshness) => groups[freshness].length > 0 && (
            <details key={freshness} open={freshness !== 'awaiting-first-report' || Boolean(query.trim())}>
              <summary className="min-h-[44px] cursor-pointer rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500">
                {FRESHNESS_LABELS[freshness]} ({groups[freshness].length})
              </summary>
              <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          {groups[freshness].map((a) => {
            const severity = severityFor(a.latestWaitMinutes)
            const spec = SEVERITY_SPECS[severity]
            const hasReading = a.latestWaitMinutes !== null && a.latestWaitMinutes !== undefined
            const age = formatAge(a.latestReportedAt)
            const observed = formatObservationTime(a.latestReportedAt)
            const historical = freshness === 'historical'
            return (
              // TIR-1630: the card root is a div, not a button - the per-card
              // "Report" control must be a sibling of the select control, not
              // a nested <button> (invalid HTML, broken a11y semantics). The
              // select control is a transparent overlay across the card; card
              // content opts out of pointer events so clicks reach it.
              <li key={a.airport} className="relative">
                <div className="relative flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500/50 hover:shadow">
                  <button
                    type="button"
                    onClick={() => onSelectAirport(a)}
                    aria-label={`${a.airport} ${a.airportName}: ${spec.label}, ${hasReading ? `latest wait ${formatMinutes(a.latestWaitMinutes)}` : 'no wait time reported'}, ${freshness === 'live' ? 'live now' : freshness === 'historical' ? 'historical' : 'waiting for first report'}, ${observed.replace(/^observed /, 'observed at ')}, ${age}, ${a.sampleSize} report${a.sampleSize === 1 ? '' : 's'}. View details.`}
                    className="absolute inset-0 rounded-2xl focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <div className="pointer-events-none min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{a.airport}</span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
                      >
                        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
                        {spec.label}
                      </span>
                      <FreshnessBadge state={freshness} testId="dashboard-freshness-badge" />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">{a.airportName}</p>
                  </div>
                  <div className="pointer-events-none shrink-0 text-right">
                    {/* TIR-1660 G2: the value carries the severity band shade
                        (>= 4.5:1 on the white card); staleness is de-emphasized
                        by the "Stale" badge above, never by a low-contrast number. */}
                    <p className={`text-lg font-bold ${historical ? 'text-slate-500' : spec.valueClass}`}>
                      {formatMinutes(a.latestWaitMinutes)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {observed} · {age}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {a.sampleSize} report{a.sampleSize === 1 ? '' : 's'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onReportWaitTime(a.airport)}
                    aria-label={`Report wait time at ${a.airport} (${a.airportName})`}
                    className="pointer-events-auto relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-brand-50 px-2 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    Report
                  </button>
                </div>
              </li>
            )
          })}
              </ul>
            </details>
          ))}
        </div>
      )}
    </section>
  )
}
