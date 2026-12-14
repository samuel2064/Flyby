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
  // white card (TIR-1660 G2). Staleness is de-emphasized by the "Stale"
  // badge, never by low-contrast numbers.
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

// TIR-2123 (prod twin of the candidate fix, PR #167): the airport badge must
// agree with the data the page renders. The summary row is a snapshot taken
// when the app mounted, so a report from another traveler leaves it stale -
// the badge would claim "waiting for first report" next to the statistics the
// page just fetched. The wait-stats payload is authoritative once it has
// loaded: it carries the sample size the page prints, and (from the candidate
// fix e527c8b) its own latestReportedAt. The summary row is only used until
// then.
//
// The payload is detected by its sample size, not by the timestamp: an API
// that predates e527c8b omits latestReportedAt entirely, and during a deploy
// the web bundle and the API can be one release apart. Falling back to the
// stale summary in that window would reintroduce the contradiction, so a
// payload without a timestamp still counts as "the page knows how many
// reports it has" - the badge must not deny them.
export interface AirportFreshnessInput {
  summaryReportedAt: string | null
  // undefined = the wait-stats payload has not loaded yet.
  statsReportedAt?: string | null
  sampleSize?: number
}

export interface AirportFreshness {
  latestReportedAt: string | null
  hasReports: boolean
  state: FreshnessState
}

export function airportFreshness(input: AirportFreshnessInput): AirportFreshness {
  if (input.sampleSize !== undefined) {
    const latestReportedAt = input.statsReportedAt ?? null
    const hasReports = latestReportedAt !== null || input.sampleSize > 0
    return {
      latestReportedAt,
      hasReports,
      state: freshnessState(latestReportedAt, hasReports),
    }
  }
  const latestReportedAt = input.summaryReportedAt
  const hasReports = latestReportedAt !== null
  return {
    latestReportedAt,
    hasReports,
    state: freshnessState(latestReportedAt, hasReports),
  }
}

// TIR-2029: the dashboard used to render every tracked airport as one flat
// card list, so an airport with no report at all looked exactly like an
// airport with a fresh reading. The airport is now bucketed by freshness, and
// this pure function is where the bucketing happens - the component only
// renders the buckets.
export type FreshnessGroups = Record<FreshnessState, AirportSummary[]>

export const FRESHNESS_SECTIONS: FreshnessState[] = [
  'live',
  'historical',
  'awaiting-first-report',
]

export function groupByFreshness(
  list: AirportSummary[],
  now: number = Date.now(),
): FreshnessGroups {
  const groups: FreshnessGroups = {
    live: [],
    historical: [],
    'awaiting-first-report': [],
  }
  for (const airport of list) {
    const state = freshnessState(
      airport.latestReportedAt,
      airport.latestWaitMinutes != null,
      now,
    )
    groups[state].push(airport)
  }
  return groups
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

// TIR-390: the dashboard header must describe DATA age, not the page-fetch
// time. The honest "as of" value is the newest report across all rows.
export function newestReportedAt(
  list: Pick<AirportSummary, 'latestReportedAt'>[],
): string | null {
  let newest = -Infinity
  for (const a of list) {
    if (!a.latestReportedAt) continue
    const t = Date.parse(a.latestReportedAt)
    if (Number.isFinite(t) && t > newest) newest = t
  }
  return newest === -Infinity ? null : new Date(newest).toISOString()
}
