import { useCallback, useEffect, useMemo, useState } from 'react'
import { getWaitTimesSummary } from '../api/summary'
import type { AirportSummary } from '../api/summary'
import {
  filterAirports,
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  FreshnessState,
  FRESHNESS_LABELS,
  SEVERITY_RANK,
  severityFor,
  sortBySeverity,
  SEVERITY_SPECS,
} from '../lib/dashboard'
import { FreshnessBadge } from './FreshnessBadge'
import { SkeletonCard } from '../components/Skeleton'
import { useRefreshInterval } from '../hooks/useRefreshInterval'

const AUTO_REFRESH_MS = 60_000

type FetchState = 'loading' | 'ready' | 'error'

interface PublicDashboardProps {
  onSelectAirport: (airport: AirportSummary) => void
}

// Public dashboard landing (TIR-317): severity-bucketed overview of every
// tracked airport, longest waits first, 60s auto-refresh. No auth required.
// Data comes from the live aggregate endpoint; no row exposes a reporter identity.
// Airports are separated into Live now / Historical / Waiting for first report
// sections; airports without data are collapsed by default (P0 Finding 1).
export function PublicDashboard({ onSelectAirport }: PublicDashboardProps) {
  const [airports, setAirports] = useState<AirportSummary[]>([])
  const [state, setState] = useState<FetchState>('loading')
  const [query, setQuery] = useState('')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [collapsedSections, setCollapsedSections] = useState<Set<FreshnessState>>(
      new Set(),
    )

  const load = useCallback(async () => {
    try {
      const data = await getWaitTimesSummary()
      setAirports(data.airports)
      setLastUpdated(new Date())
      setState('ready')
    } catch {
      setState('error')
    }
  }, [])

  useRefreshInterval(() => {
    void load()
  }, AUTO_REFRESH_MS)

  useEffect(() => {
    void load()
  }, [load])

  // Group airports by freshness state
  const grouped = useMemo(() => {
    const now = Date.now()
    const groups: Record<FreshnessState, AirportSummary[]> = {
      'live': [],
      'historical': [],
      'awaiting-first-report': [],
    }
    for (const a of airports) {
      const hasReading = a.latestWaitMinutes !== null && a.latestWaitMinutes !== undefined
      const fs = freshnessState(a.latestReportedAt, hasReading, now)
      groups[fs].push(a)
    }
    // Sort each group: live/historical by severity then sample size; awaiting alphabetically
    groups['live'].sort((a, b) => {
      const ra = SEVERITY_RANK[severityFor(a.latestWaitMinutes)]
      const rb = SEVERITY_RANK[severityFor(b.latestWaitMinutes)]
      if (ra !== rb) return ra - rb
      return (b.sampleSize ?? 0) - (a.sampleSize ?? 0)
    })
    groups['historical'].sort((a, b) => {
      const ra = SEVERITY_RANK[severityFor(a.latestWaitMinutes)]
      const rb = SEVERITY_RANK[severityFor(b.latestWaitMinutes)]
      if (ra !== rb) return ra - rb
      return (b.sampleSize ?? 0) - (a.sampleSize ?? 0)
    })
    groups['awaiting-first-report'].sort((a, b) => a.airport.localeCompare(b.airport))
    return groups
  }, [airports])

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return grouped
    const result: Record<FreshnessState, AirportSummary[]> = {
      'live': [],
      'historical': [],
      'awaiting-first-report': [],
    }
    for (const [fs, list] of Object.entries(grouped)) {
      result[fs as FreshnessState] = list.filter(
        (a) =>
          a.airport.toLowerCase().includes(q) ||
          a.airportName.toLowerCase().includes(q),
      )
    }
    return result
  }, [grouped, query])

  const toggleSection = useCallback((fs: FreshnessState) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(fs)) next.delete(fs)
      else next.add(fs)
      return next
    })
  }, [])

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
            Latest crowdsourced security wait at every tracked airport, organized by report freshness.
          </p>
        </div>
        <p aria-live="polite" role="status" className="text-xs text-slate-500">
          {state === 'ready' && lastUpdated
            ? `Checked ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · checks for new reports every 60s · each card shows when its report was observed`
            : state === 'loading'
              ? 'Waking up the service — this can take a few seconds on first load.'
              : ''}
        </p>
      </div>

      <div className="mt-5">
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
        <>
          {/* Live now section */}
          {filteredGroups['live'].length > 0 && (
            <section className="mt-6">
              <h2
                className="flex items-center justify-between gap-2 text-lg font-semibold text-slate-900"
              >
                <span>Live now ({filteredGroups['live'].length})</span>
              </h2>
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dashboard-list-live">
                {filteredGroups['live'].map((a) => {
                  const severity = severityFor(a.latestWaitMinutes)
                  const spec = SEVERITY_SPECS[severity]
                  const hasReading = a.latestWaitMinutes !== null && a.latestWaitMinutes !== undefined
                  const fs = freshnessState(a.latestReportedAt, hasReading, Date.now())
                  const age = formatAge(a.latestReportedAt)
                  const observed = formatObservationTime(a.latestReportedAt)
                  return (
                    <li key={a.airport}>
                      <button
                        type="button"
                        onClick={() => onSelectAirport(a)}
                        aria-label={`${a.airport} ${a.airportName}: ${spec.label}, latest wait ${formatMinutes(a.latestWaitMinutes)}, ${FRESHNESS_LABELS[fs].toLowerCase()}, ${observed}, ${age}, ${a.sampleSize} report${a.sampleSize === 1 ? '' : 's'}`}
                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500/50 hover:shadow focus:outline-none focus:ring-2 focus:ring-brand-500"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">{a.airport}</span>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
                            >
                              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
                              {spec.label}
                            </span>
                            <FreshnessBadge state={fs} testId="dashboard-freshness-badge" />
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-500">{a.airportName}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-lg font-bold text-emerald-800">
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
            </section>
          )}

          {/* Historical reports section */}
          {filteredGroups['historical'].length > 0 && (
            <section className="mt-6">
              <h2
                className="flex items-center justify-between gap-2 text-lg font-semibold text-slate-900"
              >
                <span>Historical reports ({filteredGroups['historical'].length})</span>
              </h2>
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dashboard-list-historical">
                {filteredGroups['historical'].map((a) => {
                  const severity = severityFor(a.latestWaitMinutes)
                  const spec = SEVERITY_SPECS[severity]
                  const hasReading = a.latestWaitMinutes !== null && a.latestWaitMinutes !== undefined
                  const fs = freshnessState(a.latestReportedAt, hasReading, Date.now())
                  const age = formatAge(a.latestReportedAt)
                  const observed = formatObservationTime(a.latestReportedAt)
                  return (
                    <li key={a.airport}>
                      <button
                        type="button"
                        onClick={() => onSelectAirport(a)}
                        aria-label={`${a.airport} ${a.airportName}: ${spec.label}, latest wait ${formatMinutes(a.latestWaitMinutes)}, ${FRESHNESS_LABELS[fs].toLowerCase()}, ${observed}, ${age}, ${a.sampleSize} report${a.sampleSize === 1 ? '' : 's'}`}
                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500/50 hover:shadow focus:outline-none focus:ring-2 focus:ring-brand-500"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">{a.airport}</span>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
                              >
                                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
                                {spec.label}
                              </span>
                            <FreshnessBadge state={fs} testId="dashboard-freshness-badge" />
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-500">{a.airportName}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-lg font-bold text-slate-500">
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
            </section>
          )}

          {/* Waiting for first report section (collapsed by default) */}
          {filteredGroups['awaiting-first-report'].length > 0 && (
            <section className="mt-6">
              <button
                onClick={() => toggleSection('awaiting-first-report')}
                className="flex items-center justify-between gap-2 text-lg font-semibold text-slate-900"
                aria-expanded={!collapsedSections.has('awaiting-first-report')}
              >
                <span>
                  Waiting for first report ({filteredGroups['awaiting-first-report'].length})
                </span>
                <span className={`text-slate-400 transition-transform ${collapsedSections.has('awaiting-first-report') ? '' : 'rotate-180'}`}>
                  ▼
                </span>
              </button>
              {!collapsedSections.has('awaiting-first-report') && (
                <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dashboard-list-awaiting">
                  {filteredGroups['awaiting-first-report'].map((a) => {
                    return (
                      <li key={a.airport}>
                        <button
                          type="button"
                          onClick={() => onSelectAirport(a)}
                          aria-label={`${a.airport} ${a.airportName}: no reports yet, waiting for first report`}
                          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500/50 hover:shadow focus:outline-none focus:ring-2 focus:ring-brand-500"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">{a.airport}</span>
                              <span
                                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-slate-100 text-slate-600"
                                >
                                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-slate-300" />
                                  No data
                                </span>
                              <FreshnessBadge state="awaiting-first-report" testId="dashboard-freshness-badge" />
                            </div>
                            <p className="mt-0.5 truncate text-xs text-slate-500">{a.airportName}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-lg font-bold text-slate-500">—</p>
                            <p className="text-xs text-slate-500">No reports yet</p>
                            <p className="text-[10px] text-slate-500">0 reports</p>
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}

          {/* Report CTA - shown once */}
          {state === 'ready' && (
            <div className="mt-8 rounded-2xl border border-brand-200 bg-brand-50 p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-brand-900">Want to see live waits at your airport?</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Airports without reports are waiting for their first traveler. Submit a wait time to help others.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectAirport(airports[0])}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 text-white px-4 py-2 text-sm font-semibold hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  Report a wait time
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
