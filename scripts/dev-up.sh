<<<<<<< HEAD
#!/usr/bin/env bash
# scripts/dev-up.sh — start the local Flyby Docker Compose stack,
# wait for Postgres to be healthy, apply Prisma migrations, and
# verify the API health endpoint.
#
# Usage (from repo root):
#   bash scripts/dev-up.sh
#
# Requires: Docker Engine + Docker Compose v2 (the `docker compose` plugin).
# Tested on macOS, Linux, and WSL2 on Windows.

set -euo pipefail

# Always operate from the repo root (script may be invoked from anywhere).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

ENV_FILE="${ENV_FILE:-.env.docker}"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found. Run this from the repo root." >&2
  exit 1
fi

echo "==> Bringing up Docker Compose stack (env-file: $ENV_FILE) ..."
docker compose --env-file "$ENV_FILE" up -d

echo "==> Waiting for Postgres to be healthy ..."
# `depends_on: service_healthy` makes the api service block on this, but we
# poll explicitly so we can give the user a clear readiness signal.
timeout=60
elapsed=0
until docker inspect --format '{{.State.Health.Status}}' flyby-postgres 2>/dev/null | grep -q healthy; do
  if [ "$elapsed" -ge "$timeout" ]; then
    echo "ERROR: Postgres did not become healthy within ${timeout}s." >&2
    echo "Check logs:  docker compose logs postgres" >&2
    exit 1
  fi
  printf '.'
  sleep 2
  elapsed=$((elapsed + 2))
done
echo " healthy (after ${elapsed}s)."

echo "==> Applying Prisma migrations against the container database ..."
# Run migrate deploy inside the already-running api container so it uses the
# same DATABASE_URL (postgres://...@postgres:5432/flyby) as the app.
docker compose exec -T api npx prisma migrate deploy

echo "==> Verifying API health endpoint ..."
api_timeout=60
api_elapsed=0
until curl -fsS http://localhost:3000/api/health >/dev/null 2>&1; do
  if [ "$api_elapsed" -ge "$api_timeout" ]; then
    echo "ERROR: API health check did not return 200 within ${api_timeout}s." >&2
    echo "Check logs:  docker compose logs api" >&2
    exit 1
  fi
  printf '.'
  sleep 2
  api_elapsed=$((api_elapsed + 2))
done
echo " API is up (after ${api_elapsed}s)."

echo ""
echo "Flyby dev stack is ready:"
echo "  API:   http://localhost:3000   (health: /api/health)"
echo "  DB:    localhost:5432           (flyby/flyby/flyby)"
echo ""
echo "Stop with:    docker compose down"
echo "Reset DB:     docker compose down -v && bash scripts/dev-up.sh"
=======
#!/bin/bash
set -euo pipefail

# Flyby Docker Compose Development Startup Script
# This script starts the Docker Compose stack and runs migrations

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "========================================="
echo "Flyby Docker Compose Development Setup"
echo "========================================="
echo ""

cd "$ROOT_DIR"

# Check if docker compose is available
if ! command -v docker &> /dev/null; then
    echo "❌ Docker is not installed. Please install Docker Desktop first."
    exit 1
fi

echo "📦 Starting Docker Compose services..."
docker compose --env-file .env.docker up -d

echo ""
echo "⏳ Waiting for services to be healthy..."
echo ""

# Wait for postgres to be healthy
echo "🐘 Waiting for PostgreSQL..."
for i in {1..30}; do
    if docker compose ps postgres | grep -q "(healthy)"; then
        echo "✅ PostgreSQL is healthy"
        break
    fi
    if [ $i -eq 30 ]; then
        echo "❌ PostgreSQL failed to become healthy"
        docker compose logs postgres
        exit 1
    fi
    echo "  Waiting... ($i/30)"
    sleep 2
done

# Wait for redis to be healthy
echo "🔴 Waiting for Redis..."
for i in {1..30}; do
    if docker compose ps redis | grep -q "(healthy)"; then
        echo "✅ Redis is healthy"
        break
    fi
    if [ $i -eq 30 ]; then
        echo "❌ Redis failed to become healthy"
        docker compose logs redis
        exit 1
    fi
    echo "  Waiting... ($i/30)"
    sleep 2
done

# Wait for api to be healthy
echo "🚀 Waiting for API..."
for i in {1..30}; do
    if docker compose ps api | grep -q "(healthy)"; then
        echo "✅ API is healthy"
        break
    fi
    if [ $i -eq 30 ]; then
        echo "❌ API failed to become healthy"
        docker compose logs api
        exit 1
    fi
    echo "  Waiting... ($i/30)"
    sleep 2
done

echo ""
echo "🗄️  Running Prisma migrations..."
docker compose exec -T api npx prisma migrate deploy

echo ""
echo "========================================="
echo "✅ Flyby stack is up and running!"
echo "========================================="
echo ""
echo "📍 Services:"
echo "   - API:      http://localhost:3001"
echo "   - Health:   http://localhost:3001/api/health"
echo "   - PostgreSQL: localhost:5432"
echo "   - Redis:    localhost:6379"
echo ""
echo "🛑 To stop: docker compose down"
echo "🔄 To restart: docker compose restart"
echo "📋 To view logs: docker compose logs -f"
echo ""
>>>>>>> fix/incident-deployment-separation
