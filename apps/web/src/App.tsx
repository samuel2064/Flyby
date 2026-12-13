import { useCallback, useEffect, useMemo, useState } from 'react'
import { checkpointOptions, type Airport } from './data/airports'
import { useWaitTimes, formatRelativeTime } from './hooks/useWaitTimes'
import { useOnlineStatus } from './hooks/useOnlineStatus'
import { useForecasts } from './hooks/useForecasts'
import { buildBestByCheckpoint } from './lib/forecastChip'
import { buildConsensusByCheckpoint } from './lib/crowdConsensus'
import { parseRoute, resolveAirportSummary } from './lib/routes'
import { applyPageMeta, pageMetaForView } from './lib/pageMeta'
import { AirportSearch } from './components/AirportSearch'
import { CheckpointCard } from './components/CheckpointCard'
import { ReportSheet } from './components/ReportSheet'
import { InstallPrompt } from './components/InstallPrompt'
import { SkeletonCard } from './components/SkeletonCard'
import { Dashboard } from './components/Dashboard'
import { AirportDetail } from './components/AirportDetail'
import { ReporterRecruit } from './components/ReporterRecruit'
import { NotFound } from './components/NotFound'
import { AboutPage, PrivacyPage, TermsPage, ContactPage, INFO_VIEWS, type InfoView } from './components/InfoPages'
import { getWaitTimesSummary } from './api/summary'
import type { AirportSummary } from './api/summary'

// Tabs (TIR-317): dashboard is the default landing view; the original
// search-and-report flow lives under its own tab, untouched. TIR-1779 adds
// the reporter recruitment tab.
type Tab = 'dashboard' | 'search' | 'reporter'

// URL-based views (TIR-405 Task 7): / → dashboard, /search → search,
// /airport/:code → per-airport drill, /join → reporter recruitment
// (TIR-1779). TIR-1804 adds a not-found view for unknown deep links.
// TIR-2004 adds the static info pages (about / privacy / terms / contact).
// Shareable + back/forward via history API.
type View = 'dashboard' | 'search' | 'airport' | 'reporter' | InfoView | 'notFound'

export default function App() {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [view, setView] = useState<View>('dashboard')
  // TIR-1804: the attempted path on a not-found match, for the copy.
  const [notFoundPath, setNotFoundPath] = useState<string | null>(null)
  const [notFoundAirportCode, setNotFoundAirportCode] = useState<string | null>(null)
  const [summaries, setSummaries] = useState<AirportSummary[]>([])
  // Summary row once a dashboard card is drilled into; null = overview.
  const [detailAirport, setDetailAirport] = useState<AirportSummary | null>(null)
  // null = closed, {airportCode} = picker mode, {airportCode, checkpoint} = fixed checkpoint.
  const [reportTarget, setReportTarget] = useState<{ airportCode: string; checkpoint?: string } | null>(null)

  // Fetch all airport summaries once; used by both dashboard list and
  // URL-driven airport drill (TIR-405 Task 7).
  const loadSummaries = useCallback(async () => {
    try {
      const data = await getWaitTimesSummary()
      setSummaries(data.airports)
    } catch {
      // Dashboard shows its own loading/error UI.
    }
  }, [])

  useEffect(() => {
    void loadSummaries()
  }, [loadSummaries])

  // TIR-1999: no artificial warm-up ping here. The first real data request
  // wakes the Render instance itself, and the cold-start retry path
  // (lib/coldStart.ts) shows skeleton/waking states until it answers.

  // URL-based routing: sync view to pathname on load and on back/forward.
  useEffect(() => {
    const syncViewFromUrl = () => {
      const route = parseRoute(window.location.pathname)
      if (route.view === 'search') {
        setView('search')
        setTab('search')
        setDetailAirport(null)
        setNotFoundAirportCode(null)
      } else if (route.view === 'airport' && route.airportCode) {
        const summary = resolveAirportSummary(route.airportCode, summaries)
        if (summary) {
          setView('airport')
          setDetailAirport(summary)
          setTab('dashboard')
          setNotFoundAirportCode(null)
        } else {
          setView('notFound')
          setTab('dashboard')
          setDetailAirport(null)
          setNotFoundAirportCode(route.airportCode)
          setNotFoundPath(route.pathname ?? window.location.pathname)
        }
      } else if (route.view === 'reporter') {
        setView('reporter')
        setTab('reporter')
        setDetailAirport(null)
        setNotFoundAirportCode(null)
      } else if (
        route.view === 'about' ||
        route.view === 'privacy' ||
        route.view === 'terms' ||
        route.view === 'contact'
      ) {
        // TIR-2004: static info pages render with no API access.
        setView(route.view)
        setTab('dashboard')
        setDetailAirport(null)
        setNotFoundAirportCode(null)
      } else if (route.view === 'notFound') {
        // TIR-1804: unknown/stale deep link - show the not-found view with
        // the attempted path instead of silently falling to the dashboard.
        setView('notFound')
        setTab('dashboard')
        setDetailAirport(null)
        setNotFoundAirportCode(route.airportCode ?? null)
        setNotFoundPath(route.pathname ?? window.location.pathname)
      } else {
        setView('dashboard')
        setTab('dashboard')
        setDetailAirport(null)
        setNotFoundAirportCode(null)
      }
    }

    syncViewFromUrl()

    const handlePopState = () => syncViewFromUrl()
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [summaries])

  // TIR-2004: per-view page metadata (browser title + meta description) so
  // browser tabs, history and shared links describe what the traveler
  // actually opened.
  useEffect(() => {
    applyPageMeta(pageMetaForView(view, detailAirport?.airport), document)
  }, [view, detailAirport])

  const navigateToAirport = useCallback((code: string) => {
    const airportCode = code.toUpperCase()
    const url = `/airport/${airportCode}`
    window.history.pushState({}, '', url)
    const summary = resolveAirportSummary(airportCode, summaries)
    if (summary) {
      setView('airport')
      setDetailAirport(summary)
      setTab('dashboard')
      setNotFoundAirportCode(null)
    } else {
      setView('notFound')
      setTab('dashboard')
      setDetailAirport(null)
      setNotFoundAirportCode(airportCode)
      setNotFoundPath(url)
    }
  }, [summaries])

  const navigateToDashboard = useCallback(() => {
    window.history.pushState({}, '', '/')
    setView('dashboard')
    setTab('dashboard')
    setDetailAirport(null)
    setNotFoundAirportCode(null)
  }, [])

  const navigateToSearch = useCallback(() => {
    window.history.pushState({}, '', '/search')
    setView('search')
    setTab('search')
    setDetailAirport(null)
    setNotFoundAirportCode(null)
  }, [])

  // TIR-1779: reporter recruitment landing (/join).
  const navigateToReporter = useCallback(() => {
    window.history.pushState({}, '', '/join')
    setView('reporter')
    setTab('reporter')
    setDetailAirport(null)
    setNotFoundAirportCode(null)
  }, [])

  // TIR-2004: static info pages (about / privacy / terms / contact).
  const navigateToInfo = useCallback((info: InfoView) => {
    window.history.pushState({}, '', `/${info}`)
    setView(info)
    setTab('dashboard')
    setDetailAirport(null)
  }, [])

  const openReportSheet = useCallback((airportCode: string, checkpoint?: string) => {
    setReportTarget({ airportCode, checkpoint })
  }, [])

  // TIR-1779 deep link: `/airports/:code?report=1` (the link the recruitment
  // funnel shares) opens the 10-second report sheet on arrival, so a traveler
  // lands straight in the flow instead of hunting for the report button. Read
  // once at mount and keyed on that value: data polls, SSE ticks and
  // popstate must never re-open a sheet the traveler just closed.
  const [deepLinkReportCode] = useState<string | null>(
    () => parseRoute(window.location.pathname, window.location.search).openReport ?? null,
  )

  useEffect(() => {
    if (deepLinkReportCode) openReportSheet(deepLinkReportCode)
  }, [deepLinkReportCode, openReportSheet])

  // Landing-page airport cards: go straight to the airport drill with the
  // report sheet open (the converged tree's `?report=1` deep link).
  const pickAirportAndReport = useCallback(
    (code: string) => {
      navigateToAirport(code)
      openReportSheet(code.toUpperCase())
    },
    [navigateToAirport, openReportSheet]
  )

  const closeReportSheet = useCallback(() => {
    setReportTarget(null)
  }, [])

  const handleReportSubmitted = useCallback(() => {
    void loadSummaries()
  }, [loadSummaries])

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-brand-900 text-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <svg aria-hidden="true" className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M21 16v-2l-8-2.5V6.5a1.5 1.5 0 0 0-3 0v5L2 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" />
            </svg>
            <span className="text-lg font-bold tracking-tight">Flyby</span>
          </div>
          <nav aria-label="Views" className="flex flex-wrap gap-1 rounded-full bg-white/10 p-1">
            {(
              [
                ['dashboard', 'Dashboard'],
                ['search', 'Search & Report'],
                ['reporter', 'Reporters'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                onClick={() => {
                  setTab(value)
                  if (value === 'search') {
                    navigateToSearch()
                  } else if (value === 'reporter') {
                    navigateToReporter()
                  } else {
                    navigateToDashboard()
                  }
                  setDetailAirport(null)
                }}
                // TIR-1672 G5: the active pill's own fill is white, so its ring
                // must be the brand shade; ring colour == fill colour paints an
                // invisible 1:1 indicator. The inactive pill is transparent on
                // the brand-900 header, so white/60 (5.21:1) there.
                className={`min-h-11 rounded-full px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 sm:px-4 ${
                  tab === value
                    ? 'bg-white text-brand-900 focus:ring-brand-500'
                    : 'text-white/80 hover:text-white focus:ring-white/60'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        {view === 'notFound' ? (
          <NotFound
            onViewDashboard={navigateToDashboard}
            onViewSearch={navigateToSearch}
            pathname={notFoundPath ?? undefined}
            airportCode={notFoundAirportCode ?? undefined}
          />
        ) : view === 'about' ? (
          <AboutPage onViewDashboard={navigateToDashboard} onNavigateInfo={navigateToInfo} />
        ) : view === 'privacy' ? (
          <PrivacyPage onViewDashboard={navigateToDashboard} onNavigateInfo={navigateToInfo} />
        ) : view === 'terms' ? (
          <TermsPage onViewDashboard={navigateToDashboard} onNavigateInfo={navigateToInfo} />
        ) : view === 'contact' ? (
          <ContactPage onViewDashboard={navigateToDashboard} onNavigateInfo={navigateToInfo} />
        ) : view === 'reporter' ? (
          <ReporterRecruit onPickAirport={pickAirportAndReport} onViewDashboard={navigateToDashboard} />
        ) : view === 'airport' && detailAirport ? (
          <AirportDetail
            summary={detailAirport}
            onBack={navigateToDashboard}
            onReportWaitTime={(checkpoint) => openReportSheet(detailAirport.airport, checkpoint)}
          />
        ) : view === 'search' ? (
          <SearchReportView
            onSelectAirport={(code) => navigateToAirport(code)}
            onReportWaitTime={openReportSheet}
          />
        ) : (
          <Dashboard
            onSelectAirport={(summary) => navigateToAirport(summary.airport)}
            onReportWaitTime={openReportSheet}
          />
        )}

        <footer data-testid="app-footer" className="mt-10 border-t border-slate-200 pt-4 pb-2">
          <p className="text-center text-xs text-slate-500">
            Flyby — crowdsourced airport security wait times. Not affiliated with
            the TSA or any airport.
          </p>
          <nav
            aria-label="Site information"
            className="mt-1 flex flex-wrap items-center justify-center gap-x-1"
          >
            {INFO_VIEWS.map(([infoView, label]) => (
              <button
                key={infoView}
                type="button"
                onClick={() => navigateToInfo(infoView)}
                aria-current={view === infoView ? 'page' : undefined}
                className={`inline-flex min-h-11 items-center px-2 text-xs font-semibold underline decoration-slate-300 underline-offset-2 transition hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                  view === infoView ? 'text-slate-900' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </footer>
      </main>

      <ReportSheet
        open={reportTarget !== null}
        airportCode={reportTarget?.airportCode ?? ''}
        checkpoint={reportTarget?.checkpoint}
        onClose={closeReportSheet}
        onReported={handleReportSubmitted}
      />

      <InstallPrompt suppressed={reportTarget !== null} />
    </div>
  )
}

function SearchReportView({
  onSelectAirport,
  onReportWaitTime,
}: {
  onSelectAirport: (code: string) => void
  onReportWaitTime: (airportCode: string, checkpoint?: string) => void
}) {
  // No airport is preselected on load (P0 Finding 5, TIR-2008): the traveler
  // picks one manually via the search box.
  const [airport, setAirport] = useState<Airport | null>(null)
  const { waitTimes, state, waking, lastUpdated, live, refresh } = useWaitTimes(airport?.code ?? '')
  const online = useOnlineStatus()
  const { forecasts, loading: forecastsLoading } = useForecasts(airport?.code ?? '', lastUpdated)
  const bestByCheckpoint = useMemo(
    () => buildBestByCheckpoint(forecasts),
    [forecasts],
  )
  const consensusByCheckpoint = useMemo(
    () => buildConsensusByCheckpoint(forecasts),
    [forecasts],
  )
  // P0 Finding 2 (TIR-2203): the header must never present the API fetch time
  // as data freshness. `lastUpdated` is when the page last checked; the age of
  // the freshest report comes from the reports' own updatedAt timestamps.
  const latestReportAt = useMemo(() => {
    let newest: string | null = null
    for (const w of waitTimes) {
      if (w.updatedAt && (!newest || w.updatedAt > newest)) newest = w.updatedAt
    }
    return newest
  }, [waitTimes])

  const handleSelectAirport = useCallback(
    (a: Airport) => {
      setAirport(a)
      onSelectAirport(a.code)
    },
    [onSelectAirport],
  )

  return (
    <>
      <section className="pt-8">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Security wait times, reported by travelers
          </h1>
          <p className="mt-2 max-w-xl text-sm text-slate-600 sm:text-base">
            Crowdsourced checkpoint waits at your airport, reported by travelers.
          </p>
          <div className="mt-5">
            <AirportSearch
              selected={airport}
              onSelect={handleSelectAirport}
            />
          </div>
        </section>

        {!airport && (
          <section className="mt-8">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">
                Select an airport to see current wait times.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Search above, then tap an airport from the list.
              </p>
            </div>
          </section>
        )}

        {airport && (
        <section className="mt-8" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">
              {airport.code} · {airport.city}
            </h2>
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-400' : 'bg-slate-400'}`}
              />
              {live ? 'Live' : 'Polling'}
            </span>
            <p className="text-xs text-slate-500">
              {lastUpdated
                ? `Page checked ${new Date(lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · freshest report ${formatRelativeTime(latestReportAt)} · auto-refreshes`
                : `Page checked ${formatRelativeTime(lastUpdated)} · auto-refreshes`}
              {lastUpdated && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={refresh}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center py-3 px-4 align-middle font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    Refresh
                  </button>
                  {' · '}
                </>
              )}
              <button
                type="button"
                data-testid="report-button"
                onClick={() => onReportWaitTime(airport.code)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center py-3 px-4 align-middle font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                Report a wait time
              </button>
            </p>
          </div>

          <div className="mt-4 space-y-3">
            {state === 'loading' && (
              <>
                <SkeletonCard />
                <SkeletonCard />
              </>
            )}
            {waking && online && (
              <p className="text-xs text-slate-500">Waking up the service…</p>
            )}
            {state === 'offline' && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                <p className="text-sm font-semibold text-slate-900">You are offline.</p>
                <p className="mt-1 text-xs text-slate-500">
                  Wait for a connection, then try again.
                </p>
                <button
                  type="button"
                  onClick={refresh}
                  className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  Try again
                </button>
              </div>
            )}
            {state === 'error' && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                <p className="text-sm font-semibold text-slate-900">
                  {online
                    ? `Could not load wait times for ${airport.code}.`
                    : 'You are offline.'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {online
                    ? 'The API may be waking up. Try again in a moment.'
                    : 'Wait for a connection, then try again.'}
                </p>
                <button
                  type="button"
                  onClick={refresh}
                  className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  Retry
                </button>
              </div>
            )}
            {state === 'ready' &&
              waitTimes.map((waitTime) => (
                // Key stability: one row per checkpoint client-side
                // (latestPerCheckpoint). updatedAt used to live in the key,
                // which unmounted+remounted every card - and its history
                // chart animation - on every SSE tick.
                <CheckpointCard
                  key={waitTime.checkpoint.toLowerCase()}
                  waitTime={waitTime}
                  onReport={(checkpoint) => onReportWaitTime(airport.code, checkpoint)}
                  best={bestByCheckpoint.bestFor(waitTime.checkpoint)}
                  bestLoading={forecastsLoading}
                  consensus={consensusByCheckpoint.consensusFor(waitTime.checkpoint)}
                />
              ))}
             {state === 'ready' && waitTimes.length === 0 && (
               <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                 <p className="text-sm font-semibold text-slate-900">
                   No checkpoints reported at {airport.code} yet.
                 </p>
                 <CheckpointList airportCode={airport.code} />
                 <p className="mt-1 text-xs text-slate-500">Be the first to report a wait time.</p>
                 <button
                   type="button"
                   data-testid="empty-report-button"
                   onClick={() => onReportWaitTime(airport.code)}
                   className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
                 >
                   Report a wait time
                 </button>
               </div>
             )}
           </div>
         </section>
        )}
     </>
   )
 }

// Empty-state context: an airport with zero reports is the funnel start, not
// a dead end - show its real checkpoint list (shared data file, no API call)
// so a traveler can match what the sign over their queue says.
function CheckpointList({ airportCode }: { airportCode: string }) {
  const names = checkpointOptions(airportCode)
  if (names.length === 0) return null
  return (
    <ul
      data-testid="known-checkpoints"
      className="mt-3 flex flex-wrap justify-center gap-1.5"
      aria-label={`Checkpoints at ${airportCode}`}
    >
      {names.map((name) => (
        <li
          key={name}
          className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600"
        >
          {name}
        </li>
      ))}
    </ul>
  )
}
