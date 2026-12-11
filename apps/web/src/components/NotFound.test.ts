import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NotFound } from './NotFound'

describe('NotFound', () => {
  it('explains an unknown airport code and offers a return to search', () => {
    const html = renderToStaticMarkup(
      createElement(NotFound, {
        onViewDashboard: () => {},
        onViewSearch: () => {},
        pathname: '/airports/ZZZ',
        airportCode: 'ZZZ',
      }),
    )

    expect(html).toContain('Airport ZZZ not found')
    expect(html).toContain('Search airports')
    expect(html).toContain('Go to dashboard')
    expect(html).toContain('data-testid="airport-not-found"')
    expect(html).toContain('/airports/ZZZ')
  })

  it('keeps the generic copy for unrelated dead links', () => {
    const html = renderToStaticMarkup(
      createElement(NotFound, {
        onViewDashboard: () => {},
        pathname: '/nope',
      }),
    )

    expect(html).toContain('This page does not exist')
    expect(html).toContain('Go to dashboard')
    expect(html).not.toContain('Search airports')
    expect(html).toContain('data-testid="not-found"')
  })
})
