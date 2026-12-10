import { describe, expect, it } from 'vitest'
import { AIRPORTS } from '../data/airports'
import { launchAirports } from './launchAirports'
import { INFO_CONTENT, INFO_VIEWS, type InfoView } from './infoContent'
import { findBannedClaims } from '../test-support/bannedClaims'

function pageText(view: InfoView): string {
  const page = INFO_CONTENT[view]
  const parts: string[] = [page.title, page.intro]
  for (const section of page.sections) {
    parts.push(section.title)
    for (const block of section.blocks) {
      if (block.kind === 'paragraph' || block.kind === 'note') parts.push(block.text)
      else if (block.kind === 'bullets') parts.push(...block.items)
      else if (block.kind === 'link') parts.push(block.label)
    }
  }
  return parts.join('\n')
}

const ALL_VIEWS: InfoView[] = ['about', 'privacy', 'terms', 'contact']

describe('info page content', () => {
  it('covers about, privacy, terms and contact', () => {
    expect(INFO_VIEWS.map(([view]) => view)).toEqual(ALL_VIEWS)
    expect(ALL_VIEWS.every((view) => Boolean(INFO_CONTENT[view]))).toBe(true)
  })

  it('gives every page a title, an intro and real sections', () => {
    for (const view of ALL_VIEWS) {
      const page = INFO_CONTENT[view]
      expect(page.title.length).toBeGreaterThan(0)
      expect(page.intro.length).toBeGreaterThan(0)
      expect(page.sections.length).toBeGreaterThanOrEqual(3)
      for (const section of page.sections) {
        expect(section.title.length).toBeGreaterThan(0)
        expect(section.blocks.length).toBeGreaterThan(0)
      }
    }
  })

  it('never claims something the QA gates ban', () => {
    for (const view of ALL_VIEWS) {
      expect(findBannedClaims(pageText(view))).toEqual([])
    }
  })

  it('states the tracked airport count from the data, not a hardcoded number', () => {
    const about = pageText('about')
    expect(about).toContain(`${AIRPORTS.length} US airports`)
    expect(about).toContain(`${launchAirports().length} airports:`)
    for (const view of ALL_VIEWS) {
      expect(pageText(view)).not.toMatch(/10 major US airports/i)
    }
  })

  it('does not promise issue labels the repository does not have', () => {
    for (const view of ALL_VIEWS) {
      expect(pageText(view)).not.toMatch(/label it/i)
      expect(pageText(view)).not.toMatch(/the label "/i)
    }
  })

  it('does not invent an email address', () => {
    for (const view of ALL_VIEWS) {
      expect(pageText(view)).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)
    }
  })

  it('describes only what this build does (no accounts, location or queue)', () => {
    const privacy = pageText('privacy')
    expect(privacy).not.toMatch(/create an account/i)
    expect(privacy).not.toMatch(/sign up/i)
    expect(privacy).not.toMatch(/nearby/i)
    expect(privacy).not.toMatch(/queue/i)
    expect(privacy).not.toMatch(/unsent/i)
  })

  it('points at the public issue tracker for contact', () => {
    expect(pageText('contact')).toMatch(/issue tracker/i)
    expect(pageText('privacy')).toMatch(/open an issue/i)
  })
})
