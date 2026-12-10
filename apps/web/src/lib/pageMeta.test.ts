import { describe, expect, it } from 'vitest'
import { applyPageMeta, pageMetaForView } from './pageMeta'
import type { AppView } from './routes'
import { findBannedClaims } from '../test-support/bannedClaims'

const VIEWS: AppView[] = [
  'dashboard',
  'search',
  'reporter',
  'about',
  'privacy',
  'terms',
  'contact',
  'notFound',
]

describe('pageMetaForView', () => {
  it('gives every view a title and a description', () => {
    for (const view of VIEWS) {
      const meta = pageMetaForView(view)
      expect(meta.title.length).toBeGreaterThan(0)
      expect(meta.description.length).toBeGreaterThan(0)
      expect(meta.description.length).toBeLessThanOrEqual(160)
    }
  })

  it('never claims something the QA gates ban', () => {
    for (const view of VIEWS) {
      const meta = pageMetaForView(view)
      expect(findBannedClaims(`${meta.title}\n${meta.description}`)).toEqual([])
    }
  })

  it('gives each static view its own title', () => {
    const titles = VIEWS.map((view) => pageMetaForView(view).title)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('names the airport in the airport view metadata', () => {
    const meta = pageMetaForView('airport', 'sea')
    expect(meta.title).toContain('SEA')
    expect(meta.description).toContain('SEA')
  })

  it('still describes the airport view without a code', () => {
    const meta = pageMetaForView('airport')
    expect(meta.title.length).toBeGreaterThan(0)
    expect(meta.description.length).toBeGreaterThan(0)
  })
})

describe('applyPageMeta', () => {
  it('writes the title and the description meta tag', () => {
    const attributes: Record<string, string> = {}
    const doc = {
      title: '',
      querySelector: (selectors: string) =>
        selectors === 'meta[name="description"]'
          ? {
              setAttribute: (name: string, value: string) => {
                attributes[name] = value
              },
            }
          : null,
    }

    applyPageMeta(pageMetaForView('privacy'), doc)

    expect(doc.title).toBe('Privacy — Flyby')
    expect(attributes.content).toBe(pageMetaForView('privacy').description)
  })

  it('leaves the page alone when there is no description tag', () => {
    const doc = {
      title: 'unchanged',
      querySelector: () => null,
    }
    applyPageMeta(pageMetaForView('about'), doc)
    expect(doc.title).toBe('About — Flyby')
  })
})
