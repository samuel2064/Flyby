// Launch set for the reporter campaign (TIR-1779): the 10 high-traffic
// airports recruitment targets. Resolved against the shared airport data so a
// card only ever renders for an airport the product actually tracks — a code
// that is not tracked yet is skipped instead of linking to a dead route.
import { AIRPORTS, checkpointOptions } from '../data/airports'

export const LAUNCH_AIRPORT_CODES = [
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

export interface LaunchAirport {
  code: string
  name: string
  city: string
  checkpointCount: number
}

export function launchAirports(): LaunchAirport[] {
  return LAUNCH_AIRPORT_CODES.flatMap((code) => {
    const airport = AIRPORTS.find((a) => a.code === code)
    if (!airport) return []
    return [
      {
        code: airport.code,
        name: airport.name,
        city: airport.city,
        checkpointCount: checkpointOptions(airport.code).length,
      },
    ]
  })
}