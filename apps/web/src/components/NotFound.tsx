// Not-found view (TIR-1804). Unknown or stale deep links used to fall
// through to the dashboard, so a traveler following a shared checkpoint
// link could not tell "this airport has no checkpoints" from "this link
// is wrong". This view says the page does not exist and routes back to
// the dashboard.

interface NotFoundProps {
  onViewDashboard: () => void
  // The attempted path, shown so the link is diagnosable.
  pathname?: string
}

export function NotFound({ onViewDashboard, pathname }: NotFoundProps) {
  return (
    <section aria-labelledby="notfound-heading" className="pt-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8">
        <h1
          id="notfound-heading"
          className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
        >
          This page does not exist
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-slate-600 sm:text-base">
          The link you followed may be wrong or out of date. Check the URL, or
          head back to the dashboard and pick an airport from there.
        </p>
        {pathname && (
          <p className="mt-3 text-xs text-slate-500">
            Tried to open:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              {pathname}
            </code>
          </p>
        )}
        <button
          type="button"
          onClick={onViewDashboard}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
        >
          Go to dashboard
        </button>
      </div>
    </section>
  )
}