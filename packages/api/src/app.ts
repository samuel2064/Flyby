import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { requestLogger, healthHandler, errorHandler, notFoundHandler, requestTimeout, cacheHeaders, securityHeaders, catchAsyncRoutes } from "./middleware";
import { metricsMiddleware, register } from "./metrics";
import { searchAirports, getAirportByCode } from "./airports";
import { 
  getCheckpoints, 
  reportWaitTime, 
  getCheckpointById, 
  getCheckpointHistory, 
  getCheckpointStats,
  getCheckpointPredict,
  getAirportForecasts,
  streamCheckpointWaitTimes,
  streamAllCheckpoints,
  getCheckpointsByAirportCode,
  streamAirportCheckpointsLive,
} from "./checkpoints";
import { deleteReport, flagReport, getFlaggedReports } from "./reports";
import { getMe, patchMe } from "./me";
import { getDashboard } from "./dashboard";
import { getAirportWaitStats, getWaitTimesSummary } from "./waitStatsRoutes";
import {
  getWaitTimesCompat,
  postWaitTimeCompat,
  streamDeployEvents,
  compatListAirports,
  compatGetAirportByCode,
  compatListCheckpointsByAirport,
  compatGetCheckpointHistory,
  compatSubscribe,
  compatListSubscriptions,
  compatListUserSubscriptions,
  compatDeleteSubscription,
  compatGetPrefs,
  compatPutPrefs,
  compatGetUserPrefs,
  compatPatchUserPrefs,
  compatTriggerNotification,
  compatModerationQueue,
  compatModerationHide,
  compatModerationClear,
  compatSseClientCount,
  disablePreferenceRouteInProduction,
} from "./deployCompat";
import { getVapidPublicKey, subscribe, unsubscribe, unsubscribeByEndpoint, getSubscriptions, sendNotifications, getPreferences, updatePreferences, requireAuth } from "./notifications";
import usersRouter from "./usersRouter";
import { getAgentsMe, getInboxLite } from "./agents";

// Inline session tracking and middleware
interface SessionData {
  id: string;
  createdAt: string;
  reportsSubmitted: number;
}

const sessions = new Map<string, SessionData>();

// Extend Express Request type
interface ExpressRequest extends Request {
  session?: SessionData;
}

function getOrCreateSession(req: ExpressRequest): SessionData {
  const header = req.headers['x-session-id'];
  let id: string;
  if (typeof header === 'string' && header.length > 0) {
    id = header;
  } else {
    id = 'anon-' + Math.random().toString(36).slice(2,10);
  }
  if (!sessions.has(id)) {
    sessions.set(id, { id, createdAt: new Date().toISOString(), reportsSubmitted: 0 });
  }
  req.session = sessions.get(id);
  return req.session!;
}

function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  getOrCreateSession(req);
  next();
}

const app = express();

// Every handler registered from here on (native, compat, late mounts) is
// promise-safe: sync throws and rejected promises reach errorHandler instead
// of hanging the request (Express 4 does not do this natively).
catchAsyncRoutes(app);

// Security headers via helmet
app.use(
  helmet({
    contentSecurityPolicy: false, // Disable CSP for now (would need adjustment for inline scripts)
    crossOriginEmbedderPolicy: false, // Required for some dev tools
  })
);

// Additional security headers middleware
app.use(securityHeaders);

// Request timeout (30s default for non-SSE routes)
app.use(requestTimeout(30000));

// CORS: allow any origin in development; restrict in production.
//
// The production allowlist is read from ALLOWED_ORIGINS, and CORS_ORIGINS is
// accepted as the legacy name so the M4 cutover keeps the allowlist the
// production service already has instead of silently switching to
// "allow any origin" (the legacy deploy tree used CORS_ORIGINS). In
// production an empty allowlist denies cross-origin browser calls instead of
// opening them: a missing variable must never widen the policy.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const isProduction = process.env.NODE_ENV === "production";
if (isProduction && allowedOrigins.length === 0) {
  console.error(
    "[cors] Neither ALLOWED_ORIGINS nor CORS_ORIGINS is set: cross-origin browser requests are denied. Set ALLOWED_ORIGINS to the web origin, e.g. https://flyby-web.onrender.com",
  );
}
const corsOptions = {
  credentials: true,
  origin: isProduction ? allowedOrigins : true,
  // The deployed tree's exact CORS contract (TIR-339): a fixed method list, a
  // fixed request-header allowlist, and the subscription capability header
  // exposed so a browser can read the X-Subscription-Auth the deploy-compat
  // subscribe route issues. The cors package would otherwise echo whatever
  // the browser asked for and expose nothing.
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Admin-Key", "X-Subscription-Auth", "X-User-Id"],
  exposedHeaders: ["X-Subscription-Auth"],
};

// A preflight from an origin outside the production allowlist is answered
// with the deployed tree's 403 {"error":"Origin not allowed"}. The cors package
// alone would answer 204 with a permissive header set and no allow-origin
// header: the browser still blocks the call, but the response shape changes
// at the cutover and the repo's own scheduled live smoke asserts the 403.
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.get("Origin");
  if (isProduction && req.method === "OPTIONS" && origin && !allowedOrigins.includes(origin)) {
    res.status(403).json({ error: "Origin not allowed" });
    return;
  }
  next();
});
app.use(cors(corsOptions));
app.use(cookieParser());
// TIR-339 deploy contract: the deployed tree caps a JSON request body at
// 32 KB and answers 413 {"error":"payload_too_large",...} above it. The
// candidate parsed up to 10 MB, so the same request got a 400 from route
// validation where production answers 413 - a status divergence on every
// JSON POST route (the M3 contract gate caught it).
const JSON_BODY_LIMIT_KB = 32;
app.use(express.json({ limit: `${JSON_BODY_LIMIT_KB}kb` }));
// The body-parser errors are answered with the deployed tree's exact flat
// bodies (not this tree's nested {error:{code,message,...}} shape), because
// clients branch on the status and the body is part of the contract.
app.use((err: Error & { type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === "entity.too.large") {
    res.status(413).json({
      error: "payload_too_large",
      message: `Request body exceeds the ${JSON_BODY_LIMIT_KB} KB limit`,
    });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "bad_request", message: "Malformed JSON body" });
    return;
  }
  next(err);
});
app.use(sessionMiddleware);

const limiter = rateLimit({ windowMs: 60 * 1000, max: 1000, standardHeaders: true, legacyHeaders: false });
app.use(limiter);

// Request/response logging
app.use(requestLogger);

// Metrics tracking (skip for /metrics endpoint itself)
app.use(metricsMiddleware);

// Response cache headers for read endpoints
app.use(cacheHeaders);

// Health check (root + /api alias — the /api/health route is required by the
// docker-compose.yml and Dockerfile HEALTHCHECK directives)
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);
app.get("/api/version", (_req, res) => {
  res.json({ version: process.env.npm_package_version || "0.1.0" });
});

// Commit hash endpoint for CI debugging
app.get("/api/commit", (_req, res) => {
  // RENDER_GIT_COMMIT is injected by Render for every deploy, so the release
  // fingerprint is available without a dashboard change; GIT_COMMIT wins when
  // an operator sets it explicitly.
  res.json({ commit: process.env.GIT_COMMIT || process.env.RENDER_GIT_COMMIT || "unknown" });
});

// Prometheus metrics endpoint
app.get("/metrics", async (req, res) => {
  res.set("Content-Type", register.contentType);
  res.end(await register.metrics());
});

// Deploy-tree root banner (TIR-339): the deployed service answers a root GET
// with this small service banner, and an operator or uptime check that reads
// / gets the same document after the cutover.
app.get("/", (_req, res) => {
  res.json({
    message: "Flyby API is running",
    version: "1.0.0",
    endpoints: ["/api/health", "/health"],
  });
});

// Deploy-tree operational metrics (TIR-287): the deployed service exposes the
// runtime snapshot at /api/metrics. The Prometheus exposition stays available
// at /metrics for the scrapers that already use it.
app.get("/api/metrics", (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    service: "flyby-api",
    status: "ok",
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    sseClients: compatSseClientCount(),
    pushConfigured: Boolean(
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
    ),
    memory: {
      rssMB: Math.round(mem.rss / 1048576),
      heapUsedMB: Math.round(mem.heapUsed / 1048576),
    },
    timestamp: new Date().toISOString(),
  });
});

// Airports
// TIR-339: bare list = deploy contract (full list, flat rows, apt-* ids).
// Search behavior with ?q= unchanged and handled by the same URL pattern.
app.get("/api/airports", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const geoSearch = req.query.lat !== undefined || req.query.lng !== undefined;
  if (q.length > 0 || geoSearch) {
    return searchAirports(req, res);
  }
  return compatListAirports(req, res);
});
app.get("/api/airports/search", searchAirports);
app.get("/api/airports/:code", getAirportByCode);
app.get("/api/airports/:code/forecasts", getAirportForecasts);

// Checkpoints
app.get("/api/checkpoints/stream", streamAllCheckpoints);
app.get("/api/checkpoints", getCheckpoints);
app.get("/api/checkpoints/airport/:code/live", streamAirportCheckpointsLive);
app.get("/api/checkpoints/airport/:code", getCheckpointsByAirportCode);
app.get("/api/checkpoints/:id", getCheckpointById);
app.get("/api/checkpoints/:id/history", getCheckpointHistory);
app.get("/api/checkpoints/:id/stats", getCheckpointStats);
app.get("/api/checkpoints/:id/predict", getCheckpointPredict);
app.post("/api/checkpoints/:id/wait-times", reportWaitTime);
app.get("/api/checkpoints/:id/stream", streamCheckpointWaitTimes);

// Reports (rate-limited reporting endpoint)
app.post("/api/reports", reportWaitTime);
// Abuse flagging: one flag per session; >=3 flags hides the report from math
app.get("/api/reports/flagged", getFlaggedReports);
app.post("/api/reports/:id/flag", flagReport);
// Admin-only deletion (QA test-record cleanup) — auth in handler
app.delete("/api/reports/:id", deleteReport);

// Dashboard
app.get("/api/dashboard", getDashboard);

// Deploy-compat surface (TIR-339/M1): the traveler-facing routes the live web
// app and QA probes call against flyby-api today, served identically from the
// monorepo. Read ALL available detail from the native matching handlers; these
// paths exist alongside them, not in place of them.
app.get("/api/wait-times", getWaitTimesCompat);
app.post("/api/wait-times", postWaitTimeCompat);
app.post("/api/wait-times/report", postWaitTimeCompat);
app.get("/api/events", streamDeployEvents);
app.get("/api/wait-times/stream", streamDeployEvents);
app.get("/api/sse", streamDeployEvents);

// Additional compat routes for catalog endpoints (mounted on /api/compat/ for
// M0 testing; M1 will evaluate standard-path mounting strategy per CEO gate).
app.get("/api/compat/airports/:code", compatGetAirportByCode);
app.get("/api/compat/checkpoints", compatListCheckpointsByAirport);
app.get("/api/compat/checkpoints/:id/history", compatGetCheckpointHistory);

// Dashboard aggregation endpoints (TIR-336): cross-airport summary +
// per-airport wait stats. Slug mirrors the deploy repo's contract so the
// dashboard's paths work unmodified on either backend.
app.get("/api/wait-times/summary", getWaitTimesSummary);
app.get("/api/airports/:code/wait-stats", getAirportWaitStats);

// --- QA/notifications ---

// Me
app.get("/api/me", getMe);
app.patch("/api/me", patchMe);

// Agents
app.get("/api/agents/me", getAgentsMe);
app.get("/api/agents/me/inbox-lite", getInboxLite);

// Auth
app.use("/v1/auth", usersRouter);

// Push notifications
app.get("/api/notifications/vapid-public-key", getVapidPublicKey);
app.post("/api/notifications/subscribe", subscribe);
// TIR-359: endpoint-scoped unsubscribe (authenticated) alongside delete-by-id.
app.delete("/api/notifications/subscribe", requireAuth, unsubscribeByEndpoint);
// Delete-by-id answers the deploy tree's capability ladder (TIR-391): the
// push auth secret issued at subscribe time authorizes the delete, an id alone
// never does (subscription ids are publicly listable). The native JWT
// ownership flow still applies to rows that have an owner.
app.delete("/api/notifications/subscriptions/:id", unsubscribe);
// Deploy-tree alias: DELETE /api/notifications/:id (QA spec path).
app.delete("/api/notifications/:id", unsubscribe);
app.get("/api/notifications/subscriptions", (req, res) => {
  // The deployed tree serves the redacted subscription list on this path
  // without authentication. A token-carrying caller still gets the native
  // answer (the caller's own subscriptions).
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.length > 0) return getSubscriptions(req, res);
  return compatListSubscriptions(req, res);
});
app.get("/api/notifications/preferences", (req, res) => {
  // The deployed tree serves the global preferences on this path without
  // authentication (the process-local singleton, never user data). A
  // token-carrying caller still gets the native answer (the caller's own
  // preferences).
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.length > 0) return getPreferences(req, res);
  return compatGetPrefs(req, res);
});
app.patch("/api/notifications/preferences", updatePreferences);
app.post("/api/notifications/send", sendNotifications);

// QA-era compat aliases (TIR-339/M1b) - mounted AFTER native static routes so
// auth-gated native paths win where semantics collide. QA probes use the
// deployment-canonical aliases (same handler sets).
app.get("/api/push/vapid-public-key", getVapidPublicKey);
app.get("/api/push/vapidPublicKey", getVapidPublicKey);
app.get("/api/vapid-public-key", getVapidPublicKey);
app.post("/api/push/subscribe", (req, res) => void compatSubscribe(req, res));
app.post("/api/subscriptions", (req, res) => void compatSubscribe(req, res));
app.get("/api/push/subscriptions", compatListSubscriptions);
app.get("/api/subscriptions", compatListSubscriptions);
// /api/notifications/subscriptions/:id is served by the native handler above,
// which now answers the same deploy-tree capability ladder.
app.delete("/api/push/subscriptions/:id", compatDeleteSubscription);
app.delete("/api/subscriptions/:id", compatDeleteSubscription);
// The compat preference routes are the deploy tree's unauthenticated
// preference surface. Production must not expose cross-user preference reads
// or any preference mutation (deploy-tree TIR-1690) - the guard answers 404
// there, exactly like the deployed tree does. The native JWT-authenticated
// preference routes above stay available in production.
app.patch("/api/notifications/preferences/:userId", disablePreferenceRouteInProduction, compatPatchUserPrefs);
app.get("/api/notifications/preferences/:userId", disablePreferenceRouteInProduction, compatGetUserPrefs);
app.get("/api/preferences", compatGetPrefs);
app.put("/api/preferences", disablePreferenceRouteInProduction, compatPutPrefs);
app.get("/api/notifications/prefs", compatGetPrefs);
app.put("/api/notifications/prefs", disablePreferenceRouteInProduction, compatPutPrefs);
// Deploy-tree alias: PUT /api/notifications/preferences. In production the
// preference surface is closed (the guard answers the deployed tree's flat
// 404); the route still exists so the path answers like the deployed tree
// instead of the generic route-not-found envelope.
app.put("/api/notifications/preferences", disablePreferenceRouteInProduction, compatPutPrefs);
app.get("/api/notifications/:userId", compatListUserSubscriptions);
app.post("/api/notifications/trigger", compatTriggerNotification);
app.post("/api/push/trigger", compatTriggerNotification);
app.post("/api/notifications/test", compatTriggerNotification);
app.get("/api/moderation/reports", compatModerationQueue);
app.post("/api/moderation/reports/:id/hide", compatModerationHide);
app.post("/api/moderation/reports/:id/clear", compatModerationClear);

// 404 handler for unmatched routes (must be last route)
app.use(notFoundHandler);

// Global error handler (must be last middleware)
app.use(errorHandler);

export default app;
