// TIR-2123: the airport drill renders the freshness badge next to the report
// count it prints. QA found the detail page claiming "Waiting for first
// report" next to live stats, so the badge must never deny reports while the
// page shows them.
//
// The classifier is pure and lives in its own module so the live smoke script
// and its unit test share exactly one implementation of the rule.
export function classifyAirportFreshnessBadge({ badgeText = '', reportCount = null } = {}) {
  if (!badgeText) {
    return { state: 'unknown', resolved: true, detail: 'no airport freshness badge rendered' }
  }
  if (reportCount === null) {
    return { state: 'unknown', resolved: true, detail: 'no report count on the page' }
  }
  const waiting = /waiting for first report/i.test(badgeText)
  if (waiting && reportCount > 0) {
    return {
      state: 'contradiction',
      resolved: false,
      detail: `badge says "Waiting for first report" while the page shows ${reportCount} crowd report(s)`,
    }
  }
  return {
    state: waiting ? 'no-reports' : 'data',
    resolved: true,
    detail: `badge "${badgeText}" agrees with ${reportCount} crowd report(s)`,
  }
}
