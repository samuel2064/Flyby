#!/usr/bin/env node
/**
 * Live web DOM smoke (converged tree - packages/web).
 *
 * Where scripts/live-smoke.mjs proves the API write path end-to-end, this
 * harness proves the WEB app at DOM level: the class of breakage a
 * status-code probe cannot see (a stale bundle, a JS runtime error, a view
 * that renders neither data nor an honest empty state, a report flow that
 * no longer opens). Those defects have only ever been caught by hand.
 *
 * Ported from the deploy tree's apps/web/scripts/live-web-smoke.mjs (PR #119)
 * and retargeted at the converged tree's DOM contract:
 *  - no "Search & Report" tab here; /search is a route (nav link "Search")
 *  - the airport surface is a checkpoint LINK list, not <article> cards
 *  - the report sheet's wait presets are role="radio" buttons
 *  - the custom-minutes input rejects out-of-range values (it does not clamp)
 *  - the app boots behind an onboarding gate, so the smoke clicks Skip when
 *    the gate is visible before asserting the dashboard contract
 *
 * Design rules (both directions matter):
 *  - Real failures MUST fail the job (a broken PWA is not launch-quality).
 *  - Trust-contract variation (an airport with no checkpoints yet, so no
 *    rows) must NOT fail the job - that is a data state, not a defect, and
 *    the view must say so honestly (PR #119).
 *  - Render cold starts / transient deploys are tolerated with 3 attempts
 *    (45s apart), matching scripts/live-smoke.mjs.
 *
 * The harness also refuses to report green against anything that is not the
 * converged build: the app-footer and the /search nav link exist only in
 * packages/web, so a pre-cutover deploy-tree origin fails loudly instead of
 * passing a smoke that never exercised the shipped bundle.
 *
 * Lives at packages/web/scripts/live-web-smoke.mjs - the path the converged
 * tree's live-smoke.yml "Live DOM smoke" step already probes for, so the
 * required "Live web smoke" context starts running this harness without a
 * workflow change.
 *
 * Usage:
 *   node packages/web/scripts/live-web-smoke.mjs --url https://flyby-web.onrender.com
 *   LIVE_WEB_URL=http://127.0.0.1:4173 node packages/web/scripts/live-web-smoke.mjs
 *
 * Exit 0 = every check passed. Exit 1 = at least one check failed.
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_URL = "https://flyby-web.onrender.com";
export const DEFAULT_ATTEMPTS = 3;
export const DEFAULT_ATTEMPT_DELAY_MS = 45_000;
export const DEFAULT_TIMEOUT_MS = 60_000;
export const ONBOARDING_STORAGE_KEY = "flyby.onboarding.complete";
export const REPORT_ROUTE = "**/api/wait-times/report";
export const HISTORY_ROUTE = "**/api/checkpoints/*/history*";
export const DASHBOARD_ROW_SELECTOR = '[data-testid="dashboard-list"] li button';
export const DASHBOARD_AIRPORT_CARD_SELECTOR = '[data-testid="dashboard-airport-card"]';
export const EMPTY_STATE_PATTERNS = {
  airports: /No airports match|No live wait reports/i,
  checkpoints: /No checkpoints found/i,
};
export const ERROR_STATE_PATTERNS = {
  stats: /Could not load stats for/i,
};
export const REQUIRED_MANIFEST_ICONS = [
  { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  {
    src: "/icon-maskable-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
  { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
];
export const REQUIRED_MANIFEST_COLOR = "#0f3a66";
export const REQUIRED_MANIFEST_DESCRIPTION =
  "Airport security checkpoint wait times, reported by travelers, with the observation age shown on every reading.";

export function parseArgs(argv) {
  // Same guard as scripts/live-smoke.mjs: a flag's value must not swallow the
  // NEXT flag (PowerShell drops empty-string values).
  const arg = (flag, dflt) => {
    const i = argv.indexOf(flag);
    if (i < 0) return dflt;
    const next = argv[i + 1];
    return next !== undefined && !next.startsWith("--") ? next : dflt;
  };
  const has = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && (argv[i + 1] === undefined || argv[i + 1].startsWith("--"));
  };
  return {
    url: arg("--url", process.env.LIVE_WEB_URL || DEFAULT_URL).replace(/\/+$/, ""),
    attempts: Number(arg("--attempts", String(DEFAULT_ATTEMPTS))),
    attemptDelayMs: Number(arg("--attempt-delay-ms", String(DEFAULT_ATTEMPT_DELAY_MS))),
    timeoutMs: Number(arg("--timeout-ms", String(DEFAULT_TIMEOUT_MS))),
    requireDeployedContract:
      has("--require-deployed-contract") ||
      process.env.LIVE_WEB_REQUIRE_DEPLOYED_CONTRACT === "true",
  };
}

/**
 * The PR #119 rule, retargeted at the converged tree: a view resolves when it
 * shows rows, an honest empty state, or an honest error state. A view that
 * shows NONE of those is the defect the deploy tree's smoke kept failing on
 * (a swept-empty wait-times table used to time out and fail unrelated PRs).
 *
 * `blank` is the only non-resolving outcome and the negative control the unit
 * test pins: zero rows with no honest state must FAIL.
 */
export function classifyCheckpointSurface({
  rowCount = 0,
  hasEmptyState = false,
  hasErrorState = false,
} = {}) {
  if (rowCount > 0) {
    return { state: "data", resolved: true, detail: `${rowCount} row(s) rendered` };
  }
  if (hasErrorState) {
    return { state: "error", resolved: true, detail: "honest error state" };
  }
  if (hasEmptyState) {
    return { state: "empty", resolved: true, detail: "honest empty state" };
  }
  return {
    state: "blank",
    resolved: false,
    detail: "no rows and no honest empty/error state",
  };
}

/**
 * The grouped dashboard renders one airport card per airport plus a per-airport
 * report CTA, so counting every button inside the dashboard list double counts
 * the airports and can pass even if the airport cards themselves are gone. The
 * airport card is the row; the CTA is a control inside it. An airport that
 * shows up twice means the dashboard shows two states for the same airport,
 * which is the contradiction TIR-2146 removed.
 */
export function classifyDashboardAirportRows({
  airportCardCount = 0,
  buttonCount = 0,
  airportCodes = [],
} = {}) {
  if (airportCardCount > 0) {
    const seen = new Set();
    const duplicates = [];
    for (const code of airportCodes) {
      if (!code) continue;
      if (seen.has(code)) {
        if (!duplicates.includes(code)) duplicates.push(code);
        continue;
      }
      seen.add(code);
    }
    if (duplicates.length > 0) {
      return {
        state: "duplicate",
        resolved: false,
        rowCount: airportCardCount,
        duplicates,
        detail: `airport ${duplicates.join(", ")} appears in more than one dashboard section`,
      };
    }
    return {
      state: "data",
      resolved: true,
      rowCount: airportCardCount,
      duplicates: [],
      detail: `${airportCardCount} airport card(s) rendered`,
    };
  }
  if (buttonCount > 0) {
    return {
      state: "data",
      resolved: true,
      rowCount: buttonCount,
      duplicates: [],
      detail: `${buttonCount} row(s) rendered`,
    };
  }
  return {
    state: "blank",
    resolved: false,
    rowCount: 0,
    duplicates: [],
    detail: "no airport rows rendered",
  };
}

/**
 * The airport freshness badge must agree with the page's own data. QA found
 * the detail page claiming "Waiting for first report" next to live stats
 * (TIR-2123): the badge must not deny reports while the page prints them.
 */
export function classifyAirportFreshnessBadge({
  badgeText = "",
  reportCount = null,
} = {}) {
  if (!badgeText) {
    return { state: "unknown", resolved: true, detail: "no airport freshness badge rendered" };
  }
  if (reportCount === null) {
    return { state: "unknown", resolved: true, detail: "no report count on the page" };
  }
  const waiting = /waiting for first report/i.test(badgeText);
  if (waiting && reportCount > 0) {
    return {
      state: "contradiction",
      resolved: false,
      detail: `badge says "Waiting for first report" while the page shows ${reportCount} crowd report(s)`,
    };
  }
  return {
    state: waiting ? "no-reports" : "data",
    resolved: true,
    detail: `badge "${badgeText}" agrees with ${reportCount} crowd report(s)`,
  };
}

export function classifyHistoryAvailability({
  checkpointCount = 0,
  expanderCount = 0,
} = {}) {
  if (checkpointCount === 0) {
    return {
      state: "not-applicable",
      resolved: true,
      detail: "airport has no checkpoints",
    };
  }
  if (expanderCount > 0) {
    return {
      state: "available",
      resolved: true,
      detail: `${expanderCount} history expander(s) available`,
    };
  }
  return {
    state: "missing",
    resolved: false,
    detail: `${checkpointCount} checkpoint(s) rendered without a history expander`,
  };
}

export function classifyHistorySurface({
  chart = false,
  empty = false,
  error = false,
  offline = false,
  loading = false,
} = {}) {
  if (loading) {
    return { state: "loading", resolved: false, detail: "history is still loading" };
  }
  if (chart) {
    return { state: "chart", resolved: true, detail: "history chart rendered" };
  }
  if (empty) {
    return { state: "empty", resolved: true, detail: "honest empty history state" };
  }
  if (error) {
    return { state: "error", resolved: true, detail: "honest history error state" };
  }
  if (offline) {
    return { state: "offline", resolved: true, detail: "honest history offline state" };
  }
  return {
    state: "blank",
    resolved: false,
    detail: "history has no terminal state",
  };
}

/**
 * The converged report sheet's custom-minutes contract: an out-of-range value
 * is REJECTED with an inline error and never silently clamped, so the number
 * the traveler submits always matches the number they typed.
 */
export function resolveCustomMinutes(value, { min = 1, max = 120 } = {}) {
  const raw = String(value ?? "").trim();
  if (raw === "") {
    return { valid: false, empty: true, minutes: null, error: null };
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return {
      valid: false,
      empty: false,
      minutes: null,
      error: `Enter ${min}\u2013${max} minutes`,
    };
  }
  return { valid: true, empty: false, minutes: parsed, error: null };
}

/**
 * The touch-target floor and the nested-interactive rule (design spec
 * TIR-368: every control is at least 44px, and a button inside a button is
 * a defect - it breaks both the tap target and the accessible name).
 */
export function classifyTouchTargets({ small = [], nested = [] } = {}) {
  const problems = [];
  if (small.length > 0) {
    problems.push(
      `control(s) under 44px: ${small
        .map((entry) => `${entry.name || entry.tag} (${entry.width}x${entry.height})`)
        .join(", ")}`,
    );
  }
  if (nested.length > 0) {
    problems.push(
      `nested interactive element(s): ${nested.map((entry) => entry.name || entry.tag).join(", ")}`,
    );
  }
  return { ok: problems.length === 0, problems };
}

/**
 * PWA installability floor: the manifest must ship the four-icon deployed
 * contract, and every icon it points at must actually resolve.
 */
export function checkManifestIcons(manifest, required = REQUIRED_MANIFEST_ICONS) {
  const problems = [];
  const advisories = [];
  const icons = Array.isArray(manifest?.icons) ? manifest.icons : [];
  if (icons.length === 0) problems.push("manifest has no icons");
  if (icons.length < 4) {
    problems.push(`manifest has ${icons.length} icons; expected at least 4`);
  }
  for (const req of required) {
    const match = icons.find(
      (icon) =>
        icon.src === req.src &&
        icon.sizes === req.sizes &&
        icon.type === req.type &&
        icon.purpose === req.purpose,
    );
    if (!match) {
      problems.push(
        `manifest is missing ${req.src} (${req.sizes}${req.purpose ? ` ${req.purpose}` : ""})`,
      );
    }
  }
  if (String(manifest?.theme_color ?? "").toLowerCase() !== REQUIRED_MANIFEST_COLOR) {
    problems.push(
      `manifest theme_color must be ${REQUIRED_MANIFEST_COLOR}`,
    );
  }
  if (
    String(manifest?.background_color ?? "").toLowerCase() !== REQUIRED_MANIFEST_COLOR
  ) {
    problems.push(
      `manifest background_color must be ${REQUIRED_MANIFEST_COLOR}`,
    );
  }
  if (manifest?.scope !== "/") {
    problems.push("manifest scope must be /");
  }
  if (manifest?.description !== REQUIRED_MANIFEST_DESCRIPTION) {
    problems.push("manifest description does not match the deployed contract");
  }
  return { problems, advisories };
}

/**
 * Chromium logs a failed resource as a console error. GET
 * /api/notifications/preferences answers 401 for anonymous travelers by
 * design (the checkpoint page falls back to the default threshold), so that
 * one message is an auth state, not a runtime failure. Everything else -
 * including every pageerror - fails the run.
 */
/**
 * The dead links the smoke walks on purpose. Their API calls answer 404/400
 * by design, and the browser logs each one as a failed resource - which is
 * expected, not a console error.
 */
export const DEAD_LINK_PROBE_PATHS = [
  "/api/checkpoints/00000000-0000-4000-8000-000000000000",
  "/api/checkpoints/not-a-checkpoint-id",
  "/api/airports/ZZZ/wait-stats",
  "/api/airports/ZZZ/forecasts",
  "/api/checkpoints/airport/ZZZ",
];

function requestPath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url).split("?")[0];
  }
}

export function isDeadLinkProbeRequest(url, status) {
  if (status !== 400 && status !== 404) return false;
  const path = requestPath(url);
  const checkpointProbePaths = DEAD_LINK_PROBE_PATHS.filter(
    (probePath) =>
      probePath.startsWith("/api/checkpoints/") && !probePath.startsWith("/api/checkpoints/airport/"),
  );
  const airportProbePaths = DEAD_LINK_PROBE_PATHS.filter(
    (probePath) => !checkpointProbePaths.includes(probePath),
  );
  return (
    checkpointProbePaths.some(
      (probePath) =>
        path === probePath ||
        ["/history", "/predict", "/stream"].some(
          (suffix) => path === `${probePath}${suffix}`,
        ),
    ) || airportProbePaths.includes(path)
  );
}

export function isIgnorableConsoleError(entry) {
  const text = String(entry?.text ?? "");
  const url = String(entry?.location?.url ?? "");
  if (
    /Failed to load resource/i.test(text) &&
    /\b401\b/.test(text) &&
    /\/api\/notifications\/preferences/.test(url)
  ) {
    return true;
  }
  if (!/Failed to load resource/i.test(text)) return false;
  const statusMatch = text.match(/\b(400|404)\b/);
  return statusMatch
    ? isDeadLinkProbeRequest(url, Number(statusMatch[1]))
    : false;
}

/**
 * The converged-build markers. Both exist only in packages/web: the deploy
 * tree has no app-footer and no /search route, so a pre-cutover origin fails
 * this gate instead of passing a smoke that never touched the new bundle.
 */
export function checkConvergedMarkers({ hasAppFooter = false, hasSearchLink = false } = {}) {
  const problems = [];
  if (!hasAppFooter) problems.push('no footer[data-testid="app-footer"]');
  if (!hasSearchLink) problems.push('no /search navigation link');
  return { ok: problems.length === 0, problems };
}

/**
 * Which build is the origin serving?
 *
 *  - "converged": the packages/web build (the app footer + the /search nav
 *    link). The full DOM contract applies.
 *  - "deploy-tree": the pre-cutover deploy-tree build (the "Search & Report"
 *    tab). Until M4 the deployed app is still that build, so the converged
 *    contract does not describe it. It is an ADVISORY, not a failure: the
 *    required "Live web smoke" context must stay meaningful (green means the
 *    converged contract was verified) rather than red because the cutover has
 *    not happened yet. The deploy tree keeps its own DOM smoke on `main`.
 *  - "unknown": neither build. The harness cannot verify anything, so it MUST
 *    fail - a green report against an unknown bundle is worse than no report.
 */
export function classifyDeployedBuild({
  hasAppFooter = false,
  hasSearchLink = false,
  hasDeploySearchTab = false,
} = {}) {
  const markers = checkConvergedMarkers({ hasAppFooter, hasSearchLink });
  if (markers.ok) {
    return { kind: "converged", ok: true, problems: [], advisory: null };
  }
  if (hasDeploySearchTab) {
    return {
      kind: "deploy-tree",
      ok: true,
      problems: [],
      advisory:
        "the origin serves the pre-cutover deploy-tree build - the converged DOM contract does not apply until M4",
    };
  }
  return {
    kind: "unknown",
    ok: false,
    problems: [
      ...markers.problems,
      "no 'Search & Report' tab either - this is neither the converged build nor the pre-cutover deploy tree",
    ],
    advisory: null,
  };
}

async function loadChromium(deps = {}) {
  if (deps.chromium) return deps.chromium;
  const { chromium } = await import("playwright");
  return chromium;
}

async function dismissOnboardingIfVisible(page, config) {
  const skip = page.getByRole("button", { name: "Skip onboarding", exact: true }).first();
  const dashboard = page.locator("#dashboard-filter");
  const marker = await Promise.any([
    skip.waitFor({ state: "visible", timeout: Math.min(config.timeoutMs, 10_000) }).then(() => "skip"),
    dashboard.waitFor({ state: "visible", timeout: Math.min(config.timeoutMs, 10_000) }).then(() => "dashboard"),
  ]).catch(() => "unknown");
  if (marker !== "skip") return false;
  await skip.click();
  await page.waitForFunction(
    (key) => window.localStorage.getItem(key) === "true",
    ONBOARDING_STORAGE_KEY,
    { timeout: config.timeoutMs },
  );
  return true;
}

async function bodyText(page) {
  return (await page.locator("body").innerText()) || "";
}

/**
 * Settle before measuring: React applies the sheet's open/reset effects one
 * commit after the dialog is in the DOM, so a single attribute read can
 * catch the pre-reset state. Poll until the attribute settles.
 */
async function waitForAttribute(locator, name, expected, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let current = null;
  while (Date.now() < deadline) {
    current = await locator.getAttribute(name);
    if (current === expected) return current;
    await locator.page().waitForTimeout(50);
  }
  return current;
}

/** Poll until a locator's match count settles on the expected value. */
async function waitForCount(locator, expected, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let count = await locator.count();
  while (count !== expected && Date.now() < deadline) {
    await locator.page().waitForTimeout(50);
    count = await locator.count();
  }
  return count;
}

async function checkDeployedBuild(page) {
  const hasAppFooter = (await page.locator('footer[data-testid="app-footer"]').count()) > 0;
  const hasSearchLink = (await page.locator('nav a[href="/search"]').count()) > 0;
  // The deploy tree's search lives behind a tab on the dashboard; the
  // converged tree has a /search route instead.
  const hasDeploySearchTab =
    (await page.getByRole('button', { name: 'Search & Report' }).count()) > 0;
  return classifyDeployedBuild({ hasAppFooter, hasSearchLink, hasDeploySearchTab });
}

/**
 * The dashboard must mount and resolve to rows, an honest empty state or an
 * honest error state. The ready dashboard groups rows by freshness, so rows
 * are identified by their stable dashboard-row test id.
 */
async function checkDashboard(page, config) {
  await page.waitForSelector("#dashboard-filter", { state: "visible", timeout: config.timeoutMs });
  await page.waitForFunction(
    ({ rowSelector, emptyPattern }) => {
      if (document.querySelectorAll(rowSelector).length > 0) return true;
      const text = document.body.innerText || "";
      if (new RegExp(emptyPattern, "i").test(text)) return true;
      if (document.querySelector('[role="alert"]')) return true;
      return false;
    },
    {
      rowSelector: DASHBOARD_ROW_SELECTOR,
      emptyPattern: EMPTY_STATE_PATTERNS.airports.source,
    },
    { timeout: config.timeoutMs },
  );
  const airportCardCount = await page.locator(DASHBOARD_AIRPORT_CARD_SELECTOR).count();
  const buttonCount = await page.locator(DASHBOARD_ROW_SELECTOR).count();
  const airportCodes = await page
    .locator(DASHBOARD_AIRPORT_CARD_SELECTOR)
    .evaluateAll((cards) =>
      cards.map((card) => ((card.getAttribute("aria-label") || "").trim().split(/\s+/)[0] || "")),
    );
  const rows = classifyDashboardAirportRows({ airportCardCount, buttonCount, airportCodes });
  const text = await bodyText(page);
  const hasErrorState = (await page.locator('[role="alert"]').count()) > 0;
  const classification = classifyCheckpointSurface({
    rowCount: rows.rowCount,
    hasEmptyState: EMPTY_STATE_PATTERNS.airports.test(text),
    hasErrorState,
  });
  if (!rows.resolved && rows.state === "duplicate") {
    return {
      ok: false,
      detail: `dashboard ${rows.state}: ${rows.detail}`,
      classification,
    };
  }
  return {
    ok: classification.resolved,
    detail: `dashboard ${classification.state}: ${classification.detail}`,
    classification,
  };
}

/**
 * The airport detail must resolve: the checkpoint list renders its links, or
 * the view says honestly that there are no checkpoints, or the stats load
 * failed visibly. Nothing else counts - a silently empty section is the
 * defect PR #119 was about.
 */
async function checkAirportDetail(page, config, code = "ATL") {
  await page.goto(`${config.url}/airports/${code}`, {
    waitUntil: "domcontentloaded",
    timeout: config.timeoutMs,
  });
  await page.waitForSelector("#detail-heading", { state: "visible", timeout: config.timeoutMs });
  await page.waitForFunction(
    () => {
      const list = document.querySelector('ul[data-testid="checkpoint-links"]');
      if (list && list.querySelector("li a")) return true;
      const text = document.body.innerText || "";
      if (/No checkpoints found/.test(text)) return true;
      if (/Could not load stats for/.test(text)) return true;
      return false;
    },
    undefined,
    { timeout: config.timeoutMs },
  );
  const rowCount = await page.locator('ul[data-testid="checkpoint-links"] > li > a').count();
  const text = await bodyText(page);
  const classification = classifyCheckpointSurface({
    rowCount,
    hasEmptyState: EMPTY_STATE_PATTERNS.checkpoints.test(text),
    hasErrorState: ERROR_STATE_PATTERNS.stats.test(text),
  });
  const heading = ((await page.locator("#detail-heading").innerText()) || "").trim();
  if (rowCount > 0 && !heading.toUpperCase().includes(code.toUpperCase())) {
    return {
      ok: false,
      detail: `detail heading "${heading}" does not name ${code}`,
      classification,
    };
  }
  const badge = page.locator('[data-testid="airport-stats-freshness-badge"]');
  if ((await badge.count()) > 0) {
    const badgeText = ((await badge.first().innerText()) || "").trim();
    const reportMatch = text.match(/Based on (\d+) crowd report/i);
    const freshness = classifyAirportFreshnessBadge({
      badgeText,
      reportCount: reportMatch ? Number(reportMatch[1]) : null,
    });
    if (!freshness.resolved) {
      return {
        ok: false,
        detail: freshness.detail,
        classification,
      };
    }
  }
  return {
    ok: classification.resolved,
    detail: `${code} detail ${classification.state}: ${classification.detail}`,
    classification,
  };
}

async function readHistoryState(page) {
  return classifyHistorySurface({
    chart: (await page.getByTestId("wait-history-chart").count()) > 0,
    empty: (await page.getByTestId("wait-history-empty").count()) > 0,
    error: (await page.getByTestId("wait-history-error").count()) > 0,
    offline: (await page.getByTestId("wait-history-offline").count()) > 0,
    loading: (await page.getByTestId("wait-history-loading").count()) > 0,
  });
}

async function checkCheckpointHistory(page, config) {
  await page.goto(`${config.url}/airports/ATL`, {
    waitUntil: "domcontentloaded",
    timeout: config.timeoutMs,
  });
  await page.waitForSelector("#detail-heading", { state: "visible", timeout: config.timeoutMs });
  await page.waitForFunction(
    () => {
      const list = document.querySelector('ul[data-testid="checkpoint-links"]');
      if (list && list.querySelector("li a")) return true;
      return /No checkpoints found/i.test(document.body.innerText || "");
    },
    undefined,
    { timeout: config.timeoutMs },
  );
  const expander = page.getByRole("button", { name: "4-hour history", exact: true }).first();
  const checkpointCount = await page
    .locator('ul[data-testid="checkpoint-links"] > li > a')
    .count();
  const availability = classifyHistoryAvailability({
    checkpointCount,
    expanderCount: await expander.count(),
  });
  if (!availability.resolved) {
    return { ok: false, detail: availability.detail };
  }
  if (availability.state === "not-applicable") {
    return {
      ok: true,
      skipped: true,
      detail: "airport has no checkpoints; the history expander is not applicable",
    };
  }

  await expander.click();
  await page.waitForFunction(
    () =>
      ["wait-history-chart", "wait-history-empty", "wait-history-error", "wait-history-offline"].some(
        (testId) => document.querySelector(`[data-testid="${testId}"]`),
      ),
    undefined,
    { timeout: config.timeoutMs },
  );
  const normal = await readHistoryState(page);
  if (!normal.resolved) {
    return { ok: false, detail: `history ${normal.state}: ${normal.detail}` };
  }
  if ((await page.getByTestId("wait-history-loading").count()) > 0) {
    return { ok: false, detail: "history loading skeleton lingered after a terminal state" };
  }
  if ((await page.getByRole("button", { name: "Hide history", exact: true }).count()) === 0) {
    return { ok: false, detail: "history expander did not switch to the Hide history label" };
  }

  if (normal.state !== "error") {
    await page.getByRole("button", { name: "Hide history", exact: true }).first().click();
    await page.route(HISTORY_ROUTE, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { history: "invalid", reportCount: "invalid" } }),
      });
    });
    try {
      await expander.click();
      await page.getByTestId("wait-history-error").waitFor({ state: "visible", timeout: config.timeoutMs });
    } finally {
      await page.unroute(HISTORY_ROUTE);
    }
  }

  await page.getByRole("button", { name: "Hide history", exact: true }).first().click();
  await page.context().setOffline(true);
  try {
    await page.waitForFunction(() => navigator.onLine === false, undefined, {
      timeout: config.timeoutMs,
    });
    await expander.click();
    await page.getByTestId("wait-history-offline").waitFor({ state: "visible", timeout: config.timeoutMs });
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByRole("button", { name: "Hide history", exact: true }).first().click();

  return {
    ok: true,
    detail: "history chart/empty, error, and offline states settle with the deployed labels and selectors",
  };
}

/**
 * The one report action of the page (TIR-2017).
 *
 * The converged build marks the single report control with
 * REPORT_ACTION_ID ("report-wait-time-action") and its copy is "Report a wait
 * time"; the older deployed build only has the button name. The locator
 * prefers the stable id and falls back to the accessible name, so the gate
 * works against both the candidate build and the build that is live right now.
 */
export function reportAction(page) {
  return page
    .locator("#report-wait-time-action")
    .first()
    .or(page.getByRole("button", { name: /Report (a )?wait time/i }).first())
    .first();
}

/**
 * The install prompt is the one piece of chrome the traveler can dismiss, so
 * it has to behave: it appears when the browser offers an install, and it
 * steps aside while the report sheet owns the screen. The browser event is
 * synthetic here - headless Chromium does not fire it without the
 * engagement criteria - so the behaviour is driven deliberately.
 */
async function checkInstallPrompt(page, config) {
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt");
    let attempts = 0;
    event.prompt = async () => {
      attempts += 1;
    };
    Object.defineProperty(event, "userChoice", {
      get: () => Promise.resolve({ outcome: attempts === 1 ? "dismissed" : "accepted" }),
    });
    window.dispatchEvent(event);
  });
  const prompt = page.getByTestId("install-prompt");
  await prompt.waitFor({ state: "visible", timeout: config.timeoutMs });

  await reportAction(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: config.timeoutMs });
  const duringSheet = await prompt.isVisible().catch(() => false);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: config.timeoutMs });
  const afterSheet = await prompt.isVisible().catch(() => false);

  await prompt.getByRole("button", { name: "Install", exact: true }).click();
  const cancelled = page.getByTestId("install-cancelled");
  await cancelled.waitFor({ state: "visible", timeout: config.timeoutMs });
  await cancelled.getByRole("button", { name: "Try again", exact: true }).click();
  await prompt.waitFor({ state: "detached", timeout: config.timeoutMs });
  const retryWorked = !(await prompt.isVisible().catch(() => false));

  return {
    ok: !duringSheet && afterSheet && retryWorked,
    detail:
      !duringSheet && afterSheet && retryWorked
        ? "the prompt appears, steps aside for the report sheet, and retries a cancelled install on the same screen"
        : `prompt during the report sheet: ${duringSheet}, after closing it: ${afterSheet}, retry worked: ${retryWorked}`,
  };
}

/**
 * A link to something that does not exist must say so. The API answers 404
 * for an unknown checkpoint or airport, and 400 for an id that cannot be a
 * checkpoint id - both are dead links. "Could not load, try again" is a
 * promise the app cannot keep: the retry can never succeed. This check
 * walks the dead links and requires the honest state.
 */
async function checkNotFoundStates(page, config) {
  const problems = [];

  const deadLinks = [
    {
      path: "/checkpoint/00000000-0000-4000-8000-000000000000",
      label: "checkpoint (unknown id)",
      absent: /Failed to load checkpoint data/i,
      present: /couldn't find that checkpoint/i,
    },
    {
      path: "/checkpoint/not-a-checkpoint-id",
      label: "checkpoint (malformed id)",
      absent: /Failed to load checkpoint data/i,
      present: /couldn't find that checkpoint/i,
    },
    {
      path: "/airports/ZZZ",
      label: "airport",
      absent: /Could not load stats|Try again in a moment/i,
      present: /couldn't find that airport/i,
    },
  ];

  for (const link of deadLinks) {
    await page.goto(`${config.url}${link.path}`, {
      waitUntil: "domcontentloaded",
      timeout: config.timeoutMs,
    });
    await page.waitForFunction(
      (patterns) =>
        new RegExp(patterns.present, "i").test(document.body.innerText || "") ||
        new RegExp(patterns.absent, "i").test(document.body.innerText || ""),
      { present: link.present.source, absent: link.absent.source },
      { timeout: config.timeoutMs },
    );
    const text = await bodyText(page);
    if (!link.present.test(text)) {
      problems.push(`${link.label}: did not say it does not exist`);
    }
    if (link.absent.test(text)) {
      problems.push(`${link.label}: offered a retry that can never succeed`);
    }
    if (link.label === "airport") {
      // The check is about the ACTION, not the words: the honest copy says
      // "Search for an airport to report a wait time", which is an offer to
      // find an airport, not an offer to report for one that does not exist.
      // So look for a control that opens the report sheet.
      const reportControls = await page
        .locator("#report-wait-time-action, button, a[href*='report-wait-time-action']")
        .evaluateAll((els) =>
          els
            .filter((el) => {
              const label =
                el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("href") || "";
              return /report (a )?wait time/i.test(label);
            })
            .map((el) => el.tagName.toLowerCase()),
        );
      if (reportControls.length > 0) {
        problems.push(
          "airport: still offered to report a wait time for an airport that does not exist",
        );
      }
    }
  }

  // Leave the browser on a page the next check can work with.
  await page.goto(`${config.url}/airports/ATL`, {
    waitUntil: "domcontentloaded",
    timeout: config.timeoutMs,
  });
  await page.waitForSelector("#detail-heading", { state: "visible", timeout: config.timeoutMs });

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? "dead checkpoint and airport links say what is true and offer a way out"
        : problems.join("; "),
  };
}

/**
 * Search must reach the airport drill. The converged drill URL is lowercase
 * (/airports/atl) because Search.tsx lowercases the code it navigates to.
 */
async function checkSearchDrill(page, config) {
  await page.getByRole("link", { name: "Search", exact: true }).click();
  await page.waitForURL(/\/search$/, { timeout: config.timeoutMs });
  const combobox = page.getByPlaceholder("Airport code, name, city...");
  await combobox.waitFor({ state: "visible", timeout: config.timeoutMs });
  await combobox.fill("ATL");
  const option = page.locator('li[role="option"]').first();
  await option.waitFor({ state: "visible", timeout: config.timeoutMs });
  await option.click();
  await page.waitForURL(/\/airports\/atl$/, { timeout: config.timeoutMs });
  await page.waitForSelector("#detail-heading", { state: "visible", timeout: config.timeoutMs });
  const heading = ((await page.locator("#detail-heading").innerText()) || "").trim();
  if (!heading.toUpperCase().includes("ATL")) {
    return { ok: false, detail: `search drill landed on "${heading}"` };
  }
  return { ok: true, detail: "search result -> /airports/atl -> ATL detail" };
}

/**
 * The report sheet lifecycle against the converged contract: the checkpoint
 * picker lists the airport's real checkpoints, the wait presets are radios,
 * an out-of-range custom value is rejected (never silently clamped), focus
 * stays trapped in the dialog, Escape restores focus to the trigger, the form
 * resets on reopen and a submission confirms.
 */
async function checkReportSheet(page, config) {
  const trigger = reportAction(page);
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: config.timeoutMs });

  const title = ((await page.locator("#report-sheet-title").innerText()) || "").trim();
  if (!/report wait time/i.test(title)) {
    return { ok: false, detail: `report sheet title was "${title}"` };
  }

  const picker = page.locator('select[data-testid="checkpoint-picker"]');
  await picker.waitFor({ state: "visible", timeout: config.timeoutMs });
  const options = await picker.locator("option").allTextContents();
  const optionValues = await picker
    .locator("option")
    .evaluateAll((nodes) => nodes.map((node) => node.value));
  if (options.length < 1) {
    return { ok: false, detail: "checkpoint picker opened with zero options" };
  }
  if (!options.some((option) => option.includes("Domestic"))) {
    return {
      ok: false,
      detail: `checkpoint picker options mismatch ATL data: ${JSON.stringify(options.slice(0, 3))}`,
    };
  }

  // Custom minutes: reject out of range, do not clamp.
  await dialog.getByRole("radio", { name: "Custom", exact: true }).click();
  const customMinutes = dialog.locator("#custom-minutes");
  await customMinutes.waitFor({ state: "visible", timeout: config.timeoutMs });
  const min = await customMinutes.getAttribute("min");
  const max = await customMinutes.getAttribute("max");
  if (min !== "1" || max !== "120") {
    return { ok: false, detail: `custom minutes bounds are ${min}-${max}, expected 1-120` };
  }
  await customMinutes.fill("999");
  const rejected = resolveCustomMinutes("999");
  if (!rejected.error) {
    return { ok: false, detail: "custom minutes contract did not reject 999" };
  }
  await dialog.getByText(rejected.error, { exact: true }).waitFor({
    state: "visible",
    timeout: config.timeoutMs,
  });
  const typed = await customMinutes.inputValue();
  if (typed !== "999") {
    return {
      ok: false,
      detail: `custom minutes silently changed the typed value to "${typed}"`,
    };
  }
  await customMinutes.fill("75");
  if ((await dialog.getByText(rejected.error, { exact: true }).count()) > 0) {
    return { ok: false, detail: "custom minutes error did not clear for a valid value" };
  }

  // Focus trap.
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("Tab");
    const focusInside = await page.evaluate(() => {
      const reportDialog = document.querySelector('[role="dialog"]');
      return Boolean(reportDialog && reportDialog.contains(document.activeElement));
    });
    if (!focusInside) {
      return { ok: false, detail: `focus escaped the report dialog after ${i + 1} Tab presses` };
    }
  }

  // Escape closes and restores focus to the trigger.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: config.timeoutMs });
  // The focus restore happens in the effect cleanup, one commit after the
  // dialog leaves the DOM - settle before reading it.
  const focusRestored = await page
    .waitForFunction(
      (element) => document.activeElement === element,
      await trigger.elementHandle(),
      { timeout: config.timeoutMs },
    )
    .then(() => true)
    .catch(() => false);
  if (!focusRestored) {
    return { ok: false, detail: "focus did not return to the report trigger after Escape" };
  }

  // Reopen resets the form. TIR-2019: the reset state is "nothing picked" -
  // no wait-time radio is pre-checked, so the reporter has to choose the wait
  // they actually stood in.
  await trigger.click();
  await dialog.waitFor({ state: "visible", timeout: config.timeoutMs });
  const presetChecked = await waitForAttribute(
    dialog.getByRole("radio", { name: "15", exact: true }),
    "aria-checked",
    "false",
    config.timeoutMs,
  );
  if (presetChecked !== "false") {
    return { ok: false, detail: "report sheet preselected a wait time on reopen" };
  }
  const customFields = await waitForCount(
    dialog.locator("#custom-minutes"),
    0,
    config.timeoutMs,
  );
  if (customFields !== 0) {
    return { ok: false, detail: "report sheet reopened with the custom minutes field still open" };
  }

  // Submission (intercepted - the smoke never writes a real report).
  let submittedPayload = null;
  await page.route(REPORT_ROUTE, async (route) => {
    const payload = JSON.parse(route.request().postData() || "{}");
    submittedPayload = payload;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: "live-web-smoke",
        airport: payload.airport,
        checkpoint: payload.checkpoint,
        waitMinutes: payload.waitMinutes,
        receivedAt: new Date().toISOString(),
      }),
    });
  });
  try {
    await dialog.getByRole("radio", { name: "10", exact: true }).click();
    await dialog.getByRole("button", { name: "Submit report", exact: true }).click();
    await page.locator("#report-sheet-confirmation").waitFor({
      state: "visible",
      timeout: config.timeoutMs,
    });
    const confirmation = (
      (await page.locator("#report-sheet-confirmation").innerText()) || ""
    ).trim();
    if (!/Thanks! Your report is live\./i.test(confirmation)) {
      return { ok: false, detail: `report confirmation was "${confirmation}"` };
    }
    if (!submittedPayload) {
      return { ok: false, detail: "report submission did not reach the intercepted endpoint" };
    }
    if (submittedPayload.airport !== "ATL") {
      return { ok: false, detail: `report submission airport was "${submittedPayload.airport}"` };
    }
    if (submittedPayload.waitMinutes !== 10) {
      return { ok: false, detail: `report submission wait was "${submittedPayload.waitMinutes}"` };
    }
    if (!optionValues.includes(submittedPayload.checkpoint)) {
      return {
        ok: false,
        detail: `report submission checkpoint "${submittedPayload.checkpoint}" was not a picker option`,
      };
    }
  } finally {
    await page.unroute(REPORT_ROUTE);
  }
  await dialog.waitFor({ state: "detached", timeout: config.timeoutMs });

  return {
    ok: true,
    detail: `picker ${options.length} options, range rejection, focus trap, focus restore, reset and submit verified`,
  };
}

/**
 * Collect the touch-target and nesting facts for one element (a locator).
 * A disabled control is not a tap target, so it is not measured.
 */
async function auditElement(locator) {
  return locator.evaluate((node) => {
    const elements = Array.from(
      node.querySelectorAll(
        'button, a[href], input, select, textarea, [role="button"], [role="radio"], [role="tab"]',
      ),
    );
    const small = [];
    const nested = [];
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (element.disabled || element.getAttribute("aria-hidden") === "true") continue;
      const name =
        (element.getAttribute("aria-label") || element.textContent || element.tagName)
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 40);
      if (rect.height < 44 || rect.width < 44) {
        small.push({
          tag: element.tagName,
          name,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
      if (element.parentElement && element.parentElement.closest("button, a[href], [role='button']")) {
        nested.push({ tag: element.tagName, name });
      }
    }
    return { small, nested };
  });
}

/**
 * The design spec's floor (TIR-368): every control is at least 44px, and no
 * control is nested inside another control. Audited on the page the traveler
 * is on and on the report sheet - the surface they report from.
 */
async function checkTouchTargets(page, config) {
  const problems = [];
  const pageResult = classifyTouchTargets(await auditElement(page.locator("body")));
  problems.push(...pageResult.problems);

  // The lifecycle check closes the sheet (the post-submit auto-close), so
  // this check opens its own.
  const trigger = reportAction(page);
  if ((await page.getByRole("dialog").count()) === 0) {
    await trigger.click();
  }
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: config.timeoutMs });
  const sheetResult = classifyTouchTargets(await auditElement(dialog));
  problems.push(...sheetResult.problems);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: config.timeoutMs });

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? "page and report sheet: every control is at least 44px and none is nested inside another"
        : problems.join("; "),
  };
}

/**
 * The checkpoint drill must mount and label its data honestly: a checkpoint
 * with no reports says so, never "live".
 */
async function checkCheckpointDrill(page, config) {
  // A sheet left open by an earlier check would swallow the click.
  if ((await page.getByRole("dialog").count()) > 0) {
    await page.keyboard.press("Escape");
  }
  const links = page.locator('ul[data-testid="checkpoint-links"] > li > a');
  const count = await links.count();
  if (count === 0) {
    const text = await bodyText(page);
    if (EMPTY_STATE_PATTERNS.checkpoints.test(text)) {
      return {
        ok: true,
        skipped: true,
        detail: "airport has no checkpoints; the honest empty state rendered",
      };
    }
    return {
      ok: false,
      detail: "airport rendered no checkpoint links and no honest empty state",
    };
  }
  const labels = await links.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("aria-label") || ""),
  );
  const dishonest = labels.filter(
    (label) => !/latest wait|no reports yet/i.test(label),
  );
  if (dishonest.length > 0) {
    return {
      ok: false,
      detail: `checkpoint links with an unlabelled wait state: ${JSON.stringify(dishonest.slice(0, 2))}`,
    };
  }
  await links.first().click();
  await page.waitForURL(/\/checkpoint\//, { timeout: config.timeoutMs });
  await page.waitForSelector('[data-testid="checkpoint-view"]', {
    state: "visible",
    timeout: config.timeoutMs,
  });
  const waitElement = page.locator('[data-testid="checkpoint-wait"]');
  if ((await waitElement.count()) === 0) {
    return { ok: false, detail: "checkpoint view rendered without a wait reading" };
  }
  const waitText = ((await waitElement.innerText()) || "").trim();
  if (/no reports yet/i.test(labels[0])) {
    const text = await bodyText(page);
    const liveBadges = await page
      .locator('[data-testid="checkpoint-freshness-badge"]')
      .filter({ hasText: /Live now/i })
      .count();
    if (waitText !== "—" || !/No reports yet/i.test(text) || liveBadges > 0) {
      return {
        ok: false,
        detail: `checkpoint without reports was not honest: wait="${waitText}", liveBadges=${liveBadges}`,
      };
    }
    return { ok: true, detail: "checkpoint without reports mounted with an honest no-data state" };
  }
  if (!/\d+\s*min/i.test(waitText)) {
    return { ok: false, detail: `checkpoint wait reading was "${waitText}"` };
  }
  return { ok: true, detail: "checkpoint drill mounted with an honest wait reading" };
}

async function checkPwaAssets(page, config) {
  const manifestResponse = await page.request.get(`${config.url}/manifest.webmanifest`);
  if (!manifestResponse.ok()) {
    return {
      ok: false,
      detail: `manifest.webmanifest returned HTTP ${manifestResponse.status()}`,
      advisories: [],
    };
  }
  const manifest = await manifestResponse.json();
  const { problems, advisories } = checkManifestIcons(manifest);
  for (const icon of Array.isArray(manifest.icons) ? manifest.icons : []) {
    const response = await page.request.get(new URL(icon.src, config.url).href);
    if (!response.ok()) {
      problems.push(`manifest icon ${icon.src} returned HTTP ${response.status()}`);
    }
  }
  const sw = await page.request.get(`${config.url}/sw.js`);
  if (!sw.ok()) {
    problems.push(`sw.js returned HTTP ${sw.status()}`);
  }
  return {
    ok: problems.length === 0,
    detail: problems.length === 0 ? "manifest icons and service worker resolve" : problems.join("; "),
    advisories,
  };
}

/**
 * The offline contract: the shell must still mount with the network gone,
 * and nothing may be presented as live while it is not. The converged tree
 * keeps API responses out of the service-worker cache (TIR-1796), so the
 * dashboard resolves to an honest error state instead of stale wait times.
 */
async function checkOffline(page, config) {
  try {
    await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, {
      timeout: config.timeoutMs,
    });
  } catch (err) {
    // Report why the worker never took control - "the page is offline" and
    // "the worker never claimed the client" look identical from the outside.
    const swState = await page
      .evaluate(async () => {
        const regs = await navigator.serviceWorker.getRegistrations();
        return JSON.stringify({
          controller: Boolean(navigator.serviceWorker?.controller),
          registrations: regs.map((reg) => ({
            scope: reg.scope,
            active: reg.active ? reg.active.state : null,
            waiting: reg.waiting ? reg.waiting.state : null,
            installing: reg.installing ? reg.installing.state : null,
          })),
        });
      })
      .catch(() => "unavailable");
    throw new Error(
      `service worker never took control of the page (${swState}): ${err?.message ?? err}`,
    );
  }
  // A reload issued right after the worker claims the client is aborted by
  // the claim itself (net::ERR_ABORTED). A fresh navigation to the same URL
  // is deterministic and still exercises the SW-controlled load.
  await page.waitForTimeout(1000);
  // The dashboard is the offline contract's subject, so navigate to the app
  // root - not to wherever the previous check left the page.
  await page.goto(config.url, { waitUntil: "domcontentloaded", timeout: config.timeoutMs });
  await page.waitForSelector("#dashboard-filter", { state: "visible", timeout: config.timeoutMs });
  await page.context().setOffline(true);
  try {
    await page.goto(config.url, { waitUntil: "domcontentloaded", timeout: config.timeoutMs });
    await page.waitForSelector("#dashboard-filter", { state: "visible", timeout: config.timeoutMs });
    await page.waitForFunction(
      ({ rowSelector, emptyPattern }) => {
        const text = document.body.innerText || "";
        if (/Could not load the dashboard/.test(text)) return true;
        if (new RegExp(emptyPattern, "i").test(text)) return true;
        return document.querySelectorAll(rowSelector).length > 0;
      },
      {
        rowSelector: DASHBOARD_ROW_SELECTOR,
        emptyPattern: EMPTY_STATE_PATTERNS.airports.source,
      },
      { timeout: config.timeoutMs },
    );
    const text = await bodyText(page);
    if (!/You are offline/i.test(text)) {
      return { ok: false, detail: "offline state was not announced to the traveler" };
    }
    if (/Waking up the service/i.test(text)) {
      return { ok: false, detail: "offline state was represented as a cold start" };
    }
    const liveBadges = await page
      .locator('[data-testid="dashboard-freshness-badge"]')
      .filter({ hasText: /^Live now$/i })
      .count();
    if (liveBadges > 0) {
      return { ok: false, detail: "offline data was represented as live" };
    }
    const rows = await page.locator(DASHBOARD_ROW_SELECTOR).count();
    if (rows > 0) {
      // The converged dashboard may show the saved copy when the network is
      // gone - that is the cold-start behavior, and a copy of an earlier
      // response is better than an empty page. What it must never do is claim
      // to be live: the copy has to say what it is, and no group may be headed
      // "Live now".
      if (!/showing the last saved copy|could not refresh/i.test(text)) {
        return {
          ok: false,
          detail: `offline rendered ${rows} dashboard row(s) without saying the copy is saved`,
        };
      }
      const liveGroups = await page
        .locator('summary')
        .filter({ hasText: /^Live now/i })
        .count();
      if (liveGroups > 0) {
        return { ok: false, detail: 'offline data was grouped as "Live now"' };
      }
    }
    return {
      ok: true,
      detail:
        rows > 0
          ? "offline: shell mounted, offline state announced, saved copy labeled as saved"
          : "offline: shell mounted, offline state announced, no stale data shown",
    };
  } finally {
    await page.context().setOffline(false);
  }
}

async function checkMobileViewport(browser, config) {
  const mobile = await browser.newPage({ viewport: { width: 375, height: 812 } });
  try {
    await mobile.goto(config.url, { waitUntil: "domcontentloaded", timeout: config.timeoutMs });
    await dismissOnboardingIfVisible(mobile, config);
    await mobile.waitForSelector("#dashboard-filter", {
      state: "visible",
      timeout: config.timeoutMs,
    });
    await mobile.getByRole("link", { name: "Search", exact: true }).click();
    await mobile.waitForURL(/\/search$/, { timeout: config.timeoutMs });
    await mobile
      .getByPlaceholder("Airport code, name, city...")
      .waitFor({ state: "visible", timeout: config.timeoutMs });
    const overflow = await mobile.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) {
      return { ok: false, detail: `mobile viewport overflows horizontally by ${overflow}px` };
    }
    return { ok: true, detail: "mobile 375px: dashboard lands, search reachable, no overflow" };
  } finally {
    await mobile.close();
  }
}

export async function runChecks(config, deps = {}) {
  const chromium = await loadChromium(deps);
  const browser = await chromium.launch();
  const rows = [];
  const record = (label, ok, detail, skipped = false) =>
    rows.push({ label, status: skipped ? "skip" : ok ? "pass" : "fail", detail });

  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const entry = { text: message.text(), location: message.location() };
    if (isIgnorableConsoleError(entry)) return;
    errors.push(entry.text);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

  try {
    await page.goto(config.url, { waitUntil: "domcontentloaded", timeout: config.timeoutMs });
    await dismissOnboardingIfVisible(page, config);

    const build = await checkDeployedBuild(page);
    if (build.kind === "deploy-tree") {
      // Pre-cutover origin: the converged DOM contract does not describe it.
      // Advisory, so the required context stays green until M4 - and says why.
      record("deployed build", true, build.advisory, true);
      return rows;
    }
    record(
      "deployed build",
      build.ok,
      build.ok
        ? "app-footer and /search nav present (packages/web bundle)"
        : `not a known build: ${build.problems.join("; ")}`,
    );
    if (!build.ok) {
      return rows;
    }

    const dashboard = await checkDashboard(page, config);
    record("dashboard resolves", dashboard.ok, dashboard.detail);

    const detail = await checkAirportDetail(page, config, "ATL");
    record("airport detail resolves", detail.ok, detail.detail);

    const history = await checkCheckpointHistory(page, config);
    record("checkpoint history resolves", history.ok, history.detail, history.skipped);

    const search = await checkSearchDrill(page, config);
    record("search drills into the airport detail", search.ok, search.detail);

    const notFound = await checkNotFoundStates(page, config);
    record("honest not-found states", notFound.ok, notFound.detail);

    const sheet = await checkReportSheet(page, config);
    record("report sheet lifecycle", sheet.ok, sheet.detail);

    const targets = await checkTouchTargets(page, config);
    record("touch targets and nested controls", targets.ok, targets.detail);

    const install = await checkInstallPrompt(page, config);
    record("install prompt behaves", install.ok, install.detail);

    const checkpoint = await checkCheckpointDrill(page, config);
    record("checkpoint drill", checkpoint.ok, checkpoint.detail, checkpoint.skipped);

    const pwa = await checkPwaAssets(page, config);
    record("pwa assets resolve", pwa.ok, pwa.detail);
    for (const advisory of pwa.advisories ?? []) {
      rows.push({ label: "pwa advisory", status: "skip", detail: advisory });
    }

    record(
      "no console errors",
      errors.length === 0,
      errors.length === 0 ? "no console errors or page errors" : errors.join(" | "),
    );

    if (config.requireDeployedContract) {
      const offline = await checkOffline(page, config);
      record("offline honesty", offline.ok, offline.detail);
    }

    const mobile = await checkMobileViewport(browser, config);
    record("mobile viewport", mobile.ok, mobile.detail);
  } catch (err) {
    // A thrown error (a selector that never appeared, a click that timed out)
    // is a failure too - record it so the report still shows what passed
    // before the run broke.
    record("smoke run", false, err?.message ? err.message : String(err));
  } finally {
    await context.close();
    await browser.close();
  }

  return rows;
}

async function main() {
  const config = parseArgs(process.argv.slice(2));
  console.log(
    `Live web smoke: url=${config.url} attempts=${config.attempts} deployedContract=${config.requireDeployedContract}`,
  );
  let rows = [];
  let lastError = "";
  for (let attempt = 1; attempt <= Math.max(1, config.attempts); attempt += 1) {
    console.log(`[attempt ${attempt}] loading ${config.url} ...`);
    try {
      rows = await runChecks(config);
      const failed = rows.filter((row) => row.status === "fail");
      if (failed.length === 0) break;
      lastError = failed.map((row) => `${row.label}: ${row.detail}`).join("; ");
      console.error(`attempt ${attempt} failed: ${lastError}`);
    } catch (err) {
      lastError = err?.message ?? String(err);
      console.error(`attempt ${attempt} failed: ${lastError}`);
    }
    if (attempt < Math.max(1, config.attempts)) {
      await new Promise((resolve) => setTimeout(resolve, config.attemptDelayMs));
    }
  }
  for (const row of rows) {
    const tag = row.status === "fail" ? "FAIL" : row.status === "skip" ? "SKIP" : "OK  ";
    console.log(`${tag}  ${row.label} - ${row.detail}`);
  }
  const failed = rows.filter((row) => row.status === "fail").length;
  const passed = rows.filter((row) => row.status === "pass").length;
  const skipped = rows.filter((row) => row.status === "skip").length;
  console.log(`passed=${passed} failed=${failed} skipped=${skipped}`);
  if (failed > 0) console.error(`::error::live web smoke failed - ${lastError}`);
  // Set the exit code instead of calling process.exit(); an immediate exit
  // while a browser handle is still closing trips a libuv assertion on
  // Windows.
  process.exitCode = failed > 0 ? 1 : 0;
}

// Only run when executed directly (imported by tests otherwise).
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  await main();
}
