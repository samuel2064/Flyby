// Not-found view (TIR-1804). Unknown or stale deep links used to fall
// through to the dashboard, so a traveler following a shared checkpoint
// link could not tell "this airport has no checkpoints" from "this link
// is wrong". This view says the page does not exist and routes back to
// the dashboard.

interface NotFoundProps {
  onViewDashboard: () => void
  onViewSearch?: () => void
  // The attempted path, shown so the link is diagnosable.
  pathname?: string
  airportCode?: string
}

export function NotFound({ onViewDashboard, onViewSearch, pathname, airportCode }: NotFoundProps) {
  const airportNotFound = Boolean(airportCode)

  return (
    <section
      aria-labelledby="notfound-heading"
      className="pt-8"
      data-testid={airportNotFound ? 'airport-not-found' : 'not-found'}
    >
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8">
        <h1
          id="notfound-heading"
          className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
        >
          {airportNotFound ? `Airport ${airportCode} not found` : 'This page does not exist'}
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-slate-600 sm:text-base">
          {airportNotFound
            ? `Flyby does not have wait-time coverage for ${airportCode}. Search for a supported airport to see current checkpoint waits.`
            : 'The link you followed may be wrong or out of date. Check the URL, or head back to the dashboard and pick an airport from there.'}
        </p>
        {pathname && (
          <p className="mt-3 text-xs text-slate-500">
            Tried to open:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              {pathname}
            </code>
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {airportNotFound && onViewSearch && (
            <button
              type="button"
              onClick={onViewSearch}
              className="inline-flex h-11 items-center justify-center rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
            >
              Search airports
            </button>
          )}
          <button
            type="button"
            onClick={onViewDashboard}
            className={`inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-semibold transition focus:outline-none focus:ring-2 ${
              airportNotFound
                ? 'border border-brand-500 bg-white text-brand-700 hover:bg-brand-50 focus:ring-brand-500'
                : 'bg-brand-500 text-white hover:bg-brand-600 focus:ring-white'
            }`}
          >
            Go to dashboard
          </button>
        </div>
      </div>
    </section>
  )
}
