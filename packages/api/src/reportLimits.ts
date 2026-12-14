import type { Request } from "express";

/**
 * Abuse ceilings for the public report write path (TIR-339, TIR-391 parity).
 *
 * The deployed tree bounds writes with two independent windows:
 *
 *   1. a traveler window - one accepted report per identity per 30s, and
 *   2. a per-IP ceiling - REPORT_IP_RATE_LIMIT reports per IP per 30s.
 *
 * The second window is what makes the first one enforceable: the identity is
 * client-asserted (X-User-Id / X-Session-Id / a body field), so without the
 * per-IP ceiling an abuser only has to rotate the identity to get a fresh
 * traveler window on every request. The deployed tree added the per-IP
 * ceiling for exactly that reason (TIR-391).
 *
 * The identity key is the deployed tree's composite key - the IP prefix keeps
 * every identity rotation from one address accountable to the same per-IP
 * ceiling, while the identity sub-bucket preserves the per-traveler window.
 */

// The traveler window. Mirrors the deployed tree's REPORT_RATE_LIMIT_MS.
export const REPORT_RATE_LIMIT_MS = 30_000;

// The map is bounded so a spray of unique identities cannot grow it forever.
// Mirrors the deployed tree's REPORT_RATE_LIMIT_MAX_ENTRIES.
export const REPORT_RATE_LIMIT_MAX_ENTRIES = 1000;

/**
 * Per-IP ceiling. The deployed tree reads REPORT_IP_RATE_LIMIT from the
 * environment and falls back to 100 reports per 30s per IP. The value is read
 * per request so an operator can tighten it without a redeploy.
 */
export function reportIpRateLimit(): number {
  const configured = Number(process.env.REPORT_IP_RATE_LIMIT);
  return Number.isFinite(configured) && configured > 0 ? configured : 100;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * The identity used for the traveler window. Client-asserted values only -
 * there is no authenticated traveler on the report path.
 */
export function reportIdentity(req: Request, body: Record<string, unknown>): string | null {
  const header = req.get("X-User-Id") ?? req.get("X-Session-Id");
  if (typeof header === "string" && header.length > 0) return header;
  const fromBody = body.userId ?? body.reporter;
  if (typeof fromBody === "string" && fromBody.length > 0) return fromBody;
  return null;
}

/**
 * The address the request came from, in one canonical form.
 *
 * Node reports an IPv4 client on a dual-stack socket as "::ffff:1.2.3.4".
 * Left as-is, the same client would occupy two windows depending on which
 * socket family the connection picked, so the mapped form is folded back to
 * the IPv4 address.
 */
export function reportClientIp(req: Request): string {
  const raw = req.ip || "unknown";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

/** The deployed tree's composite rate-limit key. */
export function reportLimitKey(req: Request, body: Record<string, unknown>): string {
  const identity = reportIdentity(req, body);
  const ip = reportClientIp(req);
  if (identity) return `ip:${ip}|user:${String(identity)}`;
  return `ip:${ip}`;
}

// --- Traveler window (one accepted report per identity per 30s) -------------

const identityWindows = new Map<string, number>();

export function reportIdentityWindowOk(key: string, now = Date.now()): RateLimitDecision {
  if (identityWindows.size > REPORT_RATE_LIMIT_MAX_ENTRIES) {
    for (const [k, ts] of identityWindows) {
      if (now - ts >= REPORT_RATE_LIMIT_MS) identityWindows.delete(k);
    }
  }
  const last = identityWindows.get(key) ?? 0;
  if (now - last < REPORT_RATE_LIMIT_MS) {
    return { allowed: false, retryAfterSeconds: retryAfterSeconds(last, now) };
  }
  identityWindows.set(key, now);
  return { allowed: true, retryAfterSeconds: 0 };
}

function retryAfterSeconds(lastAcceptedAt: number, now: number): number {
  return Math.max(1, Math.ceil((lastAcceptedAt + REPORT_RATE_LIMIT_MS - now) / 1000));
}

// --- Per-IP ceiling (REPORT_IP_RATE_LIMIT reports per IP per 30s) -----------

interface IpWindow {
  count: number;
  windowStart: number;
}

const ipWindows = new Map<string, IpWindow>();

export function reportIpWindowOk(ip: string, now = Date.now()): RateLimitDecision {
  if (ipWindows.size > REPORT_RATE_LIMIT_MAX_ENTRIES) {
    for (const [k, entry] of ipWindows) {
      if (now - entry.windowStart >= REPORT_RATE_LIMIT_MS) ipWindows.delete(k);
    }
  }
  let entry = ipWindows.get(ip);
  if (!entry || now - entry.windowStart >= REPORT_RATE_LIMIT_MS) {
    entry = { count: 0, windowStart: now };
    ipWindows.set(ip, entry);
  }
  entry.count += 1;
  const limit = reportIpRateLimit();
  if (entry.count > limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.windowStart + REPORT_RATE_LIMIT_MS - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Test-only: the two window maps, so suites can start from a clean slate. */
export function resetReportLimitState(): void {
  identityWindows.clear();
  ipWindows.clear();
}

/** Test-only: the state behind both windows, cleared by the compat suites. */
export const _reportLimitStateForTests = {
  identityWindows,
  ipWindows,
  clear(): void {
    identityWindows.clear();
    ipWindows.clear();
  },
};
