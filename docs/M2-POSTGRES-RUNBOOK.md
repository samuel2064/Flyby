# M2 Runbook — PostgreSQL deploy path for the monorepo (TIR-339)

Status: **ready for DevOps wiring**. Everything in this document has been
verified against the code in this repo; the only external inputs are the
Render dashboard (board access) and the deploy repo's prod schema dump
(CTO lane, see TIR-336).

## Why a second schema file

The monorepo developed on SQLite for local dev (no docker dependency in the
agent workspace). Prod — and therefore the Option-A deploy target — is
PostgreSQL. Prisma does not support env-switchable providers, so the repo
carries exactly two schemas:

| File | Provider | Used by |
|---|---|---|
| `packages/api/prisma/schema.prisma` | sqlite | local dev, test suite (721 tests) |
| `packages/api/prisma/deploy/schema.postgres.prisma` | postgresql | Render staging/prod, docker-compose PG |

The models are enforced identical by `tests/schema-parity.test.ts` (runs in
the normal suite — model drift fails CI before it can reach a deploy).

## Migration artifacts

- `packages/api/prisma/deploy/migrations/migration_lock.toml` — `postgresql`
- `packages/api/prisma/deploy/migrations/20261019000000_init/migration.sql` —
  full baseline DDL: 8 tables, all unique/composite indexes, FKs with the
  app's delete semantics (`CASCADE` for airport→checkpoint→wait_times and
  flags/subscriptions/logs, `SET NULL` for optional user refs).

The SQLite migrations under `packages/api/prisma/migrations/` are **never**
applied to Postgres. Do not mix them.

## Commands (run from `packages/api`)

```bash
# 1. Generate the Prisma Client for Postgres (REQUIRED before build/start)
prisma generate --schema prisma/deploy/schema.postgres.prisma

# 2. Apply the baseline (and any future PG migrations)
DATABASE_URL="<pg url>" prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma

# 3. Seed airports/checkpoints (same seed, PG client)
DATABASE_URL="<pg url>" npx tsx prisma/seed.ts
```

> **Footgun:** after step 1 the generated client targets Postgres. If you
> then run the local SQLite test suite, regenerate with the default schema
> first (`prisma generate` with no args). This bites exactly once and is
> loud (driver errors), but avoid the round trip.

### Suggested Render build/start (staging service `flyby-api-staging`)

- Build: `npm install --include=dev && npx prisma generate --schema prisma/deploy/schema.postgres.prisma && npm run build`
  (`npm run build` also writes `dist/package.json` with `"type": "commonjs"` -
  the package is ESM while `tsc` emits CommonJS, so `node dist/server.js`
  crashes on boot without it, TIR-2137.)
- Start: `node dist/server.js`
- Pre-deploy hook: `npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts --catalog-only`
  (`--catalog-only` = no synthetic wait times, no row wipes; see the seed gate
  table below.)

## Environment variables (staging service)

| Var | Value | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://...` staging PG | staging database, NOT prod (write-safety first); pasted in the dashboard - see "no new Postgres slot" below |
| `REDIS_URL` | staging Redis URL | SSE pub/sub (condition 2 of CEO approval) |
| `ADMIN_API_KEY` | random hex, `sync: false` | same pattern as c142ba7 on the deploy service |
| `NODE_ENV` | `production` | |
| `PORT` | Render default | server reads `process.env.PORT` |

## Git remote + Blueprint import (DONE 2026-10-20, DevOps next)

The monorepo push path is live: branch **`monorepo-candidate`** on
`github.com/samuel2064/Flyby` (commit `88d1a838`) carries the full convergence
candidate as a single clean snapshot commit - no `node_modules/`, `dist/`,
`*.db`, `.env*`, or agent working files; verified green on that exact tree
(API 767/767, web 377/377, e2e config 8/8).

DevOps steps from here:

1. Render -> New -> Blueprint -> repo `samuel2064/Flyby`, branch
   `monorepo-candidate`. `render.yaml` at the repo root defines
   `flyby-api-staging` + `flyby-web-staging` (no per-service `branch:` pin -
   services follow the import branch).
2. Fill the `sync: false` env vars from the table above (`DATABASE_URL` must be
   the staging database, never prod; `REDIS_URL` a real broker).
3. First deploy runs preDeployCommand: `migrate deploy` + seed against the
   staging database, then boots `dist/server.js` with `/api/health` as the
   health check.
4. Then the data-parity migration below, and the M3 corpus (32 probes) can
   run against the staging URL.

Branch-push safety (verified against the repo's workflows before pushing):
`ci.yml` (main/PRs only), `keep-alive.yml` (cron), `live-smoke.yml`
(main + cron) - nothing fires on `monorepo-candidate` pushes, and Render
auto-deploy tracks only `main`, so prod is untouched.

## Staging deploy without a new Postgres slot (TIR-803)

The workspace cannot host a second Postgres: the free tier allows one active
free database (Render answers `HTTP 400 cannot have more than one active free
tier database`) and the paid `0.1c-256mb` plan answers `HTTP 402 Payment
information is required` until a payment method exists. **That blocks the
*data-parity copy* into a fresh staging database, not the code deploy.**

The staging API that is live today already runs against a working staging
Postgres and a working Redis - `https://flyby-api-staging.onrender.com/api/health`
answers `{"status":"ok","services":{"database":"ok","redis":"ok"}}` - and that
database is not the prod database (prod returns 10 airports with `apt-<code>`
ids, staging returns the seeded catalog with uuid ids). So the code deploy can
reuse it:

1. In Render, open the **existing** `flyby-api-staging` service (do not import
   a second Blueprint - duplicate service names fail the import).
2. Keep `DATABASE_URL` and `REDIS_URL` exactly as they are (they already work).
3. Set Build Command `npm install --include=dev && npx prisma generate --schema prisma/deploy/schema.postgres.prisma && npm run build`,
   Start Command `node dist/server.js`, Health Check Path `/api/health`, and
   the pre-deploy command
   `npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts --catalog-only`.
4. For `flyby-web-staging`: Build Command `npm install --include=dev && npm run build`,
   Publish Path `dist`, and `VITE_API_BASE_URL=https://flyby-api-staging.onrender.com`.
5. Deploy both, then verify: `/api/health` reports `database: ok` and
   `redis: ok`, `/api/airports/search?q=ATL` returns the ATL row (case
   insensitive on Postgres, TIR-2135), and prod still returns its 10 airports.

`render.yaml` therefore takes `DATABASE_URL` as a `sync: false` value instead
of `fromDatabase: flyby-db-staging`: a by-name reference would make the
Blueprint fail while no database with that name exists. A fresh staging
database is **not** required for the M2 parity copy either - see the next
section.

## Parity copy into the existing staging database (no new Postgres slot)

The board action tracked in TIR-803 (payment method for the paid
`0.1c-256mb` plan, or a second Render workspace with a free slot) was needed
only because the parity copy was assumed to need an *empty* database. It does
not: the database the live staging service already uses can be emptied with
`prisma/seed.ts --reset --catalog-only` and then receive the copy. No payment
method, no second workspace, no new Render resource.

### What the reset has to clear

The migration writes every row with `INSERT ... ON CONFLICT DO NOTHING`
(`packages/api/src/migration/pgTargetSink.ts`). A leftover row therefore does
not raise an error - it silently swallows the prod row. The reset clears
**every** data table, so the target holds nothing but the airport/checkpoint
catalog:

| Table | Why it has to go |
|---|---|
| `wait_times` | the synthetic staging rows would survive next to the migrated prod rows |
| `report_flags` | FK to `wait_times`; the prod flags would be skipped |
| `notification_subscriptions` | unique `(endpoint, airportId)` - a stale subscription swallows the prod one |
| `notification_preferences` | unique `userId` - a stale preference swallows the prod one |
| `notification_logs` | FK to the subscriptions |
| `users` | the compat identities are created by the migration itself |

> **Found by this rehearsal:** before the fix the reset cleared only wait
> times, checkpoints, airports and users. A stale `notification_preferences`
> row survived it, and because the prod preference has the same `userId` the
> prod row was swallowed by `ON CONFLICT DO NOTHING` - the row *count* still
> matched, so a count-only parity gate passed while the values were wrong
> (`user-owner-001:true:22:6:30` instead of `user-owner-001:false:22:7:45`).
> The reset now clears every data table, and the rehearsal compares the
> rows, not only the counts.

### Evidence

`scripts/rehearsal-s2-existing-target.mjs` runs the real seed and the real
migration against a real Postgres:

```bash
# any Postgres server the script may create databases on
node scripts/rehearsal-s2-existing-target.mjs --pg-url postgresql://postgres:<pw>@127.0.0.1:5432/postgres
```

It builds three databases - the deploy schema with prod-shaped rows, a
**reused** target that starts like the live staging database (416 synthetic
wait rows, plus a stale subscription, preference and user that collide with
the prod rows) and a **fresh** target - then runs
`prisma/seed.ts --reset --catalog-only`, the migration into both targets and
a second (idempotent) run. All 20 checks pass, including the row-level
digests of `wait_times`, `report_flags`, `notification_subscriptions`,
`notification_preferences` and `users`: the reused target ends up **exactly**
like the fresh one, and the per-airport counts match prod.

- `docs/evidence/tir-339/s2-existing-target-rehearsal.json` - the passing run.
- `docs/evidence/tir-339/s2-existing-target-rehearsal-before-seed-fix.json` -
  the same rehearsal against the pre-fix seed: the stale preference survives
  the reset and the prod row is swallowed (counts still equal, values wrong).

### Operator steps (DevOps / board lane)

No Render resource is created; the staging database stays the one the service
already uses.

1. **Confirm the target is not prod.** `DATABASE_URL` must be the staging
   database (staging `/api/airports` answers with uuid ids, prod with
   `apt-<code>` ids). The copy writes to `DATABASE_URL` only; the prod
   database is read-only (`DEPLOY_DATABASE_URL`).
2. **Census first.** `SELECT count(*) FROM wait_times;` on the staging
   database - the reset is destructive and wipes the synthetic rows.
3. **Empty the target** (from `packages/api`, with `DATABASE_URL` set):

   ```bash
   npx tsx prisma/seed.ts --reset --catalog-only
   ```

   Result: 51 airports, 208 checkpoints, 0 rows in every other table.
4. **Copy prod rows** (prod is read-only here; the candidate is the write
   target):

   ```bash
   DEPLOY_DATABASE_URL="<deploy-prod-pg>" DATABASE_URL="<staging-pg>" node ../../scripts/migrate-deploy-data.mjs
   ```

   The JSON report shows the stage counts, the per-airport counts and the
   skip list. A second run must report `idempotentReRun: true` and write
   nothing.
5. **Verify**: `node scripts/parity-check.mjs --prod <prod url> --candidate
   <staging url> --report <path>` for the HTTP-visible parity, plus the
   per-airport `count(*)` on both databases. The HTTP parity check has no
   endpoint for notification preferences, so compare those rows directly on
   the staging database (the rehearsal's row digest is the reference).
6. **Verify the rows themselves** (the gate that counts cannot replace):

   ```bash
   DEPLOY_DATABASE_URL="<deploy-prod-pg>" DATABASE_URL="<staging-pg>" \
     node scripts/verify-deploy-parity.mjs --report <path>
   ```

   This command is read-only on both sides. It re-runs the real migration
   logic against the real target catalog and compares every row the copy
   would write with the row that is actually in staging: values, missing
   rows, leftover rows, per-airport counts and per-table row digests. It
   exits 0 on parity and 1 on any difference, and the report lists every
   difference with the expected and the actual value. Run it after the copy,
   again after the final delta replay, and keep the report as the M3 data
   evidence.

The copy never runs as part of a deploy: `render.yaml`'s `preDeployCommand`
uses `--catalog-only` only, so a deploy can neither wipe the copied rows nor
inject synthetic reports.

## Data parity (CEO condition 5 — non-negotiable)

Prod rows live on the deploy Postgres. The cutover must move them with zero
loss. The migration reads the deploy database and writes the monorepo's
Postgres schema; both sides are plain `pg` (no Prisma client involved, so the
PG client generation footgun cannot break the copy).

### The deploy database's real schema (verified 2026-12-11)

The deploy repo's migrations (`deploy-0001/0002/0003` of
`samuel2064/Flyby`) are authoritative. Prod has **no** `Airport`,
`Checkpoint` or `WaitReport` table — the airport/checkpoint catalog is static
JSON (`data/airports.json`) in the deploy repo:

| Deploy table | Columns |
|---|---|
| `WaitTimeReport` | `id, airport, checkpoint, "waitMinutes", reporter, "createdAt", "flaggedAt", "flagReason", "moderationStatus"` |
| `ReportFlag` | `id, "reportId", "sessionId", reason, "createdAt"` |
| `NotificationSubscription` | `id, endpoint, p256dh, auth, "airportId", "airportCode", "userId", "createdAt", "updatedAt"` |
| `UserPreference` | `"userId", enabled, "dndStart", "dndEnd", "thresholdMinutes", frequency, "updatedAt"` |
| `User` | `id, email, name, "createdAt", "updatedAt"` |

`tests/deploySourceSql.test.ts` pins those table/column names so the reader can
never drift back to the fictional schema.

### Modules

- **`packages/api/src/migration/deployMapping.ts`** — pure mapping core
  (flag-reason translation with the raw text kept in `note`, checkpoint-name
  resolution against the target catalog, prod moderation visibility to
  `flag_count`, compat-user mailboxes, preference mapping). Tests:
  `tests/deployMapping.test.ts` (27).
- **`packages/api/src/migration/migrateDeployData.ts`** — orchestration with
  injected reader/sink ports: catalog resolution, compat identities, per-report
  flag counts, batched writes, aggregated warnings, skip-and-count list,
  idempotency flag. Tests: `tests/migrateDeployData.test.ts` (8),
  `tests/migrationDryRun.test.ts` (4) locks the `DryRunSink` projection
  (real-run count parity, no writes).
- **`packages/api/src/migration/pgDeploySource.ts`** — the deploy-Postgres
  reader (read-only SELECTs, keyset pagination by report id, per-table census).
- **`packages/api/src/migration/pgTargetSink.ts`** — the monorepo-Postgres
  writer (`INSERT ... ON CONFLICT DO NOTHING` everywhere: preserved prod ids
  make re-runs converge).
- **`packages/api/src/migration/seedCatalog.ts`** — runtime reader for
  `packages/api/prisma/seed/checkpoints.json` (the catalog the target holds
  after seeding); used by the dry run and the tests.
- **`packages/api/src/migration/deployCatalogCheck.ts`** — compares the deploy
  repo's static catalog with the target's rows (`--deploy-catalog`).
- **Runner**: `node scripts/migrate-deploy-data.mjs` (the repo-root command
  the CTO directive names) or `npm run migrate:deploy-data` from
  `packages/api`. Both need `DEPLOY_DATABASE_URL` (deploy PG, read-only) and
  `DATABASE_URL` (target PG). Non-postgres URLs are refused; the command
  prints a JSON report (stage counts, warnings, per-airport counts, skip list,
  idempotency flag) and exits 0 on completed runs / 1 on config or IO errors.
- **Dry-run preview**: `node scripts/migrate-deploy-data.mjs --dry-run` with
  only `DEPLOY_DATABASE_URL` set. Reads the deploy PG (SELECTs only), connects
  to nothing else, writes nothing anywhere, and prints the report with
  `"dryRun": true` — the projection onto an EMPTY target (what a first real
  run would write), including per-airport wait-report counts. Run it before
  staging PG exists and again right before the real run; the counts must
  match.
- **Parity check (read-only, HTTP)**: `node scripts/parity-check.mjs --prod
  <prod url> --candidate <staging url> --report <path>` compares airports,
  checkpoint names per airport, wait-time rows per airport and subscriptions
  between the two deployments.
- **Row-level parity gate (read-only, database to database)**: `node
  scripts/verify-deploy-parity.mjs --report <path>` compares prod and staging
  row by row. It reuses the migration's own mapper, so the expected rows are
  exactly the rows the copy produces, and it reports changed values, missing
  prod rows, leftover rows, per-airport count drift and per-table row
  digests. Counts are not a parity proof: a leftover row that swallows a prod
  row (every write is `ON CONFLICT DO NOTHING`) keeps the counts identical
  while the values are wrong. Tests: `tests/verifyDeployParity.test.ts` (9);
  rehearsal against a real Postgres: `node scripts/rehearsal-s2-row-parity.mjs
  --pg-url <postgres admin url>` (evidence:
  `docs/evidence/tir-339/s2-row-parity-rehearsal.json`).
- **Rehearsal (no credentials needed)**: `node
  scripts/rehearsal-s2-migration.mjs` starts two throwaway Postgres
  containers — one with the real deploy DDL and prod-shaped rows, one with the
  monorepo PG schema and the seeded catalog — runs the real command twice
  (second run must write nothing) and checks row-level plus visibility
  parity. Evidence: `docs/evidence/tir-339/s2-rehearsal.json`.

### Migration rules baked into the mapper (none fabricate data)

- Prod report ids are preserved verbatim (`rpt_<epochms>_<hex8>`) → the public
  `/api/wait-times` payload and the `report_flags` FK stay identical to prod.
  `ON CONFLICT DO NOTHING` makes re-runs idempotent.
- Unknown enum values map to a safe default **and** emit a warning; the report
  counts them. Nothing is silently dropped. A prod flag reason that is not one
  of `wrong_location|inaccurate|spam|other` becomes `other` with the raw text
  kept in `report_flags.note`.
- Prod checkpoint names are resolved against the target catalog (exact name
  first, then the deploy slug candidates, so prod's `Main Checkpoint` matches
  the seed's `Main`). A name that does not resolve — or that resolves
  ambiguously — is skipped-and-counted, never attached to a guessed
  checkpoint.
- Prod moderation visibility survives: a report prod marked `hidden` gets
  `flag_count >= 3` (the monorepo's hide threshold) even when prod stored
  fewer flag rows, and a report prod marked `flagged` without any
  `ReportFlag` row (the deploy server only writes a flag row when the flag
  carries a session id) gets one deterministic flag row so `flag_count` and
  the flag rows agree. Both cases raise a warning.
- Prod freeform identities (report `reporter`, subscription `userId`) become
  compat users with the same mailbox the live compat layer uses
  (`compat-<label>@flyby.local`), so the runtime resolves the same row.
  `UserPreference` rows keep the raw prod `"userId"` label (the target table
  has no FK there and the compat preferences routes look the row up by that
  label).
- Prod `User` rows are imported as non-loginable accounts (the deploy schema
  has no password column) with a warning.
- Migrated push subscriptions carry prod's VAPID-bound `p256dh`/`auth` keys,
  so the target must use prod's VAPID key pair (the runbook's env table
  already requires copying prod's VAPID keys into staging).

### Checkpoint catalog divergence (known, for the CTO/board)

The target's seeded catalog (51 airports, 208 checkpoint rows) is a superset
of prod's static catalog (51 airports, 164 names): every prod name resolves
(162 exact + 2 normalized: CVG/IAD `Main Checkpoint` → `Main`), but the seed
adds a generic `Main` row for 44 airports that prod does not have, and prod's
CVG/IAD name differs by the ` Checkpoint` suffix. The migration does not
change the catalog; `scripts/parity-check.mjs` reports the difference.


### Seed modes (deploy safety)

`prisma/seed.ts` used to wipe `waitTimes`, `checkpoints`, `airports` and
`users` on every run and to write two synthetic wait-time rows per checkpoint.
Run from `packages/api` as a staging deploy's `preDeployCommand`, that means
every deploy of the candidate destroyed the rows `migrate:deploy-data` had
imported from prod (FK cascade) and re-injected fake reports into the
environment that has to mirror prod. The modes are now explicit:

| Mode | Wipes rows | Writes synthetic wait times | Use |
|---|---|---|---|
| (default) | no | only when the database holds no wait times at all | local dev, safe deploys |
| `--reset` | wait times, checkpoints, airports, users | yes | E2E / disposable local DBs |
| `--catalog-only` | no | never | deployed staging/candidate (`render.yaml` `preDeployCommand`) |
| `--synthetic-reports` | no | yes, forced | isolated QA data on request |

The staging service's `preDeployCommand` now runs
`npx tsx prisma/seed.ts --catalog-only`, so a deploy can no longer delete
migrated prod rows or add fake reports to the candidate.

### Observed baseline (2026-12-11, S1 contract compare)

Read-only probes against the live environments before the data-parity run:

- Prod (`flyby-api.onrender.com`): **1** wait report — SEA, `rpt_1796479471142_c10ddc3e`,
  7 min, observed 2026-12-05. `/api/airports/SEA` returns the flat deploy shape
  (`{"id":"apt-sea", ...}`), `/api/checkpoints?airport=SEA` returns the five
  checkpoint names.
- Staging (`flyby-api-staging.onrender.com`): **416** wait reports across all
  51 airports (8 rows per checkpoint, UUID ids, `Checkpoint A`/`Main`
  checkpoint names, `reportedAt` stamped at deploy time) — synthetic seed rows.
  `/api/airports/SEA` returns the monorepo shape (`{"data":{ ... }}`, UUID ids,
  coded checkpoints).
- Contract compare (`scripts/contract-compare.mjs`, 32 probes): **0 failures,
  17 approved/known divergences** with the approved-divergence ledger loaded,
  18 known with `--full` (byte-compare). The one behavioural difference that
  the ledger did not describe accurately is
  `GET /api/notifications/preferences/:userId`: prod answers `404
  {"error":"not_found"}`, the candidate answers `200` with default preferences
  (a superset behaviour, not a loss).

### Target preparation before the copy

The candidate database must hold **only** the airport/checkpoint catalog
before the copy, otherwise the synthetic rows survive alongside the migrated
prod rows and the per-airport count parity gate can never pass. The reset
below achieves that on the database that already exists - see "Parity copy
into the existing staging database" above:

```bash
cd packages/api
# 1. wipe synthetic rows, re-create the catalog (51 airports, 208 checkpoints, 0 wait times)
npx tsx prisma/seed.ts --reset --catalog-only
# 2. copy prod rows (prod is read-only here; the candidate is the write target)
DEPLOY_DATABASE_URL="<deploy-prod-pg>" DATABASE_URL="<staging-pg>" node ../../scripts/migrate-deploy-data.mjs
```

`--reset --catalog-only` deletes wait times, checkpoints, airports and users and
re-creates the catalog: **51 airports, 208 checkpoint rows, 0 wait times**
(the seed always upserts the checkpoints — it does not create an
airport-only catalog). The migrated rows then reference those seeded
checkpoints: prod's checkpoint names resolve against them (exact name first,
then the ` Checkpoint`-suffix fallback), and the seeded checkpoint `code`
(`CHK-MAIN`, `N`, `S`, ...) stays as it is — the migration does not derive
codes and does not create checkpoint rows. A prod checkpoint name that does not
resolve is skipped-and-counted in the migration report.

Load sequence:

1. **Confirm the deploy schema** — the deploy repo's migrations
   (`deploy-0001/0002/0003`) are authoritative; `tests/deploySourceSql.test.ts`
   pins the reader's table/column names. No `pg_dump` is needed, but any
   drift fails loudly in the reader, by design.
2. Seed staging (`prisma/seed.ts --reset --catalog-only` → 51 airports, 208
   checkpoints, 0 wait times), then run the migration: compat users, wait
   reports, flags, subscriptions, preferences — with a counts-per-stage report
   in the command's JSON output.
3. Verify per-airport counts against prod (`node scripts/parity-check.mjs`
   compares both deployments over HTTP; `SELECT airport, count(*)` on both
   databases is the same check). That parity check is the gate.
4. **Dual-write window** (alternative if cutover risk is judged too high):
   keep the old service as writer of record, replay the delta into staging PG
   immediately before the flip. Both paths end with the same count parity gate.

## Seed gate for staging

`prisma/seed.ts` seeds the 51-airport catalog and its 208 checkpoint rows;
prod's historic rows reference a `Main` checkpoint per airport, which the seed
must include (the compat layer already maps missing checkpoint names to
`Main`, but the row FK needs the checkpoint row to exist). Verify with a count
query after seed (Postgres column names are camelCase in the PG schema):

```sql
SELECT a.code, count(c.id) FROM airports a LEFT JOIN checkpoints c ON c."airportId" = a.id GROUP BY a.code;
```

## Rollback story (M4 dependency)

The PG baseline is additive-only on a fresh staging database; prod PG is
untouched until the cutover's data step, which is a COPY into staging (not a
mutation of prod). Rollback at every stage = point the web's API base URL back
at the old service; the old service stays warm through the window per the
TIR-339 plan.
