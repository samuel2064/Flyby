import { Link } from 'react-router-dom'
import { AIRPORTS, checkpointOptions, MISSION_AIRPORT_CODES } from '../data/airports'

// Launch set for the reporter campaign (TIR-1779): the 10 high-traffic
// airports recruitment targets, shared with the onboarding picker so the two
// cannot drift apart. Resolved against the shared airport data so a card only
// ever renders for an airport the product actually tracks — a code that is not
// tracked yet is skipped instead of linking to a dead route.
export const LAUNCH_AIRPORT_CODES = MISSION_AIRPORT_CODES

export interface LaunchAirport {
  code: string
  name: string
  city: string
  checkpointCount: number
}

export function launchAirports(): LaunchAirport[] {
  return LAUNCH_AIRPORT_CODES.flatMap((code) => {
    const airport = AIRPORTS.find((a) => a.code === code)
    if (!airport) return []
    return [
      {
        code: airport.code,
        name: airport.name,
        city: airport.city,
        checkpointCount: checkpointOptions(airport.code).length,
      },
    ]
  })
}

// The 10-second promise (TIR-1779): one report = pick a checkpoint, tap the
// wait you just stood, submit. The same steps the report sheet already ships.
const STEPS = [
  {
    title: 'Pick your airport',
    body: 'Choose from the launch airports below. The checkpoint list for your terminal is already loaded — no sign-up, no setup.',
  },
  {
    title: 'Report in 10 seconds',
    body: 'Open the report sheet, tap the wait you just stood, pick your lane, submit. It works offline and sends when you reconnect.',
  },
  {
    title: 'Premium unlocks',
    body: 'Active reporters get Flyby Premium free: real-time spike alerts, an ad-free map, and leave-now journey planning.',
  },
]

const FAQ = [
  {
    q: 'How long does a report take?',
    a: 'About 10 seconds: pick your checkpoint, tap the wait you just stood, submit. That is the whole flow.',
  },
  {
    q: 'Do I need an account to report?',
    a: 'No. Reports are anonymous and free for everyone. An account is only needed for Premium settings like alert preferences.',
  },
  {
    q: 'How often should I report?',
    a: 'Whenever you are at a checkpoint — even a few reports a month keep the live number honest. The app throttles rapid re-submits and tells you when to wait.',
  },
  {
    q: 'What if I have no signal at the airport?',
    a: 'The report queues on your device and sends automatically the moment you are back online.',
  },
  {
    q: 'Where does my report go?',
    a: 'Straight into the live wait for that checkpoint, blended with recent reports and historical patterns so one unusual reading cannot skew the number.',
  },
]

// Reporter recruitment landing page (TIR-1779): the public surface the
// Reddit/Instagram funnel points at. Every claim here is tied to shipped
// product behaviour (10-second report sheet, offline queue, premium terms) —
// no invented reporter counts or coverage stats.
export default function Join() {
  const airports = launchAirports()

  return (
    <div className="pb-4">
      {/* Hero */}
      <section
        aria-labelledby="join-heading"
        className="rounded-3xl bg-brand-700 px-5 py-10 text-white sm:px-8 sm:py-14"
      >
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-100">
          Flyby reporters
        </p>
        <h1
          id="join-heading"
          className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl"
        >
          Ten seconds at the checkpoint keeps every traveler moving.
        </h1>
        <p className="mt-4 max-w-2xl text-base text-brand-100 sm:text-lg">
          Flyby shows live security waits at major US airports, updated by the
          travelers standing in line. Report the wait while you walk through it —
          Flyby Premium is free for active reporters.
        </p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
          <a
            href="#airports"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-white px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Pick your airport
          </a>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-center rounded-xl px-2 text-sm font-semibold text-brand-100 underline transition hover:text-white focus:outline-none focus:ring-2 focus:ring-white"
          >
            See live waits first
          </Link>
        </div>
      </section>

      {/* The trade */}
      <section aria-labelledby="trade-heading" className="mt-10">
        <h2 id="trade-heading" className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          The trade
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              What you do
            </h3>
            <p className="mt-2 text-sm text-slate-700">
              One tap per trip. Open your checkpoint, tap the wait you just
              stood, pick your lane. About 10 seconds — and it queues offline if
              the airport has no signal.
            </p>
          </article>
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              What you get
            </h3>
            <p className="mt-2 text-sm text-slate-700">
              Flyby Premium while you report: real-time spike alerts, an ad-free
              map, and leave-now journey planning. Premium is $4.99 a month
              after the 30-day trial — free for active reporters.
            </p>
          </article>
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-heading" className="mt-10">
        <h2 id="how-heading" className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          How it works
        </h2>
        <ol className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {STEPS.map((step, i) => (
            <li
              key={step.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-700"
              >
                {i + 1}
              </span>
              <h3 className="mt-3 text-base font-semibold text-slate-900">{step.title}</h3>
              <p className="mt-1 text-sm text-slate-700">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Launch airports */}
      <section aria-labelledby="airports-heading" className="mt-10 scroll-mt-4" id="airports">
        <h2 id="airports-heading" className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          Launch airports
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">
          Pick your airport to open its live board and the report sheet. Each
          airport opens for coverage as its reporter base grows.
        </p>
        <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="launch-airports">
          {airports.map((a) => (
            <li key={a.code}>
              <Link
                to={`/airports/${a.code}?report=1`}
                aria-label={`${a.name} (${a.code}), ${a.city}. ${a.checkpointCount} checkpoints tracked. Open the report sheet.`}
                className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <span className="min-w-0">
                  <span className="block text-lg font-bold text-brand-700">{a.code}</span>
                  <span className="block truncate text-sm text-slate-900">{a.name}</span>
                  <span className="block text-xs text-slate-500">{a.city}</span>
                </span>
                <span className="shrink-0 text-right text-xs text-slate-600">
                  {a.checkpointCount} checkpoints
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Alerts */}
      <section aria-labelledby="alerts-heading" className="mt-10">
        <h2 id="alerts-heading" className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          Spike alerts that matter
        </h2>
        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <svg
              aria-hidden="true"
              className="mt-0.5 h-6 w-6 shrink-0 text-brand-700"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path
                d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div>
              <p className="text-sm text-slate-700">
                Reporters get pinged when a checkpoint they cover jumps well
                above its normal wait for that hour — so you know before you
                leave for the airport, not after you park.
              </p>
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                <li>Alerts are tied to the airports you report, not everything everywhere.</li>
                <li>Quiet hours are on by default — no overnight pings.</li>
                <li>One tap to enable on your airport page; tune thresholds in your profile.</li>
              </ul>
              <Link
                to="/profile"
                className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                Manage alert settings
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section aria-labelledby="faq-heading" className="mt-10">
        <h2 id="faq-heading" className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          Reporter questions
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {FAQ.map((item) => (
            <div key={item.q} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <dt className="text-sm font-semibold text-slate-900">{item.q}</dt>
              <dd className="mt-1 text-sm text-slate-600">{item.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Closing CTA */}
      <section
        aria-labelledby="cta-heading"
        className="mt-10 rounded-3xl bg-brand-700 px-5 py-8 text-white sm:px-8"
      >
        <h2 id="cta-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
          Flying this week?
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-brand-100">
          Pick your airport and make your first report. Every report makes the
          line shorter for the next traveler through it.
        </p>
        <a
          href="#airports"
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-white px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Pick your airport
        </a>
      </section>
    </div>
  )
}