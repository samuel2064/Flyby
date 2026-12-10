import { describe, expect, it } from 'vitest'

// TIR-1962 / TIR-1974 (deploy tree): production serves `apps/web` from
// `main`. Two defects that the app-wide accessibility sweep measured on the
// deployed production app are guarded here at the source level, because the
// deploy tree has no component-test harness.
//
// 1. The dashboard card's accessible name named the airport without its
//    visible name: the card shows `BOS` and `Logan International`, and the
//    control said only `BOS: Long, latest wait ...`. Saying what is on
//    screen did not match the control (WCAG 2.5.3). The name now starts with
//    the visible code and carries the visible airport name.
//
// 2. The header said `Updated <age> - refreshes every 60s`, mixing the API
//    check time with the age of the report. The header now states the check
//    time and says that each card shows when its report was observed.
//
// The guard reads the real sources, so the defect cannot come back through a
// copy-paste from the other tree.

import dashboardSource from '../components/Dashboard.tsx?raw'
import airportDetailSource from '../components/AirportDetail.tsx?raw'
import freshnessBadgeSource from '../components/FreshnessBadge.tsx?raw'
import dashboardLibSource from './dashboard.ts?raw'

describe('dashboard freshness labels (TIR-1962, deploy tree)', () => {
  it('names the airport the way the card looks on screen', () => {
    expect(dashboardSource).toContain('${a.airport} ${a.airportName}:')
    expect(dashboardSource).not.toContain('aria-label={`${a.airport}:')
  })

  it('states the freshness in the accessible name', () => {
    expect(dashboardSource).toContain("'live now'")
    expect(dashboardSource).toContain("'historical'")
    expect(dashboardSource).toContain("'waiting for first report'")
  })

  it('separates the API check time from the age of the reports', () => {
    expect(dashboardSource).toContain('Checked ${checkedAt')
    expect(dashboardSource).toContain('checks for new reports every 60s')
    expect(dashboardSource).toContain('each card shows when its report was observed')
    expect(dashboardSource).not.toContain('Updated ${formatAge(newest)}')
  })

  it('shows the observation time and the age on the card', () => {
    expect(dashboardSource).toContain('{observed} · {age}')
    expect(dashboardSource).toContain('formatObservationTime')
  })

  it('labels every card with one of the three freshness states', () => {
    expect(dashboardSource).toContain('<FreshnessBadge state={freshness}')
    expect(freshnessBadgeSource).toContain('FRESHNESS_LABELS[state]')
    expect(dashboardLibSource).toContain("live: 'Live now'")
    expect(dashboardLibSource).toContain("historical: 'Historical'")
    expect(dashboardLibSource).toContain("'awaiting-first-report': 'Waiting for first report'")
  })

  it('no longer ships the old "Stale" badge', () => {
    expect(dashboardSource).not.toContain('>Stale<')
    expect(airportDetailSource).not.toContain('>Stale<')
  })

  it('the airport page states the observation time and the freshness state', () => {
    expect(airportDetailSource).toContain('formatObservationTime')
    expect(airportDetailSource).toContain('<FreshnessBadge')
  })
})

// TIR-2029: the dashboard rendered every tracked airport as one flat card
// list, so an airport with no report at all looked exactly like an airport
// with a fresh reading, and the wall of cards said nothing about which
// airports actually needed a report. The dashboard now groups the airports
// into Live now / Historical / Waiting for first report.
//
// The deploy tree has no component-test harness, so this guards the shipped
// source the same way the other deploy-tree guards do.
describe('dashboard freshness sections (TIR-2029, deploy tree)', () => {
  it('buckets the airports by freshness instead of rendering one flat list', () => {
    expect(dashboardSource).toContain('groupByFreshness(visible')
    expect(dashboardSource).not.toContain('visible.map((a)')
  })

  it('renders the three freshness sections, each collapsible', () => {
    expect(dashboardSource).toContain('FRESHNESS_SECTIONS.map((freshness)')
    expect(dashboardSource).toContain('<details key={freshness}')
    expect(dashboardSource).toContain('{FRESHNESS_LABELS[freshness]} ({groups[freshness].length})')
  })

  it('says outright when there is no live wait report', () => {
    expect(dashboardSource).toContain('No live wait reports')
    expect(dashboardSource).toContain('Live waits need a traveler report from the last 30 minutes')
  })

  it('keeps the report CTA and the search box on the dashboard', () => {
    expect(dashboardSource).toContain('data-testid="dashboard-report-button"')
    expect(dashboardSource).toContain('id="dashboard-filter"')
  })

  it('the shared lib owns the bucketing, so both trees behave the same', () => {
    expect(dashboardLibSource).toContain('export function groupByFreshness(')
    expect(dashboardLibSource).toContain("'awaiting-first-report': 'Waiting for first report'")
  })
})
