import { useCallback, useEffect, useMemo, useState } from 'react'
import { getWaitTimesSummary } from '../api/summary'
import type { AirportSummary, WaitTimesSummary } from '../api/summary'
import { readClientCache, writeClientCache } from '../api/client'
import {
  filterAirports,
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessLabel,
  freshnessSectionTitle,
  freshnessStateFor,
  latestTimestamp,
  severityFor,
  sortByFreshness,
  sortBySeverity,
  SEVERITY_SPECS,
  type FreshnessState,
} from '../lib/dashboard'
import { FreshnessBadge } from './FreshnessBadge'
import { SkeletonCard } from '../components/Skeleton'
import { useRefreshInterval } from '../hooks/useRefreshInterval'
import { REPORT_ACTION_ID, useReportSheet } from '../contexts/ReportSheetContext'

const AUTO_REFRESH_MS = 60_000
const REPORT_SECTIONS = ['live', 'historical', 'awaiting-first-report'] as const
export const DASHBOARD_SUMMARY_CACHE_KEY = 'flyby.cache.dashboard-summary.v1'
export const DASHBOARD_SUMMARY_CACHE_MAX_AGE_MS = 5 * 60 * 1000

type FetchState = 'loading' | 'ready' | 'error'

interface PublicDashboardProps {
  onSelectAirport: (airport: AirportSummary) => void
}

// Public dashboard landing: group airports by report freshness, with
// 60s auto-refresh. No auth required.
// Data comes from the live aggregate endpoint; no row exposes a reporter identity.
export function PublicDashboard({ onSelectAirport }: PublicDashboardProps) {
  const { openReportSheet } = useReportSheet()
  const cachedSnapshot = useMemo(
    () => readClientCache<WaitTimesSummary>(
      DASHBOARD_SUMMARY_CACHE_KEY,
      DASHBOARD_SUMMARY_CACHE_MAX_AGE_MS,
    ),
    [],
  )
  const [airports, setAirports] = useState<AirportSummary[]>(
    cachedSnapshot?.value.airports ?? [],
  )
  const [state, setState] = useState<FetchState>(cachedSnapshot ? 'ready' : 'loading')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('wait')
  const [freshnessFilter, setFreshnessFilter] = useState<'all' | FreshnessState>('all')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [cachedAt, setCachedAt] = useState<number | null>(cachedSnapshot?.cachedAt ?? null)
  const [refreshFailed, setRefreshFailed] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await getWaitTimesSummary()
      setAirports(data.airports)
      setLastUpdated(new Date())
      setCachedAt(null)
      setRefreshFailed(false)
      setState('ready')
      writeClientCache(DASHBOARD_SUMMARY_CACHE_KEY, data)
    } catch {
      const fallback = readClientCache<WaitTimesSummary>(
        DASHBOARD_SUMMARY_CACHE_KEY,
        DASHBOARD_SUMMARY_CACHE_MAX_AGE_MS,
      )
      if (fallback) {
        setAirports(fallback.value.airports)
        setCachedAt(fallback.cachedAt)
        setRefreshFailed(true)
        setState('ready')
      } else {
        setState('error')
      }
    }
  }, [])

  useRefreshInterval(() => {
    void load()
  }, AUTO_REFRESH_MS)

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(
    () => {
      const matches = filterAirports(airports, query)
      const now = Date.now()
      const inGroup =
        freshnessFilter === 'all'
          ? matches
          : matches.filter(
              (a) =>
                freshnessStateFor({
                  reportedAt: a.latestReportedAt,
                  reportCount: a.sampleSize,
                  hasReading: a.latestWaitMinutes != null,
                  now,
                }) === freshnessFilter,
            )
      if (sort === 'code') return [...inGroup].sort((a, b) => a.airport.localeCompare(b.airport))
      if (sort === 'freshness') return sortByFreshness(inGroup)
      return sortBySeverity(inGroup)
    },
    [airports, query, sort, freshnessFilter],
  )
  const groups = { live: [], historical: [], 'awaiting-first-report': [] } as Record<
    (typeof REPORT_SECTIONS)[number], AirportSummary[]
  >
  const now = Date.now()
  // The data on screen came from the client cache and has not been confirmed
  // by a live response (offline, cold start, or a refresh that failed), so
  // nothing in it may claim to be live.
  const showingSavedCopy = cachedAt !== null
  for (const airport of visible) {
    groups[
      freshnessStateFor({
        reportedAt: airport.latestReportedAt,
        reportCount: airport.sampleSize,
        hasReading: airport.latestWaitMinutes != null,
        now,
      })
    ].push(airport)
  }
  const newestReportedAt = useMemo(
    () => latestTimestamp(visible.map((a) => a.latestReportedAt)),
    [visible],
  )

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
          id={REPORT_ACTION_ID}
          data-testid={REPORT_ACTION_ID}
          onClick={() => openReportSheet('')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-brand-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-700 focus:ring-offset-2"
        >
          Report a wait time
        </button>
      </div>
        <p aria-live="polite" role="status" className="text-xs text-slate-500">
          {state === 'ready' && cachedAt
            ? `${refreshFailed ? 'Could not refresh' : 'Checking for newer reports'} · showing the last saved copy from ${formatAge(new Date(cachedAt).toISOString(), now)}`
            : state === 'ready' && lastUpdated
              ? `${newestReportedAt ? `Newest report ${formatAge(newestReportedAt, now)}` : 'No reports yet'} · page checked at ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · checks for new reports every 60s`
              : state === 'loading'
                ? 'Waking up the service — this can take a few seconds on first load.'
                : ''}
        </p>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <label htmlFor="dashboard-filter" className="sr-only">
          Filter airports by code or name
        </label>
        <input
          id="dashboard-filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter airports (e.g. JFK or Denver)…"
          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
        <label htmlFor="dashboard-freshness-filter" className="sr-only">
          Filter airports by report freshness
        </label>
        <select
          id="dashboard-freshness-filter"
          data-testid="dashboard-freshness-filter"
          value={freshnessFilter}
          onChange={(e) => setFreshnessFilter(e.target.value as 'all' | FreshnessState)}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="all">All airports</option>
          <option value="live">Live (last 30 min)</option>
          <option value="historical">Historical only</option>
          <option value="awaiting-first-report">No data yet</option>
        </select>
        <label htmlFor="dashboard-sort" className="sr-only">Sort airports within each section</label>
        <select
          id="dashboard-sort"
          data-testid="dashboard-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="wait">Longest wait first</option>
          <option value="freshness">Most recent report first</option>
          <option value="code">Airport code A–Z</option>
        </select>
      </div>

      {state === 'loading' && (
        <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dashboard-list">
          {[...Array(3)].map((_, i) => (
            <li key={i}>
              <SkeletonCard />
            </li>
          ))}
        </ul>
      )}
      {state === 'error' && (
        <div
          className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm"
          role="alert"
        >
          <p className="text-sm font-semibold text-slate-900">Could not load the dashboard.</p>
          <p className="mt-1 text-xs text-slate-500">The API may be waking up. Try again in a moment.</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Retry
          </button>
        </div>
      )}

      {state === 'ready' && (
        <div className="mt-5 space-y-4" data-testid="dashboard-list">
          {visible.length === 0 && query.trim() ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
              No airports match “{query.trim()}”.
            </p>
          ) : groups.live.length === 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="font-semibold text-slate-900">
                {showingSavedCopy
                  ? `No live wait reports in the saved copy${query.trim() ? ' for these airports' : ''}`
                  : `No live wait reports${query.trim() ? ' for these airports' : ' right now'}`}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {showingSavedCopy
                  ? 'The last copy we could save has no report from the last 30 minutes. Connect to refresh it.'
                  : 'Live waits need a traveler report from the last 30 minutes. At the airport? Share your wait to help the next traveler.'}
              </p>
            </section>
          )}
          {REPORT_SECTIONS.map((freshness) => groups[freshness].length > 0 && (
            <details key={freshness} open={freshness !== 'awaiting-first-report' || Boolean(query.trim())}>
              <summary className="min-h-[44px] cursor-pointer rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500">
                {freshnessSectionTitle(freshness, showingSavedCopy)} ({groups[freshness].length})
              </summary>
              <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          {groups[freshness].map((a) => {
            const severity = severityFor(a.latestWaitMinutes)
            const spec = SEVERITY_SPECS[severity]
            const hasReading = a.latestWaitMinutes !== null && a.latestWaitMinutes !== undefined
            const age = formatAge(a.latestReportedAt)
            const observed = formatObservationTime(a.latestReportedAt)
            const historical = freshness === 'historical' || (showingSavedCopy && freshness === 'live')
            return (
              <li key={a.airport} className="flex flex-col gap-2">
                <button
                  type="button"
                  data-testid="dashboard-airport-card"
                  onClick={() => onSelectAirport(a)}
                  aria-label={`${a.airport} ${a.airportName}: ${hasReading ? spec.label : a.sampleSize > 0 ? 'no wait reported' : 'no reports yet'}, ${hasReading ? `latest wait ${formatMinutes(a.latestWaitMinutes)}` : 'no wait time reported'}, ${freshnessLabel(freshness, showingSavedCopy).toLowerCase()}, ${observed.replace(/^observed /, 'observed at ')}, ${age}, ${a.sampleSize} report${a.sampleSize === 1 ? '' : 's'}. View details.`}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500/50 hover:shadow focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{a.airport}</span>
                      {hasReading ? (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
                        >
                          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
                          {spec.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                          {a.sampleSize > 0 ? 'No wait reported' : 'No reports yet'}
                        </span>
                      )}
                      <FreshnessBadge
                        state={freshness}
                        testId="dashboard-freshness-badge"
                        label={freshnessLabel(freshness, showingSavedCopy)}
                      />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">{a.airportName}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`text-lg font-bold ${historical ? 'text-slate-500' : 'text-slate-900'}`}>
                      {formatMinutes(a.latestWaitMinutes)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {observed} · {age}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {a.sampleSize} report{a.sampleSize === 1 ? '' : 's'}
                    </p>
                  </div>
                </button>
              </li>
            )
          })}
               </ul>
               <div className="mt-3">
                 <button
                   type="button"
                   data-testid={`report-cta-${freshness}`}
                   aria-label={`Report a wait time in the ${freshnessSectionTitle(freshness, showingSavedCopy).toLowerCase()} group`}
                   onClick={() => openReportSheet('')}
                   className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-brand-500 bg-white px-4 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
                 >
                   Report a wait time
                 </button>
               </div>
             </details>
           ))}
        </div>
      )}
    </section>
  )
}
