// TIR-2145 (P0 Finding 5): the marketing claims the product cannot deliver.
//
// The prod tree promised a Premium tier with a price and a trial, spike
// alerts, an ad-free live map, journey planning, lane picking and an offline
// report queue - none of which exist in the shipped app. A promise the app
// cannot keep is a false promise on a live page, so this list is the CI
// guard: any of these strings in user-facing copy fails the build.
//
// The copy is scanned out of the source, not out of a render, so a claim
// cannot hide in a component nobody renders in a unit test.

export const BANNED_MARKETING_CLAIMS: readonly string[] = [
  // Premium / paid tier
  "premium",
  "$4.99",
  "30-day trial",
  "free for active reporters",
  "subscription checkout",
  "securely processed by stripe",
  "stripe",

  // Alerts the app cannot deliver
  "spike alert",
  "get alerted when waits spike",
  "allow alerts",
  "notify me when the wait exceeds",
  "you won't get spike alerts",

  // Product surfaces that do not exist
  "live map",
  "map of every",
  "journey planning",
  "pick your lane",
  "ad-free",
  "ad free",

  // Offline queue the app does not have
  "works offline",
  "queues offline",
  "sends when you reconnect",
  "queues on your device",
  "offline report queue",

  // Freshness promises the app does not make
  "real-time wait times",
  "live wait times",
  "updated every few minutes",
  "latest crowdsourced",

  // Capabilities the current build does not provide
  "find your nearest airport",
  "uses your location to find nearby airports",
  "suggest your nearest airport",
  "in 10 seconds",
  "auto-sync",
  "queued report syncs",
  "reports are queued offline",
  "pending report count",
  "push notification support",
];

export const BANNED_DOCUMENTATION_CLAIMS: readonly string[] = [
  ...BANNED_MARKETING_CLAIMS,
  "push notifications functional",
  "all features are implemented",
  "all features are built and working",
  "100% complete",
  "53/53",
  "production-ready",
  "release readiness: ready",
];

export function findBannedMarketingClaims(text: string): string[] {
  const haystack = text.toLowerCase();
  return BANNED_MARKETING_CLAIMS.filter((claim) => haystack.includes(claim.toLowerCase()));
}

export function findBannedDocumentationClaims(text: string): string[] {
  const haystack = text.toLowerCase();
  return BANNED_DOCUMENTATION_CLAIMS.filter((claim) => haystack.includes(claim.toLowerCase()));
}
