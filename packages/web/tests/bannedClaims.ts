// Claim strings the QA gates treat as unsupported promises. Kept in one
// place so every copy test (info pages, metadata) checks the same list.

export const BANNED_CLAIM_STRINGS: readonly string[] = [
  "live map",
  "live wait times",
  "live now",
  "live security",
  "real-time",
  "real time",
  "in real time",
  "map of every",
  "ad-free",
  "ad free",
  "spike alert",
  "offline",
  "premium",
  "$4.99",
  "pick your lane",
  "leave now",
  "updated every few minutes",
  "10 seconds",
  "latest crowdsourced",
  "no sign-up",
];

export function findBannedClaims(text: string): string[] {
  const haystack = text.toLowerCase();
  return BANNED_CLAIM_STRINGS.filter((claim) => haystack.includes(claim.toLowerCase()));
}
