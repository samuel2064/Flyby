# Flyby M4 Cutover and Rollback Runbook

**Status:** Ready for board execution after the v2 staging pair exists. No production action is authorized by this document.
**Owner:** Founding Engineer for engineering gates; board for Render service settings and production approval.
**Provenance:** prepared by the CTO; section 2.1 (schema-lineage audit) was added by the Founding Engineer for [TIR-339](/TIR/issues/TIR-339).
**Release source:** the approved release SHA on `monorepo-candidate`. This document was written against `758212a8e2a043c09d5e2a651bbd56f494f246d6`, and the candidate branch has moved on since - deploy the SHA recorded in the M3 approval, never `main`, and re-run the gate if the branch moved after the approval.
**Legacy source:** `main` at `255a59b70acbf3b82add7364d35b4bca72c8466d` when this document was written. `main` has moved since (`97e1700d37f04bcfa55cf57f52d1aa8e93bbe8d8`, then `4c416fac2f87e89a19c4745574cb7262b08496a9`), and the legacy service exposes no commit fingerprint (`/api/commit` is absent on the legacy API), so the commit production actually runs can only be read from Render's deploy list. Pin `--base` to that commit for the rehearsal and the cutover, and record it in the evidence.
**Related tickets:** [TIR-339](/TIR/issues/TIR-339), [TIR-2194](/TIR/issues/TIR-2194), [TIR-2110](/TIR/issues/TIR-2110), [TIR-2129](/TIR/issues/TIR-2129), [TIR-2131](/TIR/issues/TIR-2131), [TIR-2133](/TIR/issues/TIR-2133).

## 1. Non-negotiable constraints

- $0/month: use `plan: free`; reuse the existing staging Postgres and Redis; do not create a second database.
- Production stays untouched until every Phase 5 gate is green and the CEO/board records go/no-go for the exact release SHA.
- No credentials, connection strings, admin keys, VAPID private keys, or Render tokens appear in code, commands saved to reports, comments, commits, or this document. Environment variable names are safe; values belong only in Render or the approved secret handoff.
- No synthetic wait-time reports in staging or production. Isolated QA records must be cleaned up after use.
- The old and new trees have disjoint Git histories. Do not merge `main` and `monorepo-candidate`; install the approved candidate tree and retain `apps/` only for the rollback window.
- The production database is read-only during staging rehearsal. The only production writes approved at M4 are the explicit additive schema migration, catalog seed, and idempotent data copy listed in Phase 4.

## 2. Verified starting state

Verified at 2026-12-13 18:56 UTC:

| Surface | Result |
|---|---|
| Candidate CI at `758212a8` | 19 checks green, 3 skipped, 1 red: `Live web smoke` |
| `Live web smoke` | Red on the candidate **and** on its base commits (`d3c1d57`, `aca3fdd`, `30c6bb9`) with byte-identical failure annotations: the check probes the deployed December 10 bundle, not candidate code. It is the pre-existing baseline, not a candidate regression. |
| `flyby-api.onrender.com/api/health` | 200, legacy production service |
| `flyby-api-staging.onrender.com/api/health` | 200, database and Redis healthy, stale candidate build |
| `flyby-api-staging-v2.onrender.com/api/health` | 404; service not created |
| `flyby-web-staging-v2.onrender.com/manifest.webmanifest` | 404; service not created |
| Production web manifest | Four icons, maskable PNG included, `#0f3a66` theme/background |
| Existing staging web manifest | Two SVG icons, `#0ea5e9` theme and `#ffffff` background; negative control only |

The old staging pair stays unchanged as the QA negative control. It is not the v2 release surface.

## 2.1 Why the shared Postgres and Redis are safe (independent audit, 2026-12-13)

The v2 pair reuses the existing staging Postgres and Redis, so the operator needs proof that the monorepo schema can migrate into a database the legacy staging service is already using, and that the two services cannot corrupt each other's data. Audited directly in the repository at legacy `main` `255a59b` and candidate `758212a`:

| | legacy deploy tree (`apps/`) | monorepo candidate (`packages/`) |
|---|---|---|
| migration names | `0001_init`, `0002_moderation`, `0003_trust_flags`, `0004_report_idempotency` | `20261019000000_init`, `20261030_notification_subscription_unique`, `20261211000000_report_idempotency` |
| tables | `"User"`, `"WaitTimeReport"`, `"NotificationSubscription"`, `"UserPreference"`, `"ReportFlag"` | `users`, `airports`, `checkpoints`, `wait_times`, `report_flags`, `notification_subscriptions`, `notification_logs`, `notification_preferences` |
| ids | `User.id Int @id @default(autoincrement())`; no airport/checkpoint tables | `Airport.id String @id @default(uuid())` |
| live updates | in-process SSE (`sseClients` map in `apps/api/server.js`); no Redis | Redis pub/sub channel `wait_time_updates` |

Consequences:

1. No migration-name collision: `prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma` applies the three candidate migrations additively and does not replay or conflict with the legacy history.
2. No table-name collision - the legacy tables are quoted CamelCase, the candidate tables are lowercase plural. The legacy service keeps its own tables and rows; the v2 service gets its own tables next to them. This is the write-safety check the blueprint documents: staging `/api/airports` answers with the 51-airport uuid catalog, production with 10 `apt-<code>` airports.
3. `prisma/seed.ts --reset` is row-level (`deleteMany` on the candidate models), not a schema drop. It cannot destroy the legacy tables, so the old staging pair survives the Phase 3 copy as a control.
4. The legacy tree does not use Redis, so sharing the Redis instance causes no pub/sub cross-talk between the two services. The only shared state is the database, and the two lineages are disjoint inside it.

Re-verify this section at the release SHA before the cutover window: it is the evidence behind the "additive and idempotent" claim in section 8.2 and behind the negative-control rule in section 4.

## 3. Phase 1: board creates the v2 staging pair

The board imports one Blueprint:

- Repository: `samuel2064/Flyby`
- Branch: `release/monorepo-cutover-v2` - a branch pinned at the release SHA
- Blueprint: `render.staging-v2.yaml`
- Release SHA to deploy: `758212a8e2a043c09d5e2a651bbd56f494f246d6`

**Use the pinned branch, not `monorepo-candidate`.** The candidate branch receives merges while the board works, and a Blueprint import deploys the branch head at import time. The pinned branch `release/monorepo-cutover-v2` was cut at `758212a` and never moves, so "the deployed commit is the approved SHA" holds by construction instead of by luck. If the import already happened from `monorepo-candidate`, compare the deployed commit with the release SHA and roll forward from the pinned branch if they differ.

Do not import `render.yaml`; it declares the existing legacy staging service names and fails on duplicates. Do not add a `flyby-db-staging` database block; a second Postgres violates the $0/month constraint.

Expected services:

| Service | Type | Root directory | Plan | Auto deploy |
|---|---|---|---|---|
| `flyby-api-staging-v2` | Node | `packages/api` | `free` | Off |
| `flyby-web-staging-v2` | Static | `packages/web` | `free` | Off |

The API service receives the existing staging `DATABASE_URL`, `REDIS_URL`, generated `ADMIN_API_KEY`, and `NODE_ENV=production`. `MOCK_REDIS` must be absent. The web service receives `VITE_API_BASE_URL=https://flyby-api-staging-v2.onrender.com`.

Deploy the API first, then the web service. Exit evidence:

1. `GET https://flyby-api-staging-v2.onrender.com/api/health` returns 200 with `database: ok` and `redis: ok`.
2. `GET https://flyby-api-staging-v2.onrender.com/api/airports/search?q=ATL` returns the ATL row.
3. `GET https://flyby-web-staging-v2.onrender.com/manifest.webmanifest` returns the four-icon `#0f3a66` contract.
4. The deployed commit is the approved release SHA: `GET https://flyby-api-staging-v2.onrender.com/api/commit` returns it (`GIT_COMMIT` if set, otherwise Render's `RENDER_GIT_COMMIT`).

The two gate commands write their reports into `tmp/`; the scripts create that directory if it does not exist, so a fresh checkout does not turn a passing gate into a crash.

If any check fails, stop. Do not point QA at the service until the stale-build negative control has been replaced by the new-build fingerprint.

## 4. Phase 2: staging QA and contract gates

Run from the repository root at the approved SHA.

```bash
npm run verify:staging -- \
  --api https://flyby-api-staging-v2.onrender.com \
  --web https://flyby-web-staging-v2.onrender.com \
  --expect-env production \
  --report tmp/staging-verify-v2.json

node scripts/contract-compare.mjs --full \
  --prod https://flyby-api.onrender.com \
  --candidate https://flyby-api-staging-v2.onrender.com \
  --report tmp/contract-compare-v2.json
```

The first command has 10 checks. The second command is the 32-probe M3 corpus; do not confuse the two gate counts. Exit 0 from both commands is required.

The second command loads `scripts/approved-divergences.json` by default, so the approved monorepo/deploy-era differences are reported as known divergences instead of failures. Pass `--approved-file none` to see the raw comparison.

**If every check fails with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, the operator's machine is at fault, not the service.** Node's CA set is empty when `NODE_OPTIONS` carries `--use-openssl-ca` and the OpenSSL CA paths do not exist on that machine; every HTTPS call then fails before it reaches the service. Drop the flag and re-run:

```bash
NODE_OPTIONS="--max-old-space-size=16384" npm run verify:staging -- \
  --api https://flyby-api-staging-v2.onrender.com \
  --web https://flyby-web-staging-v2.onrender.com \
  --expect-env production \
  --report tmp/staging-verify-v2.json
```

QA then runs the deployed-contract browser harness, manifest, accessibility, airport-state, freshness, and claims checks tracked in [TIR-2129](/TIR/issues/TIR-2129), [TIR-2131](/TIR/issues/TIR-2131), [TIR-2133](/TIR/issues/TIR-2133), [TIR-2123](/TIR/issues/TIR-2123), [TIR-2173](/TIR/issues/TIR-2173), [TIR-2145](/TIR/issues/TIR-2145), and [TIR-2163](/TIR/issues/TIR-2163).

A negative-control run against the old staging pair must fail the new-build fingerprint before it can pass against v2. QA evidence must identify the deployed commit or bundle fingerprint, not only the hostname.

## 5. Phase 3: data-parity rehearsal against staging

The secure prod and staging PG URLs arrive through [TIR-2110](/TIR/issues/TIR-2110). Keep them in process environment variables only.

### 5.1 Dry run

```bash
DEPLOY_DATABASE_URL="<prod-pg-read-only>" \
  node scripts/migrate-deploy-data.mjs \
  --dry-run \
  --report tmp/migrate-deploy-data-dry-run.json
```

Review every warning and skipped row. A skipped checkpoint is not silently accepted; resolve it or record an explicit approved skip.

### 5.2 Reset the staging target and copy

```bash
cd packages/api
# The seed talks to the database through the generated Prisma client, and the
# deployed service generates its client from the deploy schema. Generate the
# same client first, otherwise the seed may run against a client built for
# another schema and write to the wrong tables.
npx prisma generate --schema prisma/deploy/schema.postgres.prisma
DATABASE_URL="<staging-pg>" npx tsx prisma/seed.ts --reset --catalog-only
cd ../..

DEPLOY_DATABASE_URL="<prod-pg-read-only>" \
DATABASE_URL="<staging-pg>" \
  npm run migrate:deploy-data -- --report tmp/migrate-deploy-data.json
```

`--reset --catalog-only` is destructive to the selected database. Before running it, verify the selected `DATABASE_URL` is the staging database, never production. It must finish with 51 airports, 208 checkpoints, and zero wait-time reports before the copy starts.

### 5.3 Prove idempotency and row-level parity

```bash
DEPLOY_DATABASE_URL="<prod-pg-read-only>" \
DATABASE_URL="<staging-pg>" \
  npm run migrate:deploy-data -- --report tmp/migrate-deploy-data-rerun.json

DEPLOY_DATABASE_URL="<prod-pg-read-only>" \
DATABASE_URL="<staging-pg>" \
  npm run migrate:verify-parity -- --report tmp/verify-deploy-parity.json

node scripts/parity-check.mjs \
  --prod https://flyby-api.onrender.com \
  --candidate https://flyby-api-staging-v2.onrender.com \
  --report tmp/parity-check.json
```

Exit criteria:

- The second migration reports `idempotentReRun: true` and writes zero new rows.
- The row-level gate reports zero differences. Counts alone are not a proof because `ON CONFLICT DO NOTHING` can hide a mismatched row behind equal totals.
- Per-airport counts match production.
- No synthetic report is present.

## 6. Phase 4: timed rollback rehearsal

A rollback rehearsal requires board-controlled Render service settings. Agents cannot perform the dashboard mutation.

Prepare a disposable rehearsal branch from the legacy `main` tree that contains both profiles:

- `apps/api` and `apps/web` copied exactly from legacy `main` for the rollback profile.
- The approved candidate `packages/api`, `packages/web`, `scripts`, and required build files for the candidate profile.
- No production service or production database is changed by this preparation.

Create the dual-tree rehearsal commit with the preparation script. `RELEASE_SHA` is the SHA the M3 gate approved - never `origin/monorepo-candidate`, because that branch moves and a green gate for one SHA never approves another SHA implicitly:

```bash
RELEASE_SHA="<paste the SHA the M3 gate approved>"
LEGACY_SHA="<paste the commit production runs, from Render's deploy list>"
git fetch origin
npm run prepare:cutover-rehearsal -- --sha "$RELEASE_SHA" --base "$LEGACY_SHA" --push
```

The script (`scripts/prepare-cutover-tree.mjs`) builds the tree in a disposable worktree, copies the candidate tree from `RELEASE_SHA`, carries `apps/`, `infra/` and `ci-cd/` forward from the legacy base, proves both profiles are present and byte-identical to their sources, pushes the rehearsal branch and writes the evidence file `docs/evidence/tir-339/cutover-rehearsal-tree.json`. It changes no deployed service and no database. It refuses a SHA that is neither the frozen branch head (`release/monorepo-cutover-v2`) nor the candidate head; pass `--allow-unpinned` only when rehearsing an older commit on purpose, and `--dry-run` to print the plan without writing anything. It warns when the legacy base differs from the plan's pinned legacy tree, because the rollback profile has to match the commit production actually runs.

`infra/` and `ci-cd/` are carried forward for the same reason as `apps/`: `infra/` is the Terraform that describes the live Render services (API, web, Postgres) and `ci-cd/` is the older AWS pipeline stack. Dropping them would leave the running services without a source of truth in the repository.

The script prints the verification result, the two Render profiles and the rehearsal sequence. If it cannot run on the operator machine, the equivalent manual sequence is:

```bash
RELEASE_SHA="<paste the SHA the M3 gate approved>"
git fetch origin
git switch -c release/monorepo-cutover-rehearsal origin/main
git rm -rf .
git archive "$RELEASE_SHA" | tar -x
git checkout origin/main -- apps infra ci-cd
git add -A
git commit -m "Prepare dual-tree cutover rehearsal"
```

Before deploying the rehearsal commit, verify both profiles exist:

```bash
test -f apps/api/package.json
test -f apps/web/package.json
test -f packages/api/package.json
test -f packages/web/package.json
test -f packages/api/write-dist-cjs-package.cjs
test -f scripts/verify-deploy-parity.mjs
```

For each of two rehearsals, the board applies this service profile sequence to the v2 pair and the Founding Engineer records the result:

1. Apply the candidate profile and deploy. Verify health, the deployed-build fingerprint, staging verification 10/10, and the candidate manifest contract.
2. Apply the legacy profile and deploy. Verify health and the legacy API/web contract.
3. Apply the candidate profile again and deploy. Verify the candidate fingerprint, staging verification 10/10, and the candidate manifest contract.
4. Record start/end timestamps, Render deploy IDs, observed cold-start time, and every failed check.

Candidate profile:

| Service | Root directory | Build | Pre-deploy | Start | Publish |
|---|---|---|---|---|---|
| API | `packages/api` | `npm install --include=dev && npx prisma generate --schema prisma/deploy/schema.postgres.prisma && npm run build` | `npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts --catalog-only` | `node dist/server.js` | n/a |
| Web | `packages/web` | `npm install --include=dev && npm run build` | n/a | n/a | `dist` |

Legacy profile:

| Service | Root directory | Build | Pre-deploy | Start | Publish |
|---|---|---|---|---|---|
| API | `apps/api` | `npm ci --omit=dev && npx prisma generate` | `npx prisma migrate deploy` | `npm start` | n/a |
| Web | `apps/web` | `npm ci && npm run build` | n/a | n/a | `dist` |

The rehearsal proves the operator can switch the complete profile, not only one field. The first target is that rollback initiation takes under two minutes. Render redeploy and free-tier cold-start completion time are measured, not assumed.

## 7. Phase 5: M3 release gate

The CTO and CEO/board approve the exact SHA only after all evidence is attached:

- Candidate CI green on the approved release SHA. Every check must be green except the known `Live web smoke` baseline red; its failure annotations have to match the base-commit baseline, which proves the check is looking at the deployed bundle and not at candidate code.
- Staging verification 10/10.
- Contract comparison 32 probes, 0 FAIL, with only approved divergences.
- Browser/manifest/accessibility/claims gates green.
- Dry-run, idempotent copy, row-level parity, and per-airport parity green.
- Two timed rollback rehearsals recorded.
- Production additive database migration and catalog seed explicitly approved by the owner.
- The production environment table in section 8.3 walked through with the board: the CORS allowlist still present, `VAPID_PRIVATE_KEY` set, and the decision on `REDIS_URL` recorded (unset means single-instance mode, and health must report `redis_mode: in-memory`).
- A production-change window with the board present.

Any newer candidate SHA requires a fresh verification pass and a new approval. A green gate for one SHA never approves another SHA implicitly.

### 7.1 Release pin check

Every merge to the candidate moves the head, the frozen branch has to be re-cut, and the plan document has to be updated with it. A stale plan tells the board to verify a commit the branch does not serve, so the release state is checked by one command instead of by reading three places:

```bash
npm run verify:release
```

It fails when the frozen branch and the candidate head are different commits, or when the plan document's `Release SHA` and `The deployed commit is` lines do not name the frozen branch head. The plan comparison needs the Paperclip runtime environment; without it the branch check still runs and the plan comparison is reported as skipped. `release-pin.json` records the import source - the branch names and the Blueprint file - so the import source is in the repository as well.

Run it after every merge to the candidate, before the board is pointed at the frozen branch.

## 8. Phase 6: M4 production cutover

### 8.1 Tree-replacement commit

On `main`, replace the tree with the approved candidate snapshot while retaining `apps/` for the rollback window. Use a dedicated clean worktree and preserve `apps/` exactly from the pre-cutover `main` commit. `RELEASE_SHA` is the SHA the M3 gate approved - a moving branch is not an approval:

```bash
RELEASE_SHA="<paste the SHA the M3 gate approved>"
LEGACY_SHA="<paste the commit production runs, from Render's deploy list>"
git fetch origin
npm run prepare:cutover-rehearsal -- --sha "$RELEASE_SHA" --base "$LEGACY_SHA" \
  --branch release/monorepo-cutover \
  --message "Replace deploy tree with converged monorepo" --push
```

The script proves that the result is the approved candidate tree plus the legacy `apps/`, `infra/` and `ci-cd/` from `LEGACY_SHA`, and writes the evidence file. If it cannot run on the operator machine, the equivalent manual sequence is:

```bash
RELEASE_SHA="<paste the SHA the M3 gate approved>"
git fetch origin
git switch -c release/monorepo-cutover origin/main
git rm -rf .
git archive "$RELEASE_SHA" | tar -x
git checkout origin/main -- apps infra ci-cd
git add -A
git commit -m "Replace deploy tree with converged monorepo"
```

Verify the resulting tree before merge:

```bash
git diff --stat origin/main..HEAD
test -f apps/api/package.json
test -f apps/web/package.json
test -f packages/api/package.json
test -f packages/web/package.json
test -f packages/api/write-dist-cjs-package.cjs
test -f packages/api/src/migration/runVerifyDeployParity.ts
test -f scripts/verify-deploy-parity.mjs
test -f infra/main.tf
test -f infra/env/production.tfvars
test -f ci-cd/main.tf
npm ci
npm run lint
npm run build
npm test
```

The `packages/` content must come from the approved candidate SHA, not from an older `main` copy.

The `infra/` Terraform still describes the legacy topology (`apps/api`, `apps/web`, root directory `apps/`). The cutover commit carries it forward unchanged so the live services keep a source of truth, and it is updated to the monorepo paths (`packages/api`, `packages/web`) in a follow-up commit. Do not change infrastructure definitions in the same commit as the tree swap.

### 8.2 Final data delta

Immediately before the service switch, stop accepting new writes or replay the final delta after the switch. The old deploy tables and the new candidate tables have distinct names, so the copy is additive and idempotent.

After the owner-approved production migration and catalog seed, run the same migration and row-level gate against the production database. The prod PG URL remains the source; the candidate tables in that same PG instance are the target.

```bash
DEPLOY_DATABASE_URL="<prod-pg>" \
DATABASE_URL="<prod-pg>" \
  npm run migrate:deploy-data -- --report tmp/prod-final-migrate.json

DEPLOY_DATABASE_URL="<prod-pg>" \
DATABASE_URL="<prod-pg>" \
  npm run migrate:verify-parity -- --report tmp/prod-final-parity.json
```

Required result: zero differences, preserved report ids, and no skipped rows unless explicitly approved before the switch.

### 8.3 Render service settings

The public hostnames do not change. There is no DNS step unless the board confirms a custom domain in front of them.

Production API `flyby-api`:

- Root directory: `apps/api` -> `packages/api`
- Build: `npm install --include=dev && npx prisma generate --schema prisma/deploy/schema.postgres.prisma && npm run build`
- Pre-deploy: `npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts --catalog-only`
- Start: `node dist/server.js`
- Health: `/api/health`

Environment variables. The legacy production service and the candidate API do
not read the same names, so "keep everything unchanged" is not sufficient:
the allowlist has to survive the switch and the release fingerprint needs a
value. Audited against `main` `255a59b` and the candidate tree:

| Variable | Legacy production today | Candidate needs | Board action at M4 |
|---|---|---|---|
| `DATABASE_URL` | `fromDatabase: flyby-db` | same database | unchanged - the candidate tables are created next to the legacy tables |
| `ADMIN_API_KEY` | generated | same | unchanged |
| `JWT_SECRET` | generated | same | unchanged |
| `NODE_ENV` | `production` | same | unchanged |
| `PORT` | `10000` | same | unchanged |
| CORS allowlist | `CORS_ORIGINS=https://flyby-web.onrender.com` | `ALLOWED_ORIGINS` (the legacy `CORS_ORIGINS` is still accepted) | unchanged value, either name - the candidate reads both. With neither variable set the API denies cross-origin browser calls instead of allowing every origin. |
| `REDIS_URL` | **not set** - the legacy service ran SSE in process | optional | leave unset to keep the legacy single-instance behaviour (health reports `redis_mode: in-memory`). Set it only if the board provisions a broker; a missing broker must never make the deploy look unhealthy. |
| `VAPID_PUBLIC_KEY` | set | same | unchanged |
| `VAPID_PRIVATE_KEY` | **not set** | required for push delivery | add the production private key before the switch, otherwise the API falls back to ephemeral keys and push notifications stop working |
| `VAPID_SUBJECT` | not set | optional contact for push | set to the operations address |
| `GIT_COMMIT` | not set | release fingerprint | optional - Render injects `RENDER_GIT_COMMIT` for every deploy and `/api/commit` now reads it, so the deployed SHA is verifiable without a dashboard change |

Production web `flyby-web`:

- Root directory: `apps/web` -> `packages/web`
- Build: `npm install --include=dev && npm run build`
- Publish: `dist`
- Keep `VITE_API_BASE_URL=https://flyby-api.onrender.com` unchanged.

Deploy the API first. Require health 200 with `database: ok` before deploying the web service, and record the `redis_mode` field from the health payload (`redis` or `in-memory`) in the evidence.

### 8.4 Watch window

Watch for 30 minutes:

- Public API error rate and latency.
- SSE connect and reconnect success.
- Read-after-write persistence for one isolated report, then clean it up.
- Push subscription and notification delivery behavior.
- The deployed bundle, manifest, and release fingerprint.

Do not mark the cutover successful while any watch metric is failing. Do not delete `apps/` during this window.

## 9. Rollback plan

### 9.1 Triggers

Rollback is mandatory for any of these:

- API error rate above 1% for five consecutive minutes.
- SSE connection failure rate above 5%.
- Data parity or final-delta verification reports a difference.
- Report persistence, push dispatch, or notification delivery fails.
- The deployed build or fingerprint differs from the approved SHA.
- QA finds a traveler-facing contract regression that cannot be fixed inside the change window.

### 9.2 Procedure

1. Freeze further rollout changes and preserve logs, deploy IDs, and reports.
2. Switch the production API and web services back to the complete legacy profile in Section 6: `apps/api` and `apps/web`, with their legacy build, pre-deploy, start, and publish commands.
3. Redeploy both services. Rollback initiation target is under two minutes; record actual redeploy and cold-start completion time.
4. If the failure is web-only, first restore the last verified web deploy without touching the API.
5. Re-run production health, the live smoke, and read-only contract probes.
6. Do not reverse or rewrite the production database to roll back code. The candidate migration and data copy are additive; the legacy service ignores the new tables and columns.
7. Post the incident evidence and obtain a new CEO/board go/no-go before retrying.

### 9.3 Data rollback

- If only the candidate target tables are wrong, stop the candidate service and rebuild those tables from the preserved legacy tables using the idempotent copy.
- Never truncate or mutate the legacy deploy tables.
- Never delete production rows as part of a code rollback.
- Preserve both source and target evidence until the incident is closed.

### 9.4 Retirement

Keep `apps/` and the legacy release for 48 hours after a successful cutover. After the window, remove `apps/` in a separate commit. Do not remove the rollback path in the cutover commit.

## 10. Evidence checklist

- [ ] v2 Blueprint import used the exact candidate SHA.
- [ ] v2 health, ATL search, and four-icon manifest fingerprints recorded.
- [ ] Staging verification 10/10 report attached.
- [ ] Contract comparison 32-probe report attached with 0 FAIL.
- [ ] QA browser, manifest, accessibility, airport-state, freshness, and claims evidence attached.
- [ ] Dry-run migration report reviewed.
- [ ] Idempotent copy report shows zero new rows.
- [ ] Row-level parity report shows zero differences.
- [ ] Two timed rollback rehearsals attached with Render deploy IDs.
- [ ] CTO approval recorded for the exact SHA.
- [ ] CEO/board go/no-go and production database approval recorded.
- [ ] Production final-delta and row-level parity reports show zero differences.
- [ ] 30-minute production watch attached.
- [ ] `apps/` removal deferred until the 48-hour window closes.

## 11. Rehearsal record - tree replacement and revert (2026-12-14)

The git mechanics of the cutover and of the rollback were rehearsed locally, in a throwaway worktree, against legacy `main` `255a59b` and the approved candidate SHA. No service, dashboard or database was touched.

Forward (tree replacement):

- `git rm -rf .` + `git archive "$RELEASE_SHA" | tar -x` + `git checkout origin/main -- apps infra ci-cd` + commit: **1 second**, 429 files changed, 75,461 insertions, 4,952 deletions.
- `git diff --summary` reported **0 mode changes**, so `git archive` preserves the executable bits and the extracted tree matches the approved SHA.
- The verification list in section 8.1 passes, including `infra/main.tf`, `infra/env/production.tfvars` and `ci-cd/main.tf`.
- Entries the replacement drops from `main`: `.devcontainer`, `.gitattributes`, `DEVELOPMENT.md`, `DEVOPS_STATUS_UPDATE.md`, `RENDER_DEPLOY.md`, `TASK_UPDATE.md`, `data/`, `devops_task_complete.txt`, `placeholder_repo/`, `write-endpoint-fallback.md`. All of them are documentation, developer conveniences, or the legacy hand-maintained airport catalog (`data/airports.json`) that the seeded catalog replaced - none of them is a live service definition.

Backward (rollback):

- `git revert --no-edit <cutover commit>`: **under 1 second**.
- `git diff --exit-code origin/main..HEAD` is clean afterwards: the revert restores the legacy tree byte-for-byte, including `apps/`, `infra/` and `ci-cd/`.

An earlier rehearsal of the same procedure without `infra ci-cd` dropped `infra/` and `ci-cd/` from the repository while the services they describe stayed live. The commands above were corrected for that reason.

What this rehearsal does not cover: the part that needs the Render dashboard - switching the service root directory, build, pre-deploy, start and publish commands between the candidate and legacy profiles, and the cold-start time of a free-tier redeploy. That is Phase 4's timed rehearsal with the board, and it is still open.
