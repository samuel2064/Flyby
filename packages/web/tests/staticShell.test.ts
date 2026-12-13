import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const indexHtml = readFileSync(join(__dirname, '..', 'index.html'), 'utf8')

describe('cold-start static shell', () => {
  it('paints content before the application bundle loads', () => {
    expect(indexHtml).toMatch(/<div id="root">\s*<div/)
    expect(indexHtml).toContain('Airport checkpoint wait times')
    expect(indexHtml).toContain('role="status"')
    expect(indexHtml).toContain('Loading Flyby')
  })

  it('includes useful airport links in the static shell', () => {
    for (const code of ['JFK', 'SEA', 'LAX', 'ORD', 'SFO', 'ATL', 'DEN', 'MIA', 'BOS']) {
      expect(indexHtml).toContain(`href="/airports/${code}"`)
    }
  })

  it('respects reduced-motion preferences', () => {
    expect(indexHtml).toContain('prefers-reduced-motion: reduce')
  })

  it('does not add an artificial keep-alive request', () => {
    expect(indexHtml).not.toContain('/api/health')
    expect(indexHtml).not.toContain('keepalive')
  })
})
