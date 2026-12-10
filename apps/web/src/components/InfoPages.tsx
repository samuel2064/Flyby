// Static information pages (TIR-2004, P2 Finding 21): about, privacy, terms
// and contact. Plain-language and honest about what Flyby is, what it
// collects and what it is not (no affiliation with the TSA or any airport).
// These views are part of the app's URL routing (lib/routes.ts) and need no
// API access - they render instantly, even while the API instance is waking.

import { AIRPORTS } from '../data/airports'
import { GITHUB_ISSUES_URL } from '../lib/siteLinks'

export type InfoView = 'about' | 'privacy' | 'terms' | 'contact'

export const INFO_VIEWS: ReadonlyArray<readonly [InfoView, string]> = [
  ['about', 'About'],
  ['privacy', 'Privacy'],
  ['terms', 'Terms'],
  ['contact', 'Contact'],
]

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
                    className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brand-700 underline decoration-brand-200 underline-offset-2 transition hover:text-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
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
      className="font-semibold text-brand-700 underline decoration-brand-200 underline-offset-2 transition hover:text-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
    >
      {children}
    </a>
  )
}

export function AboutPage(props: InfoPageProps) {
  return (
    <InfoShell
      view="about"
      title="About Flyby"
      intro="Live airport security checkpoint wait times, reported by the travelers standing in them."
      {...props}
    >
      <Section title="What Flyby does">
        <p>
          Flyby shows current security checkpoint wait times at 10 major US
          airports. Travelers in line report what the sign says; Flyby
          combines those reports with historical patterns to estimate waits
          for every checkpoint, and shows the age of each reading so you can
          judge how fresh it is.
        </p>
        <p>
          Every wait time on Flyby comes from a real report or a clearly
          labeled pattern-based estimate. When nobody has reported at a
          checkpoint recently, Flyby says so instead of guessing.
        </p>
      </Section>

      <Section title="Airports covered">
        <p>At launch, Flyby tracks these airports:</p>
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {AIRPORTS.map((airport) => (
            <li key={airport.code}>
              <span className="font-semibold text-slate-900">{airport.code}</span>{' '}
              — {airport.name} ({airport.city})
            </li>
          ))}
        </ul>
      </Section>

      <Section title="How to help">
        <p>
          Flyby is only as good as its reports. If you are in a security line,
          tap "Report a wait time", pick the checkpoint, and enter the minutes
          shown. It takes about 10 seconds and helps everyone behind you.
        </p>
      </Section>

      <Section title="Independence">
        <p>
          Flyby is an independent project. It is not affiliated with, operated
          by, or endorsed by the TSA, any airport, or any airline. For
          official guidance, always check the signage at your airport and the
          TSA's own tools.
        </p>
      </Section>
    </InfoShell>
  )
}

export function PrivacyPage(props: InfoPageProps) {
  return (
    <InfoShell
      view="privacy"
      title="Privacy"
      intro="What Flyby collects, what it does not, and how to reach us about it."
      {...props}
    >
      <Section title="Wait time reports">
        <p>
          A wait time report contains only the airport, the checkpoint, the
          wait in minutes, and the time it was submitted. Reports are not
          attached to any account or identity — Flyby cannot tie a report back
          to the traveler who sent it.
        </p>
      </Section>

      <Section title="Optional account">
        <p>
          Some features (like reporter tools) work better with an account. If
          you create one, Flyby stores the email address and display name you
          provide, used only to sign you in. You can use Flyby without an
          account.
        </p>
      </Section>

      <Section title="Location">
        <p>
          Flyby never requests your location by itself. Your browser only asks
          for location when you explicitly tap "Find nearby airports" or allow
          it during onboarding. When you do, the coordinates are used for that
          nearby-airport search and are not attached to your reports.
        </p>
      </Section>

      <Section title="On your device">
        <p>
          Flyby stores preferences and, if you report while offline, a queue
          of unsent reports in your browser's local storage. That queue stays
          on your device until it can be delivered, and you can clear it any
          time by clearing site data for flyby-web.onrender.com.
        </p>
      </Section>

      <Section title="What Flyby does not do">
        <ul className="list-disc space-y-1 pl-5">
          <li>No advertising, and no selling of data.</li>
          <li>No reports tied to your identity.</li>
          <li>No location collection without an explicit prompt you can decline.</li>
        </ul>
      </Section>

      <Section title="Where Flyby runs">
        <p>
          The app and API are hosted on Render (a US cloud provider). Web
          requests from your browser go to flyby-web.onrender.com and
          flyby-api.onrender.com.
        </p>
      </Section>

      <Section title="Questions or requests">
        <p>
          To ask about this policy or request deletion of data you believe is
          yours, <ExternalLink href={GITHUB_ISSUES_URL}>open an issue on GitHub</ExternalLink> and
          label it "privacy". See the <em>Contact</em> page for details.
        </p>
        <p className="text-xs text-slate-500">Last updated: December 10, 2026.</p>
      </Section>
    </InfoShell>
  )
}

export function TermsPage(props: InfoPageProps) {
  return (
    <InfoShell
      view="terms"
      title="Terms of use"
      intro="The short, plain version: Flyby is a helpful estimate, not an official source."
      {...props}
    >
      <Section title="The data is crowdsourced">
        <p>
          Wait times on Flyby come from traveler reports and historical
          patterns. They can be wrong, stale, or missing. Always leave
          yourself real-world buffer, and treat official airport and TSA
          sources as authoritative.
        </p>
      </Section>
      <Section title="No affiliation">
        <p>
          Flyby is not affiliated with the TSA, any airport, or any airline.
          Airport and airline names and codes are used for identification
          only and remain the property of their respective owners.
        </p>
      </Section>
      <Section title="Using Flyby">
        <p>
          Do not submit reports you know to be false, attempt to overload the
          service, or use it in a way that breaks the law. If you create an
          account, keep your credentials safe — you are responsible for
          activity under your login.
        </p>
      </Section>
      <Section title="No warranty">
        <p>
          Flyby is provided "as is", without warranties of any kind. To the
          fullest extent permitted by law, Flyby's operators are not liable
          for decisions you make using this information — including missed
          flights. The service may change or stop at any time.
        </p>
      </Section>
      <Section title="Changes">
        <p>
          These terms may change as Flyby evolves; the "last updated" date on
          this page reflects the current version. Questions?{' '}
          <ExternalLink href={GITHUB_ISSUES_URL}>Open an issue on GitHub</ExternalLink>.
        </p>
        <p className="text-xs text-slate-500">Last updated: December 10, 2026.</p>
      </Section>
    </InfoShell>
  )
}

export function ContactPage(props: InfoPageProps) {
  return (
    <InfoShell
      view="contact"
      title="Contact"
      intro="Flyby is a small, independent project — here is how to reach it."
      {...props}
    >
      <Section title="Bugs, wrong data, and feature ideas">
        <p>
          The fastest way to reach the team is{' '}
          <ExternalLink href={GITHUB_ISSUES_URL}>the issue tracker on GitHub</ExternalLink>.
          Please include the airport code, the checkpoint name, the time, and
          what the sign said — it makes bad data much easier to trace.
        </p>
      </Section>
      <Section title="Privacy requests">
        <p>
          Open an issue and label it "privacy". See the Privacy page for what
          Flyby collects (spoiler: very little — reports are anonymous).
        </p>
      </Section>
      <Section title="Press and partnerships">
        <p>
          For press or partnership questions, open an issue with the label
          "press" and it will be routed to the right person.
        </p>
      </Section>
      <Section title="What to expect">
        <p>
          Issues are triaged on a best-effort basis. There is no support
          hotline or phone number — anyone claiming to be "Flyby support" by
          phone or email is not us.
        </p>
      </Section>
    </InfoShell>
  )
}
