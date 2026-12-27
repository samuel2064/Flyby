import { describe, expect, it } from 'vitest'
import {
  buildCheckpointBars,
  DEFAULT_STATISTICS_THRESHOLDS,
  filterAirports,
  formatAge,
  formatAverage,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  freshnessStateFromServerCategory,
  freshnessStateFor,
  hasEnoughReports,
  insufficientStatisticsMessage,
  isHistorical,
  MIN_REPORTS_FOR_DAY_OF_WEEK,
  MIN_REPORTS_FOR_PATTERNS,
  MIN_REPORTS_FOR_PERCENTILES,
  resolveStatisticsThresholds,
  serverFreshnessByAirport,
  severityFor,
  sortBySeverity,
  FRESHNESS_LABELS,
  FRESHNESS_THRESHOLD_MS,
  SEVERITY_SPECS,
} from '../src/lib/dashboard'
import type { AirportSummary, WaitTimesSummary } from '../src/api/summary'

function summary(partial: Partial<AirportSummary>): AirportSummary {
  return {
    airport: 'XXX',
    airportName: 'Test Airport',
    timezone: 'America/New_York',
    latestWaitMinutes: null,
    latestReportedAt: null,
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

describe('SEVERITY_SPECS (rev-5 palette, TIR-1693)', () => {
  it('value shades are the -800 band colors, never the legacy -600', () => {
    expect(SEVERITY_SPECS.short.valueClass).toBe('text-emerald-800')
    expect(SEVERITY_SPECS.moderate.valueClass).toBe('text-amber-800')
    expect(SEVERITY_SPECS.long.valueClass).toBe('text-orange-800')
    expect(SEVERITY_SPECS['very-long'].valueClass).toBe('text-red-800')
    expect(SEVERITY_SPECS['no-data'].valueClass).toBe('text-slate-600')
  })

  it('chip carries a text label (color is never the only signal)', () => {
    expect(SEVERITY_SPECS.short.label).toBe('Short')
    expect(SEVERITY_SPECS.moderate.label).toBe('Moderate')
    expect(SEVERITY_SPECS.long.label).toBe('Long')
    expect(SEVERITY_SPECS['very-long'].label).toBe('Very long')
    expect(SEVERITY_SPECS['no-data'].label).toBe('No data')
    for (const spec of Object.values(SEVERITY_SPECS)) {
      expect(spec.chipClass).toMatch(/text-(emerald|amber|orange|red|slate)-800|text-slate-600/)
      expect(spec.badgeClass).not.toBe('')
    }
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

describe('freshness (TIR-1962)', () => {
  const now = Date.parse('2026-09-26T12:00:00Z')

  it('marks reports older than 30 minutes as historical, fresh ones not', () => {
    expect(isHistorical('2026-09-26T11:45:00Z', now)).toBe(false) // 15m old
    expect(isHistorical('2026-09-26T11:30:00Z', now)).toBe(false) // exactly 30m old
    expect(isHistorical('2026-09-26T11:29:59Z', now)).toBe(true) // just over 30m
    expect(isHistorical('2026-09-26T10:00:00Z', now)).toBe(true) // 2h old
    expect(isHistorical('2026-09-25T02:18:38Z', now)).toBe(true) // ~34h old
  })

  it('treats null/garbage timestamps as historical (no fake freshness)', () => {
    expect(isHistorical(null, now)).toBe(true)
    expect(isHistorical('not-a-date', now)).toBe(true)
  })

  it('FRESHNESS_THRESHOLD_MS is 30 minutes, per the board directive', () => {
    expect(FRESHNESS_THRESHOLD_MS).toBe(30 * 60 * 1000)
  })

  it('a three-day-old report is historical, whatever the API did just now', () => {
    const threeDaysOld = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString()
    expect(freshnessState(threeDaysOld, true, now)).toBe('historical')
    expect(isHistorical(threeDaysOld, now)).toBe(true)
  })

  it('freshnessState maps readings to live / historical / awaiting-first-report', () => {
    expect(freshnessState('2026-09-26T11:45:00Z', true, now)).toBe('live')
    expect(freshnessState('2026-09-26T10:00:00Z', true, now)).toBe('historical')
    expect(freshnessState(null, false, now)).toBe('awaiting-first-report')
    // A reading with no timestamp cannot claim to be live.
    expect(freshnessState(null, true, now)).toBe('historical')
  })

  it('FRESHNESS_LABELS names the three states in plain words', () => {
    expect(FRESHNESS_LABELS.live).toBe('Live now')
    expect(FRESHNESS_LABELS.historical).toBe('Historical')
    expect(FRESHNESS_LABELS['awaiting-first-report']).toBe('Waiting for first report')
  })

  it('formatObservationTime shows the observation clock time, with the date when it is not today', () => {
    const sameDay = formatObservationTime('2026-09-26T11:45:00Z', now)
    expect(sameDay).toMatch(/^observed /)
    expect(sameDay).not.toMatch(/,/)
    const older = formatObservationTime('2026-09-24T11:45:00Z', now)
    expect(older).toMatch(/^observed .+,/)
    expect(formatObservationTime(null, now)).toBe('no observation')
    expect(formatObservationTime('not-a-date', now)).toBe('no observation')
  })

  it('freshnessStateFor keeps the three dashboard states mutually exclusive', () => {
    // No reports at all: waiting for the first report.
    expect(
      freshnessStateFor({ reportedAt: null, reportCount: 0, hasReading: false, now }),
    ).toBe('awaiting-first-report')
    // Reports exist but the newest reading carries no usable wait value:
    // historical, never "waiting for first report" next to a report count.
    expect(
      freshnessStateFor({ reportedAt: null, reportCount: 4, hasReading: false, now }),
    ).toBe('historical')
    expect(
      freshnessStateFor({
        reportedAt: '2026-09-26T11:45:00Z',
        reportCount: 2,
        hasReading: false,
        now,
      }),
    ).toBe('historical')
    // A fresh reading with reports is live.
    expect(
      freshnessStateFor({
        reportedAt: '2026-09-26T11:45:00Z',
        reportCount: 2,
        hasReading: true,
        now,
      }),
    ).toBe('live')
    // A stale reading is historical even when it is the newest one.
    expect(
      freshnessStateFor({
        reportedAt: '2026-09-25T10:00:00Z',
        reportCount: 9,
        hasReading: true,
        now,
      }),
    ).toBe('historical')
  })

  it('formatAge renders minutes, hours, and days', () => {
    expect(formatAge('2026-09-26T11:59:40Z', now)).toBe('just now')
    expect(formatAge('2026-09-26T11:15:00Z', now)).toBe('45m ago')
    expect(formatAge('2026-09-26T10:55:00Z', now)).toBe('1h ago')
    expect(formatAge('2026-09-26T02:00:00Z', now)).toBe('10h ago')
    expect(formatAge('2026-09-24T00:00:00Z', now)).toBe('2d ago')
    expect(formatAge(null, now)).toBe('no recent report')
  })
})

describe('buildCheckpointBars', () => {
  it('drops checkpoints without a current estimate instead of plotting a zero', () => {
    const bars = buildCheckpointBars([
      { airportCode: 'JFK', code: 'T1-A', accuracy: 88, estimatedWaitTimeMinutes: 15 },
      { airportCode: 'LGA', code: 'T2-B', accuracy: 72, estimatedWaitTimeMinutes: null },
    ])
    expect(bars).toHaveLength(1)
    expect(bars[0]).toEqual({ name: 'JFK T1-A', accuracy: 88, waitTime: 15 })
    expect(bars.some((b) => b.waitTime === 0)).toBe(false)
  })

  it('returns no bars when every checkpoint lacks an estimate', () => {
    expect(
      buildCheckpointBars([
        { airportCode: 'JFK', code: 'T1-A', accuracy: 88, estimatedWaitTimeMinutes: null },
        { airportCode: 'LGA', code: 'T2-B', accuracy: 72, estimatedWaitTimeMinutes: null },
      ]),
    ).toEqual([])
  })

  it('keeps a genuine zero-minute estimate, which is a real reading', () => {
    const bars = buildCheckpointBars([
      { airportCode: 'JFK', code: 'T1-A', accuracy: 88, estimatedWaitTimeMinutes: 0 },
    ])
    expect(bars).toEqual([{ name: 'JFK T1-A', accuracy: 88, waitTime: 0 }])
  })

  it('sorts bars by accuracy, highest first', () => {
    const bars = buildCheckpointBars([
      { airportCode: 'JFK', code: 'A', accuracy: 50, estimatedWaitTimeMinutes: 10 },
      { airportCode: 'LAX', code: 'B', accuracy: 90, estimatedWaitTimeMinutes: 20 },
    ])
    expect(bars.map((b) => b.name)).toEqual(['LAX B', 'JFK A'])
  })
})

describe('statistics thresholds (TIR-2366)', () => {
  it('publishes the 10-report percentile and 30-report pattern defaults', () => {
    expect(MIN_REPORTS_FOR_PERCENTILES).toBe(10)
    expect(MIN_REPORTS_FOR_PATTERNS).toBe(30)
    expect(MIN_REPORTS_FOR_DAY_OF_WEEK).toBe(50)
    expect(DEFAULT_STATISTICS_THRESHOLDS.percentiles).toBe(10)
    expect(DEFAULT_STATISTICS_THRESHOLDS.patterns).toBe(30)
    expect(DEFAULT_STATISTICS_THRESHOLDS.dayOfWeek).toBe(50)
  })

  it('gates percentiles at 10 and patterns at 30, day-of-week at 50', () => {
    expect(hasEnoughReports(9, MIN_REPORTS_FOR_PERCENTILES)).toBe(false)
    expect(hasEnoughReports(10, MIN_REPORTS_FOR_PERCENTILES)).toBe(true)
    expect(hasEnoughReports(29, MIN_REPORTS_FOR_PATTERNS)).toBe(false)
    expect(hasEnoughReports(30, MIN_REPORTS_FOR_PATTERNS)).toBe(true)
    expect(hasEnoughReports(49, MIN_REPORTS_FOR_DAY_OF_WEEK)).toBe(false)
    expect(hasEnoughReports(50, MIN_REPORTS_FOR_DAY_OF_WEEK)).toBe(true)
  })

  it('honors thresholds shipped by the API over the local defaults', () => {
    const resolved = resolveStatisticsThresholds({ percentiles: 50, patterns: 250, dayOfWeek: 200 })
    expect(resolved.percentiles).toBe(50)
    expect(resolved.patterns).toBe(250)
    expect(resolved.dayOfWeek).toBe(200)
    expect(resolved.average).toBe(DEFAULT_STATISTICS_THRESHOLDS.average)
    expect(resolved.trends).toBe(DEFAULT_STATISTICS_THRESHOLDS.trends)
  })

  it('falls back to the defaults for missing or invalid thresholds', () => {
    expect(resolveStatisticsThresholds()).toEqual(DEFAULT_STATISTICS_THRESHOLDS)
    expect(resolveStatisticsThresholds(null)).toEqual(DEFAULT_STATISTICS_THRESHOLDS)
    expect(resolveStatisticsThresholds({ percentiles: 0, patterns: -1 })).toEqual(
      DEFAULT_STATISTICS_THRESHOLDS,
    )
    expect(resolveStatisticsThresholds({ percentiles: 12.5 })).toEqual(
      DEFAULT_STATISTICS_THRESHOLDS,
    )
  })

  it('explains the gap in the numbers the traveler sees', () => {
    expect(insufficientStatisticsMessage(0, 50)).toBe(
      'Insufficient data for statistical analysis (0 reports, need 50)',
    )
    expect(insufficientStatisticsMessage(1, 10)).toBe(
      'Insufficient data for statistical analysis (1 report, need 10)',
    )
    expect(insufficientStatisticsMessage(29, 30)).toBe(
      'Insufficient data for statistical analysis (29 reports, need 30)',
    )
  })
})

describe('server freshness groups (TIR-2360)', () => {
  it('maps the API categories onto the dashboard states', () => {
    expect(freshnessStateFromServerCategory('live')).toBe('live')
    expect(freshnessStateFromServerCategory('historical')).toBe('historical')
    expect(freshnessStateFromServerCategory('waiting')).toBe('awaiting-first-report')
    expect(freshnessStateFromServerCategory(null)).toBeNull()
    expect(freshnessStateFromServerCategory(undefined)).toBeNull()
  })

  it('reads the category per airport from the API groups', () => {
    const live = summary({ airport: 'JFK', freshnessCategory: 'live' })
    const historical = summary({ airport: 'LAX', freshnessCategory: 'historical' })
    const waiting = summary({ airport: 'BOS', freshnessCategory: 'waiting' })
    const map = serverFreshnessByAirport({
      airports: [live, historical, waiting],
      airportCount: 3,
      groups: { live: [live], historical: [historical], waiting: [waiting] },
    } as WaitTimesSummary)
    expect(map.get('JFK')).toBe('live')
    expect(map.get('LAX')).toBe('historical')
    expect(map.get('BOS')).toBe('awaiting-first-report')
  })

  it('falls back to the row category when the API sends no groups', () => {
    const row = summary({ airport: 'DEN', freshnessCategory: 'historical' })
    const map = serverFreshnessByAirport({
      airports: [row],
      airportCount: 1,
    } as WaitTimesSummary)
    expect(map.get('DEN')).toBe('historical')
  })

  it('returns an empty map for a response without any category, so the client classifier runs', () => {
    const row = summary({ airport: 'SEA' })
    const map = serverFreshnessByAirport({
      airports: [row],
      airportCount: 1,
    } as WaitTimesSummary)
    expect(map.size).toBe(0)
    expect(serverFreshnessByAirport(null).size).toBe(0)
  })
})
