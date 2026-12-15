import crypto from "crypto";
import { Request } from "express";
import { prisma } from "./prisma";

// Shared subscription-deletion capability helpers (deploy-tree TIR-391).
//
// The registering browser is the only holder of the push `auth` secret, and
// that secret doubles as the deletion capability. Subscription ids are
// publicly listable (GET /api/subscriptions is a redacted but public list that
// still carries the id), so an id is never a secret: every delete path must
// verify the capability before it touches a row.

// Constant-time compare over sha256 digests so the compared lengths cannot
// leak through timingSafeEqual's throw-on-length-mismatch behavior (shared
// with the admin-key check in the native routes).
export function sha256Matches(provided: string, expected: string): boolean {
  const providedHash = crypto.createHash("sha256").update(provided).digest();
  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

// The deletion capability is the push auth secret the registering browser
// supplied at subscribe time (deploy-tree TIR-391). The header is the deploy
// contract; a JSON body `auth` field is accepted for callers that cannot set
// headers.
export function extractSubscriptionCapability(req: Request): string | null {
  const header = req.get("X-Subscription-Auth");
  if (typeof header === "string" && header.length > 0) return header;
  const body = req.body as { auth?: unknown } | undefined;
  if (body && typeof body.auth === "string" && body.auth.length > 0) return body.auth;
  return null;
}

export function storedSubscriptionCapability(keys: string): string | null {
  try {
    const parsed = JSON.parse(keys) as { auth?: unknown };
    return typeof parsed.auth === "string" && parsed.auth.length > 0 ? parsed.auth : null;
  } catch {
    return null;
  }
}

// Reverse: compat listings/GETs accept the freeform label again.
export async function compatUserLabelToIds(label: string): Promise<string[]> {
  const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(label);
  if (uuidLike) return [label];
  const markerEmail = `compat-${label}@flyby.local`;
  const byEmail = await prisma.user.findUnique({ where: { email: markerEmail } });
  return byEmail ? [byEmail.id] : [];
}
