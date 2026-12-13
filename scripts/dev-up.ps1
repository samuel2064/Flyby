<<<<<<< HEAD
# scripts/dev-up.ps1 — start the local Flyby Docker Compose stack,
# wait for Postgres to be healthy, apply Prisma migrations, and
# verify the API health endpoint.
#
# Usage (from repo root):
#   pwsh scripts/dev-up.ps1      # PowerShell 7+ (cross-platform)
#   powershell -File scripts/dev-up.ps1   # Windows PowerShell 5.1
#
# Requires: Docker Engine + Docker Compose v2 (the `docker compose` plugin).

$ErrorActionPreference = 'Stop'

# Always operate from the repo root (script may be invoked from anywhere).
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath (Split-Path -Parent $ScriptDir)

$EnvFile = if ($env:ENV_FILE) { $env:ENV_FILE } else { '.env.docker' }

if (-not (Test-Path -LiteralPath $EnvFile)) {
    throw "ERROR: $EnvFile not found. Run this from the repo root."
}

Write-Host "==> Bringing up Docker Compose stack (env-file: $EnvFile) ..."
docker compose --env-file $EnvFile up -d
if (-not $?) { throw "docker compose up -d failed." }

Write-Host "==> Waiting for Postgres to be healthy ..."
#
# `depends_on: service_healthy` makes the api service block on this, but we
# poll explicitly so we can give the user a clear readiness signal.
$timeout = 60
$elapsed = 0
$healthy = $false
while ($elapsed -lt $timeout) {
    $status = (docker inspect --format '{{.State.Health.Status}}' flyby-postgres 2>$null)
    if ($status -eq 'healthy') { $healthy = $true; break }
    Write-Host -NoNewline '.'
    Start-Sleep -Seconds 2
    $elapsed += 2
}
if (-not $healthy) {
    Write-Host ''
    throw "ERROR: Postgres did not become healthy within ${timeout}s. Check: docker compose logs postgres"
}
Write-Host " healthy (after ${elapsed}s)."

Write-Host "==> Applying Prisma migrations against the container database ..."
# Run migrate deploy inside the already-running api container so it uses the
# same DATABASE_URL (postgres://...@postgres:5432/flyby) as the app.
docker compose exec -T api npx prisma migrate deploy
if (-not $?) { throw "prisma migrate deploy failed inside api container." }

Write-Host "==> Verifying API health endpoint ..."
$apiTimeout = 60
$apiElapsed = 0
$apiUp = $false
while ($apiElapsed -lt $apiTimeout) {
    try {
        $resp = Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -ErrorAction Stop
        if ($resp.StatusCode -eq 200) { $apiUp = $true; break }
    } catch {
        # API still starting up; keep polling.
    }
    Write-Host -NoNewline '.'
    Start-Sleep -Seconds 2
    $apiElapsed += 2
}
if (-not $apiUp) {
    Write-Host ''
    throw "ERROR: API health check did not return 200 within ${apiTimeout}s. Check: docker compose logs api"
}
Write-Host " API is up (after ${apiElapsed}s)."

Write-Host ''
Write-Host 'Flyby dev stack is ready:'
Write-Host '  API:   http://localhost:3000   (health: /api/health)'
Write-Host '  DB:    localhost:5432           (flyby/flyby/flyby)'
Write-Host ''
Write-Host 'Stop with:    docker compose down'
Write-Host 'Reset DB:     docker compose down -v; .\scripts\dev-up.ps1'
=======
# Flyby Docker Compose Development Startup Script (PowerShell)
# This script starts the Docker Compose stack and runs migrations

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "Flyby Docker Compose Development Setup" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

Set-Location $RootDir

# Check if docker is available
try {
    $null = docker --version
} catch {
    Write-Host "❌ Docker is not installed. Please install Docker Desktop first." -ForegroundColor Red
    exit 1
}

Write-Host "📦 Starting Docker Compose services..." -ForegroundColor Yellow
docker compose --env-file .env.docker up -d

Write-Host ""
Write-Host "⏳ Waiting for services to be healthy..." -ForegroundColor Yellow
Write-Host ""

# Function to wait for a service to be healthy
function Wait-ForHealth {
    param(
        [string]$ServiceName,
        [string]$DisplayName,
        [int]$MaxAttempts = 30
    )
    
    Write-Host "Waiting for $DisplayName..." -ForegroundColor Cyan
    
    for ($i = 1; $i -le $MaxAttempts; $i++) {
        $status = docker compose ps $ServiceName 2>$null | Select-String -Pattern "healthy" -Quiet
        
        if ($status) {
            Write-Host "✅ $DisplayName is healthy" -ForegroundColor Green
            return $true
        }
        
        if ($i -eq $MaxAttempts) {
            Write-Host "❌ $DisplayName failed to become healthy" -ForegroundColor Red
            docker compose logs $ServiceName
            return $false
        }
        
        Write-Host "  Waiting... ($i/$MaxAttempts)" -ForegroundColor Gray
        Start-Sleep -Seconds 2
    }
}

# Wait for each service
$postgresHealthy = Wait-ForHealth -ServiceName "postgres" -DisplayName "PostgreSQL"
if (-not $postgresHealthy) { exit 1 }

$redisHealthy = Wait-ForHealth -ServiceName "redis" -DisplayName "Redis"
if (-not $redisHealthy) { exit 1 }

$apiHealthy = Wait-ForHealth -ServiceName "api" -DisplayName "API"
if (-not $apiHealthy) { exit 1 }

Write-Host ""
Write-Host "🗄️  Running Prisma migrations..." -ForegroundColor Yellow
docker compose exec -T api npx prisma migrate deploy

Write-Host ""
Write-Host "=========================================" -ForegroundColor Green
Write-Host "✅ Flyby stack is up and running!" -ForegroundColor Green
Write-Host "=========================================" -ForegroundColor Green
Write-Host ""
Write-Host "📍 Services:" -ForegroundColor Cyan
Write-Host "   - API:      http://localhost:3001"
Write-Host "   - Health:   http://localhost:3001/api/health"
Write-Host "   - PostgreSQL: localhost:5432"
Write-Host "   - Redis:    localhost:6379"
Write-Host ""
Write-Host "🛑 To stop: docker compose down"
Write-Host "🔄 To restart: docker compose restart"
Write-Host "📋 To view logs: docker compose logs -f"
Write-Host ""
>>>>>>> fix/incident-deployment-separation
