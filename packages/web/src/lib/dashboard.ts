import type { AirportSummary } from '../api/summary'

// Dashboard presentation logic (TIR-317). Kept pure + unit-tested, mirroring
// the lib/ convention used by chartPoints / crowdConsensus / forecastChip.

export type Severity = 'short' | 'moderate' | 'long' | 'very-long' | 'no-data'

export interface SeveritySpec {
  label: string
  // Tailwind classes: color is never the sole indicator - the label text is
  // always rendered next to the chip (a11y requirement from the design brief).
  chipClass: string
  badgeClass: string
  // Wait-value text color: the severity band shade, every one >= 4.5:1 on the
  // white card (TIR-1660 G2, matches the live deploy tree). Staleness is
  // de-emphasized by the "Stale" badge, never by low-contrast numbers.
  valueClass: string
}

export const SEVERITY_SPECS: Record<Severity, SeveritySpec> = {
  short: {
    label: 'Short',
    chipClass: 'bg-emerald-100 text-emerald-800',
    badgeClass: 'bg-emerald-500',
    valueClass: 'text-emerald-800',
  },
  moderate: {
    label: 'Moderate',
    chipClass: 'bg-amber-100 text-amber-800',
    badgeClass: 'bg-amber-500',
    valueClass: 'text-amber-800',
  },
  long: {
    label: 'Long',
    chipClass: 'bg-orange-100 text-orange-800',
    badgeClass: 'bg-orange-500',
    valueClass: 'text-orange-800',
  },
  'very-long': {
    label: 'Very long',
    chipClass: 'bg-red-100 text-red-800',
    badgeClass: 'bg-red-500',
    valueClass: 'text-red-800',
  },
  'no-data': {
    label: 'No data',
    chipClass: 'bg-slate-100 text-slate-600',
    badgeClass: 'bg-slate-300',
    valueClass: 'text-slate-600',
  },
}

export function severityFor(minutes: number | null): Severity {
  if (minutes === null || !Number.isFinite(minutes)) return 'no-data'
  if (minutes < 15) return 'short'
  if (minutes < 30) return 'moderate'
  if (minutes < 45) return 'long'
  return 'very-long'
}

const SEVERITY_RANK: Record<Severity, number> = {
  'very-long': 0,
  long: 1,
  moderate: 2,
  short: 3,
  'no-data': 4,
}

// Longest waits first; within a bucket, larger samples first; airports with
// no data sink to the bottom alphabetically.
export function sortBySeverity(list: AirportSummary[]): AirportSummary[] {
  return [...list].sort((a, b) => {
    const ra = SEVERITY_RANK[severityFor(a.latestWaitMinutes)]
    const rb = SEVERITY_RANK[severityFor(b.latestWaitMinutes)]
    if (ra !== rb) return ra - rb
    if (ra === 4) return a.airport.localeCompare(b.airport)
    if (b.latestWaitMinutes !== a.latestWaitMinutes) {
      return (b.latestWaitMinutes ?? 0) - (a.latestWaitMinutes ?? 0)
    }
    return b.sampleSize - a.sampleSize
  })
}

// Newest report first; an airport with no usable timestamp is never treated
// as fresh and sinks to the bottom alphabetically (TIR-2296 sort by freshness).
export function sortByFreshness(list: AirportSummary[]): AirportSummary[] {
  return [...list].sort((a, b) => {
    const aParsed = a.latestReportedAt ? Date.parse(a.latestReportedAt) : Number.NaN
    const bParsed = b.latestReportedAt ? Date.parse(b.latestReportedAt) : Number.NaN
    const aMs = Number.isFinite(aParsed) ? aParsed : Number.NEGATIVE_INFINITY
    const bMs = Number.isFinite(bParsed) ? bParsed : Number.NEGATIVE_INFINITY
    if (bMs !== aMs) return bMs - aMs
    return a.airport.localeCompare(b.airport)
  })
}

export function filterAirports(list: AirportSummary[], query: string): AirportSummary[] {
  const q = query.trim().toLowerCase()
  if (q === '') return list
  return list.filter(
    (a) =>
      a.airport.toLowerCase().includes(q) ||
      a.airportName.toLowerCase().includes(q),
  )
}

export function formatMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—'
  return `${Math.round(minutes)} min`
}

export interface CheckpointBarSource {
  airportCode: string
  code: string
  accuracy: number
  estimatedWaitTimeMinutes: number | null
}

export interface CheckpointBarDatum {
  name: string
  accuracy: number
  waitTime: number
}

export function buildCheckpointBars(checkpoints: CheckpointBarSource[]): CheckpointBarDatum[] {
  return checkpoints
    .flatMap((cp) =>
      cp.estimatedWaitTimeMinutes === null || !Number.isFinite(cp.estimatedWaitTimeMinutes)
        ? []
        : [
            {
              name: `${cp.airportCode} ${cp.code}`,
              accuracy: cp.accuracy,
              waitTime: cp.estimatedWaitTimeMinutes,
            },
          ],
    )
    .sort((a, b) => b.accuracy - a.accuracy)
}

export function formatAverage(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—'
  return `${Number(minutes.toFixed(1))} min`
}

// Freshness (TIR-1962): the API answering in 200ms says nothing about the age
// of the data behind it. A dashboard can be "updated just now" and still be
// showing a three-day-old reading, and calling that live is a lie. A reading
// is live only while it is younger than FRESHNESS_THRESHOLD_MS; anything
// older is historical, and an airport with no reading at all is waiting for
// its first report.
export const FRESHNESS_THRESHOLD_MS = 30 * 60 * 1000

// Minimum reports required before displaying percentile statistics.
// Below this threshold, only the observed wait time and sample size are shown.
// (P0 Finding 3: misleading statistics from insufficient observations.)
export const MIN_REPORTS_FOR_STATS = 5

export type FreshnessState = 'live' | 'historical' | 'awaiting-first-report'

export const FRESHNESS_LABELS: Record<FreshnessState, string> = {
  live: 'Live now',
  historical: 'Historical',
  'awaiting-first-report': 'Waiting for first report',
}

export const FRESHNESS_SECTION_TITLES: Record<FreshnessState, string> = {
  live: 'Live now',
  historical: 'Historical reports',
  'awaiting-first-report': 'Waiting for first report',
}

// A saved copy is a copy of an earlier response, not a live reading. While the
// dashboard shows one - offline, cold start, or a refresh that failed - the
// readings in it must not claim to be live: nobody has confirmed them since
// the copy was taken. The copy keeps its own age in the status line, so the
// badge only has to stop making a claim about the present.
export const SAVED_COPY_LABEL = 'Last known'

export function freshnessLabel(state: FreshnessState, savedCopy = false): string {
  if (savedCopy && state === 'live') return SAVED_COPY_LABEL
  return FRESHNESS_LABELS[state]
}

export function freshnessSectionTitle(state: FreshnessState, savedCopy = false): string {
  if (savedCopy && state === 'live') return 'Last known reports'
  return FRESHNESS_SECTION_TITLES[state]
}

export function ageMs(reportedAt: string | null, now: number = Date.now()): number | null {
  if (!reportedAt) return null
  const t = Date.parse(reportedAt)
  if (!Number.isFinite(t)) return null
  return Math.max(0, now - t)
}

// A reading with no usable timestamp cannot be called live - the absence of
// evidence is not evidence of freshness.
export function isHistorical(reportedAt: string | null, now: number = Date.now()): boolean {
  const age = ageMs(reportedAt, now)
  return age === null || age > FRESHNESS_THRESHOLD_MS
}

export function freshnessState(
  reportedAt: string | null,
  hasReading: boolean,
  now: number = Date.now(),
): FreshnessState {
  if (!hasReading) return 'awaiting-first-report'
  return isHistorical(reportedAt, now) ? 'historical' : 'live'
}

export function freshnessStateFor({
  reportedAt,
  reportCount = 0,
  hasReading,
  now = Date.now(),
}: {
  reportedAt: string | null
  reportCount?: number
  hasReading: boolean
  now?: number
}): FreshnessState {
  const hasReports = reportCount > 0 || reportedAt !== null
  if (!hasReports) return 'awaiting-first-report'
  if (!hasReading) return 'historical'
  return isHistorical(reportedAt, now) ? 'historical' : 'live'
}

// Newest usable timestamp in a set of readings. The airport-level badge needs
// one timestamp for the whole airport, and the per-checkpoint readings are the
// timestamps the drill view actually loads on a direct visit. Unparseable or
// missing values are skipped, never guessed.
export function latestTimestamp(values: Array<string | null | undefined>): string | null {
  let latest: string | null = null
  let latestMs = Number.NEGATIVE_INFINITY
  for (const value of values) {
    if (!value) continue
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) continue
    if (ms > latestMs) {
      latestMs = ms
      latest = value
    }
  }
  return latest
}

export function formatAge(reportedAt: string | null, now: number = Date.now()): string {
  const age = ageMs(reportedAt, now)
  if (age === null) return 'no recent report'
  const minutes = Math.floor(age / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

// When the report was actually taken, next to the relative age. "reported 4m
// ago" alone is ambiguous once the day rolls over, so the observation clock
// time is shown too (with the date once it is not today).
export function formatObservationTime(
  reportedAt: string | null,
  now: number = Date.now(),
): string {
  if (!reportedAt) return 'no observation'
  const t = Date.parse(reportedAt)
  if (!Number.isFinite(t)) return 'no observation'
  const observed = new Date(t)
  const clock = observed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (observed.toDateString() === new Date(now).toDateString()) {
    return `observed ${clock}`
  }
  const day = observed.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return `observed ${day}, ${clock}`
}
