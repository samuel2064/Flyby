// Static information pages (TIR-2004, P2 Finding 21): about, privacy, terms
// and contact. Plain-language and honest about what Flyby is, what it
// collects and what it is not (no affiliation with the TSA or any airport).
// These views are part of the app's URL routing (lib/routes.ts) and need no
// API access - they render instantly, even while the API instance is waking.
// The wording lives in lib/infoContent.ts so it can be unit-tested as plain
// text and so it only claims what this build really does.

import { AIRPORTS } from '../data/airports'
import { launchAirports } from '../lib/launchAirports'
import {
  INFO_CONTENT,
  INFO_VIEWS,
  type InfoBlock,
  type InfoView,
} from '../lib/infoContent'

export type { InfoView }
export { INFO_VIEWS }

interface InfoPageProps {
  onViewDashboard: () => void
  onNavigateInfo: (view: InfoView) => void
}

function InfoShell({
  view,
  title,
  intro,
  children,
  onViewDashboard,
  onNavigateInfo,
}: {
  view: InfoView
  title: string
  intro: string
  children: React.ReactNode
} & InfoPageProps) {
  return (
    <section aria-labelledby={`${view}-heading`} className="pt-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1
          id={`${view}-heading`}
          className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
        >
          {title}
        </h1>
        <p className="mt-2 text-sm text-slate-600 sm:text-base">{intro}</p>

        <div className="mt-6 space-y-6 text-sm leading-6 text-slate-600 sm:text-base sm:leading-7">
          {children}
        </div>

        <button
          type="button"
          onClick={onViewDashboard}
          className="mt-8 inline-flex h-11 items-center justify-center rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white"
        >
          Back to dashboard
        </button>

        <nav
          aria-label="More site information"
          className="mt-6 border-t border-slate-200 pt-3"
        >
          <ul className="flex flex-wrap gap-x-1 gap-y-1">
            {INFO_VIEWS.filter(([infoView]) => infoView !== view).map(
              ([infoView, label]) => (
                <li key={infoView}>
                  <button
                    type="button"
                    onClick={() => onNavigateInfo(infoView)}
                    className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brand-700 underline decoration-brand-500 underline-offset-2 transition hover:text-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    {label}
                  </button>
                </li>
              ),
            )}
          </ul>
        </nav>
      </div>
    </section>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  )
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-brand-700 underline decoration-brand-500 underline-offset-2 transition hover:text-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
    >
      {children}
    </a>
  )
}

function AirportList({ airports }: { airports: { code: string; name: string; city: string }[] }) {
  return (
    <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
      {airports.map((airport) => (
        <li key={airport.code}>
          <span className="font-semibold text-slate-900">{airport.code}</span>{' '}
          — {airport.name} ({airport.city})
        </li>
      ))}
    </ul>
  )
}

function Block({ block }: { block: InfoBlock }) {
  switch (block.kind) {
    case 'paragraph':
      return <p>{block.text}</p>
    case 'note':
      return <p className="text-xs text-slate-500">{block.text}</p>
    case 'bullets':
      return (
        <ul className="list-disc space-y-1 pl-5">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )
    case 'airports':
      return <AirportList airports={AIRPORTS} />
    case 'launchAirports':
      return <AirportList airports={launchAirports()} />
    case 'link':
      return (
        <p>
          <ExternalLink href={block.href}>{block.label}</ExternalLink>
        </p>
      )
    default:
      return null
  }
}

function InfoPage({ view, ...props }: { view: InfoView } & InfoPageProps) {
  const page = INFO_CONTENT[view]
  return (
    <InfoShell
      view={view}
      title={page.title}
      intro={page.intro}
      {...props}
    >
      {page.sections.map((section) => (
        <Section key={section.title} title={section.title}>
          {section.blocks.map((block, index) => (
            <Block key={`${section.title}-${index}`} block={block} />
          ))}
        </Section>
      ))}
    </InfoShell>
  )
}

export function AboutPage(props: InfoPageProps) {
  return <InfoPage view="about" {...props} />
}

export function PrivacyPage(props: InfoPageProps) {
  return <InfoPage view="privacy" {...props} />
}

export function TermsPage(props: InfoPageProps) {
  return <InfoPage view="terms" {...props} />
}

export function ContactPage(props: InfoPageProps) {
  return <InfoPage view="contact" {...props} />
}
