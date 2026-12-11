# Flyby Neon Credential Setup Instructions

## Purpose
Complete TIR-803: Verify Neon database connectivity (authentication, SELECT 1, Prisma connectivity, isolated persistence testing) without exposing DATABASE_URL.

## Prerequisites
- Render dashboard access to `flyby-api-staging` service on `samuel2064/Flyby`
- Owner approval for verification against the staging environment
- Flyby monorepo cloned at branch `fix/tir-1974-p2-remaining`

## Step 1: Verify Staging DATABASE_URL is Configured (Owner Only)

The Flyby staging blueprint (`render.yaml`) configures `flyby-api-staging` with:

```yaml
envVars:
  - key: DATABASE_URL
    fromDatabase:
      name: flyby-db-staging
      property: connectionString
```

This means DATABASE_URL is injected automatically by Render from the `flyby-db-staging` database — no manual credential injection required. Confirm in Render dashboard → `flyby-api-staging` → Environment tab that DATABASE_URL is present and points at `flyby-db-staging`.

Do not copy or log the DATABASE_URL value.

## Step 2: Verify Database Authentication (SELECT 1)

Run from an isolated environment (not committed anywhere):

```bash
# From packages/api directory
cd packages/api

# Verify database authentication via Prisma against staging
DATABASE_URL="<from-render-staging-env>" npx prisma db execute --stdin <<< "SELECT 1 AS neon_auth_ok;"
```

Expected output: `1` row returned.

## Step 3: Verify Prisma Schema Connectivity

```bash
cd packages/api
DATABASE_URL="<from-render-staging-env>" npx prisma db pull --print
```

Expected output: Schema introspection succeeds, tables listed.

## Step 4: Verify Isolated Persistence Testing

Create a temporary isolated table, write, read, and delete:

```sql
-- Run via prisma against staging database
CREATE TEMP TABLE neon_persistence_test (id TEXT PRIMARY KEY, created_at TIMESTAMP DEFAULT NOW());
INSERT INTO neon_persistence_test (id) VALUES ('durability-check-' || gen_random_uuid()::TEXT);
SELECT count(*) FROM neon_persistence_test;
-- Table auto-drops at session end (TEMP table)
```

Expected output: INSERT succeeds, SELECT returns 1 row, table is isolated to session.

## Step 5: Verify Application-Level Connectivity

After confirming DATABASE_URL is set on `flyby-api-staging`:
```bash
curl https://flyby-api-staging.onrender.com/api/health
```

Expected: HTTP 200 with `{"status":"ok","service":"flyby-api-staging",...}`

## Security Constraints
- DATABASE_URL must never appear in git, issues, comments, logs, or commits
- Use Render dashboard (board-controlled) for environment inspection
- Do not store DATABASE_URL in any local file that could be committed
- Do not inject credentials into production `flyby-api` service
- Do not redeploy production services

## Completion Criteria
- [ ] Staging DATABASE_URL confirmed present in Render dashboard
- [ ] Database authentication verified (`SELECT 1` succeeds against staging)
- [ ] Prisma connectivity verified (`prisma db pull` succeeds against staging)
- [ ] Isolated persistence testing verified (temp table write/read/delete succeeds)
- [ ] `/api/health` returns 200 on `flyby-api-staging`

## Rollback
If any step fails against staging:
1. Do not modify production DATABASE_URL
2. Investigate staging configuration in Render dashboard
3. Contact board for staging database credentials if needed