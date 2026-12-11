import { describe, expect, it } from 'vitest'
import { buildAirportCheckpointEntries, countReported } from './airportCheckpoints'
import type { WaitTime } from '../api/types'
import airportDetailSource from '../components/AirportDetail.tsx?raw'
import airportCheckpointsSource from '../components/AirportCheckpoints.tsx?raw'

// TIR-2041: the per-checkpoint cards (and the 4-hour history behind them)
// were only rendered by the search view, which unmounts as soon as a traveler
// picks an airport - so from the canonical /airport/:code drill view the
// cards were unreachable. The drill view now renders them, and this logic
// decides what each card shows.
//
// The rules that matter:
//  - every checkpoint the airport has gets an entry (shared reference data),
//    so a traveler can report a checkpoint nobody has reported yet;
//  - a checkpoint with reports shows its FRESHEST report;
//  - a checkpoint without a report shows no wait at all - never a fabricated
//    zero;
//  - a reported checkpoint the reference file does not know is still shown.

const row = (checkpoint: string, waitMinutes: number, updatedAt: string): WaitTime => ({
  airport: 'SEA',
  checkpoint,
  waitMinutes,
  updatedAt,
})

describe('TIR-2041: airport checkpoint list', () => {
  it('lists every known checkpoint, with no wait before anything is reported', () => {
    const entries = buildAirportCheckpointEntries(['Main', 'D Checkpoint'], [])

    expect(entries.map((e) => e.name)).toEqual(['Main', 'D Checkpoint'])
    expect(entries.every((e) => e.waitTime === null)).toBe(true)
    expect(countReported(entries)).toBe(0)
  })

  it('attaches the report to the matching known checkpoint', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main', 'D Checkpoint'],
      [row('Main', 12, '2026-12-10T10:00:00.000Z')],
    )

    expect(entries[0].name).toBe('Main')
    expect(entries[0].waitTime?.waitMinutes).toBe(12)
    expect(entries[1].waitTime).toBeNull()
    expect(countReported(entries)).toBe(1)
  })

  it('matches a reported checkpoint to the known name case-insensitively', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main'],
      [row('main', 7, '2026-12-10T10:00:00.000Z')],
    )

    expect(entries).toHaveLength(1)
    expect(entries[0].waitTime?.waitMinutes).toBe(7)
  })

  it('keeps the freshest report when a checkpoint has several', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main'],
      [
        row('Main', 30, '2026-12-10T09:00:00.000Z'),
        row('Main', 8, '2026-12-10T11:00:00.000Z'),
        row('Main', 20, '2026-12-10T10:00:00.000Z'),
      ],
    )

    expect(entries).toHaveLength(1)
    expect(entries[0].waitTime?.waitMinutes).toBe(8)
  })

  it('shows a reported checkpoint the reference file does not know', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main'],
      [row('Overflow Queue', 15, '2026-12-10T11:00:00.000Z')],
    )

    expect(entries.map((e) => e.name)).toEqual(['Main', 'Overflow Queue'])
    expect(entries[1].waitTime?.waitMinutes).toBe(15)
  })

  it('never lists the same checkpoint twice', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main', 'main', ' Main '],
      [row('Main', 5, '2026-12-10T11:00:00.000Z')],
    )

    expect(entries.map((e) => e.name)).toEqual(['Main'])
    expect(countReported(entries)).toBe(1)
  })

  it('ignores rows without a usable checkpoint name', () => {
    const entries = buildAirportCheckpointEntries(
      ['Main'],
      [row('', 5, '2026-12-10T11:00:00.000Z'), row('   ', 6, '2026-12-10T11:00:00.000Z')],
    )

    expect(entries.map((e) => e.name)).toEqual(['Main'])
    expect(entries[0].waitTime).toBeNull()
  })

  it('is empty for an airport with neither known checkpoints nor reports', () => {
    expect(buildAirportCheckpointEntries([], [])).toEqual([])
  })
})

// Source guards: the defect was a component that was never mounted on the
// route the traveler lands on. These assertions fail if the drill view stops
// rendering the checkpoint list again.
describe('TIR-2041: the drill view renders the checkpoint cards', () => {
  it('mounts the checkpoint list on the airport detail route', () => {
    expect(airportDetailSource).toContain('AirportCheckpoints')
    expect(airportDetailSource).toContain('getWaitTimes')
    expect(airportDetailSource).toContain('useForecasts')
    expect(airportCheckpointsSource).toContain('bestByCheckpoint')
    expect(airportCheckpointsSource).toContain('consensusByCheckpoint')
  })

  it('renders a reported checkpoint with the card that carries the 4-hour history', () => {
    expect(airportCheckpointsSource).toContain('CheckpointCard')
  })

  it('renders a checkpoint without reports as an explicit no-reports card', () => {
    expect(airportCheckpointsSource).toContain('checkpoint-empty-card')
    expect(airportCheckpointsSource).toContain('No reports yet')
  })
})
