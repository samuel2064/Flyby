# Flyby Frontend-Only Release Candidate

## Release: fix/tir-1974-a11y-release-gate

**Latest commit:** `4201edf` (pushed to origin)
**Includes:** `5d1695b` (P0 fixes) + `4201edf` (P2 Finding 21)
**API compatibility:** Frontend-only changes — verified compatible with existing production API at `https://flyby-api.onrender.com` (health endpoint returns OK)

## Changes in This Release

### P0 Findings (commit `5d1695b`)

| Finding | Issue | Change |
|---------|-------|--------|
| 1: Empty airport cards | TIR-1983 | PublicDashboard groups by freshness state (Live now / Historical / Waiting for first report) |
| 3: Misleading statistics | TIR-1984 | AirportDetail suppresses percentile charts when sample < 5 |
| 5: Seattle default | TIR-1985 | Removed hardcoded DEFAULT_AIRPORT (SEA), travelers select explicitly |

### P2 Finding 21 (commit `4201edf`)

| Item | Location |
|------|----------|
| Meta description + Open Graph tags | `packages/web/index.html` |
| Privacy page | `packages/web/src/pages/Privacy.tsx` |
| Terms page | `packages/web/src/pages/Terms.tsx` |
| Contact page | `packages/web/src/pages/Contact.tsx` |
| About page | `packages/web/src/pages/About.tsx` |
| Routes for all pages | `packages/web/src/App.tsx` |
| Footer navigation links | `packages/web/src/App.tsx` |

**Tests:** 741/741 passing (85 test files)

## Production Bug: /dashboard Returns 404

**URL:** `https://flyby-web.onrender.com/dashboard`
**Error:** "This page does not exist"

**Root cause confirmed:** Deployed JS bundle (`index-C_0xAtVG.js`) does NOT contain `/dashboard` route or `ProtectedRoute` component — production is running stale code.

**Fix verification (local code):**
- `App.tsx` line 152: `<Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />`
- `ProtectedRoute.tsx`: When unauthenticated, redirects to `/login`; when authenticated, renders Dashboard
- Navigation link (line 125): Only shown when `user` is authenticated

**Expected fix behavior after deploy:**
- Unauthenticated user visits `/dashboard` → redirects to `/login` (200, not 404)
- Authenticated user visits `/dashboard` → renders Dashboard component (200)

## Frontend-Only Release Compatibility

**Production API:** `https://flyby-api.onrender.com` — health endpoint returns `{"status":"ok","service":"flyby-api"}`
**API endpoints verified:** `/api/health`, `/api/airports` (40 airports), `/api/wait-times` (returns data)
**Frontend changes:** Purely client-side — new pages, routes, metadata, dashboard grouping
**No API contract changes:** Frontend consumes existing endpoints unchanged

## Deployment Plan

**Service:** `flyby-web` (Render static site)
**Build command:** `npm install --include=dev && npm run build`
**Publish path:** `dist`
**Routes:** SPA fallback `/*` → `/index.html` (already configured in render.yaml)

**Steps (owner approval required):**
1. Trigger redeploy of `flyby-web` from commit `4201edf` on Render
2. Verify `https://flyby-web.onrender.com/dashboard` returns 200 (redirects to `/login` when unauthenticated)
3. Verify homepage freshness grouping still works
4. Verify `/privacy`, `/terms`, `/contact`, `/about` pages load

**Rollback:** Revert to previous deployment on Render

**Cost:** $0/month — Render free tier. No new paid services.

## Remaining P1/P2 Work

**P1 — All complete:**
| Issue | Title | Status |
|-------|-------|--------|
| TIR-1966 | P1 Finding 6: Duplicate polling | done |
| TIR-1999 | P1 Finding 7: Cold-start experience | done |
| TIR-2000 | P1 Finding 8: Install button dead-end | done |
| TIR-2001 | P1 Finding 9: Empty charts | done |
| TIR-2002 | P1 Finding 10: Invalid airport URLs | done |
| TIR-2003 | P1 Finding 11: Four-hour history | done |

**P2 — In progress / backlog:**
| Issue | Title | Status | Assignee |
|-------|-------|--------|----------|
| TIR-2004 | P2 Finding 21: Essential website information | in_progress (commit `4201edf`) | af9d90e5 |
| TIR-2010 | Test | backlog | unassigned |

## Worktrees for Concurrent Development

| Worktree | Branch | Purpose |
|----------|--------|---------|
| `flyby-p1-duplicate-polling` | fix/tir-1974-a11y-release-gate | P1 work (complete) |
| `flyby-monorepo` (main) | fix/tir-1974-p2-remaining | P2 remaining items |

## Uncommitted Work (Preserved)

The following files have uncommitted changes in the working tree — NOT part of this release candidate:

| File | Status |
|------|--------|
| `docs/LAUNCH-CHECKLIST.md` | Modified |
| `packages/web/src/components/NotifyToggle.tsx` | Modified |
| `packages/web/tests/NotifyToggle.test.tsx` | Modified |
| `packages/web/tests/appA11y.test.tsx` | Modified |
| `scripts/app-a11y-sweep.mjs` | Modified |
| `scripts/probe-card-names.mjs` | Modified |

These are preserved and NOT included in commits `5d1695b` or `4201edf`.
