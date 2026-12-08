// Airport reference data. Single source of truth: the co-located
// src/data/airports.json (the same shape the API serves), so the web app and
// the API can never describe different airports.
import sharedData from './airports.json'

export interface Airport {
  id: string
  code: string
  name: string
  city: string
  timezone: string
}

export const AIRPORTS: Airport[] = sharedData.airports

// The mission launch set: the 10 airports the reporter campaign targets
// (TIR-1779). It lives here, next to the shared data, so the recruitment
// page and the onboarding picker cannot drift apart - and so every airport a
// traveler can be asked to pick is one the product actually tracks.
export const MISSION_AIRPORT_CODES = [
  'ATL',
  'LAX',
  'JFK',
  'ORD',
  'SFO',
  'DEN',
  'SEA',
  'MIA',
  'IAH',
  'BOS',
] as const

/** The mission airports the shared data knows, in launch-set order. */
export function missionAirports(): Airport[] {
  return MISSION_AIRPORT_CODES.flatMap((code) => {
    const airport = AIRPORTS.find((a) => a.code === code)
    return airport ? [airport] : []
  })
}

// The quick-pick chips in the first-run picker: the busiest airports, listed
// first so a traveler can tap one instead of typing.
export const POPULAR_AIRPORT_CODES = [
  'JFK',
  'LAX',
  'ORD',
  'ATL',
  'DFW',
  'DEN',
] as const

export function popularAirports(): Airport[] {
  return POPULAR_AIRPORT_CODES.flatMap((code) => {
    const airport = AIRPORTS.find((a) => a.code === code)
    return airport ? [airport] : []
  })
}

/**
 * Every airport the app actually tracks - it has at least one checkpoint, so
 * the airport page and the wait-time report sheet can serve it. An airport
 * without a checkpoint would be a dead end for the traveler.
 */
export function trackedAirports(): Airport[] {
  return AIRPORTS.filter(
    (airport) => (CHECKPOINTS_BY_AIRPORT[airport.code]?.length ?? 0) > 0,
  )
}

// Explicit code lookup - never a positional index, which broke silently the
// moment the list grew beyond the launch set.
export const DEFAULT_AIRPORT: Airport =
  AIRPORTS.find((a) => a.code === 'SEA') ?? AIRPORTS[0]

export function searchAirports(query: string): Airport[] {
  const q = query.trim().toLowerCase()
  if (!q) return AIRPORTS
  return AIRPORTS.filter(
    (a) =>
      a.code.toLowerCase().includes(q) ||
      a.city.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q),
  )
}

export function airportById(id: string): Airport | undefined {
  return AIRPORTS.find((a) => a.id === id || a.code === id.toUpperCase())
}

// Checkpoint names per airport, from the same shared file - lets travelers
// report even when no card exists yet for a checkpoint.
export const CHECKPOINTS_BY_AIRPORT: Record<string, string[]> = sharedData.checkpointsByAirport

export function checkpointOptions(airportCode: string): string[] {
  return CHECKPOINTS_BY_AIRPORT[(airportCode || '').trim().toUpperCase()] ?? []
}
