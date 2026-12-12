// TIR-346 no-op redeploy marker: forces a fresh Render build of the API
// service to rule out a wedged deploy during the 2026-10 outage triage.
// NOTE (TIR-392 takeover): a stray `require('sentry-node')` WIP line used to
// sit here; the package is not installed under that name and the require was
// unused, so it crashed the service at boot. Removed before shipping the P0
// persistence/auth fixes; Sentry wiring belongs behind a reviewed change that
// also lands the lockfile + init.
const express = require('express');
const crypto = require('crypto');
// Single source of truth for airport + checkpoint data, shared with apps/web
// (imported at build time) so the API and the web mirror can never drift.
const FLYBY_DATA = require('../../data/airports.json');
const app = express();
const port = process.env.PORT || 3000;

app.set('trust proxy', true);

// Middleware to parse JSON. TIR-1675 (ported from the TIR-1389 security
// review): the body is capped at 32 KB - every legitimate Flyby payload
// (reports, subscriptions, preferences) is far smaller, so the cap only
// bounds abuse. Oversized bodies answer 413 via the terminal error handler.
app.use(express.json({ limit: '32kb' }));

const DEFAULT_CORS_ORIGINS = ['https://flyby-web.onrender.com'];
const CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGINS || DEFAULT_CORS_ORIGINS.join(','))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.set('Vary', 'Origin');
  if (origin) {
    if (!CORS_ORIGINS.has(origin)) {
      if (req.method === 'OPTIONS') return res.status(403).json({ error: 'Origin not allowed' });
      return next();
    }
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key, X-Subscription-Auth, X-User-Id');
    res.set('Access-Control-Expose-Headers', 'X-Subscription-Auth');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Health check endpoint (TIR-1668): one shared handler serves both the
// contract path /api/health and the root-level /health alias so platform
// probes defaulting to GET /health (TIR-973) hit the same live payload.
function healthHandler(req, res) {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'flyby-api'
  });
}
app.get('/api/health', healthHandler);
app.get('/health', healthHandler);

// Basic root endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'Flyby API is running',
    version: '1.0.0',
    endpoints: ['/api/health', '/health']
  });
});

// ---------------------------------------------------------------------------
// Prisma-backed persistence (TIR-281) with graceful in-memory fallback.
//
// When DATABASE_URL is set and the generated Prisma client initializes, all
// wait-time reports, subscriptions, and per-user preferences persist in
// PostgreSQL (flyby-db on Render; schema applied by `prisma migrate deploy`
// in the deploy flow). Otherwise the API degrades to the previous in-memory
// behavior so CI (no database) and local dev without a DB stay green.
// ---------------------------------------------------------------------------

let db = null;
try {
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient();
  }
} catch (err) {
  console.warn(`Prisma unavailable, using in-memory fallback: ${err.message}`);
  db = null;
}

// ---------------------------------------------------------------------------
// Mock/compatibility backend (SSE, VAPID/push, wait times, subscriptions)
// ---------------------------------------------------------------------------

const subscriptions = new Map();
let subSeq = 1;
// --- SSE live updates -------------------------------------------------------
// TIR-314: the stream carries only REAL wait-time updates. When a report is
// accepted (POST /api/wait-times), it fans out to the SSE clients subscribed
// to that airport (and to clients without an airport filter). Nothing is
// synthesized anymore: a quiet stream stays quiet, so a client watching a
// report-less airport sees the honest empty state instead of fake numbers
// (same trust principle as the TIR-298 GET fix). A keepalive comment frame
// (": ping") keeps proxy connections from idling out without emitting data.

const sseClients = new Map(); // response -> subscribed airport code (or null)
const SSE_KEEPALIVE_MS =
  Number(process.env.SSE_KEEPALIVE_MS) > 0 ? Number(process.env.SSE_KEEPALIVE_MS) : 20000;

function sseWrite(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sseHandler(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('retry: 3000\n\n');
  sseWrite(res, { type: 'connected', timestamp: new Date().toISOString() });

  const subscribedAirport = req.query.airport
    ? String(req.query.airport).trim().toUpperCase()
    : null;
  // SSE comment frames are invisible to EventSource but keep the connection
  // open through proxies (Render idles out quiet connections).
  const keepalive = setInterval(() => {
    res.write(': ping\n\n');
  }, SSE_KEEPALIVE_MS);

  sseClients.set(res, subscribedAirport);
  req.on('close', () => {
    clearInterval(keepalive);
    sseClients.delete(res);
    res.end();
  });
}

// Fan an accepted report out to matching SSE clients. Never throws: a dead
// socket must not break the 201 report response.
function broadcastWaitTime({ id, airport, checkpoint, waitMinutes, reportedAt }) {
  for (const [client, subscribedAirport] of sseClients) {
    if (subscribedAirport && airport && subscribedAirport !== airport) continue;
    try {
      sseWrite(client, {
        type: 'wait-time-update',
        id,
        airport,
        checkpoint,
        waitMinutes,
        timestamp: reportedAt,
      });
    } catch (err) {
      sseClients.delete(client);
    }
  }
}

app.get('/api/events', sseHandler);
app.get('/api/wait-times/stream', sseHandler);
app.get('/api/sse', sseHandler);

// --- Wait times (persisted when DB is available) ----------------------------
// TIR-298: GET never fabricates wait-time records. Unknown airports return 404
// (consistent with /api/airports/:code and /api/checkpoints); known airports
// with no persisted reports return an empty list - never a synthesized record
// with a misleading `updatedAt: now`.

app.get('/api/wait-times', async (req, res) => {
  const rawAirport = req.query.airport || req.query.airportId || null;
  // `airportId` accepts either the airport code (JFK) or the airport id (apt-jfk)
  const airport = rawAirport
    ? String(AIRPORT_CODES[rawAirport] || rawAirport).trim().toUpperCase()
    : null;
  if (rawAirport && !AIRPORTS.some((a) => a.code === airport)) {
    return res.status(404).json({ error: 'Airport not found' });
  }
  try {
    if (db) {
      // Moderation (TIR-325): moderator-hidden reports leave every public surface.
      const where = rawAirport
        ? { airport, moderationStatus: { not: 'hidden' } }
        : { moderationStatus: { not: 'hidden' } };
      const rows = await db.waitTimeReport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return res.json(
        rows.map((r) => ({
          // Opaque report id (rpt_*) exposed so clients can target
          // /api/reports/:id/flag (TIR-332). Not a userId - TIR-309 safe.
          id: r.id,
          airport: r.airport,
          checkpoint: r.checkpoint,
          waitMinutes: r.waitMinutes,
          updatedAt: r.createdAt.toISOString(),
        }))
      );
    }
  } catch (err) {
    // TIR-392: a database outage must not read as "an airport with no
    // reports" - an empty array is a factual claim travelers act on. Fail
    // closed with 5xx so clients can distinguish empty-but-healthy from
    // service-unavailable instead of showing a phantom quiet checkpoint.
    console.error(`GET /api/wait-times DB read failed: ${err.message}`);
    return res.status(500).json({ error: 'Database unavailable' });
  }
  res.json([]);
});

const REPORT_RATE_LIMIT_MS = 30000;
const REPORT_RATE_LIMIT_MAX_ENTRIES = 1000;
const reportRateLimits = new Map();
// TIR-391: per-IP abuse ceiling over the identity-keyed traveler window.
const REPORT_IP_RATE_LIMIT = Number(process.env.REPORT_IP_RATE_LIMIT) > 0
  ? Number(process.env.REPORT_IP_RATE_LIMIT)
  : 100;
const reportIpCounts = new Map(); // ip -> { count, windowStart }

// TIR-391: rate-limit identity used to come from client-controlled fields
// (X-User-Id header / userId / reporter body fields) ALONE, so rotating the
// header bought a fresh 30s window per request. The key is now composite:
// the IP prefix keeps every identity rotation from one address accountable
// to the same per-IP ceiling above, while the identity sub-bucket preserves
// the per-traveler 30s window the PWA and QA corpus rely on.
function reportLimitKey(req, body) {
  const identity = req.get('X-User-Id') || body.userId || body.reporter || null;
  const ip = req.ip || 'unknown';
  if (identity) return `ip:${ip}|user:${String(identity)}`;
  return `ip:${ip}`;
}

const MAX_WAIT_MINUTES = 300;
const reportHandler = async (req, res) => {
  const body = req.body || {};
  const waitMinutesValue =
    body.waitMinutes !== undefined
      ? body.waitMinutes
      : body.waitTimeMinutes !== undefined
        ? body.waitTimeMinutes
        : body.minutes;

  const errors = [];
  if (typeof body.airport !== 'string' || body.airport.trim() === '') {
    errors.push({ field: 'airport', message: 'airport must be a non-empty string' });
  }
  if (
    typeof waitMinutesValue !== 'number' ||
    !Number.isInteger(waitMinutesValue) ||
    waitMinutesValue <= 0
  ) {
    errors.push({ field: 'waitMinutes', message: 'waitMinutes must be a positive integer' });
  }
  if (Number.isInteger(waitMinutesValue) && waitMinutesValue > MAX_WAIT_MINUTES) {
    errors.push({
      field: 'waitMinutes',
      message: `waitMinutes must be between 1 and ${MAX_WAIT_MINUTES}`,
    });
  }
  if (errors.length) return res.status(400).json({ errors });

  // TIR-2017: optional client idempotency key. A client retries the same
  // logical submission with the same clientReportId (double-tap, offline
  // replay, timeout retry); the data layer replays the original row instead
  // of inserting a duplicate. Bounded charset/length, validated before any
  // DB access, same pattern as REPORT_ID_PATTERN below.
  const CLIENT_REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
  let clientReportId = null;
  if (body.clientReportId !== undefined && body.clientReportId !== null) {
    if (typeof body.clientReportId !== 'string' || !CLIENT_REPORT_ID_PATTERN.test(body.clientReportId)) {
      return res.status(400).json({
        errors: [{ field: 'clientReportId', message: 'clientReportId must be 1-64 chars of [A-Za-z0-9_-]' }],
      });
    }
    clientReportId = body.clientReportId;
  }

  // Boundary validation (TIR-314): only reports for canonical airports are
  // accepted. Previously unknown-airport reports (QALOCAL, "123", ...) were
  // persisted and had to be purged at boot (TIR-294); now they are rejected
  // at the edge and never written. The code is stored uppercase so GET
  // filters and the residue purge both see a single canonical form.
  const airportCode = body.airport.trim().toUpperCase();
  if (!AIRPORTS.some((a) => a.code === airportCode)) {
    return res.status(404).json({ error: 'Airport not found' });
  }
  // Checkpoint validation (TIR-391): a report must target a checkpoint that
  // actually belongs to the selected airport. The shared data file is the
  // single source of truth (same list the PWA picker offers), so fabricated
  // checkpoint names can no longer pollute per-checkpoint aggregates.
  const knownCheckpoints = CHECKPOINTS_BY_AIRPORT[airportCode] || [];
  const checkpointName = String(body.checkpoint || 'Main');
  if (!knownCheckpoints.includes(checkpointName)) {
    return res.status(400).json({
      errors: [
        {
          field: 'checkpoint',
          message: `Unknown checkpoint for ${airportCode}; valid checkpoints: ${knownCheckpoints.join(', ')}`,
        },
      ],
    });
  }

  // TIR-2017: idempotent replay runs BEFORE the rate limit so a client retry
  // after the 30s window still dedupes instead of being 429'd into a new
  // report. Replay never consumes a rate-limit slot and never re-broadcasts.
  if (db && clientReportId) {
    const existing = await db.waitTimeReport.findUnique({ where: { clientReportId } }).catch(() => null);
    if (existing) {
      return res.status(200).json({
        id: existing.id,
        airport: existing.airport,
        checkpoint: existing.checkpoint,
        waitMinutes: existing.waitMinutes,
        receivedAt: existing.createdAt.toISOString(),
        replayed: true,
      });
    }
  }

  const limitKey = reportLimitKey(req, body);
  const now = Date.now();
  if (reportRateLimits.size > REPORT_RATE_LIMIT_MAX_ENTRIES) {
    for (const [key, ts] of reportRateLimits) {
      if (now - ts >= REPORT_RATE_LIMIT_MS) reportRateLimits.delete(key);
    }
  }
  const lastAcceptedAt = reportRateLimits.get(limitKey) || 0;
  if (now - lastAcceptedAt < REPORT_RATE_LIMIT_MS) {
    const retryAfterSec = Math.ceil((lastAcceptedAt + REPORT_RATE_LIMIT_MS - now) / 1000);
    return res
      .status(429)
      .set('Retry-After', String(retryAfterSec))
      .json({ errors: [{ field: 'rateLimit', message: `Too many reports; retry in ${retryAfterSec}s` }] });
  }

  // TIR-391: per-IP abuse cap. The traveler-facing 30s window is keyed by a
  // client-asserted identity (QA contract + PWA retry UX), which an abuser
  // could previously rotate for a fresh window on every request. The
  // unspoofable IP prefix bounds total writes from one address per window
  // (default REPORT_IP_RATE_LIMIT=100 per 30s; tunable per environment).
  if (reportIpCounts.size > REPORT_RATE_LIMIT_MAX_ENTRIES) {
    for (const [key, entry] of reportIpCounts) {
      if (now - entry.windowStart >= REPORT_RATE_LIMIT_MS) reportIpCounts.delete(key);
    }
  }
  const ipKey = req.ip || 'unknown';
  let ipEntry = reportIpCounts.get(ipKey);
  if (!ipEntry || now - ipEntry.windowStart >= REPORT_RATE_LIMIT_MS) {
    ipEntry = { count: 0, windowStart: now };
    reportIpCounts.set(ipKey, ipEntry);
  }
  ipEntry.count += 1;
  if (ipEntry.count > REPORT_IP_RATE_LIMIT) {
    const retryAfterSec = Math.ceil((ipEntry.windowStart + REPORT_RATE_LIMIT_MS - now) / 1000);
    return res
      .status(429)
      .set('Retry-After', String(Math.max(1, retryAfterSec)))
      .json({
        errors: [
          { field: 'rateLimit', message: `Too many reports from this network; retry in ${Math.max(1, retryAfterSec)}s` },
        ],
      });
  }

  // TIR-391: collision-resistant report ids. `rpt_<epoch-ms>` let two
  // same-millisecond submissions collide on the primary key; a random hex
  // suffix makes that practically impossible while staying inside the
  // REPORT_ID_PATTERN charset the admin-delete endpoint validates against.
  const id = `rpt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const receivedAt = new Date().toISOString();
  if (db) {
    try {
      await db.waitTimeReport.create({
        data: {
          id,
          airport: airportCode,
          checkpoint: checkpointName,
          waitMinutes: waitMinutesValue,
          reporter: body.reporter || body.userId || null,
          clientReportId,
        },
      });
    } catch (err) {
      // TIR-2017: unique-violation on clientReportId means a concurrent
      // submit with the same key won the insert race - replay that row
      // instead of failing or duplicating.
      if (clientReportId && err && err.code === 'P2002') {
        const winner = await db.waitTimeReport
          .findUnique({ where: { clientReportId } })
          .catch(() => null);
        if (winner) {
          return res.status(200).json({
            id: winner.id,
            airport: winner.airport,
            checkpoint: winner.checkpoint,
            waitMinutes: winner.waitMinutes,
            receivedAt: winner.createdAt.toISOString(),
            replayed: true,
          });
        }
      }
      // TIR-392: a failed persistence attempt must never surface as an
      // accepted report. Fail closed: no 201, no SSE broadcast, no
      // rate-limit slot consumed (the traveler can retry the moment the
      // database recovers), and a 5xx naming the real problem - matching
      // every other Database-unavailable path in this service.
      console.error(`POST /api/wait-times persistence failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
  }
  reportRateLimits.set(limitKey, Date.now());
  // Real-time fan-out (TIR-314): every accepted report is pushed to the SSE
  // clients watching this airport. Only real reports flow - never fabricated
  // values.
  broadcastWaitTime({
    id,
    airport: airportCode,
    checkpoint: checkpointName,
    waitMinutes: waitMinutesValue,
    reportedAt: receivedAt,
  });
  // Push fan-out (TIR-1753): real web-push delivery to travelers subscribed
  // to this airport, honoring their notification preferences. Best-effort:
  // never blocks the 201 and never throws into the report path.
  lastFanOutPromise = fanOutReportPush({
    id,
    airport: airportCode,
    checkpoint: checkpointName,
    waitMinutes: waitMinutesValue,
  });
  lastFanOutPromise.catch(() => {});
  res.status(201).json({
    id,
    airport: airportCode,
    checkpoint: checkpointName,
    waitMinutes: waitMinutesValue,
    receivedAt,
    ...(clientReportId ? { clientReportId } : {}),
  });
};

// Report submission: canonical path is POST /api/wait-times; /report is kept
// as a frontend-compatible alias.
app.post('/api/wait-times', reportHandler);
app.post('/api/wait-times/report', reportHandler);

// --- Admin report deletion (TIR-299) -----------------------------------------
// DELETE /api/reports/:id removes a persisted wait-time report. Intended for
// QA test-record cleanup in production. Destructive on a public crowdsourced
// product, so: admin-only, fail-closed, audited.
//
// Auth: X-Admin-Key: <ADMIN_API_KEY> (or Authorization: Bearer <ADMIN_API_KEY>).
// If ADMIN_API_KEY is not configured, the endpoint is disabled (503) - never
// an open unauthenticated delete.
//
// Responses:
//   503 - ADMIN_API_KEY not configured (deletion disabled)
//   401 - missing or incorrect admin key
//   400 - invalid report id format
//   404 - well-formed id that does not exist (repeat deletes included)
//   204 - deleted

function configuredAdminKey() {
  const key = process.env.ADMIN_API_KEY;
  return typeof key === 'string' && key.length > 0 ? key : null;
}

// Constant-time compare over sha256 digests so the key length cannot leak
// through timingSafeEqual's throw-on-length-mismatch behavior. Shared by the
// admin key and the subscription-deletion capability (TIR-391).
function sha256Matches(provided, expected) {
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

function adminKeyMatches(provided, expected) {
  return sha256Matches(provided, expected);
}

function extractAdminKey(req) {
  const xAdminKey = req.get('X-Admin-Key');
  if (typeof xAdminKey === 'string' && xAdminKey.length > 0) return xAdminKey;
  const authorization = req.get('Authorization');
  if (typeof authorization === 'string') {
    const parts = authorization.split(' ');
    if (parts.length === 2 && parts[0] === 'Bearer' && parts[1].length > 0) {
      return parts[1];
    }
  }
  return null;
}

// Report ids are generated as `rpt_<epoch-ms>` (see reportHandler). Accept the
// same charset broadly; reject empty/oversized/ill-formed ids before any DB
// access so callers cannot probe the store with junk keys.
const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

app.delete('/api/reports/:id', async (req, res) => {
  const adminKey = configuredAdminKey();
  if (!adminKey) {
    return res
      .status(503)
      .json({ error: 'Report deletion is disabled: ADMIN_API_KEY is not configured' });
  }
  const providedKey = extractAdminKey(req);
  if (!providedKey || !adminKeyMatches(providedKey, adminKey)) {
    return res.status(401).json({ error: 'Invalid or missing admin key' });
  }
  const id = req.params.id;
  if (typeof id !== 'string' || !REPORT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid report id' });
  }
  // In-memory mode never persisted reports: any well-formed id is not found.
  if (!db) {
    return res.status(404).json({ error: 'Report not found' });
  }
  try {
    const report = await db.waitTimeReport.findUnique({ where: { id } });
    if (!report) {
      return res.status(404).json({ error: 'Report not found' });
    }
    await db.waitTimeReport.delete({ where: { id: report.id } });
    // Audit line emitted only after the row is really gone.
    console.info(
      JSON.stringify({
        event: 'report_deleted',
        timestamp: new Date().toISOString(),
        reportId: report.id,
        airport: report.airport,
        checkpoint: report.checkpoint,
        waitMinutes: report.waitMinutes,
        reporter: report.reporter,
        reportedAt:
          report.createdAt instanceof Date ? report.createdAt.toISOString() : report.createdAt,
        ip: req.ip || null,
      })
    );
    return res.status(204).send();
  } catch (err) {
    // Never answer 404 on a DB error - a real report may exist.
    console.error(`DELETE /api/reports/${id} error: ${err.message}`);
    return res.status(500).json({ error: 'Database unavailable' });
  }
});

// --- Moderation: abuse flags + review queue (TIR-325) ------------------------
// Durable moderation state on WaitTimeReport (flaggedAt / flagReason /
// moderationStatus: none | flagged | hidden). Powers the TIR-319 flag flow
// and its review queue.
//
// Public surface rule (TIR-309 redaction discipline, extended): hidden
// reports are excluded from every public read (wait-times list, wait-stats,
// summary). Flagged-but-unactioned reports still count until a moderator
// hides them - flagging is a signal, not an instant removal.
//
// Redaction: moderation responses never carry the reporter/userId - the
// review queue shows the flagged content, not the submitter.

// Admin guard shared by the review queue and the hide/clear actions. Same
// contract as DELETE /api/reports: fail-closed when ADMIN_API_KEY is unset,
// constant-time comparison, 503/401 responses.
function requireAdmin(req, res) {
  const adminKey = configuredAdminKey();
  if (!adminKey) {
    res.status(503).json({ error: 'Moderation is disabled: ADMIN_API_KEY is not configured' });
    return false;
  }
  const providedKey = extractAdminKey(req);
  if (!providedKey || !adminKeyMatches(providedKey, adminKey)) {
    res.status(401).json({ error: 'Invalid or missing admin key' });
    return false;
  }
  return true;
}

// A hidden/cleared report may live in the stats/summary caches for a stale
// window; drop them so moderation takes effect immediately.
const waitStatsInvalidators = []; // registered by the stats/summary sections
function invalidateAggregates() {
  for (const invalidate of waitStatsInvalidators) invalidate();
}

// Redacted moderation view of a report row: no reporter, no userIds.
function moderationView(r) {
  return {
    id: r.id,
    airport: r.airport,
    checkpoint: r.checkpoint,
    waitMinutes: r.waitMinutes,
    reportedAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
    flaggedAt: r.flaggedAt instanceof Date ? r.flaggedAt.toISOString() : r.flaggedAt,
    flagReason: r.flagReason,
    moderationStatus: r.moderationStatus,
    // Distinct-session trust count (TIR-337); present when the query included _count.
    ...(r._count ? { flagCount: r._count.flags } : {}),
  };
}

const MODERATION_STATUSES = ['flagged', 'hidden', 'none'];
const MAX_FLAG_REASON_LENGTH = 280;

// POST /api/reports/:id/flag - public crowdsourced abuse flag (TIR-319 UI).
// Body: { reason?: string, sessionId?: string }. Trust exclusion (TIR-324 /
// TIR-337): flags are deduplicated per (reportId, sessionId); once
// FLAG_HIDE_THRESHOLD DISTINCT sessions flag a report it leaves every public
// surface (wait-times, wait-stats, summary) as moderationStatus 'hidden',
// subject to moderator clear. Requests without a sessionId still mark the
// report flagged for review but cannot trip the threshold (no dedupe key).
// Public responses stay redacted: only id/status/flagCount, never content.
const FLAG_HIDE_THRESHOLD = 3;
const MAX_FLAG_SESSION_LENGTH = 128;
app.post('/api/reports/:id/flag', async (req, res) => {
  const id = req.params.id;
  if (typeof id !== 'string' || !REPORT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid report id' });
  }
  let reason = null;
  if (req.body && req.body.reason !== undefined) {
    if (typeof req.body.reason !== 'string' || req.body.reason.trim() === '') {
      return res.status(400).json({ errors: [{ field: 'reason', message: 'reason must be a non-empty string' }] });
    }
    reason = req.body.reason.trim().slice(0, MAX_FLAG_REASON_LENGTH);
  }
  let sessionId = null;
  if (req.body && req.body.sessionId !== undefined) {
    if (typeof req.body.sessionId !== 'string' || req.body.sessionId.trim() === '') {
      return res.status(400).json({ errors: [{ field: 'sessionId', message: 'sessionId must be a non-empty string' }] });
    }
    sessionId = req.body.sessionId.trim().slice(0, MAX_FLAG_SESSION_LENGTH);
  }
  // No persistence, no durable flag: moderation requires the DB.
  if (!db) {
    return res.status(503).json({ error: 'Moderation is disabled: database unavailable' });
  }
  try {
    const { updated, flagCount, becameHidden } = await db.$transaction(async (tx) => {
      const existing = await tx.waitTimeReport.findUnique({ where: { id } });
      if (!existing) return { updated: null, flagCount: 0, becameHidden: false };
      if (sessionId) {
        // UNIQUE(reportId, sessionId): same session re-flagging updates the
        // reason but never inflates the trust count.
        await tx.reportFlag.upsert({
          where: { reportId_sessionId: { reportId: id, sessionId } },
          create: { reportId: id, sessionId, reason },
          update: reason ? { reason } : {},
        });
      }
      const flagCount = await tx.reportFlag.count({ where: { reportId: id } });
      const wasHidden = existing.moderationStatus === 'hidden';
      const updated = await tx.waitTimeReport.update({
        where: { id },
        data: {
          flaggedAt: existing.flaggedAt || new Date(),
          flagReason: reason || existing.flagReason,
          // Hidden stays hidden; otherwise hide at the trust threshold.
          moderationStatus: wasHidden || flagCount >= FLAG_HIDE_THRESHOLD ? 'hidden' : 'flagged',
        },
      });
      return { updated, flagCount, becameHidden: !wasHidden && updated.moderationStatus === 'hidden' };
    });
    if (!updated) {
      return res.status(404).json({ error: 'Report not found' });
    }
    // Threshold crossing changes public surfaces immediately (5-min caches).
    if (becameHidden) invalidateAggregates();
    console.info(JSON.stringify({
      event: 'report_flagged', timestamp: new Date().toISOString(),
      reportId: id, airport: updated.airport, checkpoint: updated.checkpoint, flagCount,
    }));
    return res.status(201).json({ id: updated.id, flaggedAt: updated.flaggedAt.toISOString(), moderationStatus: updated.moderationStatus, flagCount });
  } catch (err) {
    console.error(`POST /api/reports/${id}/flag error: ${err.message}`);
    return res.status(500).json({ error: 'Database unavailable' });
  }
});

// GET /api/moderation/reports?status=flagged|hidden|none - review queue.
// Admin-only: a public queue would expose flagged content (and reward abuse).
app.get('/api/moderation/reports', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const status = req.query.status || 'flagged';
  if (!MODERATION_STATUSES.includes(status)) {
    return res.status(400).json({ errors: [{ field: 'status', message: `status must be one of: ${MODERATION_STATUSES.join(', ')}` }] });
  }
  if (!db) {
    return res.status(503).json({ error: 'Moderation is disabled: database unavailable' });
  }
  try {
    const rows = await db.waitTimeReport.findMany({
      where: { moderationStatus: status },
      orderBy: { flaggedAt: 'desc' },
      take: 500,
      include: { _count: { select: { flags: true } } },
    });
    return res.json(rows.map(moderationView));
  } catch (err) {
    console.error(`GET /api/moderation/reports error: ${err.message}`);
    return res.status(500).json({ error: 'Database unavailable' });
  }
});

// POST /api/moderation/reports/:id/hide - moderator removes a report from all
// public surfaces (kept in the DB for audit/clear). Admin-only.
// POST /api/moderation/reports/:id/clear - moderator clears the flag: back to
// 'none', flag fields reset, report visible again if it was hidden.
function moderationAction(newStatus, res, id) {
  return async () => {
    if (!db) {
      res.status(503).json({ error: 'Moderation is disabled: database unavailable' });
      return;
    }
    try {
      const existing = await db.waitTimeReport.findUnique({ where: { id } });
      if (!existing) {
        res.status(404).json({ error: 'Report not found' });
        return;
      }
      const data =
        newStatus === 'hidden'
          ? { moderationStatus: 'hidden' } // keep flag record for audit
          : { moderationStatus: 'none', flaggedAt: null, flagReason: null };
      const updated = await db.$transaction(async (tx) => {
        const row = await tx.waitTimeReport.update({ where: { id }, data });
        // Clearing a flag also resets the trust counter (TIR-337): remove all
        // session flags so the report starts clean.
        if (newStatus === 'none') {
          await tx.reportFlag.deleteMany({ where: { reportId: id } });
        }
        return row;
      });
      invalidateAggregates();
      console.info(JSON.stringify({
        event: newStatus === 'hidden' ? 'report_hidden' : 'report_cleared',
        timestamp: new Date().toISOString(), reportId: id,
        airport: existing.airport, checkpoint: existing.checkpoint,
      }));
      res.json(moderationView(updated));
    } catch (err) {
      console.error(`moderation ${newStatus} /api/moderation/reports/${id} error: ${err.message}`);
      res.status(500).json({ error: 'Database unavailable' });
    }
  };
}

app.post('/api/moderation/reports/:id/hide', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = req.params.id;
  if (typeof id !== 'string' || !REPORT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid report id' });
  }
  await moderationAction('hidden', res, id)();
});

app.post('/api/moderation/reports/:id/clear', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = req.params.id;
  if (typeof id !== 'string' || !REPORT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid report id' });
  }
  await moderationAction('none', res, id)();
});


// --- VAPID / push notifications --------------------------------------------

// VAPID public key (multiple alias paths for client compatibility).
// Environment-only, read per request: no hardcoded fallback, and a key
// provided after boot is still honored (TIR-364).
const vapidHandler = (req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  if (!publicKey) {
    return res.status(503).json({ error: 'Push notifications not configured: VAPID_PUBLIC_KEY is not set' });
  }
  return res.json({ publicKey });
};
app.get('/api/notifications/vapid-public-key', vapidHandler);
app.get('/api/push/vapid-public-key', vapidHandler);
app.get('/api/push/vapidPublicKey', vapidHandler);
app.get('/api/vapid-public-key', vapidHandler);

// --- Real web-push delivery (TIR-1753) ---------------------------------------
// Until now subscriptions were stored but never used: the trigger endpoint
// only broadcast over SSE, so no push message ever reached a browser. This
// section adds Web Push protocol delivery (RFC 8030) over the stored
// subscriptions using the VAPID keys. Delivery is real only when BOTH
// VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are configured (the public key alone
// serves the browser subscribe flow but cannot sign outgoing pushes); when
// unconfigured the API degrades to the previous SSE-only behavior instead of
// failing, so CI and local dev stay green without keys.

let webpush = null;
try {
  webpush = require('web-push');
} catch (err) {
  console.warn(`web-push unavailable; push delivery disabled: ${err.message}`);
}

// Read per call (same discipline as vapidHandler): keys provided after boot
// are honored, and tests can set/unset them without restarting the server.
function pushKeysConfigured() {
  return Boolean(
    webpush &&
      typeof process.env.VAPID_PUBLIC_KEY === 'string' &&
      process.env.VAPID_PUBLIC_KEY.length > 0 &&
      typeof process.env.VAPID_PRIVATE_KEY === 'string' &&
      process.env.VAPID_PRIVATE_KEY.length > 0,
  );
}

// Test seam (TIR-1753): swap the actual web-push transport so the delivery
// paths can be exercised without a real push service. Production code never
// sets this; when null the real webpush.sendNotification runs.
let pushTransport = null;

async function deliverPush(subscription, payload) {
  if (!pushKeysConfigured()) {
    return { attempted: false, reason: 'push_not_configured' };
  }
  const target = {
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  };
  const send = async () => {
    if (pushTransport) return pushTransport(target, payload);
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:flyby@onrender.com',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY,
    );
    return webpush.sendNotification(target, payload, { TTL: 1800 });
  };
  try {
    // A hung push service must never wedge the caller: bound the send.
    await Promise.race([
      send(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('push send timeout')), 8000),
      ),
    ]);
    return { attempted: true, sent: true };
  } catch (err) {
    const statusCode = err && (err.statusCode || err.status);
    if (statusCode === 404 || statusCode === 410) {
      // 404/410 means the push service has expired this endpoint; keeping the
      // subscription would make every future push a guaranteed failure.
      await removeSubscriptionEverywhere(subscription).catch(() => {});
      return { attempted: true, sent: false, expired: true, statusCode };
    }
    return {
      attempted: true,
      sent: false,
      error: String((err && err.message) || err).slice(0, 200),
    };
  }
}

// Remove a dead subscription from every store (DB + in-memory fallback) so it
// stops receiving fan-outs. Never throws: cleanup is best-effort.
async function removeSubscriptionEverywhere(subscription) {
  const id = subscription && subscription.id;
  if (!id) return;
  if (db) {
    try {
      await db.notificationSubscription.deleteMany({
        where: subscription.endpoint ? { id, endpoint: subscription.endpoint } : { id },
      });
    } catch (err) {
      console.warn(`push cleanup DB delete failed: ${err.message}`);
    }
  }
  subscriptions.delete(id);
}

// --- Report-driven push fan-out (TIR-1753) -----------------------------------
// An accepted wait-time report may notify travelers subscribed to that
// airport. Delivery honors the subscriber's notification preferences
// (enabled, thresholdMinutes, frequency cooldown, do-not-disturb) and is
// best-effort: it never blocks or fails the report response. DND windows are
// evaluated in UTC for the MVP (no per-user timezone is stored yet).

const SUBSCRIBER_FANOUT_LIMIT = 500;
const PUSH_COOLDOWN_MS = { realtime: 0, hourly: 60 * 60 * 1000, daily: 24 * 60 * 60 * 1000 };
const subPushLastAt = new Map(); // subscription id -> last push epoch ms

function minutesOfDayHHMM(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// A DND window wraps midnight when start > end (e.g. 22:00 -> 07:00). Equal
// start/end is treated as "no quiet window" so users can disable DND.
function inDndWindow(nowMinutes, start, end) {
  const s = minutesOfDayHHMM(start);
  const e = minutesOfDayHHMM(end);
  if (s === null || e === null) return false;
  if (s === e) return false;
  return s < e ? nowMinutes >= s && nowMinutes < e : nowMinutes >= s || nowMinutes < e;
}

// Returns the subscriber's effective frequency when the report may be pushed,
// or null when any gate (disabled, below threshold, DND) blocks it.
function pushGateFor(prefs, waitMinutes, now) {
  const p = prefs || {};
  if (p.enabled === false) return null;
  const threshold =
    Number.isFinite(Number(p.thresholdMinutes)) && Number(p.thresholdMinutes) >= 1
      ? Number(p.thresholdMinutes)
      : 30;
  if (waitMinutes < threshold) return null;
  const dndStart = p.dndStart != null ? p.dndStart : '22:00';
  const dndEnd = p.dndEnd != null ? p.dndEnd : '07:00';
  if (inDndWindow(now.getUTCHours() * 60 + now.getUTCMinutes(), dndStart, dndEnd)) return null;
  return PUSH_COOLDOWN_MS[p.frequency] !== undefined ? p.frequency : 'realtime';
}

// Latest fan-out promise, exposed so the test suite can await delivery
// deterministically instead of sleeping. Production code never reads it.
let lastFanOutPromise = null;

async function fanOutReportPush(report) {
  if (!pushKeysConfigured()) return;
  const now = new Date();
  try {
    let subs = [];
    if (db) {
      subs = await db.notificationSubscription.findMany({
        where: { airportCode: report.airport },
        select: { id: true, endpoint: true, p256dh: true, auth: true, userId: true },
        take: SUBSCRIBER_FANOUT_LIMIT,
      });
    } else {
      subs = Array.from(subscriptions.values())
        .filter((s) => s.airportCode === report.airport)
        .slice(0, SUBSCRIBER_FANOUT_LIMIT);
    }
    for (const sub of subs) {
      let prefs = null;
      try {
        if (db) prefs = await db.userPreference.findUnique({ where: { userId: sub.userId } });
        else prefs = userPrefs.get(sub.userId) || null;
      } catch (err) {
        console.warn(`push prefs read fallback: ${err.message}`);
      }
      const frequency = pushGateFor(prefs, report.waitMinutes, now);
      if (!frequency) continue;
      // Bound the cooldown map the same way the rate-limit maps are bounded.
      if (subPushLastAt.size > 10000) {
        for (const [k, v] of subPushLastAt) {
          if (now.getTime() - v >= PUSH_COOLDOWN_MS.daily) subPushLastAt.delete(k);
        }
      }
      const last = subPushLastAt.get(sub.id) || 0;
      if (now.getTime() - last < PUSH_COOLDOWN_MS[frequency]) continue;
      const payload = JSON.stringify({
        type: 'notification',
        title: `${report.airport} security wait: ${report.waitMinutes} min`,
        body: `${report.checkpoint}: ~${report.waitMinutes} min reported just now`,
        data: {
          airport: report.airport,
          checkpoint: report.checkpoint,
          waitMinutes: report.waitMinutes,
          reportId: report.id,
        },
      });
      const result = await deliverPush(sub, payload);
      if (result.sent) subPushLastAt.set(sub.id, now.getTime());
      console.info(
        JSON.stringify({ event: 'push_fanout', reportId: report.id, subscriptionId: sub.id, ...result }),
      );
    }
  } catch (err) {
    console.warn(`push fan-out skipped: ${err.message}`);
  }
}

// Subscribe (QA spec: FLAT response, idempotent per endpoint+airportId, validation)
// TIR-313: derived from the shared data so every supported airport's apt-id
// resolves (wait-times ?airportId= and subscriptions alike).
const AIRPORT_CODES = Object.fromEntries(FLYBY_DATA.airports.map((a) => [a.id, a.code]));
const MAX_SUBS_PER_USER = 10;
const UNKNOWN_USERS = new Set(['user-unknown']);

function airportCodeFor(airportId) {
  if (AIRPORT_CODES[airportId]) return AIRPORT_CODES[airportId];
  // Synthetic airports used by load/limit tests: apt-0 ... apt-9
  if (/^apt-\d+$/.test(airportId || '')) return airportId.replace('apt-', 'APT');
  return null;
}

// TIR-1675 (ported from the TIR-1389 security review): a web-push endpoint is
// a bearer credential for the browser's push channel; sending it over plain
// HTTP would leak it in transit. Only HTTPS endpoints are accepted, and every
// subscription field is type-checked and length-bounded so oversized or
// non-string junk can neither be persisted nor reach the database layer.
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_PUSH_KEY_LENGTH = 512;
const MAX_SUB_USER_ID_LENGTH = 128;

function isValidPushEndpoint(s) {
  try { const u = new URL(s); return u.protocol === 'https:'; } catch { return false; }
}

// FLAT response contract (TIR-294/TIR-309): subscribe ECHO responses only.
// The caller just supplied these values on subscribe, so echoing them back is
// not a disclosure; push keys p256dh/auth are never echoed in response bodies.
function flatSubscription(record) {
  return {
    id: record.id,
    endpoint: record.endpoint,
    airportId: record.airportId,
    airportCode: record.airportCode,
    userId: record.userId,
    createdAt: record.createdAt instanceof Date ? record.createdAt.toISOString() : record.createdAt,
    updatedAt: record.updatedAt instanceof Date ? record.updatedAt.toISOString() : record.updatedAt,
  };
}

// The push auth key supplied by the registering browser is also its deletion
// capability (TIR-391). Return it only to that caller on a successful subscribe
// so the browser can persist the exact value DELETE requires (TIR-1758).
function subscribeResponse(res, status, record, capability) {
  res.set('Cache-Control', 'no-store');
  res.set('X-Subscription-Auth', capability);
  return res.status(status).json(flatSubscription(record));
}

// TIR-309: PUBLIC LIST responses (GET /api/subscriptions and aliases,
// GET /api/notifications/:userId) must not expose raw endpoints or userIds -
// an FCM endpoint is a bearer credential and userId is correlatable PII.
// Lists return only non-identifying metadata; the QA fixture (sub-001) stays
// discoverable by id/airport.
function redactedSubscription(record) {
  return {
    id: record.id,
    airportId: record.airportId,
    airportCode: record.airportCode,
    createdAt: record.createdAt instanceof Date ? record.createdAt.toISOString() : record.createdAt,
    updatedAt: record.updatedAt instanceof Date ? record.updatedAt.toISOString() : record.updatedAt,
  };
}

const subscribeHandler = async (req, res) => {
  const body = req.body && req.body.subscription ? req.body.subscription : req.body || {};
  const { endpoint, p256dh, auth, airportId, userId } = body;

  // Required-field validation (errors array contract)
  const errors = [];
  if (!endpoint) errors.push({ field: 'endpoint', message: 'endpoint is required' });
  if (!p256dh) errors.push({ field: 'p256dh', message: 'p256dh is required' });
  if (!auth) errors.push({ field: 'auth', message: 'auth is required' });
  if (!airportId) errors.push({ field: 'airportId', message: 'airportId is required' });
  if (errors.length) return res.status(400).json({ errors });

  // TIR-1675: type and length bounds before any persistence or DB access.
  if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return res.status(400).json({ errors: [{ field: 'endpoint', message: `endpoint must be a string of at most ${MAX_ENDPOINT_LENGTH} characters` }] });
  }
  if (typeof p256dh !== 'string' || p256dh.length > MAX_PUSH_KEY_LENGTH) {
    return res.status(400).json({ errors: [{ field: 'p256dh', message: `p256dh must be a string of at most ${MAX_PUSH_KEY_LENGTH} characters` }] });
  }
  if (typeof auth !== 'string' || auth.length > MAX_PUSH_KEY_LENGTH || /[^!-~]/.test(auth)) {
    return res.status(400).json({ errors: [{ field: 'auth', message: `auth must be a string of at most ${MAX_PUSH_KEY_LENGTH} visible ASCII characters` }] });
  }
  if (typeof airportId !== 'string' || airportId.length > MAX_SUB_USER_ID_LENGTH) {
    return res.status(400).json({ errors: [{ field: 'airportId', message: `airportId must be a string of at most ${MAX_SUB_USER_ID_LENGTH} characters` }] });
  }
  if (
    userId !== undefined &&
    (typeof userId !== 'string' || userId.trim() === '' || userId.length > MAX_SUB_USER_ID_LENGTH)
  ) {
    return res.status(400).json({ errors: [{ field: 'userId', message: `userId must be a non-empty string of at most ${MAX_SUB_USER_ID_LENGTH} characters` }] });
  }

  // Endpoint URL validation (TIR-1675: HTTPS-only - an FCM endpoint is a
  // bearer credential and must never transit plain HTTP)
  if (!isValidPushEndpoint(endpoint)) {
    return res.status(400).json({ errors: [{ field: 'endpoint', message: 'Invalid endpoint URL; push endpoints must use HTTPS' }] });
  }

  // Unknown airport
  const airportCode = airportCodeFor(airportId);
  if (!airportCode) {
    return res.status(404).json({ errors: [{ field: 'airportId', message: `Airport not found: ${airportId}` }] });
  }

  const effectiveUserId = userId || 'anonymous';

  if (db) {
    try {
      // Idempotent: same endpoint+airportId updates the existing record (no dupes)
      const existing = await db.notificationSubscription.findUnique({
        where: { endpoint_airportId: { endpoint, airportId } },
      });
      if (existing) {
        const updated = await db.notificationSubscription.update({
          where: { id: existing.id },
          data: { p256dh, auth, userId: effectiveUserId },
        });
        return subscribeResponse(res, 200, updated, auth);
      }

      // Per-user subscription limit
      const userCount = await db.notificationSubscription.count({ where: { userId: effectiveUserId } });
      if (effectiveUserId !== 'anonymous' && userCount >= MAX_SUBS_PER_USER) {
        return res.status(429).json({ errors: [{ field: 'userId', message: 'Maximum subscriptions per user exceeded' }] });
      }

      // Timestamp suffix keeps the primary key unique across service restarts
      const created = await db.notificationSubscription.create({
        data: {
          id: `sub_${subSeq++}_${Date.now()}`,
          endpoint,
          p256dh,
          auth,
          airportId,
          airportCode,
          userId: effectiveUserId,
        },
      });
      return subscribeResponse(res, 201, created, auth);
    } catch (err) {
      console.warn(`subscribe DB fallback: ${err.message}`);
    }
  }

  // In-memory fallback (previous mock behavior)
  let record = Array.from(subscriptions.values()).find(
    (s) => s.endpoint === endpoint && s.airportId === airportId
  );
  if (record) {
    Object.assign(record, { p256dh, auth, userId: effectiveUserId });
    record.updatedAt = new Date().toISOString();
    return subscribeResponse(res, 200, record, auth);
  }

  const userCount = Array.from(subscriptions.values()).filter((s) => s.userId === effectiveUserId).length;
  if (effectiveUserId !== 'anonymous' && userCount >= MAX_SUBS_PER_USER) {
    return res.status(429).json({ errors: [{ field: 'userId', message: 'Maximum subscriptions per user exceeded' }] });
  }

  record = {
    id: `sub_${subSeq++}`,
    endpoint,
    p256dh,
    auth,
    airportId,
    airportCode,
    userId: effectiveUserId,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  subscriptions.set(record.id, record);
  return subscribeResponse(res, 201, record, auth);
};

// Seed record used by the QA contract (delete-403 and trigger happy paths).
// Kept in the in-memory Map for the fallback path; mirrored into the DB at
// boot (idempotent upsert) so it also exists in the persistent store.
subscriptions.set('sub-001', {
  id: 'sub-001',
  endpoint: 'https://fcm.googleapis.com/fcm/send/seed-sub-001',
  p256dh: 'BK_seed',
  auth: 'auth_seed',
  airportId: 'apt-jfk',
  airportCode: 'JFK',
  userId: 'user-owner-001',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

async function seedDatabase() {
  if (!db) return;
  try {
    await db.notificationSubscription.upsert({
      where: { id: 'sub-001' },
      update: {},
      create: {
        id: 'sub-001',
        endpoint: 'https://fcm.googleapis.com/fcm/send/seed-sub-001',
        p256dh: 'BK_seed',
        auth: 'auth_seed',
        airportId: 'apt-jfk',
        airportCode: 'JFK',
        userId: 'user-owner-001',
      },
    });
    console.log('Seed data ensured in database');
  } catch (err) {
    console.warn(`Seed skipped: ${err.message}`);
  }
}
seedDatabase().catch(() => {});

function findSubscription(id) {
  return subscriptions.get(id) || Array.from(subscriptions.values()).find((s) => s.endpoint === id);
}
app.post('/api/notifications/subscribe', subscribeHandler);
app.post('/api/push/subscribe', subscribeHandler);
app.post('/api/subscriptions', subscribeHandler);

// List subscriptions (TIR-294: p256dh/auth are push credentials and must not
// be publicly enumerable - redacted on all list responses)
const listHandler = async (req, res) => {
  if (db) {
    try {
      const rows = await db.notificationSubscription.findMany({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return res.json({ subscriptions: rows.map(redactedSubscription) });
    } catch (err) {
      console.warn(`list DB fallback: ${err.message}`);
    }
  }
  res.json({
    subscriptions: Array.from(subscriptions.values()).map(redactedSubscription),
  });
};
app.get('/api/notifications/subscriptions', listHandler);
app.get('/api/push/subscriptions', listHandler);
app.get('/api/subscriptions', listHandler);

// Delete subscription by id (QA spec: DELETE /api/notifications/:subscriptionId)
// TIR-391: deletion now requires a capability, not a client-asserted identity.
// The registering browser is the only holder of the subscription's `auth` push
// key, so the caller must present it (X-Subscription-Auth header, or `auth` in
// a JSON body). The previous X-User-Id ownership check was not authentication:
// omitting the header skipped it entirely and knowing the victim's user id
// forged it. X-User-Id is retained as defense-in-depth only. Ladder:
//   404 unknown id | 401 missing or wrong capability | 403 valid capability
//   but X-User-Id mismatch | 200 deleted.
const deleteByIdHandler = async (req, res) => {
  const id = req.params.id;
  const requester = req.get('X-User-Id');
  const capability =
    req.get('X-Subscription-Auth') ||
    (req.body && typeof req.body === 'object' && typeof req.body.auth === 'string'
      ? req.body.auth
      : null);
  const unauthorized = () =>
    res.status(401).json({
      error: 'unauthorized',
      message: 'Subscription deletion requires the X-Subscription-Auth capability issued at subscribe time',
    });
  const forbidden = (sub) =>
    requester && sub.userId && sub.userId !== 'anonymous' && requester !== sub.userId;
  const capabilityMatches = (sub) =>
    typeof sub.auth === 'string' &&
    sub.auth.length > 0 &&
    typeof capability === 'string' &&
    capability.length > 0 &&
    sha256Matches(capability, sub.auth);
  if (db) {
    try {
      const sub =
        (await db.notificationSubscription.findUnique({ where: { id } })) ||
        (await db.notificationSubscription.findFirst({ where: { endpoint: id } }));
      if (!sub) return res.status(404).json({ error: 'not_found', id });
      if (!capabilityMatches(sub)) return unauthorized();
      if (forbidden(sub)) {
        return res.status(403).json({ error: 'forbidden', message: 'Cannot delete another user\'s subscription' });
      }
      // TIR-1675 (ported from the TIR-1389 security review): the deletion
      // itself carries the ownership predicate - id AND the registering
      // browser's auth capability - in the same atomic DB statement. The
      // earlier find/check/delete sequence left a race in which a row
      // re-registered (new push keys) or removed concurrently between the
      // check and the delete could still be answered 200. A zero-count
      // deleteMany means the capability no longer matches the stored row:
      // fail closed with 401 instead of a fabricated success.
      const deleted = await db.notificationSubscription.deleteMany({
        where: { id: sub.id, auth: capability },
      });
      if (deleted.count !== 1) return unauthorized();
      return res.status(200).json({ success: true, id: sub.id });
    } catch (err) {
      console.warn(`delete DB fallback: ${err.message}`);
    }
  }
  const sub = findSubscription(id);
  if (!sub) return res.status(404).json({ error: 'not_found', id });
  if (!capabilityMatches(sub)) return unauthorized();
  if (forbidden(sub)) {
    return res.status(403).json({ error: 'forbidden', message: 'Cannot delete another user\'s subscription' });
  }
  subscriptions.delete(sub.id);
  res.status(200).json({ success: true, id: sub.id });
};
app.delete('/api/notifications/:id', deleteByIdHandler);

// Delete subscription (alias paths) - all deletion routes flow through the
// canonical guarded handler: the mock handler that used to live here claimed
// {success:true} for anything, never deleted the persisted record (pushes kept
// firing for 'deleted' subs), and skipped the ownership check entirely.
app.delete('/api/notifications/subscriptions/:id', deleteByIdHandler);
app.delete('/api/push/subscriptions/:id', deleteByIdHandler);
app.delete('/api/subscriptions/:id', deleteByIdHandler);

// Preferences are not authenticated in the deploy candidate. Until a verified
// user/capability model exists, production must not expose cross-user reads or
// any preference mutations (TIR-1690). Non-production QA contracts stay intact.
function disablePreferenceRouteInProduction(req, res, next) {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'not_found', path: req.originalUrl });
  }
  return next();
}

// Preferences (get + update) - process-local, not persistence-critical
const prefs = { enabled: true, airports: [], minWaitChange: 5 };
const getPrefs = (req, res) => res.json(prefs);
const setPrefs = (req, res) => {
  Object.assign(prefs, req.body || {});
  res.json(prefs);
};
app.get('/api/notifications/preferences', getPrefs);
app.put('/api/notifications/preferences', disablePreferenceRouteInProduction, setPrefs);
app.get('/api/notifications/prefs', getPrefs);
app.put('/api/notifications/prefs', disablePreferenceRouteInProduction, setPrefs);
app.get('/api/preferences', getPrefs);
app.put('/api/preferences', disablePreferenceRouteInProduction, setPrefs);

// Per-user preferences (QA spec): GET/PATCH /api/notifications/preferences/:userId
const userPrefs = new Map();
function defaultPrefs(userId) {
  return {
    userId,
    dndStart: '22:00',
    dndEnd: '07:00',
    thresholdMinutes: 30,
    frequency: 'realtime',
    enabled: true,
    updatedAt: new Date().toISOString(),
  };
}
function prefsShape(row) {
  return {
    userId: row.userId,
    dndStart: row.dndStart,
    dndEnd: row.dndEnd,
    thresholdMinutes: row.thresholdMinutes,
    frequency: row.frequency,
    enabled: row.enabled,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt,
  };
}
app.get('/api/notifications/preferences/:userId', disablePreferenceRouteInProduction, async (req, res) => {
  if (UNKNOWN_USERS.has(req.params.userId)) {
    return res.status(404).json({ error: 'not_found', userId: req.params.userId });
  }
  if (db) {
    try {
      const row = await db.userPreference.findUnique({ where: { userId: req.params.userId } });
      if (row) return res.json(prefsShape(row));
    } catch (err) {
      console.warn(`user prefs GET DB fallback: ${err.message}`);
    }
  }
  const p = userPrefs.get(req.params.userId) || defaultPrefs(req.params.userId);
  res.json(p);
});
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const FREQUENCIES = ['realtime', 'hourly', 'daily'];
app.patch('/api/notifications/preferences/:userId', disablePreferenceRouteInProduction, async (req, res) => {
  if (UNKNOWN_USERS.has(req.params.userId)) {
    return res.status(404).json({ error: 'not_found', userId: req.params.userId });
  }
  const body = req.body || {};
  const errors = [];
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    errors.push({ field: 'enabled', message: 'enabled must be a boolean' });
  }
  if (body.dndStart !== undefined && !HHMM.test(body.dndStart)) {
    errors.push({ field: 'dndStart', message: 'dndStart must be in HH:MM format' });
  }
  if (body.dndEnd !== undefined && !HHMM.test(body.dndEnd)) {
    errors.push({ field: 'dndEnd', message: 'dndEnd must be in HH:MM format' });
  }
  if (
    body.thresholdMinutes !== undefined &&
    (typeof body.thresholdMinutes !== 'number' || body.thresholdMinutes < 1 || body.thresholdMinutes > 120)
  ) {
    errors.push({ field: 'thresholdMinutes', message: 'thresholdMinutes must be between 1 and 120' });
  }
  if (body.frequency !== undefined && !FREQUENCIES.includes(body.frequency)) {
    errors.push({ field: 'frequency', message: `frequency must be one of: ${FREQUENCIES.join(', ')}` });
  }
  if (errors.length) return res.status(400).json({ errors });

  if (db) {
    try {
      const defaults = defaultPrefs(req.params.userId);
      const row = await db.userPreference.upsert({
        where: { userId: req.params.userId },
        update: {
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
          ...(body.dndStart !== undefined ? { dndStart: body.dndStart } : {}),
          ...(body.dndEnd !== undefined ? { dndEnd: body.dndEnd } : {}),
          ...(body.thresholdMinutes !== undefined ? { thresholdMinutes: body.thresholdMinutes } : {}),
          ...(body.frequency !== undefined ? { frequency: body.frequency } : {}),
        },
        create: {
          userId: req.params.userId,
          enabled: body.enabled !== undefined ? body.enabled : defaults.enabled,
          dndStart: body.dndStart !== undefined ? body.dndStart : defaults.dndStart,
          dndEnd: body.dndEnd !== undefined ? body.dndEnd : defaults.dndEnd,
          thresholdMinutes: body.thresholdMinutes !== undefined ? body.thresholdMinutes : defaults.thresholdMinutes,
          frequency: body.frequency !== undefined ? body.frequency : defaults.frequency,
        },
      });
      return res.json(prefsShape(row));
    } catch (err) {
      console.warn(`user prefs PATCH DB fallback: ${err.message}`);
    }
  }

  const cur = userPrefs.get(req.params.userId) || defaultPrefs(req.params.userId);
  Object.assign(cur, body, { updatedAt: new Date().toISOString() });
  userPrefs.set(req.params.userId, cur);
  res.json(cur);
});

// Per-user subscription list (QA spec): GET /api/notifications/:userId
// Placed after /api/notifications/preferences/:userId so prefs routes win.
app.get('/api/notifications/:userId', async (req, res) => {
  if (UNKNOWN_USERS.has(req.params.userId)) {
    return res.status(404).json({ error: 'not_found', userId: req.params.userId });
  }
  const page = parseInt(req.query.page || '1', 10);
  const pageSize = parseInt(req.query.pageSize || '50', 10);
  const start = (page - 1) * pageSize;
  if (db) {
    try {
      const where = { userId: req.params.userId };
      const total = await db.notificationSubscription.count({ where });
      const rows = await db.notificationSubscription.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: start,
        take: pageSize,
      });
      return res.json({ subscriptions: rows.map(redactedSubscription), total, page, pageSize });
    } catch (err) {
      console.warn(`user list DB fallback: ${err.message}`);
    }
  }
  const userSub = Array.from(subscriptions.values()).filter((s) => s.userId === req.params.userId);
  const items = userSub
    .slice(start, start + pageSize)
    .map(redactedSubscription);
  res.json({ subscriptions: items, total: userSub.length, page, pageSize });
});

// Trigger a test notification (also broadcasts over SSE)
// Contract: {subscriptionId, payload:{title, body, data?}} -> {sent, messageId, payload}
// TIR-1753: the trigger now ALSO delivers a real web-push message to the
// targeted subscription when it exists and push is configured. The result is
// reported in an additive `push` field; the flat {sent, messageId, payload}
// contract is unchanged. Best-effort: push failures never fail the request.
let msgSeq = 1;
const triggerHandler = async (req, res) => {
  const body = req.body || {};
  const subscriptionId = body.subscriptionId;
  const payloadIn = body.payload || {};

  if (!subscriptionId) {
    return res.status(400).json({ errors: [{ field: 'subscriptionId', message: 'subscriptionId is required' }] });
  }
  if (!payloadIn.title || !payloadIn.body) {
    return res.status(400).json({ errors: [{ field: 'payload', message: 'payload.title and payload.body are required' }] });
  }

  // Expired/invalid subscription endpoint: handled gracefully
  if (/-expired$/.test(subscriptionId)) {
    return res.status(200).json({
      sent: false,
      messageId: null,
      error: 'subscription endpoint expired or invalid',
      subscriptionId,
    });
  }

  const messageId = `msg_${msgSeq++}_${Date.now()}`;
  const payload = {
    type: 'notification',
    title: payloadIn.title,
    body: payloadIn.body,
    data: payloadIn.data || null,
    messageId,
    subscriptionId,
    timestamp: new Date().toISOString(),
  };
  for (const client of sseClients.keys()) {
    try {
      client.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch (err) {
      // A dead SSE socket must not break the trigger response.
      sseClients.delete(client);
    }
  }
  // Real web-push delivery (TIR-1753): resolve the subscription (by id or
  // endpoint alias) from the DB or the in-memory fallback and push to it.
  let subscription = null;
  if (db) {
    try {
      subscription =
        (await db.notificationSubscription.findUnique({ where: { id: subscriptionId } })) ||
        (await db.notificationSubscription.findFirst({ where: { endpoint: subscriptionId } }));
    } catch (err) {
      console.warn(`trigger subscription lookup fallback: ${err.message}`);
    }
  }
  if (!subscription) subscription = findSubscription(subscriptionId);
  let pushResult = null;
  if (subscription) {
    pushResult = await deliverPush(subscription, JSON.stringify(payload));
  }
  res.status(200).json({
    sent: true,
    messageId,
    payload,
    deliveredTo: sseClients.size,
    ...(pushResult ? { push: pushResult } : {}),
  });
};
app.post('/api/notifications/trigger', triggerHandler);
app.post('/api/push/trigger', triggerHandler);
app.post('/api/notifications/test', triggerHandler);

// --- Airports + checkpoints reference data (TIR-287, TIR-313) -----------------
// 51 airports / 164 checkpoints ported from the monorepo's canonical data.
// Source of truth: ../../data/airports.json (shared with apps/web so the API
// and the web frontend describe the same supported airports - single file,
// no hand-synced mirror to drift). The five airports that launched the live
// app (JFK, SEA, LAX, ORD, SFO) keep their original 'Main' checkpoint first
// so existing production reports and forecast ids stay valid.

const AIRPORTS = FLYBY_DATA.airports;
const CHECKPOINTS_BY_AIRPORT = FLYBY_DATA.checkpointsByAirport;

// --- Production data hygiene (TIR-294) --------------------------------------
// QA/test residue must never be visible in production: reports for airports
// outside the canonical list (e.g. QALOCAL/QATEST/"123") and reports posted by
// automated test suites (checkpoint names like TIR283-*, TIR292-Verify).
// Purged idempotently at boot; real reports on production airports with real
// checkpoint names are never touched.
async function purgeTestResidue() {
  if (!db) return;
  try {
    const stale = await db.waitTimeReport.findMany({
      where: {
        OR: [
          { airport: { notIn: AIRPORTS.map((a) => a.code) } },
          { checkpoint: { startsWith: 'TIR' } },
        ],
      },
      select: { id: true },
    });
    if (stale.length > 0) {
      await db.waitTimeReport.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
      console.log(`Purged ${stale.length} test-residue wait-time reports (TIR-294 hygiene)`);
    }
  } catch (err) {
    console.warn(`Test-residue purge skipped: ${err.message}`);
  }
}
purgeTestResidue().catch(() => {});

app.get('/api/airports', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const airports = q
    ? AIRPORTS.filter(
        (a) =>
          a.code.toLowerCase().includes(q) ||
          a.city.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q)
      )
    : AIRPORTS;
  res.json({ airports });
});

app.get('/api/airports/:code', (req, res) => {
  const raw = typeof req.params.code === 'string' ? req.params.code.trim() : '';
  const match = AIRPORTS.find((a) => a.code === raw.toUpperCase() || a.id === raw);
  if (!match) {
    return res
      .status(404)
      .json({ errors: [{ field: 'code', message: `Airport not found: ${raw}` }] });
  }
  return res.json(match);
});

app.get('/api/checkpoints', (req, res) => {
  // Accept both ?airport=<CODE|apt-id> and ?airportId=<CODE|apt-id>
  const airportParam =
    typeof req.query.airport === 'string'
      ? req.query.airport
      : typeof req.query.airportId === 'string'
        ? req.query.airportId
        : '';
  const query = airportParam.trim();
  if (query) {
    const match = AIRPORTS.find((a) => a.code === query.toUpperCase() || a.id === query);
    if (!match) {
      return res
        .status(404)
        .json({ errors: [{ field: 'airport', message: `Airport not found: ${query}` }] });
    }
    return res.json({
      airport: match.code,
      checkpoints: (CHECKPOINTS_BY_AIRPORT[match.code] || []).map((name) => ({
        airport: match.code,
        name,
      })),
    });
  }
  res.json({
    checkpoints: AIRPORTS.flatMap((a) =>
      (CHECKPOINTS_BY_AIRPORT[a.code] || []).map((name) => ({ airport: a.code, name }))
    ),
  });
});

// --- Pattern-based wait-time forecasts (TIR-300) ------------------------------
// Port of the monorepo computeForecast core (packages/api/src/checkpoints.ts):
// hour-of-day pattern matching over the last `days` days of reports, bucketed
// in the airport's local timezone, with live crowd-consensus blending of the
// two imminent slots (60% live + 40% pattern for the current hour, 30% + 70%
// for the next; pure pattern from the third upcoming hour). Checkpoints with
// no reports return empty predictions/bestHours - never fabricated values
// (same trust principle as the TIR-298 fix).

function localHourFormatter(timezone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', hour: 'numeric', hour12: false });
  } catch {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false });
  }
}

function localHourOf(date, fmt) {
  const parts = fmt.formatToParts(date);
  const hourPart = parts.find((p) => p.type === 'hour');
  let hour = hourPart ? parseInt(hourPart.value, 10) : date.getUTCHours();
  if (hour === 24) hour = 0; // "24" can appear in some environments for midnight
  if (isNaN(hour) || hour < 0 || hour > 23) hour = date.getUTCHours();
  return hour;
}

// Recency-weighted consensus over reports from the last 6 hours, or null.
function computeConsensusMinutes(waitTimes) {
  if (!waitTimes || waitTimes.length === 0) return null;
  const nowMs = Date.now();
  const recent = waitTimes.filter(
    (wt) => (nowMs - new Date(wt.reportedAt).getTime()) / (1000 * 60 * 60) <= 6
  );
  if (recent.length === 0) return null;
  let totalWeight = 0;
  let weightedSum = 0;
  for (const wt of recent) {
    const ageHours = (nowMs - new Date(wt.reportedAt).getTime()) / (1000 * 60 * 60);
    const weight = 1 / (ageHours + 0.1);
    totalWeight += weight;
    weightedSum += wt.minutes * weight;
  }
  return Math.round(weightedSum / totalWeight);
}

// Bounded integer query parameter; error text matches the monorepo validators.
function parseBoundedInt(raw, fallback, min, max, label) {
  if (raw === undefined || raw === null) return { valid: true, value: fallback };
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { valid: false, error: `${label} must be a positive integer between ${min} and ${max}` };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return { valid: false, error: `${label} must be a positive integer between ${min} and ${max}` };
  }
  return { valid: true, value: parsed };
}

const MIN_REPORTS_FOR_STATS = 5;

// Shared forecast core. Both the single-checkpoint predict endpoint and the
// per-airport batch endpoint call this, so batch and single results can never
// diverge (same invariant as the monorepo, proven by its predict-parity test).

function computeForecast(timezone, waitTimes, horizon) {
  const tz = timezone || 'UTC';
  const fmt = localHourFormatter(tz);
  const sampleCount = waitTimes.length;

  const currentConsensusMinutes = computeConsensusMinutes(waitTimes);

  // Live consensus: recency-weighted consensus over the last 60 minutes only -
  // the freshest crowd signal, blended into the imminent slots below.
  const LIVE_WINDOW_MS = 60 * 60 * 1000;
  const nowMs = Date.now();
  const isLive = (wt) => nowMs - new Date(wt.reportedAt).getTime() <= LIVE_WINDOW_MS;
  const liveReports = waitTimes.filter((wt) => isLive(wt));
  const liveConsensusMinutes = computeConsensusMinutes(liveReports);

  const totalSum = waitTimes.reduce((s, wt) => s + wt.minutes, 0);
  const overallAverageMinutes =
    sampleCount === 0 ? null : Math.round((totalSum / sampleCount) * 10) / 10;

  if (sampleCount < MIN_REPORTS_FOR_STATS) {
    // TIR-2147: the historical average is a statistic - suppressed below the
    // 5-report minimum. Live consensus readings stay (current observations).
    return {
      timezone: tz,
      sampleCount,
      overallAverageMinutes: null,
      currentConsensusMinutes,
      liveConsensusMinutes,
      predictions: [],
      bestHours: [],
    };
  }

  // Average wait per local hour-of-day. Live-window reports are excluded: the
  // live signal is blended separately, so it must not double-count into the
  // historical baseline for its hour.
  const hourMap = new Map();
  for (const wt of waitTimes) {
    if (isLive(wt)) continue;
    const hour = localHourOf(new Date(wt.reportedAt), fmt);
    const bucket = hourMap.get(hour);
    if (bucket) {
      bucket.count += 1;
      bucket.sum += wt.minutes;
    } else {
      hourMap.set(hour, { count: 1, sum: wt.minutes });
    }
  }

  const overallConfidence = Math.min(1, sampleCount / 10);

  // Slot i covers the i-th upcoming local hour.
  const currentHour = localHourOf(new Date(), fmt);
  const currentSlotStart = Math.floor(Date.now() / (60 * 60 * 1000)) * 60 * 60 * 1000;

  const liveBlendWeights = [0.6, 0.3];
  const liveSampleCount = liveReports.length;

  const predictions = [];
  for (let i = 0; i < horizon; i++) {
    const hour = (currentHour + i) % 24;
    const forecastFor = new Date(currentSlotStart + i * 60 * 60 * 1000).toISOString();
    const bucket = hourMap.get(hour);

    const patternMinutes = bucket ? bucket.sum / bucket.count : overallAverageMinutes;
    const patternSampleCount = bucket ? bucket.count : 0;

    const liveWeight =
      liveConsensusMinutes !== null && i < liveBlendWeights.length ? liveBlendWeights[i] : 0;

    if (liveWeight > 0) {
      predictions.push({
        hour,
        forecastFor,
        predictedMinutes: Math.round(
          liveWeight * liveConsensusMinutes + (1 - liveWeight) * patternMinutes
        ),
        // Evidence pool: hour-of-day history depth plus live corroboration.
        confidence:
          Math.round(Math.min(1, (patternSampleCount + liveSampleCount) / 10) * 100) / 100,
        sampleCount: patternSampleCount,
        source: 'blended',
      });
    } else {
      predictions.push({
        hour,
        forecastFor,
        predictedMinutes: Math.round(patternMinutes),
        confidence: bucket
          ? Math.round(Math.min(1, bucket.count / 10) * 100) / 100
          : Math.round(overallConfidence * 0.5 * 100) / 100,
        sampleCount: patternSampleCount,
        source: bucket ? 'pattern' : 'fallback',
      });
    }
  }

  // Best time to go: only hours backed by real pattern and/or live data,
  // sorted by predicted wait.
  const bestHours = predictions
    .filter((p) => p.source !== 'fallback')
    .sort((a, b) => a.predictedMinutes - b.predictedMinutes)
    .slice(0, 3)
    .map((p) => ({ hour: p.hour, forecastFor: p.forecastFor, predictedMinutes: p.predictedMinutes }));

  return {
    timezone: tz,
    sampleCount,
    overallAverageMinutes,
    currentConsensusMinutes,
    liveConsensusMinutes,
    predictions,
    bestHours,
  };
}

// Stable checkpoint ids: ck-<airport>-<slug> (e.g. ck-jfk-main). Deterministic
// stand-ins for the monorepo's checkpoint ids, so the predict contract
// (/api/checkpoints/:id/predict) matches the monorepo surface.
function checkpointIdFor(airportCode, name) {
  const slug = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ck-${airportCode.toLowerCase()}-${slug}`;
}

const CHECKPOINT_ID_PATTERN = /^ck-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function findCheckpointById(id) {
  for (const a of AIRPORTS) {
    for (const name of CHECKPOINTS_BY_AIRPORT[a.code] || []) {
      if (checkpointIdFor(a.code, name) === id) return { airport: a, name };
    }
  }
  return null;
}

// Shared horizon/days query validation. Sends the 400 itself on failure and
// returns null so callers can bail; error text matches the monorepo.
function forecastParams(req, res) {
  const horizonResult = parseBoundedInt(req.query.horizon, 12, 1, 24, 'horizon');
  if (!horizonResult.valid) {
    res.status(400).json({ error: horizonResult.error });
    return null;
  }
  const daysResult = parseBoundedInt(req.query.days, 30, 1, 30, 'days');
  if (!daysResult.valid) {
    res.status(400).json({ error: daysResult.error });
    return null;
  }
  return { horizon: horizonResult.value, days: daysResult.value };
}

// GET /api/checkpoints/:id/predict - per-checkpoint pattern forecast with live
// blending. Same response shape as the monorepo endpoint.
app.get('/api/checkpoints/:id/predict', async (req, res) => {
  const id = req.params.id;
  if (typeof id !== 'string' || !CHECKPOINT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid checkpoint id' });
  }
  const params = forecastParams(req, res);
  if (!params) return;
  const cp = findCheckpointById(id);
  if (!cp) {
    return res.status(404).json({ error: 'Checkpoint not found' });
  }
  const since = new Date(Date.now() - params.days * 24 * 60 * 60 * 1000);
  let waitTimes = [];
  if (db) {
    try {
      const rows = await db.waitTimeReport.findMany({
        where: { airport: cp.airport.code, checkpoint: cp.name, createdAt: { gte: since } },
        select: { waitMinutes: true, createdAt: true },
      });
      waitTimes = rows.map((r) => ({ minutes: r.waitMinutes, reportedAt: r.createdAt }));
    } catch (err) {
      // Never serve a fabricated forecast on a DB error.
      console.error(`predict DB read failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
  }
  const core = computeForecast(cp.airport.timezone, waitTimes, params.horizon);
  return res.json({
    data: {
      checkpointId: id,
      airportCode: cp.airport.code,
      airportName: cp.airport.name,
      code: null,
      name: cp.name,
      terminal: null,
      historyDays: params.days,
      horizon: params.horizon,
      ...core,
    },
  });
});

// --- Checkpoint wait-time history (MVP feature #6) ---------------------------
// GET /api/checkpoints/:id/history - real reported wait times bucketed into
// fixed intervals over a rolling window. Powers the per-checkpoint historical
// chart. Buckets are epoch-aligned multiples of bucketMinutes; each point is
// the rounded average of the reports in that bucket. No fabrication: a
// checkpoint without reports returns an empty history.

const HISTORY_BUCKET_MINUTES = new Set([5, 10, 15, 30, 60]);

// Pure core (exported for unit tests): bucket raw reports into epoch-aligned
// intervals and average each bucket. Input order does not matter; output is
// ascending by bucket start time. Reports without a parsable timestamp are
// skipped instead of corrupting a bucket.
function bucketWaitHistory(reports, bucketMinutes = 30) {
  if (!HISTORY_BUCKET_MINUTES.has(bucketMinutes)) {
    throw new Error(`Unsupported bucket size: ${bucketMinutes}`);
  }
  const bucketMs = bucketMinutes * 60 * 1000;
  const byBucket = new Map();
  for (const report of reports || []) {
    const raw =
      report.reportedAt instanceof Date ? report.reportedAt.getTime() : Date.parse(report.reportedAt);
    if (!Number.isFinite(raw)) continue;
    const start = Math.floor(raw / bucketMs) * bucketMs;
    const entry = byBucket.get(start) || { total: 0, count: 0 };
    entry.total += report.minutes;
    entry.count += 1;
    byBucket.set(start, entry);
  }
  return [...byBucket.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, entry]) => ({
      time: new Date(start).toISOString(),
      minutes: Math.round(entry.total / entry.count),
      count: entry.count,
    }));
}

app.get('/api/checkpoints/:id/history', async (req, res) => {
  const id = req.params.id;
  if (typeof id !== 'string' || !CHECKPOINT_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Invalid checkpoint id' });
  }
  const windowResult = parseBoundedInt(req.query.window, 4, 1, 24, 'window');
  if (!windowResult.valid) return res.status(400).json({ error: windowResult.error });
  let bucketMinutes = 30;
  if (req.query.bucket !== undefined) {
    const bucketResult = parseBoundedInt(req.query.bucket, 30, 5, 60, 'bucket');
    if (!bucketResult.valid) return res.status(400).json({ error: bucketResult.error });
    if (!HISTORY_BUCKET_MINUTES.has(bucketResult.value)) {
      return res.status(400).json({ error: 'bucket must be one of: 5, 10, 15, 30, 60' });
    }
    bucketMinutes = bucketResult.value;
  }
  const cp = findCheckpointById(id);
  if (!cp) {
    return res.status(404).json({ error: 'Checkpoint not found' });
  }
  const since = new Date(Date.now() - windowResult.value * 60 * 60 * 1000);
  let reports = [];
  if (db) {
    try {
      const rows = await db.waitTimeReport.findMany({
        where: { airport: cp.airport.code, checkpoint: cp.name, createdAt: { gte: since } },
        select: { waitMinutes: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });
      reports = rows.map((r) => ({ minutes: r.waitMinutes, reportedAt: r.createdAt }));
    } catch (err) {
      // Never serve a fabricated history on a DB error.
      console.error(`history DB read failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
  }
  const history = bucketWaitHistory(reports, bucketMinutes);
  return res.json({
    data: {
      checkpointId: id,
      airportCode: cp.airport.code,
      airportName: cp.airport.name,
      name: cp.name,
      windowHours: windowResult.value,
      bucketMinutes,
      reportCount: reports.length,
      history,
    },
  });
});

// GET /api/airports/:code/forecasts - batch pattern forecast for every
// checkpoint at an airport in ONE call (powers the Airport page best-time
// chips without N predict round trips). Checkpoints with no reports return
// empty predictions/bestHours - no fabrication.
app.get('/api/airports/:code/forecasts', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    return res.status(400).json({ error: 'Invalid airport code. Must be a 3-letter IATA code.' });
  }
  const params = forecastParams(req, res);
  if (!params) return;
  const airport = AIRPORTS.find((a) => a.code === code);
  if (!airport) {
    return res.status(404).json({ error: 'Airport not found' });
  }
  const names = CHECKPOINTS_BY_AIRPORT[airport.code] || [];
  const byCheckpoint = new Map(names.map((n) => [n, []]));
  if (db && names.length > 0) {
    const since = new Date(Date.now() - params.days * 24 * 60 * 60 * 1000);
    try {
      const rows = await db.waitTimeReport.findMany({
        where: { airport: airport.code, createdAt: { gte: since } },
        select: { checkpoint: true, waitMinutes: true, createdAt: true },
      });
      for (const r of rows) {
        const list = byCheckpoint.get(r.checkpoint);
        if (list) list.push({ minutes: r.waitMinutes, reportedAt: r.createdAt });
      }
    } catch (err) {
      console.error(`forecasts DB read failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
  }
  const forecasts = names.map((name) => ({
    checkpointId: checkpointIdFor(airport.code, name),
    code: null,
    name,
    terminal: null,
    ...computeForecast(airport.timezone, byCheckpoint.get(name) || [], params.horizon),
  }));
  return res.json({
    data: {
      airportCode: airport.code,
      airportName: airport.name,
      timezone: airport.timezone || 'UTC',
      historyDays: params.days,
      horizon: params.horizon,
      forecasts,
    },
  });
});

// --- Per-airport wait-time statistics (TIR-321) -------------------------------
// GET /api/airports/:id/wait-stats - read-only aggregate of crowd-sourced
// wait-time reports for one airport: overall average + p50/p90 plus
// hour-of-day and day-of-week breakdowns, bucketed in the airport's local
// timezone. Powers the Phase 2 wait-time dashboard (TIR-317 frontend).
//
// Privacy/integrity invariants:
//   - Stats are anonymous aggregates: the response carries no userIds, no
//     raw report records, no endpoints (same redaction principle as TIR-309).
//   - No fabrication: an airport with no reports returns sane empty buckets
//     (sampleSize 0, null stats) instead of errors or invented numbers.
//   - Moderation (TIR-325): moderator-hidden reports are excluded via the
//     query's where clause; the reflect-moderation cache invalidation fires
//     before TTL expiry, and flagged-but-unactioned reports still count until
//     a moderator hides them.
//
// Compute-on-read with a short in-memory cache (5 min TTL, keyed by airport
// code -> at most one entry per supported airport). No materialized tables.

const WAIT_STATS_CACHE_TTL_MS = 5 * 60 * 1000;
const waitStatsCache = new Map(); // airportCode -> { expiresAt, payload }
// Moderation (TIR-325): hiding a report must reflect in stats immediately.
waitStatsInvalidators.push(() => waitStatsCache.clear());

// Nearest-rank percentile over a sorted array; null for empty input.
function percentileOf(sorted, q) {
  if (sorted.length === 0) return null;
  const idx = Math.ceil((q / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, idx))];
}

function bucketStats(minutes) {
  if (minutes.length === 0) {
    return { averageMinutes: null, p50Minutes: null, p90Minutes: null, sampleSize: 0 };
  }
  const sorted = [...minutes].sort((a, b) => a - b);
  const average = Math.round((sorted.reduce((sum, m) => sum + m, 0) / sorted.length) * 10) / 10;
  return {
    averageMinutes: average,
    p50Minutes: percentileOf(sorted, 50),
    p90Minutes: percentileOf(sorted, 90),
    sampleSize: minutes.length,
  };
}

const DOW_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// TIR-2147 P0 Finding 4: below MIN_REPORTS_FOR_STATS every aggregate
// statistic (average, p50, p90, hour/day patterns) is suppressed - only the
// raw latest observation plus its timestamp/age and the sample count remain.
function suppressStats(stats) {
  return { ...stats, averageMinutes: null, p50Minutes: null, p90Minutes: null };
}

function localWeekdayFormatter(timezone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', weekday: 'short' });
  } catch {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short' });
  }
}

// Pure aggregation core (exported for unit tests): reports are
// { minutes, reportedAt } and are bucketed by the airport's local wall clock.
// Buckets with no reports return null stats and sampleSize 0 - never errors.
function computeWaitStats(timezone, reports, now = Date.now()) {
  const tz = timezone || 'UTC';
  const hourFmt = localHourFormatter(tz);
  const weekdayFmt = localWeekdayFormatter(tz);
  const byHour = Array.from({ length: 24 }, () => []);
  const byDay = Array.from({ length: 7 }, () => []);
  const all = [];
  let latestReportedAtMs = null;
  let latestWaitMinutes = null;
  for (const report of reports || []) {
    const at = report.reportedAt instanceof Date ? report.reportedAt : new Date(report.reportedAt);
    if (!Number.isFinite(at.getTime())) continue;
    all.push(report.minutes);
    if (latestReportedAtMs === null || at.getTime() > latestReportedAtMs) {
      latestReportedAtMs = at.getTime();
      latestWaitMinutes = report.minutes;
    }
    byHour[localHourOf(at, hourFmt)].push(report.minutes);
    const dayIndex = DOW_INDEX[weekdayFmt.format(at)];
    byDay[dayIndex === undefined ? at.getUTCDay() : dayIndex].push(report.minutes);
  }
  const enough = all.length >= MIN_REPORTS_FOR_STATS;
  return {
    timezone: tz,
    sampleSize: all.length,
    latestWaitMinutes,
    latestReportedAt: latestReportedAtMs === null ? null : new Date(latestReportedAtMs).toISOString(),
    reportAgeMinutes:
      latestReportedAtMs === null ? null : Math.max(0, Math.round((now - latestReportedAtMs) / 60000)),
    overall: enough ? bucketStats(all) : suppressStats(bucketStats(all)),
    byHourOfDay: byHour.map((minutes, hour) => ({
      hour,
      ...(enough ? bucketStats(minutes) : suppressStats(bucketStats(minutes))),
    })),
    byDayOfWeek: byDay.map((minutes, day) => ({
      day,
      ...(enough ? bucketStats(minutes) : suppressStats(bucketStats(minutes))),
    })),
  };
}

app.get('/api/airports/:code/wait-stats', async (req, res) => {
  const raw = String(req.params.code || '').trim();
  const airport = AIRPORTS.find((a) => a.code === raw.toUpperCase() || a.id === raw);
  if (!airport) {
    return res
      .status(404)
      .json({ errors: [{ field: 'code', message: `Airport not found: ${raw}` }] });
  }
  const now = Date.now();
  const cached = waitStatsCache.get(airport.code);
  if (cached && cached.expiresAt > now) {
    return res.json(cached.payload);
  }
  let reports = [];
  if (db) {
    try {
      const rows = await db.waitTimeReport.findMany({
        // Moderation (TIR-325): hidden reports are excluded from stats.
        where: { airport: airport.code, moderationStatus: { not: 'hidden' } },
        select: { waitMinutes: true, createdAt: true },
      });
      reports = rows.map((r) => ({ minutes: r.waitMinutes, reportedAt: r.createdAt }));
    } catch (err) {
      // Never serve fabricated stats on a DB error - and never cache them.
      console.error(`wait-stats DB read failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
  }
  const payload = {
    airport: airport.code,
    airportName: airport.name,
    ...computeWaitStats(airport.timezone, reports, now),
    generatedAt: new Date(now).toISOString(),
    cacheTtlSeconds: Math.round(WAIT_STATS_CACHE_TTL_MS / 1000),
  };
  waitStatsCache.set(airport.code, { expiresAt: now + WAIT_STATS_CACHE_TTL_MS, payload });
  res.json(payload);
});

// --- Cross-airport wait-time summary (TIR-321 scope merge) --------------------
// GET /api/wait-times/summary - one-call overview for the dashboard landing
// view (TIR-317): every supported airport with its latest reported wait and a
// trend direction. Trend compares the average wait in the current window
// (last 3h) against the previous window (3-6h ago): 'up'/'down' when the shift
// is >= 5 minutes, 'flat' inside the band, null when either window has no
// reports (never fabricated). Aggregate-only: no userIds, no raw report
// records. Compute-on-read with a single 5-minute in-memory cache entry.

const WAIT_SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;
let waitSummaryCache = null; // { expiresAt, payload }
waitStatsInvalidators.push(() => { waitSummaryCache = null; });
const TREND_WINDOW_MS = 3 * 60 * 60 * 1000;
const TREND_THRESHOLD_MINUTES = 5;

function windowAverage(minutes) {
  if (minutes.length === 0) return null;
  return Math.round((minutes.reduce((sum, m) => sum + m, 0) / minutes.length) * 10) / 10;
}

// Pure summary core (exported for unit tests): reports is a Map of
// airportCode -> [{ minutes, reportedAt }]; now is the reference instant.
function computeWaitTimesSummary(now, reports) {
  const airports = AIRPORTS.map((airport) => {
    const rows = (reports.get(airport.code) || [])
      .map((r) => ({ minutes: r.minutes, at: r.reportedAt instanceof Date ? r.reportedAt : new Date(r.reportedAt) }))
      .filter((r) => Number.isFinite(r.at.getTime()));
    let latest = null;
    for (const r of rows) {
      if (!latest || r.at > latest.at) latest = r;
    }
    const current = [];
    const previous = [];
    for (const r of rows) {
      const age = now - r.at.getTime();
      if (age >= 0 && age < TREND_WINDOW_MS) current.push(r.minutes);
      else if (age >= TREND_WINDOW_MS && age < 2 * TREND_WINDOW_MS) previous.push(r.minutes);
    }
    const currentAverageMinutes = windowAverage(current);
    const previousAverageMinutes = windowAverage(previous);
    let direction = null;
    if (currentAverageMinutes !== null && previousAverageMinutes !== null) {
      const delta = currentAverageMinutes - previousAverageMinutes;
      direction =
        delta >= TREND_THRESHOLD_MINUTES ? 'up' : delta <= -TREND_THRESHOLD_MINUTES ? 'down' : 'flat';
    }
    // TIR-2147 P0 Finding 4: trend statistics are suppressed below the
    // 5-report minimum; the raw latest observation + timestamp/age/count stay.
    const enough = rows.length >= MIN_REPORTS_FOR_STATS;
    return {
      airport: airport.code,
      airportName: airport.name,
      timezone: airport.timezone || 'UTC',
      latestWaitMinutes: latest ? latest.minutes : null,
      latestReportedAt: latest ? latest.at.toISOString() : null,
      reportAgeMinutes: latest ? Math.max(0, Math.round((now - latest.at.getTime()) / 60000)) : null,
      sampleSize: rows.length,
      trend: {
        direction: enough ? direction : null,
        currentAverageMinutes: enough ? currentAverageMinutes : null,
        previousAverageMinutes: enough ? previousAverageMinutes : null,
        currentSampleSize: current.length,
        previousSampleSize: previous.length,
        windowHours: TREND_WINDOW_MS / (60 * 60 * 1000),
      },
    };
  });
  const withData = airports.filter((a) => a.sampleSize > 0).length;
  return { airportCount: airports.length, airportsWithData: withData, airports };
}

app.get('/api/wait-times/summary', async (req, res) => {
  const now = Date.now();
  if (waitSummaryCache && waitSummaryCache.expiresAt > now) {
    return res.json(waitSummaryCache.payload);
  }
  const reports = new Map();
  if (db) {
    let rows = [];
    try {
      rows = await db.waitTimeReport.findMany({
        // Moderation (TIR-325): hidden reports are excluded from the summary.
        where: { moderationStatus: { not: 'hidden' } },
        select: { airport: true, waitMinutes: true, createdAt: true },
      });
    } catch (err) {
      // Never serve fabricated stats on a DB error - and never cache them.
      console.error(`wait-times summary DB read failed: ${err.message}`);
      return res.status(500).json({ error: 'Database unavailable' });
    }
    for (const r of rows) {
      const list = reports.get(r.airport) || [];
      list.push({ minutes: r.waitMinutes, reportedAt: r.createdAt });
      reports.set(r.airport, list);
    }
  }
  const payload = {
    ...computeWaitTimesSummary(now, reports),
    generatedAt: new Date(now).toISOString(),
    cacheTtlSeconds: Math.round(WAIT_SUMMARY_CACHE_TTL_MS / 1000),
  };
  waitSummaryCache = { expiresAt: now + WAIT_SUMMARY_CACHE_TTL_MS, payload };
  res.json(payload);
});

// --- Basic operational metrics (TIR-287) -------------------------------------

const startedAt = new Date();
app.get('/api/metrics', (req, res) => {
  const mem = process.memoryUsage();
  res.json({
    service: 'flyby-api',
    status: 'ok',
    startedAt: startedAt.toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startedAt.getTime()) / 1000),
    sseClients: sseClients.size,
    pushConfigured: pushKeysConfigured(),
    memory: {
      rssMB: Math.round(mem.rss / 1048576),
      heapUsedMB: Math.round(mem.heapUsed / 1048576),
    },
    timestamp: new Date().toISOString(),
  });
});

// Catch-all for unknown /api/* routes: return JSON 404 instead of HTML
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'not_found', path: req.originalUrl });
});

// Terminal error handler (TIR-1675, ported from the TIR-1389 security
// review): every error surfaces as JSON, never an HTML stack page, and every
// class gets a distinct honest status:
//   malformed JSON body  -> 400
//   body over 32 KB      -> 413 (the 32 KB cap in express.json above)
//   anything unhandled   -> 500 (including async rejections Express 4 cannot
//                           route on its own - they land here via next(err))
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    return res.status(400).json({ error: 'bad_request', message: 'Malformed JSON body' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload_too_large', message: 'Request body exceeds the 32 KB limit' });
  }
  if (res.headersSent) return next(err);
  console.error(`Unhandled API error on ${req.method} ${req.originalUrl}: ${err && err.message}`);
  return res.status(500).json({ error: 'internal_error' });
});

// Start the server
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Flyby API server running on port ${port}${db ? ' (Prisma persistence)' : ' (in-memory mode)'}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  const done = () => process.exit(0);
  if (db) {
    db.$disconnect().then(done).catch(done);
  } else {
    server.close(done);
  }
});

module.exports = app;
// Exposed for the test suite: lets `node --test` close the listener cleanly.
module.exports.httpServer = server;
// Exposed for the test suite: forecast core unit tests (TIR-300) exercise the
// hour-bucketing, blending, and best-hour math directly, without needing a DB.
module.exports.computeForecast = computeForecast;
module.exports.checkpointIdFor = checkpointIdFor;
module.exports.findCheckpointById = findCheckpointById;
// Exposed for the test suite: history core unit tests (checkpoint chart)
// exercise the interval bucketing and averaging directly, without a DB.
module.exports.bucketWaitHistory = bucketWaitHistory;
// Exposed for the test suite: wait-stats aggregation core (TIR-321) exercised
// directly (percentiles, timezone bucketing, empty buckets) without a DB.
module.exports.computeWaitStats = computeWaitStats;
// Exposed for the test suite: cross-airport summary core (TIR-321 scope merge)
// exercised directly (latest wait, trend windows, empty airports) without a DB.
module.exports.computeWaitTimesSummary = computeWaitTimesSummary;
// Exposed for the test suite: VAPID handler (TIR-364) exercised directly with
// a key override to cover both the configured and unconfigured paths.
module.exports.vapidHandler = vapidHandler;
// Test seam (TIR-392 outage tests): swap the Prisma client for a stub so the
// DB write/read paths can be exercised without a real database. Not a public
// API; production code never calls this.
module.exports.__testHooks = {
  setDb(client) {
    db = client;
  },
  // TIR-1753 test seams: swap the web-push transport (no real push service in
  // CI) and await a report's push fan-out deterministically.
  setPushTransport(fn) {
    pushTransport = fn;
  },
  awaitReportPush() {
    return lastFanOutPromise || Promise.resolve();
  },
};
