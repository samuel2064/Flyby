import type { WaitTime } from '../api/types'
import { latestPerCheckpoint } from './latestPerCheckpoint'

export interface AirportCheckpointEntry {
  // Canonical checkpoint name: the shared reference name when the airport has
  // one, otherwise the name exactly as it was reported.
  name: string
  // Freshest report for this checkpoint, or null when nothing has been
  // reported for it yet. Never a fabricated wait.
  waitTime: WaitTime | null
  // How many reports back this checkpoint (P0 Finding 3: no displayed wait
  // without its sample size). 0 when waitTime is null.
  reportCount: number
}

// Builds the checkpoint list for the airport drill view (TIR-2041).
//
// Two sources, merged:
//  - the shared reference list (data/airports.json): the checkpoints that
//    exist at the airport, so a traveler sees what to report even before
//    anyone has reported it;
//  - the raw report rows: the checkpoints people actually reported, including
//    any name the reference file does not carry.
//
// One entry per checkpoint, case-insensitively: the freshest report wins, so
// a checkpoint with N reports shows its latest wait.
export function buildAirportCheckpointEntries(
  knownNames: readonly string[],
  rows: readonly WaitTime[],
): AirportCheckpointEntry[] {
  const latest = new Map<string, WaitTime>()
  const counts = new Map<string, number>()
  for (const row of latestPerCheckpoint([...rows])) {
    const name = row.checkpoint.trim()
    if (name === '') continue
    latest.set(name.toLowerCase(), row)
  }
  for (const row of rows) {
    const key = row.checkpoint.trim().toLowerCase()
    if (key === '') continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const entries: AirportCheckpointEntry[] = []
  const seen = new Set<string>()

  for (const raw of knownNames) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (name === '') continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({ name, waitTime: latest.get(key) ?? null, reportCount: counts.get(key) ?? 0 })
  }

  // Reported checkpoints the reference file does not know: appended, freshest
  // first, so a report is never dropped just because the list is stale.
  const extras = [...latest.values()]
    .filter((row) => !seen.has(row.checkpoint.trim().toLowerCase()))
    .sort((a, b) => timeOf(b) - timeOf(a))

  for (const row of extras) {
    const name = row.checkpoint.trim()
    const key = name.toLowerCase()
    if (name === '' || seen.has(key)) continue
    seen.add(key)
    entries.push({ name, waitTime: row, reportCount: counts.get(key) ?? 0 })
  }

  return entries
}

// How many entries carry an actual reported wait (the rest are known
// checkpoints nobody has reported yet).
export function countReported(entries: readonly AirportCheckpointEntry[]): number {
  return entries.reduce((total, entry) => (entry.waitTime ? total + 1 : total), 0)
}

function timeOf(row: WaitTime): number {
  const parsed = Date.parse(row.updatedAt)
  return Number.isNaN(parsed) ? 0 : parsed
}
