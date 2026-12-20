import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CheckpointCard } from './CheckpointCard'
import checkpointCardSource from './CheckpointCard.tsx?raw'
import type { WaitTime } from '../api/types'

// TIR-2365 (P0 Finding 3): a checkpoint card used to print a bare
// "Updated 134h ago" - no observation clock time, and a giant hour count
// once the report aged past a day. The traveler must see when the wait was
// observed (clock time, with the date once it is not today) next to a
// human-readable relative age, matching the dashboard cards and the
// airport header. This package renders with react-dom/server (no DOM in
// the test env), so the card is asserted through its markup and the call
// sites through their source - the same style as the other deploy-tree
// tripwires.

const waitTime: WaitTime = {
  airport: 'JFK',
  checkpoint: 'Main',
  waitMinutes: 10,
  updatedAt: new Date().toISOString(),
}

describe('CheckpointCard observation evidence (TIR-2365)', () => {
  it('shows the observation clock time next to a human-readable age', () => {
    const html = renderToStaticMarkup(
      createElement(CheckpointCard, {
        waitTime,
        onReport: () => {},
        bestLoading: false,
      }),
    )
    expect(html).toMatch(/observed \d{1,2}:\d{2}/)
    expect(html).toContain('just now')
    expect(html).not.toMatch(/Updated \d/)
  })

  it('keeps printing the evidence once the report is days old', () => {
    const old: WaitTime = {
      ...waitTime,
      updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    }
    const html = renderToStaticMarkup(
      createElement(CheckpointCard, {
        waitTime: old,
        onReport: () => {},
        bestLoading: false,
      }),
    )
    // Locale-agnostic: toLocaleDateString/toLocaleTimeString render
    // day-first ("15 Dec, 06:02") or month-first ("Dec 15, 06:02 AM")
    // depending on the runner locale, so assert the month abbreviation
    // and the relative age rather than the exact ordering.
    expect(html).toMatch(/observed/)
    expect(html).toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/)
    expect(html).toContain('5d ago')
  })

  it('uses the shared dashboard formatters, not the bare relative hook', () => {
    expect(checkpointCardSource).toContain('formatObservationTime')
    expect(checkpointCardSource).toContain('formatAge')
    expect(checkpointCardSource).not.toContain('formatRelativeTime')
  })
})
