// Per-view page metadata (TIR-2004). One source of truth for the browser
// title and the meta description, so a shared link always describes the page
// the traveler actually opened.

export type MetaView = 'about' | 'privacy' | 'terms' | 'contact'

export interface PageMeta {
  title: string
  description: string
}

export const PAGE_META: Record<MetaView, PageMeta> = {
  about: {
    title: 'About — Flyby',
    description:
      'What Flyby is, which airports it covers, and how the crowd-sourced checkpoint wait times work.',
  },
  privacy: {
    title: 'Privacy — Flyby',
    description:
      'What Flyby collects: wait time reports, optional account details, a location you choose to share, and - if your browser grants notification permission - a notification subscription.',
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
