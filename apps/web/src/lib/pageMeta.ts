// Per-view page metadata (TIR-2004). One source of truth for the browser
// title and the meta description, so a shared link always describes the page
// the traveler actually opened. Pure functions only: the DOM write is
// isolated in applyPageMeta so it can be unit-tested without a browser.

import type { AppView } from './routes'

export interface PageMeta {
  title: string
  description: string
}

const STATIC_META: Record<Exclude<AppView, 'airport'>, PageMeta> = {
  dashboard: {
    title: 'Flyby - Airport Checkpoint Wait Times',
    description:
      'Flyby shows airport security checkpoint wait times reported by travelers, with the observation age shown on every reading.',
  },
  search: {
    title: 'Search & report wait times — Flyby',
    description:
      'Find your airport and report the security checkpoint wait you just saw.',
  },
  reporter: {
    title: 'Become a Flyby reporter — Flyby',
    description:
      'Become a Flyby reporter and help travelers know what to expect in the security line.',
  },
  about: {
    title: 'About — Flyby',
    description:
      'What Flyby is, which airports it covers, and how the crowd-sourced checkpoint wait times work.',
  },
  privacy: {
    title: 'Privacy — Flyby',
    description:
      'What Flyby collects: anonymous airport security checkpoint wait reports, one browser preference, and nothing else.',
  },
  terms: {
    title: 'Terms of use — Flyby',
    description:
      'The plain-language terms for using Flyby, the crowdsourced airport security checkpoint wait time service.',
  },
  contact: {
    title: 'Contact — Flyby',
    description:
      'How to reach the Flyby maintainers: report wrong data, ask a privacy question, or pitch Flyby on GitHub.',
  },
  notFound: {
    title: 'Page not found — Flyby',
    description:
      'That Flyby page does not exist. Use the dashboard to find an airport.',
  },
}

export function pageMetaForView(view: AppView, airportCode?: string): PageMeta {
  if (view === 'airport') {
    const code = airportCode ? airportCode.trim().toUpperCase() : ''
    return {
      title: code
        ? `${code} security wait times — Flyby`
        : 'Airport security wait times — Flyby',
      description: code
        ? `Current security checkpoint wait times at ${code}, reported by travelers.`
        : 'Current security checkpoint wait times, reported by travelers.',
    }
  }
  return STATIC_META[view]
}

export interface MetaElement {
  setAttribute(name: string, value: string): void
}

export interface MetaDocument {
  title: string
  querySelector(selectors: string): MetaElement | null
}

export function applyPageMeta(meta: PageMeta, doc: MetaDocument): void {
  doc.title = meta.title
  const tag = doc.querySelector('meta[name="description"]')
  if (tag) tag.setAttribute('content', meta.description)
}
