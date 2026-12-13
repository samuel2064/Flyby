import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import sharedData from '../src/data/airports.json'

// The report sheet reads the web's copy of the airport catalog, and it is the
// only submission path in the app. If that copy drifts from the catalog the
// API seeds, the traveler cannot report: the sheet offers airports the server
// does not know, and hides checkpoints the server does accept.
//
// The drift was real: 36 catalog airports (including IAH, a mission airport)
// were missing from the web's copy, and 10 of the 15 airports it did list were
// missing their "Main" checkpoint. IAH was completely un-reportable - the
// checkpoint picker came up empty and the submit button stayed disabled.
//
// The seed catalog is the source of truth because it is what
// `prisma/seed.ts --catalog-only` puts into the deployed database.

const here = dirname(fileURLToPath(import.meta.url))
const seedDir = join(here, '..', '..', 'api', 'prisma', 'seed')

const catalog = JSON.parse(readFileSync(join(seedDir, 'airports.json'), 'utf8')) as Array<{
  code: string
  name: string
  city: string
  timezone: string
}>
const seedCheckpoints = JSON.parse(
  readFileSync(join(seedDir, 'checkpoints.json'), 'utf8'),
) as Record<string, Array<{ name: string }>>

const webAirports = sharedData.airports as Array<{
  id: string
  code: string
  name: string
  city: string
  timezone: string
}>
const webCheckpoints = sharedData.checkpointsByAirport as Record<string, string[]>

describe('the web airport catalog matches the seed catalog', () => {
  it('covers every airport the API seeds', () => {
    const webCodes = new Set(webAirports.map((a) => a.code))
    const missing = catalog.filter((a) => !webCodes.has(a.code)).map((a) => a.code)
    expect(missing).toEqual([])
  })

  it('has no airport the API does not seed', () => {
    const catalogCodes = new Set(catalog.map((a) => a.code))
    const extra = webAirports.map((a) => a.code).filter((code) => !catalogCodes.has(code))
    expect(extra).toEqual([])
  })

  it('carries the same airport names, cities and timezones as the catalog', () => {
    for (const airport of catalog) {
      const web = webAirports.find((a) => a.code === airport.code)
      expect(web, `missing ${airport.code}`).toBeDefined()
      expect(web?.name).toBe(airport.name)
      expect(web?.city).toBe(airport.city)
      expect(web?.timezone).toBe(airport.timezone)
    }
  })

  it('offers exactly the checkpoints the API accepts, in the same order', () => {
    for (const airport of catalog) {
      const expected = (seedCheckpoints[airport.code] ?? []).map((c) => c.name)
      expect(expected.length, `${airport.code} has no seeded checkpoints`).toBeGreaterThan(0)
      expect(webCheckpoints[airport.code], `missing checkpoints for ${airport.code}`).toEqual(
        expected,
      )
    }
  })

  it('keeps "Main" as the first checkpoint everywhere the catalog has it', () => {
    for (const airport of catalog) {
      const names = webCheckpoints[airport.code] ?? []
      if (names.includes('Main')) {
        expect(names[0], `${airport.code} does not offer Main first`).toBe('Main')
      }
    }
  })

  it('keeps the mission airports reportable', () => {
    const mission = ['ATL', 'LAX', 'JFK', 'ORD', 'SFO', 'DEN', 'SEA', 'MIA', 'IAH', 'BOS']
    for (const code of mission) {
      expect(webAirports.some((a) => a.code === code), `${code} is missing`).toBe(true)
      expect((webCheckpoints[code] ?? []).length, `${code} has no checkpoints`).toBeGreaterThan(0)
    }
  })
})
