# Flyby — Quick Start for DevOps

**Status:** READY — the board's single open action is the v2 staging Blueprint import (TIR-339 M2)
**Last Updated:** 2026-12-14
**Import source:** branch `release/monorepo-cutover-v2` (frozen at the approved release SHA) on `samuel2064/Flyby`

> `monorepo-candidate` is the moving development branch. A Render Blueprint import deploys the branch head **at import time**, so importing the moving branch can deploy a tree nobody gated. Always import the frozen release branch and verify the deployed commit against the SHA recorded in the plan document on [TIR-339](/TIR/issues/TIR-339).

## Current state (verified 2026-12-14 at the release SHA)

- Web suite **851/851** (98 files), e2e **88 unit + 40 browser**, release gate **14/14**, P0 browser verification **23/23**
- Production (`flyby-api.onrender.com`) is the M3 baseline and stays untouched until the M4 go/no-go
- The legacy staging pair (`flyby-api-staging`, `flyby-web-staging`) still serves the **2026-12-10** bundle and its API answers `{"data":[]}` for `/api/airports/search?q=ATL` (pre-PR-174 case-sensitive build) — treat it as a negative control, not the candidate
- The v2 pair (`flyby-api-staging-v2`, `flyby-web-staging-v2`) does **not** exist yet — both hostnames answer 404

## Lane A — create the v2 staging pair (M2, the board's action)

`render.staging-v2.yaml` at the repo root defines the new pair. Import it from the frozen branch:

1. Render Dashboard → New → Blueprint → repo `samuel2064/Flyby`, branch `release/monorepo-cutover-v2`, file `render.staging-v2.yaml`
2. Render creates `flyby-api-staging-v2` and `flyby-web-staging-v2`. Fill the `sync: false` env vars in the dashboard:
   - `flyby-api-staging-v2`: `DATABASE_URL` and `REDIS_URL` copied from the live `flyby-api-staging` service (**not** `MOCK_REDIS`, which must stay unset), `ADMIN_API_KEY` (auto-generates), `NODE_ENV=production`
   - `flyby-web-staging-v2`: `VITE_API_BASE_URL` is written literally to the v2 API URL — nothing to paste
   - Copy prod's **VAPID keys** into the v2 API env (`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`) — push subscriptions break at cutover otherwise
3. **Do not** add a `databases:` block and **do not** import `render.yaml` (it declares the existing legacy service names and fails on duplicates). One free Postgres, one Redis, no spend.
4. Deploy the API first, then the web service. The first API deploy runs `prisma migrate deploy` + `seed.ts --catalog-only` (upserts the 51-airport / 208-checkpoint catalog, never wipes rows, never writes synthetic wait times).

Exit evidence for the import (all four must pass before QA is pointed at the pair):

1. `GET https://flyby-api-staging-v2.onrender.com/api/health` → 200, `database: ok`, `redis: ok`
2. `GET https://flyby-api-staging-v2.onrender.com/api/airports/search?q=ATL` → the ATL row (this is the fingerprint that proves the new build is live — the legacy build answers `{"data":[]}`)
3. `GET https://flyby-web-staging-v2.onrender.com/manifest.webmanifest` → the four-icon `#0f3a66` contract, not the old two-SVG `#0ea5e9` one
4. The deployed commit is the SHA recorded in the plan document on [TIR-339](/TIR/issues/TIR-339)

Then run the staging pre-flight and the contract gate:

```bash
node scripts/staging-verify.mjs \
  --api https://flyby-api-staging-v2.onrender.com \
  --web https://flyby-web-staging-v2.onrender.com \
  --report tmp/staging-verify-staging-v2.json

node scripts/contract-compare.mjs --full \
  --prod https://flyby-api.onrender.com \
  --candidate https://flyby-api-staging-v2.onrender.com \
  --report tmp/contract-compare-v2.json
```

## Lane B — refresh the legacy staging pair in place ([TIR-2143](/TIR/issues/TIR-2143))

The two legacy services already exist, so a Blueprint import fails on duplicate names: update them in place (Settings → Environment, Build & Deploy) from the release SHA. Keep their existing `DATABASE_URL`/`REDIS_URL`. This lane is what turns the candidate CI's `Live web smoke` check green and is the fast path for the P0 verification loop — it is **not** a substitute for Lane A: M2/M3/M4 run against the v2 pair.

## Deeper docs (in order of use)

| Doc | What it covers |
|---|---|
| `docs/M4-CUTOVER-ROLLBACK.md` | Operator runbook: the pinned branch, the timed rollback, the watch window |
| `docs/M2-POSTGRES-RUNBOOK.md` | PG schema layout, migration + seed commands, service build/start |
| `docs/STAGING-VERIFY.md` | Authoritative staging pre-flight checklist |
| `docs/LAUNCH-CHECKLIST.md` | Full launch sequence + rollback plan |
| `docs/CONVERGENCE-DECISION.md` | Why the monorepo is the deploy target (Option A) |
| `render.staging-v2.yaml` | The v2 staging pair (import this) |
| `render.yaml` | The legacy pair (update in place — do not import) |

## Local dev sanity (optional)

```bash
npm ci && npm run test
npm run dev              # API :3001, web :5173
```

Health probe shape: `GET /api/health` → `{ "status": "ok", "environment": ..., "services": { "database": "ok", "redis": "ok" }, ... }` (NOT the old `{"ok":true}`).
