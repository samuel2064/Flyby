# Flyby Release Candidate — Deployment Plan

## Release Candidate: fix/tir-1974-a11y-release-gate

**Latest commit:** `4201edf` (pushed to origin)
**Previous commit:** `5d1695b` (pushed to origin)
**Base:** `247d31b` (merge PR #140)

## Changes in This Release

### P0 Findings (commit `5d1695b`)

| Finding | Issue | Change | Verified on Production |
|---------|-------|--------|----------------------|
| 1: Empty airport cards | TIR-1983 | PublicDashboard groups by freshness state (Live now / Historical / Waiting for first report), awaiting section collapsed by default, single Report CTA | ✅ Yes — homepage shows grouping |
| 3: Misleading statistics | TIR-1984 | AirportDetail suppresses percentile charts when sample < 5, shows insufficient-data message | ✅ Partially — code deployed, stats page not directly testable without data |
| 5: Seattle default | TIR-1985 | Removed hardcoded DEFAULT_AIRPORT (SEA), travelers select explicitly | ✅ Yes — SEA listed as regular airport, no default |

### P2 Finding 21 (commit `4201edf`)

| Item | Status | Location |
|------|--------|----------|
| Meta description | Done | `packages/web/index.html` |
| Open Graph tags | Done | `packages/web/index.html` |
| Privacy page | Done | `packages/web/src/pages/Privacy.tsx` |
| Terms page | Done | `packages/web/src/pages/Terms.tsx` |
| Contact page | Done | `packages/web/src/pages/Contact.tsx` |
| About page | Done | `packages/web/src/pages/About.tsx` |
| Routes for all pages | Done | `packages/web/src/App.tsx` |
| Footer navigation links | Done | `packages/web/src/App.tsx` |

**Tests:** 741/741 passing (85 test files)

## Production Bug: /dashboard Returns 404

**URL:** `https://flyby-web.onrender.com/dashboard`
**Error:** "This page does not exist"

**Root cause:** Production is running a stale build. The deployed JS bundle (`index-C_0xAtVG.js`) does NOT contain:
- `/dashboard` route definition
- `ProtectedRoute` component
- Any React Router `path` definitions

The local code correctly wraps `/dashboard` in `ProtectedRoute` (redirects unauthenticated users to `/login`). The deployed build predates this routing setup.

**Fix:** Deploy commit `4201edf` to production. Requires owner approval.

## Production Deployment Requirements

### Render Services (from render.yaml)

The `render.yaml` defines staging services:
- `flyby-api-staging` (Node web service, Render PostgreSQL `flyby-db-staging`)
- `flyby-web-staging` (Static site, SPA fallback `/*` → `/index.html`)

Production services (`flyby-api`, `flyby-web`) may be deployed separately. The production dashboard 404 indicates production is not using the current `render.yaml` or is running an older build.

### Deployment Steps (owner approval required)

1. **Verify production services** — Check Render dashboard for `flyby-api` and `flyby-web` service configurations
2. **Trigger redeploy** — Redeploy `flyby-web` from the latest commit on `fix/tir-1974-a11y-release-gate` (or merge to default branch)
3. **Verify** — Confirm `https://flyby-web.onrender.com/dashboard` returns 200 (or redirects to `/login` when unauthenticated)
4. **Rollback** — If issues, revert to previous deployment

### Cost

$0/month — Render free tier. No new paid services.

## Remaining P1 Work

| Issue | Title | Status | Assignee |
|-------|-------|--------|----------|
| TIR-1966 | P1 Finding 6: Duplicate polling | in_progress | Backend Engineer (bac72aab) |
| TIR-1999 | P1 Finding 7: Cold-start experience | done | 50d35b5d |
| TIR-2000 | P1 Finding 8: Install button dead-end | done | 50d35b5d |
| TIR-2001 | P1 Finding 9: Empty charts | done | af9d90e5 |
| TIR-2002 | P1 Finding 10: Invalid airport URLs | done | af9d90e5 |
| TIR-2003 | P1 Finding 11: Four-hour history | done | bac72aab |

## Remaining P2 Work

| Issue | Title | Status | Assignee |
|-------|-------|--------|----------|
| TIR-2004 | P2 Finding 21: Essential website information | done (commit `4201edf`) | af9d90e5 |
| (additional P2 items) | | todo | unassigned |

## Neon Database Verification (TIR-803)

**Status:** TCP + TLS confirmed on both Neon endpoints, but database authentication verification blocked.

**Endpoints:**
- `ep-cool-123.us-east-2.aws.neon.tech:5432` — TCP connected, TLS 1.3 AES-256-GCM
- `ep-blue-pond-bdakjczz.c-8.us-east-2.aws.neon.tech:5432` — TCP connected, TLS 1.3 AES-256-GCM

**Blocked:** Cannot verify database authentication, `SELECT 1`, Prisma connectivity, or application queries without `DATABASE_URL` credentials.

**Credential location:** Real `.env` files exist but are gitignored and protected from reading (defense-in-depth against credential leakage).

**Human-required action:** CTO or owner to:
1. Provide `DATABASE_URL` to the engineer, OR
2. Run `SELECT 1` / Prisma connectivity test against Neon instance directly, OR
3. Confirm the production Flyby API is using Render PostgreSQL (not Neon) and close TIR-803

## Uncommitted Work (Preserved)

The following files have uncommitted changes in the working tree (NOT part of this release candidate):

| File | Status |
|------|--------|
| `docs/LAUNCH-CHECKLIST.md` | Modified |
| `packages/web/src/components/NotifyToggle.tsx` | Modified |
| `packages/web/tests/NotifyToggle.test.tsx` | Modified |
| `packages/web/tests/appA11y.test.tsx` | Modified |
| `scripts/app-a11y-sweep.mjs` | Modified |
| `scripts/probe-card-names.mjs` | Modified |

These are preserved and NOT included in commits `5d1695b` or `4201edf`.
