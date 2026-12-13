# Flyby Launch Checklist

**Status:** AWAITING BOARD GATE (staging Blueprint import - TIR-29). Prod API restored and verified; M3 byte-compare green (2026-11-07).
**Last reconciled:** 2026-11-08 (prod-restore state refresh - supersedes the 2026-10-21 version)
**Authoritative operational docs:** `docs/M2-POSTGRES-RUNBOOK.md` (deploy + data migration), `docs/STAGING-VERIFY.md` (staging checklist), `render.yaml` (service definitions)

This checklist is the high-level launch sequence. Where a step needs detail,
the linked doc is the source of truth - do not improvise commands here.

## Pre-Launch (board/DevOps)

### Infrastructure
- [x] **Prod `flyby-api` restored** (2026-11-07: `GET /api/health` -> 200
      `{"status":"ok",...}`; TIR-365 live regression battery done). Historical:
      dark Sep 26 - Nov 7 (free-tier suspension, TIR-345/346 triage).
- [ ] **Import the Render Blueprint** from this repo (staging pair:
      `flyby-api-staging` + `flyby-web-staging` per `render.yaml`). Track: TIR-29.
      Re-probed 2026-11-08: both staging URLs still 404 - not yet imported.
- [ ] Fill `sync: false` env vars on both staging services (staging PG URL,
      staging Redis URL, web -> staging API base). `ADMIN_API_KEY` auto-generates.
- [ ] Prod PG + Redis stay as-is until the cutover decision (M4).

### Database (staging first)
- [ ] First staging deploy auto-runs `prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma` + seed (preDeployCommand)
- [ ] Verify the automated checks pass (next section) - the seed gate query is in the runbook
- [ ] **Data migration** (CEO condition 5 - no prod data loss): `node scripts/migrate-deploy-data.mjs` with `DEPLOY_DATABASE_URL` (prod, read-only usage) + `DATABASE_URL` (staging PG); review the JSON report + per-airport count parity. Dry-run first: `--dry-run` (no target connection, writes nothing). Parity gate afterwards: `node scripts/parity-check.mjs --prod <prod url> --candidate <staging url>`. Full sequence: `docs/M2-POSTGRES-RUNBOOK.md`

## Launch Day

### Staging Verification (one command)
```bash
npm run verify:staging -- \
  --api https://flyby-api-staging.onrender.com \
  --web https://flyby-web-staging.onrender.com \
  --report tmp/staging-verify-staging.json
```
Covers: `/api/health` + services ok, `NODE_ENV=production`, 51-airport seed,
`apt-` id shapes, checkpoint detail, `ck-`-slug resolution, vapid key,
SSE connect frame, web index/PWA/`sw.js`. Exit 0 = contract-alive.
Full checklist (automated + manual halves): `docs/STAGING-VERIFY.md`.
Then the 32-probe corpus: `node scripts/contract-compare.mjs --candidate <staging-api> --no-prod`.

### Manual staging spot-checks
- [ ] Live Redis pub/sub: open `/api/events` in a browser tab, POST a report, watch the `wait-time-update` frame arrive within seconds
- [ ] PWA installs ("Add to Home Screen") against the staging origin
- [ ] Offline mode: disconnect and submit a report -> the submission fails with an honest offline error; nothing is queued
- [ ] **Rollback rehearsal x2** (M4 precondition): roll the staging API back one deploy in the dashboard, re-run staging-verify, roll forward

### QA gate
- [ ] Confirm the `App accessibility sweep (TIR-1974)` CI job is green on the release commit. It builds the production web bundle, serves it, and measures every public surface in a browser (touch targets, contrast, focus, nested controls, mojibake, label-in-name), so an accessibility regression fails the PR instead of reaching production.
- [ ] Run the app-wide browser accessibility sweep against the deployed staging release. From the monorepo root, with dependencies and Playwright Chromium installed:
      ```bash
      node scripts/app-a11y-sweep.mjs --base https://flyby-web-staging.onrender.com --out tmp/app-a11y-sweep-staging.json
      ```
      Confirm all eight surfaces rendered in the report and there are zero failing states. Keep the JSON with the release evidence. Re-run against the production URL after the converged web cutover.
- [ ] QA runs the retargeted probe set (retarget table on TIR-339)
- [ ] QA sign-off recorded on TIR-339 - entry gate for M4

### Production cutover (M4 - CEO go/no-go required)
- [x] M3 byte-compare vs prod green (2026-11-07): `.\scripts\run-compare.ps1 -Full`
      -> pass=14, known=18, fail=0, byte-identical to the 11-06 closeout.
      Evidence: `test-output/contract-compare-full-2026-11-07.json` (prod was the
      live baseline - prod restore happened before this run).
- [ ] CEO go/no-go recorded on TIR-339
- [ ] **CI contract / branch-protection reconciliation (TIR-1893)** — REQUIRED before
      repointing `main` at the converged tree. `main` is protected with 7 required
      status-check contexts: `API smoke test`, `Moderation end-to-end (TIR-325)`,
      `Docker build validation`, `Web unit tests and production build`,
      `Web typecheck & build`, `Live smoke`, `Live web smoke` (strict + enforce_admins).
      The converged tree (`monorepo-candidate`) emits exactly these names:
      the first five from `.github/workflows/ci.yml`, `Live smoke` / `Live web smoke`
      from `.github/workflows/live-smoke.yml` (which has push + pull_request
      triggers and static job names). Verify on cutover day:
      ```bash
      gh api repos/samuel2064/Flyby/branches/main/protection \
        --jq '.required_status_checks.contexts'
      # every context must appear as a check-run name on the converged tree's
      # latest main-branch workflow runs (gh run list --branch main)
      ```
      If any required context is NOT produced by a converged workflow, either
      rename the job to the required context or re-point protection to the
      converged names IN THE SAME cutover window - never leave `main` requiring
      contexts no workflow reports (every PR would block forever). Record the
      verification output on TIR-339.
- [ ] Flip: web `VITE_API_BASE_URL` -> monorepo API URL (blueprint env or dashboard)
- [ ] Old flyby-api service stays warm through the window (rollback = flip the env var back)
- [ ] Live smoke + 30-min watch window:
      ```bash
      # one-shot against the new production API (write path: submit -> see it -> clean up)
      FLYBY_ADMIN_KEY=<key> npm run smoke:live -- \
        --api https://flyby-api.onrender.com \
        --report tmp/live-smoke-prod.json
      # or from the Actions tab: "Live Smoke" workflow (workflow_dispatch, api_url input)
      ```
      Covers: health, airports, `POST /api/wait-times` (201 + body shape),
      read-after-write visibility, submission-latency budget, SSE connect
      frame, admin-key cleanup of the smoke row. Exit 0 = write path alive.
      Watch window: set repo variables `ENABLE_LIVE_SMOKE=true` and
      `LIVE_SMOKE_API_URL=https://flyby-api.onrender.com` (plus secret
      `ADMIN_API_KEY`) — the `live-smoke.yml` workflow then runs every 15 min;
      clear `ENABLE_LIVE_SMOKE` when the window closes.

### Production Verification
- [ ] `https://flyby-api.onrender.com/api/health` -> `{"status":"ok","services":{"database":"ok","redis":"ok"}}`
- [ ] The 32-probe corpus against the NEW prod: `node scripts/contract-compare.mjs --candidate https://flyby-api.onrender.com --no-prod`
- [ ] SSE updates work; push notifications are not advertised as delivered in this release
- [ ] Data parity: per-airport counts match the pre-cutover migration report

## Post-Launch
- [ ] Day 1: error logs, API p95 latency, SSE connection success rate, DB performance
- [ ] Week 1: DAU, feature usage, bug triage, iteration priorities
- [ ] Ongoing: dependency updates, security audits, infra scaling
- [ ] Decommission the old deploy repo's services once stable (final step of Option A)

## Success Metrics (first month)
- Availability >99.9% uptime (Starter plan on the API - free tier spins down and kills SSE)
- API p95 < 200ms
- Wait-time accuracy: within 5 min on 80% of reports
- Adoption: 100+ DAU

## Rollback Plan (convergence era)

1. **Public surface**: revert the web's `VITE_API_BASE_URL` to the old API URL -
   the old service stays warm through the cutover window, so this is a config
   flip, not a deploy.
2. **Staging**: Render deploy history -> roll back one deploy (rehearsed twice pre-cutover).
3. **Database**: the migration is additive into staging PG; prod PG is never
   mutated before the flip. A post-flip data issue means flipping back, not
   rolling back migrations.
4. Escalation: post on TIR-339; CEO go/no-go governs retries.

## Support Contacts
- **Engineering:** Founding Engineer (TIR-339 owner)
- **Infrastructure:** DevOps lane / board (Render dashboard access - TIR-29)
- **Status Page:** to be configured
