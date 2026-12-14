import { describe, expect, it } from 'vitest'
import {
  airportFreshness,
  filterAirports,
  formatAge,
  formatAverage,
  formatMinutes,
  isHistorical,
  newestReportedAt,
  severityFor,
  sortBySeverity,
  SEVERITY_SPECS,
  FRESHNESS_LABELS,
  FRESHNESS_SECTIONS,
  FRESHNESS_THRESHOLD_MS,
  groupByFreshness,
  type Severity,
} from './dashboard'
import { contrastRatio } from './contrast'
import type { AirportSummary } from '../api/summary'

function summary(partial: Partial<AirportSummary>): AirportSummary {
  return {
    airport: 'XXX',
    airportName: 'Test Airport',
    timezone: 'America/New_York',
    latestWaitMinutes: null,
    latestReportedAt: null,
    reportAgeMinutes: null,
    sampleSize: 0,
    trend: null,
    ...partial,
  }
}

describe('severityFor', () => {
  it('buckets boundaries per the design contract', () => {
    expect(severityFor(null)).toBe('no-data')
    expect(severityFor(0)).toBe('short')
    expect(severityFor(14)).toBe('short')
    expect(severityFor(15)).toBe('moderate')
    expect(severityFor(29)).toBe('moderate')
    expect(severityFor(30)).toBe('long')
    expect(severityFor(44)).toBe('long')
    expect(severityFor(45)).toBe('very-long')
  })

  it('treats non-finite values as no-data', () => {
    expect(severityFor(Number.NaN)).toBe('no-data')
    expect(severityFor(Infinity)).toBe('no-data')
  })
})

describe('sortBySeverity', () => {
  it('orders worst-first, no-data last alphabetically', () => {
    const list = [
      summary({ airport: 'ZZZ', latestWaitMinutes: null }),
      summary({ airport: 'AAA', latestWaitMinutes: null }),
      summary({ airport: 'JFK', latestWaitMinutes: 42, sampleSize: 5 }),
      summary({ airport: 'SEA', latestWaitMinutes: 7, sampleSize: 3 }),
      summary({ airport: 'ORD', latestWaitMinutes: 90, sampleSize: 1 }),
    ]
    const sorted = sortBySeverity(list).map((a) => a.airport)
    expect(sorted).toEqual(['ORD', 'JFK', 'SEA', 'AAA', 'ZZZ'])
  })

  it('breaks ties inside a bucket by wait minutes then sample size', () => {
    const list = [
      summary({ airport: 'A1', latestWaitMinutes: 20, sampleSize: 1 }),
      summary({ airport: 'A2', latestWaitMinutes: 20, sampleSize: 9 }),
      summary({ airport: 'A3', latestWaitMinutes: 25, sampleSize: 2 }),
    ]
    expect(sortBySeverity(list).map((a) => a.airport)).toEqual(['A3', 'A2', 'A1'])
  })

  it('does not mutate the input array', () => {
    const list = [summary({ airport: 'B', latestWaitMinutes: 1 }), summary({ airport: 'A', latestWaitMinutes: 2 })]
    const copy = [...list]
    sortBySeverity(list)
    expect(list).toEqual(copy)
  })
})

describe('filterAirports', () => {
  const list = [
    summary({ airport: 'JFK', airportName: 'John F. Kennedy International' }),
    summary({ airport: 'LAX', airportName: 'Los Angeles International' }),
  ]

  it('matches by code or name, case-insensitive', () => {
    expect(filterAirports(list, 'jf').map((a) => a.airport)).toEqual(['JFK'])
    expect(filterAirports(list, 'angeles').map((a) => a.airport)).toEqual(['LAX'])
  })

  it('returns the whole list for an empty/blank query', () => {
    expect(filterAirports(list, '')).toHaveLength(2)
    expect(filterAirports(list, '   ')).toHaveLength(2)
  })
})

describe('formatters', () => {
  it('formatMinutes rounds and handles null', () => {
    expect(formatMinutes(null)).toBe('—')
    expect(formatMinutes(42.4)).toBe('42 min')
  })

  it('formatAverage keeps one decimal when needed', () => {
    expect(formatAverage(null)).toBe('—')
    expect(formatAverage(28.5)).toBe('28.5 min')
    expect(formatAverage(15)).toBe('15 min')
  })
})

// Tailwind default palette hexes for the shades the severity specs reference.
const BAND_HEX: Record<Severity, string> = {
  short: '#065f46', // emerald-800
  moderate: '#92400e', // amber-800
  long: '#9a3412', // orange-800
  'very-long': '#991b1b', // red-800
  'no-data': '#475569', // slate-600
}

describe('SEVERITY_SPECS (TIR-1660 G2/G4)', () => {
  it('paints every wait value in a >=4.5:1 severity band shade', () => {
    expect(SEVERITY_SPECS.short.valueClass).toBe('text-emerald-800')
    expect(SEVERITY_SPECS.moderate.valueClass).toBe('text-amber-800')
    expect(SEVERITY_SPECS.long.valueClass).toBe('text-orange-800')
    expect(SEVERITY_SPECS['very-long'].valueClass).toBe('text-red-800')
    expect(SEVERITY_SPECS['no-data'].valueClass).toBe('text-slate-600')

    for (const hex of Object.values(BAND_HEX)) {
      expect(contrastRatio(hex, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the no-data chip at >=4.5:1 on its slate-100 surface', () => {
    expect(SEVERITY_SPECS['no-data'].chipClass).toBe('bg-slate-100 text-slate-600')
    expect(contrastRatio('#475569', '#f1f5f9')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('freshness (TIR-1962)', () => {
  const now = Date.parse('2026-09-26T12:00:00Z')

  it('marks reports older than 30 minutes as historical, fresh ones not', () => {
    expect(isHistorical('2026-09-26T11:45:00Z', now)).toBe(false) // 15m old
    expect(isHistorical('2026-09-26T11:30:00Z', now)).toBe(false) // exactly 30m
    expect(isHistorical('2026-09-26T10:00:00Z', now)).toBe(true) // 2h old
    expect(isHistorical('2026-09-26T08:59:59Z', now)).toBe(true) // just over 3h
    expect(isHistorical('2026-09-25T02:18:38Z', now)).toBe(true) // ~34h old (QA repro)
  })

  it('treats null/garbage timestamps as historical (no fake freshness)', () => {
    expect(isHistorical(null, now)).toBe(true)
    expect(isHistorical('not-a-date', now)).toBe(true)
  })

  it('FRESHNESS_THRESHOLD_MS is 30 minutes (TIR-1962)', () => {
    expect(FRESHNESS_THRESHOLD_MS).toBe(30 * 60 * 1000)
  })

  it('formatAge renders minutes, hours, and days', () => {
    expect(formatAge('2026-09-26T11:59:40Z', now)).toBe('just now')
    expect(formatAge('2026-09-26T11:15:00Z', now)).toBe('45m ago')
    expect(formatAge('2026-09-26T10:55:00Z', now)).toBe('1h ago')
    expect(formatAge('2026-09-26T02:00:00Z', now)).toBe('10h ago')
    expect(formatAge('2026-09-24T00:00:00Z', now)).toBe('2d ago')
    expect(formatAge(null, now)).toBe('no recent report')
  })

  it('newestReportedAt returns the max report time across rows (TIR-390)', () => {
    expect(
      newestReportedAt([
        summary({ latestReportedAt: '2026-09-26T10:00:00Z' }),
        summary({ latestReportedAt: '2026-09-26T11:30:00Z' }),
        summary({ latestReportedAt: '2026-09-26T09:15:00Z' }),
      ]),
    ).toBe('2026-09-26T11:30:00.000Z')
  })

  it('newestReportedAt ignores null/invalid and returns null when none', () => {
    expect(newestReportedAt([])).toBe(null)
    expect(
      newestReportedAt([
        summary({ latestReportedAt: null }),
        summary({ latestReportedAt: 'not-a-date' }),
      ]),
    ).toBe(null)
  })
})

describe('airportFreshness (TIR-2123)', () => {
  // The summary row is a snapshot from when the app mounted. A report from
  // another traveler leaves it stale, so the badge must follow the page's own
  // wait-stats payload instead of claiming "waiting for first report" next to
  // the statistics the page just rendered.
  it('keeps the summary snapshot while the wait-stats payload has not loaded', () => {
    const freshness = airportFreshness({ summaryReportedAt: null })
    expect(freshness.latestReportedAt).toBe(null)
    expect(freshness.hasReports).toBe(false)
    expect(freshness.state).toBe('awaiting-first-report')
  })

  it('prefers the wait-stats timestamp over a stale summary row', () => {
    const freshness = airportFreshness({
      summaryReportedAt: null,
      statsReportedAt: '2026-12-14T01:00:00.000Z',
      sampleSize: 1,
    })
    expect(freshness.latestReportedAt).toBe('2026-12-14T01:00:00.000Z')
    expect(freshness.hasReports).toBe(true)
    expect(freshness.state).not.toBe('awaiting-first-report')
  })

  it('reports a historical badge once the loaded stats age past the freshness window', () => {
    const freshness = airportFreshness({
      summaryReportedAt: '2026-12-14T01:00:00.000Z',
      statsReportedAt: '2026-12-13T01:00:00.000Z',
      sampleSize: 4,
    })
    expect(freshness.latestReportedAt).toBe('2026-12-13T01:00:00.000Z')
    expect(freshness.hasReports).toBe(true)
    expect(freshness.state).toBe('historical')
  })

  it('treats loaded stats with reports but no timestamp as historical, never as awaiting', () => {
    const freshness = airportFreshness({
      summaryReportedAt: null,
      statsReportedAt: null,
      sampleSize: 3,
    })
    expect(freshness.hasReports).toBe(true)
    expect(freshness.state).toBe('historical')
  })

  it('never falls back to the stale summary when the API omits the timestamp', () => {
    // An API that predates the candidate fix (e527c8b) sends no
    // latestReportedAt at all. During a deploy the web bundle and the API can
    // be one release apart, so the badge has to read the report count the page
    // prints instead of the mount-time summary snapshot.
    const freshness = airportFreshness({
      summaryReportedAt: null,
      statsReportedAt: undefined,
      sampleSize: 10,
    })
    expect(freshness.latestReportedAt).toBe(null)
    expect(freshness.hasReports).toBe(true)
    expect(freshness.state).toBe('historical')
  })

  it('treats loaded stats with no reports at all as awaiting the first report', () => {
    const freshness = airportFreshness({
      summaryReportedAt: '2026-12-14T01:00:00.000Z',
      statsReportedAt: null,
      sampleSize: 0,
    })
    expect(freshness.latestReportedAt).toBe(null)
    expect(freshness.hasReports).toBe(false)
    expect(freshness.state).toBe('awaiting-first-report')
  })
})

describe('groupByFreshness (TIR-2029)', () => {
  // The dashboard used to render one flat card list, so an airport with no
  // report at all looked exactly like an airport with a fresh reading. The
  // buckets are what the three dashboard sections are built from.
  const now = Date.parse('2026-12-10T12:00:00Z')

  it('puts a report inside the freshness window in the live bucket', () => {
    const groups = groupByFreshness(
      [summary({ airport: 'DEN', latestWaitMinutes: 42, latestReportedAt: '2026-12-10T11:55:00Z' })],
      now,
    )
    expect(groups.live.map((a) => a.airport)).toEqual(['DEN'])
    expect(groups.historical).toHaveLength(0)
    expect(groups['awaiting-first-report']).toHaveLength(0)
  })

  it('puts an older report in the historical bucket', () => {
    const groups = groupByFreshness(
      [summary({ airport: 'SEA', latestWaitMinutes: 7, latestReportedAt: '2026-12-07T12:00:00Z' })],
      now,
    )
    expect(groups.historical.map((a) => a.airport)).toEqual(['SEA'])
    expect(groups.live).toHaveLength(0)
  })

  it('puts an airport with no reading in the awaiting-first-report bucket', () => {
    const groups = groupByFreshness(
      [summary({ airport: 'BOS', latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 })],
      now,
    )
    expect(groups['awaiting-first-report'].map((a) => a.airport)).toEqual(['BOS'])
    expect(groups.live).toHaveLength(0)
    expect(groups.historical).toHaveLength(0)
  })

  it('keeps every airport in exactly one bucket and preserves input order', () => {
    const list = [
      summary({ airport: 'DEN', latestWaitMinutes: 42, latestReportedAt: '2026-12-10T11:55:00Z' }),
      summary({ airport: 'BOS', latestWaitMinutes: null, latestReportedAt: null, sampleSize: 0 }),
      summary({ airport: 'ATL', latestWaitMinutes: 10, latestReportedAt: '2026-12-09T12:00:00Z' }),
      summary({ airport: 'JFK', latestWaitMinutes: 0, latestReportedAt: '2026-12-10T11:59:00Z' }),
    ]
    const groups = groupByFreshness(list, now)
    expect(groups.live.map((a) => a.airport)).toEqual(['DEN', 'JFK'])
    expect(groups.historical.map((a) => a.airport)).toEqual(['ATL'])
    expect(groups['awaiting-first-report'].map((a) => a.airport)).toEqual(['BOS'])
    const total = groups.live.length + groups.historical.length + groups['awaiting-first-report'].length
    expect(total).toBe(list.length)
  })

  it('does not mutate the input array', () => {
    const list = [summary({ airport: 'A', latestWaitMinutes: 1 }), summary({ airport: 'B', latestWaitMinutes: 2 })]
    const copy = [...list]
    groupByFreshness(list, now)
    expect(list).toEqual(copy)
  })

  it('exposes the three sections in display order with their labels', () => {
    expect(FRESHNESS_SECTIONS).toEqual(['live', 'historical', 'awaiting-first-report'])
    expect(FRESHNESS_SECTIONS.map((s) => FRESHNESS_LABELS[s])).toEqual([
      'Live now',
      'Historical',
      'Waiting for first report',
    ])
  })
})
