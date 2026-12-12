import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChartEmptyState } from './ChartEmptyState'
import airportDetailSource from './AirportDetail.tsx?raw'
import checkpointHistorySource from './CheckpointHistory.tsx?raw'
import waitHistoryChartSource from './WaitHistoryChart.tsx?raw'

// TIR-2150: an empty chart used to be a blank box (or a skeleton that
// pulsed forever), so a traveler could not tell "no reports yet" from "the
// app is broken". Every empty chart now says why it is empty, what the
// traveler can do, and offers the report action that fills it.
//
// This package renders with react-dom/server (no DOM in the test env), so
// the component is asserted through its markup and the call sites through
// their source - the same style the other deploy-tree tripwires use.

describe('ChartEmptyState', () => {
  it('says why the chart is empty and what the traveler can do', () => {
    const html = renderToStaticMarkup(
      createElement(ChartEmptyState, {
        headline: 'Need 5+ reports to show busiest hour pattern',
        description: 'This chart compares average waits by hour of the day.',
      }),
    )

    expect(html).toContain('Need 5+ reports to show busiest hour pattern')
    expect(html).toContain('This chart compares average waits by hour of the day.')
    // No action was offered, so no button is rendered.
    expect(html).not.toContain('<button')
  })

  it('offers the report action that fills the chart', () => {
    const html = renderToStaticMarkup(
      createElement(ChartEmptyState, {
        headline: 'No chart data yet',
        description: 'Reports fill this chart.',
        action: { label: 'Report a wait time', onClick: () => {} },
      }),
    )

    expect(html).toContain('Report a wait time')
    expect(html).toContain('<button')
    // 44px tall, with a visible focus ring (TIR-1672 G5).
    expect(html).toContain('min-h-11')
    expect(html).toContain('focus:ring-2')
    expect(html).toContain('focus:ring-brand-500')
    // The ring colour must never equal the control's own fill.
    expect(html).not.toMatch(/bg-brand-500[^"]{0,110}focus:ring-brand-500/)
    // No opacity fade on a control (TIR-1957).
    expect(html).not.toMatch(/(?:hover|disabled):opacity-\d/)
  })
})

describe('empty chart surfaces (TIR-2150)', () => {
  it('the airport drill explains both charts instead of leaving them blank', () => {
    expect(airportDetailSource).toContain('ChartEmptyState')
    expect(airportDetailSource).toContain('Need 5+ reports to show busiest hour pattern')
    expect(airportDetailSource).toContain('Need 5+ reports to show day-of-week trends')
    // Both charts are always rendered - the figure titles are the contract
    // the browser smoke checks.
    expect(airportDetailSource).toContain('title="Busiest hours"')
    expect(airportDetailSource).toContain('title="By day of week"')
    // A chart with no plottable bucket falls back to the empty state.
    expect(airportDetailSource).toContain('hasData')
  })

  it('the 4-hour history keeps its test id and copy and gains the report CTA', () => {
    expect(waitHistoryChartSource).toContain('data-testid="wait-history-empty"')
    expect(waitHistoryChartSource).toContain('No observations in the last 4 hours yet')
    expect(waitHistoryChartSource).toContain('Report a wait time')
  })

  it('an empty history has exactly one report CTA', () => {
    // The CTA moved into the chart's empty state; the duplicate button that
    // used to sit next to the chart is gone.
    expect(checkpointHistorySource).not.toContain('Report a wait time')
    expect(checkpointHistorySource).toContain('onReport={onReport}')
  })
})
