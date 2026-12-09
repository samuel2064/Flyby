import { describe, expect, it } from 'vitest'
import {
  FRESHNESS_LABELS,
  FRESHNESS_THRESHOLD_MS,
  formatAge,
  formatObservationTime,
  freshnessState,
  isHistorical,
} from './dashboard'

// TIR-1962 (deploy tree): production serves `apps/web` from `main`, and that
// tree carried the old 3-hour freshness threshold and the `Stale` badge. A
// fast API answering in 200ms says nothing about the age of the data behind
// it, so a 45-minute-old reading was presented as live.
//
// These tests lock the rule in the tree that production actually serves: a
// reading is live only inside 30 minutes of the observation, an older reading
// is historical, and an airport with no reading is waiting for its first
// report.

describe('freshness (TIR-1962, deploy tree)', () => {
  const now = Date.parse('2026-09-26T12:00:00Z')

  it('FRESHNESS_THRESHOLD_MS is 30 minutes, per the board directive', () => {
    expect(FRESHNESS_THRESHOLD_MS).toBe(30 * 60 * 1000)
  })

  it('marks readings older than 30 minutes as historical', () => {
    expect(isHistorical('2026-09-26T11:45:00Z', now)).toBe(false) // 15m old
    expect(isHistorical('2026-09-26T11:30:00Z', now)).toBe(false) // exactly 30m
    expect(isHistorical('2026-09-26T11:29:59Z', now)).toBe(true) // just over
    expect(isHistorical('2026-09-26T10:00:00Z', now)).toBe(true) // 2h old
  })

  it('treats null/garbage timestamps as historical (no fake freshness)', () => {
    expect(isHistorical(null, now)).toBe(true)
    expect(isHistorical('not-a-date', now)).toBe(true)
  })

  it('a three-day-old report is historical, whatever the API did just now', () => {
    const threeDaysOld = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString()
    expect(freshnessState(threeDaysOld, true, now)).toBe('historical')
  })

  it('maps readings to live / historical / awaiting-first-report', () => {
    expect(freshnessState('2026-09-26T11:45:00Z', true, now)).toBe('live')
    expect(freshnessState('2026-09-26T10:00:00Z', true, now)).toBe('historical')
    expect(freshnessState(null, false, now)).toBe('awaiting-first-report')
    expect(freshnessState(null, true, now)).toBe('historical')
  })

  it('names the three states in plain words', () => {
    expect(FRESHNESS_LABELS.live).toBe('Live now')
    expect(FRESHNESS_LABELS.historical).toBe('Historical')
    expect(FRESHNESS_LABELS['awaiting-first-report']).toBe('Waiting for first report')
  })

  it('formatAge still renders minutes, hours, and days', () => {
    expect(formatAge('2026-09-26T11:15:00Z', now)).toBe('45m ago')
    expect(formatAge('2026-09-24T00:00:00Z', now)).toBe('2d ago')
    expect(formatAge(null, now)).toBe('no recent report')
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
})
