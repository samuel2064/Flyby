import { describe, expect, it } from 'vitest'
import { contrastRatio } from './contrast'

// TIR-1672 G5 static tripwires. The UX acceptance greps run against the
// served JS bundle of the deploy tree; this keeps the same patterns (and the
// placeholder / touch-target classes) pinned in CI so the class of defect
// cannot silently come back. These are the same regexes the runbook uses,
// applied to the source of the shipped components via Vite raw imports, so
// the assertions run in the same DOM-style test environment as every other
// suite in this package.

import appSource from '../App.tsx?raw'
import airportDetailSource from '../components/AirportDetail.tsx?raw'
import airportSearchSource from '../components/AirportSearch.tsx?raw'
import checkPointCardSource from '../components/CheckpointCard.tsx?raw'
import checkPointHistorySource from '../components/CheckpointHistory.tsx?raw'
import dashboardSource from '../components/Dashboard.tsx?raw'
import installPromptSource from '../components/InstallPrompt.tsx?raw'
import reportSheetSource from '../components/ReportSheet.tsx?raw'
import waitBadgeSource from '../components/WaitBadge.tsx?raw'
import bestTimeChipSource from '../components/BestTimeChip.tsx?raw'
import skeletonCardSource from '../components/SkeletonCard.tsx?raw'
import waitHistoryChartSource from '../components/WaitHistoryChart.tsx?raw'
import chartEmptyStateSource from '../components/ChartEmptyState.tsx?raw'

const SOURCES: Array<[string, string]> = [
  ['App.tsx', appSource],
  ['components/AirportDetail.tsx', airportDetailSource],
  ['components/AirportSearch.tsx', airportSearchSource],
  ['components/CheckpointCard.tsx', checkPointCardSource],
  ['components/CheckpointHistory.tsx', checkPointHistorySource],
  ['components/Dashboard.tsx', dashboardSource],
  ['components/InstallPrompt.tsx', installPromptSource],
  ['components/ReportSheet.tsx', reportSheetSource],
  ['components/WaitBadge.tsx', waitBadgeSource],
  ['components/BestTimeChip.tsx', bestTimeChipSource],
  ['components/SkeletonCard.tsx', skeletonCardSource],
  ['components/WaitHistoryChart.tsx', waitHistoryChartSource],
  ['components/ChartEmptyState.tsx', chartEmptyStateSource],
]

// Ring colour == the control's own fill paints an invisible 1:1 indicator.
// A brand-500 filled control must ring white (4.75:1 against #0b72d9).
const RING_SAME_AS_FILL = /bg-brand-500[^"]{0,110}focus:ring-brand-500/
// The active nav pill fills with white and sits on the brand-900 header.
const WHITE_RING_OVER_WHITE_PILL = /focus:ring-white\/40[^"]{0,140}bg-white/

describe('focus ring tokens (TIR-1672 G5)', () => {
  it('no brand-500 filled control rings brand-500', () => {
    for (const [name, source] of SOURCES) {
      expect(source, `${name}: ring colour == fill colour`).not.toMatch(
        RING_SAME_AS_FILL,
      )
    }
  })

  it('the active nav pill does not ring white/40 over a white fill', () => {
    for (const [name, source] of SOURCES) {
      expect(source, `${name}: white/40 ring on white fill`).not.toMatch(
        WHITE_RING_OVER_WHITE_PILL,
      )
    }
  })

  it('every focus:outline-none control also declares a focus:ring', () => {
    for (const [name, source] of SOURCES) {
      // The lookahead walks to the end of the className string (across a
      // multi-line template literal) looking for a ring colour. Bare
      // focus:outline-none = no visible indicator on a Tab stop.
      const bareOutline = /focus:outline-none(?![^'"`]*focus:ring)/g
      expect(source, `${name}: outline removed, no ring`).not.toMatch(bareOutline)
    }
  })

  it('brand-500 filled controls ring white, which clears 3:1', () => {
    // #ffffff vs #0b72d9 = 4.75:1. brand-900 (2.43:1) and brand-700 (1.62:1)
    // both fail the 3:1 non-text floor, so white is the only admissible ring.
    expect(contrastRatio('#ffffff', '#0b72d9')).toBeGreaterThanOrEqual(3)
    expect(contrastRatio('#0f3a66', '#0b72d9')).toBeLessThan(3)
    expect(contrastRatio('#1a5a9e', '#0b72d9')).toBeLessThan(3)
  })
})

describe('placeholder text contrast (TIR-1672)', () => {
  it('no input uses a sub-4.5:1 placeholder shade', () => {
    for (const [name, source] of SOURCES) {
      expect(source, `${name}: placeholder below 4.5:1`).not.toMatch(
        /placeholder:text-slate-[45]00/,
      )
    }
  })

  it('slate-600 placeholders clear 4.5:1 on every surface they land on', () => {
    // slate-400 (#94a3b8) measured 2.56:1 in the browser - the defect.
    // slate-500 (#64748b) clears 4.5:1 on pure white but is 4.34:1 on the
    // slate-100 chip surface, i.e. marginal; slate-600 is 7.58:1 on white
    // and 6.92:1 on slate-100, so it clears everywhere.
    expect(contrastRatio('#94a3b8', '#ffffff')).toBeLessThan(4.5)
    expect(contrastRatio('#64748b', '#f1f5f9')).toBeLessThan(4.5)
    expect(contrastRatio('#475569', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#475569', '#f1f5f9')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('touch targets (TIR-1672 residual + G3/G6)', () => {
  it('no interactive control is shorter than 44px', () => {
    // Interactive = a tappable element (button/input/select/textarea/a).
    // SkeletonCard's h-10 is a non-interactive placeholder shape.
    for (const [name, source] of SOURCES) {
      for (const tag of source.match(/<(?:button|input|select|textarea|a)\b[^>]*>/g) ?? []) {
        expect(tag, `${name}: control under 44px tall`).not.toMatch(/\bh-10\b/)
      }
    }
  })
})

describe('airport search dropdown (TIR-1757, design Screen D)', () => {
  // The dropdown shipped three defects because it had no screen spec. These
  // tripwires pin Screen D rules 1-3 and 6 against the shipped source, the
  // same way the G5 greps run against the served bundle.
  it('no option row nests an interactive element', () => {
    // Screen D rule 1: a <button>/<a>/<Link> inside role="option" cannot be
    // exposed as an option by AT and double-up the tab stops.
    const optionBlocks = airportSearchSource.match(/<li[\s\S]*?<\/li>/g) ?? []
    expect(optionBlocks.length, 'AirportSearch: no role="option" rows found').toBeGreaterThan(0)
    for (const block of optionBlocks) {
      if (!/role="option"/.test(block)) continue
      expect(block, 'AirportSearch: nested interactive inside role="option"').not.toMatch(
        /<(?:button|a|Link)\b/,
      )
    }
  })

  it('the combobox owns aria-activedescendant and every option has an id', () => {
    // Screen D rule 2: without these two, arrow-key movement is invisible
    // to AT - the highlight changes pixels only.
    expect(airportSearchSource, 'AirportSearch: combobox without aria-activedescendant').toMatch(
      /role="combobox"[\s\S]{0,400}aria-activedescendant|aria-activedescendant[\s\S]{0,400}role="combobox"/,
    )
    const optionTags = airportSearchSource.match(/<li\b[^>]*role="option"[^>]*>/g) ?? []
    expect(optionTags.length, 'AirportSearch: no role="option" tags found').toBeGreaterThan(0)
    for (const tag of optionTags) {
      expect(tag, 'AirportSearch: role="option" without id').toMatch(/\bid=/)
    }
  })

  it('no dropdown label is gated behind a breakpoint', () => {
    // Screen D rule 6: a hidden sm:inline label hides its contrast failure
    // from the mobile sweep. Show it at all widths or hide it at all widths.
    expect(airportSearchSource, 'AirportSearch: breakpoint-gated dropdown label').not.toMatch(
      /hidden[^"']*\b(?:sm|md|lg):inline/,
    )
  })

  it('highlighted-row text clears 4.5:1 on the brand-50 fill', () => {
    // Screen D rule 5: slate-500 measured 4.39:1 on bg-brand-50 (live,
    // 2026-12-04). slate-600 is 6.99:1 on the same fill.
    const highlighted = airportSearchSource.match(/<li\b[^>]*role="option"[\s\S]*?<\/li>/g) ?? []
    for (const block of highlighted) {
      expect(block, 'AirportSearch: slate-500/gray-500 text on a tinted option row').not.toMatch(
        /text-(?:slate|gray)-500/,
      )
    }
    expect(contrastRatio('#64748b', '#eef7ff')).toBeLessThan(4.5)
    expect(contrastRatio('#475569', '#eef7ff')).toBeGreaterThanOrEqual(4.5)
  })

  it('the highlighted option row carries the ring itself, not only a focus: ring', () => {
    // Pattern L-3, post-deploy residual: the input keeps DOM focus for the
    // whole interaction, so `focus:ring-*` never paints on the row and the
    // keyboard highlight was the tint alone. brand-50 on white is 1.07:1 -
    // below the 3:1 floor for a non-text indicator - while brand-500 on
    // brand-50 is 4.38:1. The ring belongs on the highlighted row.
    const optionBlocks = (airportSearchSource.match(/<li\b[\s\S]*?<\/li>/g) ?? []).filter((block) =>
      /role="option"/.test(block),
    )
    expect(optionBlocks.length, 'AirportSearch: no role="option" rows found').toBeGreaterThan(0)
    for (const block of optionBlocks) {
      expect(block, 'AirportSearch: option row without a ring width').toMatch(/\bring-\d/)
      expect(block, 'AirportSearch: option row without the brand-500 system ring').toMatch(
        /\bring-brand-500\b/,
      )
    }
  })
})

describe('dashboard error announcement (TIR-1757 D-5)', () => {
  // D-5: the dashboard error card renders "Could not load the dashboard."
  // but announced nothing. The only live region on the page is the status
  // line, which goes EMPTY on error, so the failure was silent to a screen
  // reader. AirportDetail already announces with role="alert" (TIR-1757 D-5,
  // live surface sweep 2026-12-04); the dashboard must match it.
  it('the dashboard error card carries role="alert"', () => {
    const errorCard = dashboardSource.match(
      /state === 'error'[\s\S]*?<\/div>/,
    )?.[0]
    expect(errorCard, 'Dashboard: error card block not found').toBeDefined()
    expect(errorCard, 'Dashboard: error card without role="alert"').toMatch(/role="alert"/)
    expect(errorCard, 'Dashboard: error card text missing').toMatch(
      /Could not load the dashboard/,
    )
  })

  it('both cards that fail async loads announce (AirportDetail + Dashboard)', () => {
    for (const [name, source] of [
      ['components/AirportDetail.tsx', airportDetailSource],
      ['components/Dashboard.tsx', dashboardSource],
    ]) {
      expect(source, `${name}: no role="alert" on a failure card`).toMatch(/role="alert"/)
    }
  })
})