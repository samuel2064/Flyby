'use strict';

// TIR-298 regression suite: GET /api/wait-times must never fabricate records.
// Runs in in-memory mode (no database) with Node's built-in test runner, so
// `npm test` works with only production dependencies installed.

delete process.env.DATABASE_URL; // force in-memory mode: deterministic, no DB
delete process.env.VAPID_PUBLIC_KEY; // ensure no VAPID key leaks into test boot (TIR-364)
process.env.PORT = '3787'; // dedicated test port; CI boot check uses 3000
process.env.SSE_KEEPALIVE_MS = '250'; // make keepalive frames observable in tests

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { httpServer, computeForecast, checkpointIdFor, findCheckpointById, bucketWaitHistory } =
  require('./server.js');
const sharedData = require('../../data/airports.json');

const BASE = `http://127.0.0.1:${process.env.PORT}`;

const ready = new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once('listening', resolve);
});

after(() => new Promise((resolve) => httpServer.close(() => resolve())));

test('unknown airport code returns 404 Airport not found', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airport=YYY`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Airport not found' });
});

test('unknown airportId returns 404 Airport not found', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airportId=apt-zzz`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Airport not found' });
});

test('known airport with no reports returns empty list, never a fabricated record', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airport=SEA`);
  assert.equal(res.status, 200);
  // Before TIR-298 this fabricated [{airport:'SEA',checkpoint:'Main',waitMinutes:12,updatedAt:<now>}]
  assert.deepEqual(await res.json(), []);
});

test('known airport codes are case-insensitive (jfk)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airport=jfk`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test('airportId accepts the airport id (apt-jfk) as well as the code', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airportId=apt-jfk`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test('whitespace-padded known code is accepted', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airport=${encodeURIComponent(' sea ')}`);
  assert.equal(res.status, 200);
});

test('no filter returns 200 with an array (no fabricated default airport)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test('health endpoint still responds ok (boot sanity)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
});

test('root /health alias returns the same payload contract as /api/health (TIR-1668)', async () => {
  await ready;
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'flyby-api');
  assert.equal(typeof body.timestamp, 'string');
  const root = await (await fetch(`${BASE}/`)).json();
  assert.ok(root.endpoints.includes('/health'), 'root index advertises /health');
});

test('CORS allows only the configured production web origin', async () => {
  await ready;
  const allowed = await fetch(`${BASE}/api/health`, {
    headers: { Origin: 'https://flyby-web.onrender.com' },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://flyby-web.onrender.com');

  const disallowed = await fetch(`${BASE}/api/health`, {
    headers: { Origin: 'https://attacker.example' },
  });
  assert.equal(disallowed.status, 200);
  assert.equal(disallowed.headers.get('access-control-allow-origin'), null);
});

test('CORS preflight rejects unconfigured origins', async () => {
  await ready;
  const allowed = await fetch(`${BASE}/api/wait-times`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://flyby-web.onrender.com',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://flyby-web.onrender.com');

  const disallowed = await fetch(`${BASE}/api/wait-times`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://attacker.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed.headers.get('access-control-allow-origin'), null);
});

test('VAPID public key is environment-only and fails closed when unset', async () => {
  await ready;
  delete process.env.VAPID_PUBLIC_KEY;
  const missing = await fetch(`${BASE}/api/vapid-public-key`);
  assert.equal(missing.status, 503);
  assert.deepEqual(await missing.json(), {
    error: 'Push notifications not configured: VAPID_PUBLIC_KEY is not set',
  });

  process.env.VAPID_PUBLIC_KEY = 'configured-public-key';
  try {
    const configured = await fetch(`${BASE}/api/vapid-public-key`);
    assert.equal(configured.status, 200);
    assert.deepEqual(await configured.json(), { publicKey: 'configured-public-key' });
  } finally {
    delete process.env.VAPID_PUBLIC_KEY;
  }
});

// --- TIR-299: authenticated DELETE /api/reports/:id ---------------------------
// In-memory mode (no DB): reports are never persisted, so an authenticated
// delete of a well-formed id answers 404 "Report not found" - distinct from the
// catch-all 404 {"error":"not_found","path":...} that a missing route returns.

const ADMIN_KEY = 'test-admin-key-0123456789abcdef';

test('DELETE /api/reports/:id without a key returns 401 (route exists, not catch-all)', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890`, { method: 'DELETE' });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Invalid or missing admin key' });
});

test('DELETE /api/reports/:id with a wrong key returns 401', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890`, {
    method: 'DELETE',
    headers: { 'X-Admin-Key': 'not-the-admin-key' },
  });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Invalid or missing admin key' });
});

test('DELETE /api/reports/:id accepts Authorization: Bearer auth', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ADMIN_KEY}` },
  });
  // 404 "Report not found": authenticated, in-memory mode has no persisted rows
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Report not found' });
});

test('authenticated DELETE with X-Admin-Key and unknown id returns 404 Report not found', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890`, {
    method: 'DELETE',
    headers: { 'X-Admin-Key': ADMIN_KEY },
  });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Report not found' });
});

test('authenticated DELETE with an invalid id format returns 400', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const res = await fetch(`${BASE}/api/reports/bad%20id%21`, {
    method: 'DELETE',
    headers: { 'X-Admin-Key': ADMIN_KEY },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid report id' });
});

test('authenticated DELETE with an oversized id returns 400', async () => {
  await ready;
  process.env.ADMIN_API_KEY = ADMIN_KEY;
  const longId = 'a'.repeat(65);
  const res = await fetch(`${BASE}/api/reports/${longId}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Key': ADMIN_KEY },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid report id' });
});

test('DELETE /api/reports/:id is fail-closed (503) when ADMIN_API_KEY is unset', async () => {
  await ready;
  delete process.env.ADMIN_API_KEY;
  try {
    const res = await fetch(`${BASE}/api/reports/rpt_1234567890`, {
      method: 'DELETE',
      headers: { 'X-Admin-Key': 'anything' },
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error, 'Report deletion is disabled: ADMIN_API_KEY is not configured');
  } finally {
    process.env.ADMIN_API_KEY = ADMIN_KEY;
  }
});

// --- TIR-300: pattern-based wait-time forecasts ---------------------------------
// In-memory mode persists no reports, so the HTTP tests cover validation,
// 404s, and the empty-data no-fabrication shape. The forecast math itself
// (hour bucketing, live blending, best-hours ranking) is unit-tested against
// computeForecast directly below.

test('predict returns the full forecast shape for a known checkpoint id', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/predict`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    data: {
      checkpointId: 'ck-jfk-main',
      airportCode: 'JFK',
      airportName: 'John F. Kennedy International',
      code: null,
      name: 'Main',
      terminal: null,
      historyDays: 30,
      horizon: 12,
      timezone: 'America/New_York',
      sampleCount: 0,
      overallAverageMinutes: null,
      currentConsensusMinutes: null,
      liveConsensusMinutes: null,
      predictions: [],
      bestHours: [],
    },
  });
});

test('predict echoes explicit horizon and days', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/predict?horizon=5&days=7`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.horizon, 5);
  assert.equal(body.data.historyDays, 7);
});

test('predict returns 404 for an unknown well-formed checkpoint id', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-north-terminal-2/predict`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Checkpoint not found' });
});

test('predict returns 400 for a malformed checkpoint id', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/Main%20Checkpoint/predict`);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid checkpoint id' });
});

test('predict rejects an out-of-range or non-integer horizon', async () => {
  await ready;
  for (const horizon of ['0', '25', 'abc', '-1']) {
    const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/predict?horizon=${horizon}`);
    assert.equal(res.status, 400, `horizon=${horizon}`);
    assert.deepEqual(await res.json(), {
      error: 'horizon must be a positive integer between 1 and 24',
    });
  }
});

test('predict rejects an out-of-range days window', async () => {
  await ready;
  for (const days of ['0', '31', 'abc']) {
    const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/predict?days=${days}`);
    assert.equal(res.status, 400, `days=${days}`);
    assert.deepEqual(await res.json(), {
      error: 'days must be a positive integer between 1 and 30',
    });
  }
});

test('batch forecasts return one forecast per checkpoint for a known airport', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/JFK/forecasts`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.airportCode, 'JFK');
  assert.equal(body.data.airportName, 'John F. Kennedy International');
  assert.equal(body.data.timezone, 'America/New_York');
  assert.equal(body.data.historyDays, 30);
  assert.equal(body.data.horizon, 12);
  // One forecast per configured checkpoint (TIR-313: JFK now carries its real
  // terminal checkpoints in addition to the launch-era 'Main').
  const jfkCheckpoints = sharedData.checkpointsByAirport.JFK;
  assert.equal(body.data.forecasts.length, jfkCheckpoints.length);
  assert.ok(body.data.forecasts.length >= 1);
  const main = body.data.forecasts.find((f) => f.checkpointId === 'ck-jfk-main');
  assert.ok(main, 'ck-jfk-main forecast must be present');
  assert.equal(main.name, 'Main');
  assert.equal(main.code, null);
  assert.equal(main.terminal, null);
  // No persisted reports -> empty forecast, never fabricated values (TIR-298 trust principle)
  assert.equal(main.sampleCount, 0);
  assert.deepEqual(main.predictions, []);
  assert.deepEqual(main.bestHours, []);
});

test('batch forecasts normalize lowercase airport codes', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/jfk/forecasts`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.airportCode, 'JFK');
});

test('batch forecasts use the airport timezone for bucketing', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/SEA/forecasts`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.timezone, 'America/Los_Angeles');
  assert.equal(body.data.forecasts[0].timezone, 'America/Los_Angeles');
});

test('batch forecasts return 404 for an unknown airport code', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/QQQ/forecasts`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Airport not found' });
});

test('batch forecasts return 400 for an invalid airport code format', async () => {
  await ready;
  for (const code of ['1A', 'AB', 'toolong']) {
    const res = await fetch(`${BASE}/api/airports/${code}/forecasts`);
    assert.equal(res.status, 400, `code=${code}`);
    assert.deepEqual(await res.json(), {
      error: 'Invalid airport code. Must be a 3-letter IATA code.',
    });
  }
});

test('batch forecasts reject invalid horizon and days', async () => {
  await ready;
  const badHorizon = await fetch(`${BASE}/api/airports/JFK/forecasts?horizon=25`);
  assert.equal(badHorizon.status, 400);
  assert.deepEqual(await badHorizon.json(), {
    error: 'horizon must be a positive integer between 1 and 24',
  });
  const badDays = await fetch(`${BASE}/api/airports/JFK/forecasts?days=0`);
  assert.equal(badDays.status, 400);
  assert.deepEqual(await badDays.json(), {
    error: 'days must be a positive integer between 1 and 30',
  });
});

test('batch forecasts and single predict share the same core (parity)', async () => {
  await ready;
  const [batch, single] = await Promise.all([
    fetch(`${BASE}/api/airports/JFK/forecasts?horizon=7&days=3`).then((r) => r.json()),
    fetch(`${BASE}/api/checkpoints/ck-jfk-main/predict?horizon=7&days=3`).then((r) => r.json()),
  ]);
  const forecast = batch.data.forecasts.find((f) => f.checkpointId === 'ck-jfk-main');
  assert.ok(forecast, 'batch must include ck-jfk-main');
  // The core fields must be identical: both endpoints call the same
  // computeForecast, so batch and single results can never diverge.
  for (const key of [
    'timezone',
    'sampleCount',
    'overallAverageMinutes',
    'currentConsensusMinutes',
    'liveConsensusMinutes',
    'predictions',
    'bestHours',
  ]) {
    assert.deepEqual(forecast[key], single.data[key], `parity on ${key}`);
  }
});

test('checkpoint ids are deterministic slugs and resolve back to checkpoints', () => {
  assert.equal(checkpointIdFor('JFK', 'Main'), 'ck-jfk-main');
  assert.equal(checkpointIdFor('ORD', 'Terminal 2'), 'ck-ord-terminal-2');
  const resolved = findCheckpointById('ck-sea-main');
  assert.equal(resolved.airport.code, 'SEA');
  assert.equal(resolved.name, 'Main');
  assert.equal(findCheckpointById('ck-jfk-north'), null);
});

// --- TIR-300: computeForecast unit tests (the forecast math itself) -------------

// A report `daysAgo` at the given UTC hour.
function reportAt(daysAgo, utcHour, minutes) {
  const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  at.setUTCHours(utcHour, 0, 0, 0);
  return { minutes, reportedAt: at };
}

test('computeForecast with no reports returns an empty forecast, never fabricated values', () => {
  const core = computeForecast('UTC', [], 12);
  assert.equal(core.timezone, 'UTC');
  assert.equal(core.sampleCount, 0);
  assert.equal(core.overallAverageMinutes, null);
  assert.equal(core.currentConsensusMinutes, null);
  assert.equal(core.liveConsensusMinutes, null);
  assert.deepEqual(core.predictions, []);
  assert.deepEqual(core.bestHours, []);
});

test('computeForecast suppresses predictions and best hours below the 5-report minimum', () => {
  const now = new Date();
  const hour = (now.getUTCHours() + 20) % 24;
  const waitTimes = [10, 20, 30, 40].map((minutes) => reportAt(2, hour, minutes));
  const core = computeForecast('UTC', waitTimes, 24);

  assert.equal(core.sampleCount, 4);
  assert.equal(core.overallAverageMinutes, null, 'historical average suppressed below 5 reports (TIR-2147)');
  assert.deepEqual(core.predictions, []);
  assert.deepEqual(core.bestHours, []);
});

test('computeForecast bucketizes hour-of-day history in the airport timezone', () => {
  // Deterministic upcoming hours (same trick as the monorepo suite): reports
  // at (now+20)%24 and (now+21)%24 two days ago always fall inside horizon=24
  // regardless of wall-clock, and stay outside both consensus windows.
  const now = new Date();
  const hourA = (now.getUTCHours() + 20) % 24; // 2 reports {10,20} -> pattern avg 15
  const hourB = (now.getUTCHours() + 21) % 24; // 4 reports {40,44,46,50} -> pattern avg 45
  const waitTimes = [
    reportAt(2, hourA, 10),
    reportAt(2, hourA, 20),
    reportAt(2, hourB, 40),
    reportAt(2, hourB, 44),
    reportAt(2, hourB, 46),
    reportAt(2, hourB, 50),
  ];
  const core = computeForecast('UTC', waitTimes, 24);

  assert.equal(core.sampleCount, 6);
  assert.equal(core.overallAverageMinutes, 35); // (10+20+40+44+46+50)/6
  assert.equal(core.currentConsensusMinutes, null); // all reports are 2 days old
  assert.equal(core.liveConsensusMinutes, null);

  const predA = core.predictions.find((p) => p.hour === hourA);
  assert.equal(predA.source, 'pattern');
  assert.equal(predA.predictedMinutes, 15);
  assert.equal(predA.sampleCount, 2);
  assert.equal(predA.confidence, 0.2); // min(1, 2/10)

  const predB = core.predictions.find((p) => p.hour === hourB);
  assert.equal(predB.source, 'pattern');
  assert.equal(predB.predictedMinutes, 45);
  assert.equal(predB.sampleCount, 4);
  assert.equal(predB.confidence, 0.4); // min(1, 4/10)

  // Hours with no history fall back to the overall average at halved confidence.
  const hourC = (now.getUTCHours() + 2) % 24;
  const predC = core.predictions.find((p) => p.hour === hourC);
  assert.equal(predC.source, 'fallback');
  assert.equal(predC.predictedMinutes, 35);
  assert.equal(predC.sampleCount, 0);
  assert.equal(predC.confidence, 0.3); // round(min(1, 6/10) * 0.5 * 100) / 100

  // bestHours: only pattern-backed hours, sorted by predicted wait.
  assert.equal(core.bestHours.length, 2);
  assert.equal(core.bestHours[0].hour, hourA);
  assert.equal(core.bestHours[0].predictedMinutes, 15);
  assert.equal(core.bestHours[1].hour, hourB);
  assert.equal(core.bestHours[1].predictedMinutes, 45);
});

test('computeForecast blends live consensus into the imminent slots without double-counting', () => {
  const currentHour = new Date().getUTCHours();
  const waitTimes = [
    // History at the current hour: the live reports must NOT add to this bucket.
    reportAt(2, currentHour, 50),
    reportAt(2, currentHour, 50),
    reportAt(2, currentHour, 50),
    // Two fresh identical live reports (within the 60-minute window) -> exact
    // live consensus of 100.
    { minutes: 100, reportedAt: new Date(Date.now() - 5 * 60 * 1000) },
    { minutes: 100, reportedAt: new Date(Date.now() - 10 * 60 * 1000) },
  ];
  const core = computeForecast('UTC', waitTimes, 12);

  assert.equal(core.liveConsensusMinutes, 100);
  assert.equal(core.currentConsensusMinutes, 100); // only live reports are within 6h

  const [slot0, slot1, slot2] = core.predictions;
  // Slot 0 (current hour): 60% live + 40% pattern. Pattern = 50 (the history
  // reports; the live reports were excluded from the bucket).
  assert.equal(slot0.source, 'blended');
  assert.equal(slot0.predictedMinutes, 80); // round(0.6*100 + 0.4*50)
  assert.equal(slot0.sampleCount, 3); // no double-count: history only
  assert.equal(slot0.confidence, 0.5); // min(1, (3 pattern + 2 live)/10)

  // Slot 1 (next hour): 30% live + 70% pattern. No history at that hour, so
  // the pattern is the overall average (50+50+50+100+100)/5 = 70.
  assert.equal(slot1.source, 'blended');
  assert.equal(slot1.predictedMinutes, 79); // round(0.3*100 + 0.7*70)

  // Slot 2 onward: pure pattern. No history there -> fallback, never blended.
  assert.equal(slot2.source, 'fallback');

  // Blended slots are backed by real evidence and may appear in bestHours.
  for (const best of core.bestHours) {
    const matching = core.predictions.find((p) => p.hour === best.hour);
    assert.ok(matching && matching.source !== 'fallback');
  }
});

// --- TIR-313: 51-airport expansion (shared data/airports.json) ----------------

test('GET /api/airports returns the full expanded list (51) with complete shape', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.airports));
  assert.equal(body.airports.length, 51);
  for (const a of body.airports) {
    assert.ok(a.id && typeof a.id === 'string', `airport ${a.code} needs id`);
    assert.match(a.code, /^[A-Z]{3}$/);
    assert.ok(a.name && a.city && a.timezone);
  }
  const jfk = body.airports.find((a) => a.code === 'JFK');
  assert.equal(jfk.id, 'apt-jfk');
  assert.equal(jfk.name, 'John F. Kennedy International');
  assert.equal(jfk.timezone, 'America/New_York');
  // Expansion unlock: ATL (and the other 45 new airports) are first-class now.
  assert.ok(body.airports.some((a) => a.code === 'ATL'));
});

test('GET /api/airports?q= filters across the expanded list', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports?q=atlanta`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.airports.length, 1);
  assert.equal(body.airports[0].code, 'ATL');
});

test('expanded airports are canonical: wait-times no longer 404s for ATL', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airport=ATL`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test('GET /api/checkpoints exposes real checkpoint names for expanded airports', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints?airport=ATL`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.airport, 'ATL');
  assert.ok(body.checkpoints.length >= 4);
  assert.ok(body.checkpoints.some((c) => c.name === 'Domestic North Checkpoint A'));

  const all = await fetch(`${BASE}/api/checkpoints`);
  const allBody = await all.json();
  const expectedTotal = Object.values(sharedData.checkpointsByAirport).reduce(
    (sum, list) => sum + list.length, 0);
  assert.equal(allBody.checkpoints.length, expectedTotal);
});

test('launch airports keep their Main checkpoint so production reports stay valid', async () => {
  for (const code of ['JFK', 'SEA', 'LAX', 'ORD', 'SFO']) {
    const names = sharedData.checkpointsByAirport[code];
    assert.equal(names[0], 'Main', `${code} must keep Main first`);
    assert.equal(checkpointIdFor(code, 'Main'), `ck-${code.toLowerCase()}-main`);
    const found = findCheckpointById(`ck-${code.toLowerCase()}-main`);
    assert.ok(found, `ck-${code.toLowerCase()}-main must resolve`);
  }
});

test('stable checkpoint ids derive for real multi-word checkpoint names', async () => {
  const id = 'ck-atl-domestic-north-checkpoint-a';
  const found = findCheckpointById(id);
  assert.ok(found);
  assert.equal(found.airport.code, 'ATL');
  assert.equal(found.name, 'Domestic North Checkpoint A');
});

test('predict for a report-less expanded checkpoint returns empty predictions (no fabrication)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-atl-domestic-north-checkpoint-a/predict`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.sampleCount, 0);
  assert.deepEqual(body.data.predictions, []);
  assert.deepEqual(body.data.bestHours, []);
  assert.equal(body.data.checkpointId, 'ck-atl-domestic-north-checkpoint-a');
});

test('apt-id lookups work for every supported airport, not just the launch five', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times?airportId=apt-atl`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
  const byCode = await fetch(`${BASE}/api/airports/atL`);
  assert.equal(byCode.status, 200);
  assert.equal((await byCode.json()).code, 'ATL');
});

// --- TIR-314: the SSE stream carries only REAL wait-time updates ----------------
// The old handler emitted a fabricated {checkpoint:'Main', waitMinutes:random}
// frame every 2 seconds - overwriting real reports and inventing data at
// report-less airports. Now the stream is quiet until a real report is
// accepted, and accepted reports fan out to the subscribed clients.

// Minimal SSE client over fetch: parses `data:` frames off the raw stream.
// `close()` aborts the underlying connection so the test server can shut down.
function openSSE(airport) {
  const controller = new AbortController();
  const events = [];
  const connected = (async () => {
    const query = airport ? `?airport=${encodeURIComponent(airport)}` : '';
    const res = await fetch(`${BASE}/api/events${query}`, { signal: controller.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    (async () => {
      try {
        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            // Only `data:` lines carry events; keepalive comments (": ping") are
            // intentionally ignored here, exactly like EventSource does.
            for (const line of frame.split('\n')) {
              if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
            }
          }
        }
      } catch {
        // aborted by close()
      }
    })();
    return res;
  })();
  return {
    events,
    connected,
    async waitFor(predicate, timeoutMs) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = events.find(predicate);
        if (hit) return hit;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return events.find(predicate) || null;
    },
    async collectQuietly(durationMs) {
      await new Promise((resolve) => setTimeout(resolve, durationMs));
      return events;
    },
    close() {
      controller.abort();
    },
  };
}

test('SSE opens with a connected event and then stays quiet - no fabricated updates', async () => {
  await ready;
  // ATL is canonical but report-less in in-memory mode: the stream must show
  // the honest empty state, not invented numbers.
  const client = openSSE('ATL');
  try {
    const connected = await client.waitFor((ev) => ev.type === 'connected', 5000);
    assert.ok(connected, 'connected frame must arrive');
    assert.ok(!isNaN(Date.parse(connected.timestamp)), 'connected carries an ISO timestamp');
    // The old implementation fabricated a wait-time-update every 2s; watching
    // for longer than that interval is the regression guard.
    const events = await client.collectQuietly(2600);
    assert.ok(
      !events.some((ev) => ev.type === 'wait-time-update'),
      `stream must not fabricate wait-time-update frames, got: ${JSON.stringify(events.filter((e) => e.type === 'wait-time-update'))}`,
    );
  } finally {
    client.close();
  }
});

test('accepted reports fan out over SSE to subscribed and unfiltered clients only', async () => {
  await ready;
  const jfk = openSSE('JFK');
  const sea = openSSE('SEA');
  const unfiltered = openSSE(null);
  try {
    await Promise.all([
      jfk.waitFor((ev) => ev.type === 'connected', 5000),
      sea.waitFor((ev) => ev.type === 'connected', 5000),
      unfiltered.waitFor((ev) => ev.type === 'connected', 5000),
    ]);

    const res = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'sse-fanout-user-1' },
      body: JSON.stringify({
        airport: 'JFK',
        checkpoint: 'Terminal 4 Security',
        waitMinutes: 37,
      }),
    });
    assert.equal(res.status, 201);

    const onJfk = await jfk.waitFor(
      (ev) => ev.type === 'wait-time-update' && ev.checkpoint === 'Terminal 4 Security',
      5000,
    );
    assert.ok(onJfk, 'JFK-subscribed client must receive the real report');
    assert.equal(onJfk.airport, 'JFK');
    assert.equal(onJfk.waitMinutes, 37);
    assert.ok(!isNaN(Date.parse(onJfk.timestamp)), 'update carries the report timestamp');

    const onUnfiltered = await unfiltered.waitFor(
      (ev) => ev.type === 'wait-time-update' && ev.checkpoint === 'Terminal 4 Security',
      5000,
    );
    assert.ok(onUnfiltered, 'unfiltered client must receive the real report');
    assert.equal(onUnfiltered.waitMinutes, 37);

    // Airport filtering: SEA subscribers must not see JFK's report.
    const seaEvents = await sea.collectQuietly(600);
    assert.ok(
      !seaEvents.some((ev) => ev.type === 'wait-time-update'),
      'SEA-subscribed client must not receive JFK updates',
    );
  } finally {
    jfk.close();
    sea.close();
    unfiltered.close();
  }
});

test('reports for unknown airports are rejected at the boundary (404, never persisted or broadcast)', async () => {
  await ready;
  const client = openSSE(null);
  try {
    await client.waitFor((ev) => ev.type === 'connected', 5000);
    const before = client.events.length;

    const res = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'sse-unknown-airport-user' },
      body: JSON.stringify({ airport: 'QALOCAL', checkpoint: 'Main', waitMinutes: 10 }),
    });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Airport not found' });

    const events = await client.collectQuietly(500);
    assert.equal(events.length, before, 'rejected reports must not be broadcast');
  } finally {
    client.close();
  }
});

test('report waitMinutes is bounded to 1-300', async () => {
  await ready;
  for (const minutes of [301, 0, -5]) {
    const res = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': `sse-bounds-user-${minutes}` },
      body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: minutes }),
    });
    assert.equal(res.status, 400, `waitMinutes=${minutes}`);
    const body = await res.json();
    assert.ok(Array.isArray(body.errors));
    assert.ok(body.errors.some((e) => e.field === 'waitMinutes'));
  }
});

test('accepted report responses carry the canonical uppercase airport code', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'sse-canonical-user' },
    body: JSON.stringify({ airport: 'jfk', checkpoint: 'Main', waitMinutes: 12 }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.airport, 'JFK');
  assert.equal(body.checkpoint, 'Main');
  assert.equal(body.waitMinutes, 12);
  assert.ok(body.id && body.receivedAt);
});

// --- GET /api/checkpoints/:id/history (checkpoint chart) ----------------------

const BASE_TS = Date.parse('2026-09-23T12:00:00Z');
function historyReports(...specs) {
  // [minutesAgo, waitMinutes]
  return specs.map(([minutesAgo, waitMinutes]) => ({
    minutes: waitMinutes,
    reportedAt: new Date(BASE_TS - minutesAgo * 60 * 1000),
  }));
}

test('bucketWaitHistory returns empty for no reports (never fabricated)', () => {
  assert.deepEqual(bucketWaitHistory([], 30), []);
  assert.deepEqual(bucketWaitHistory(undefined, 30), []);
});

test('bucketWaitHistory averages reports in the same epoch-aligned bucket', () => {
  const result = bucketWaitHistory(historyReports([25, 10], [10, 20]), 30);
  assert.deepEqual(result, [{ time: '2026-09-23T11:30:00.000Z', minutes: 15, count: 2 }]);
});

test('bucketWaitHistory rounds bucket averages and carries per-bucket counts', () => {
  const result = bucketWaitHistory(historyReports([25, 10], [10, 21]), 30);
  // (10 + 21) / 2 = 15.5 -> 16
  assert.deepEqual(result, [{ time: '2026-09-23T11:30:00.000Z', minutes: 16, count: 2 }]);
});

test('bucketWaitHistory separates distinct buckets and sorts ascending', () => {
  const unordered = [
    { minutes: 30, reportedAt: new Date(BASE_TS - 5 * 60 * 1000) }, // 11:55 -> 11:30 bucket
    { minutes: 10, reportedAt: new Date(BASE_TS - 40 * 60 * 1000) }, // 11:20 -> 11:00 bucket
    { minutes: 12, reportedAt: new Date(BASE_TS - 25 * 60 * 1000) }, // 11:35 -> 11:30 bucket
  ];
  const result = bucketWaitHistory(unordered, 30);
  assert.deepEqual(result, [
    { time: '2026-09-23T11:00:00.000Z', minutes: 10, count: 1 },
    { time: '2026-09-23T11:30:00.000Z', minutes: 21, count: 2 },
  ]);
});

test('bucketWaitHistory honors custom bucket sizes', () => {
  const result = bucketWaitHistory(historyReports([25, 10], [5, 20]), 10);
  assert.deepEqual(result, [
    { time: '2026-09-23T11:30:00.000Z', minutes: 10, count: 1 },
    { time: '2026-09-23T11:50:00.000Z', minutes: 20, count: 1 },
  ]);
});

test('bucketWaitHistory accepts ISO strings as well as Dates', () => {
  const result = bucketWaitHistory(
    [{ minutes: 10, reportedAt: '2026-09-23T11:35:00.000Z' }],
    30,
  );
  assert.deepEqual(result, [{ time: '2026-09-23T11:30:00.000Z', minutes: 10, count: 1 }]);
});

test('bucketWaitHistory skips reports with unparsable timestamps', () => {
  const good = { minutes: 10, reportedAt: new Date(BASE_TS) };
  const bad = { minutes: 50, reportedAt: 'not-a-date' };
  assert.deepEqual(bucketWaitHistory([good, bad], 30), [
    { time: '2026-09-23T12:00:00.000Z', minutes: 10, count: 1 },
  ]);
});

test('bucketWaitHistory rejects unsupported bucket sizes', () => {
  assert.throws(() => bucketWaitHistory([], 7));
  assert.throws(() => bucketWaitHistory([], 0));
});

test('history endpoint returns 400 for a malformed checkpoint id', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/Main%20Checkpoint/history`);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid checkpoint id' });
});

test('history endpoint returns 404 for an unknown well-formed checkpoint id', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-north-terminal-2/history`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Checkpoint not found' });
});

test('history endpoint returns an empty (never fabricated) history for a known checkpoint', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/history`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.checkpointId, 'ck-jfk-main');
  assert.equal(body.data.airportCode, 'JFK');
  assert.equal(body.data.name, 'Main');
  assert.equal(body.data.windowHours, 4);
  assert.equal(body.data.bucketMinutes, 30);
  assert.equal(body.data.reportCount, 0); // in-memory mode persists nothing
  assert.deepEqual(body.data.history, []);
});

test('history endpoint validates the window and bucket query parameters', async () => {
  await ready;
  for (const qs of ['window=0', 'window=25', 'window=abc', 'bucket=7', 'bucket=120', 'bucket=xyz']) {
    const res = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/history?${qs}`);
    assert.equal(res.status, 400, qs);
    const body = await res.json();
    assert.ok(typeof body.error === 'string' && body.error.length > 0, qs);
  }
  const ok = await fetch(`${BASE}/api/checkpoints/ck-jfk-main/history?window=6&bucket=15`);
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.data.windowHours, 6);
  assert.equal(okBody.data.bucketMinutes, 15);
});

// --- TIR-314 regression: SSE streams real reports only, never fabricated ----
// Before TIR-314 the stream ticked out RANDOM wait-time updates. These tests
// lock in: connect frame only until a real report lands; real reports reach
// scoped clients with the exact payload; other airports stay silent; unscoped
// clients receive everything; keepalive comments never surface as events.

// Collects parsed data-frames (keepalive/comment frames excluded, exactly as
// EventSource sees them). If predicate(ev) returns true the stream closes
// early; otherwise collection ends after timeoutMs and resolves with events.
function collectSseEvents(path, timeoutMs, predicate) {
  return new Promise((resolve, reject) => {
    const events = [];
    let finished = false;
    const done = () => { if (!finished) { finished = true; resolve(events); } };
    const req = http.get(`${BASE}${path}`, (res) => {
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'text/event-stream');
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString();
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (!frame.trim() || frame.startsWith(':')) continue; // keepalive
          for (const line of frame.split('\n')) {
            if (line.startsWith('data:')) {
              const ev = JSON.parse(line.slice(5).trim());
              events.push(ev);
              if (predicate && predicate(ev)) { req.destroy(); return done(); }
            }
          }
        }
      });
      res.on('end', done);
      res.on('error', done);
    });
    req.on('error', (err) => (finished ? done() : reject(err)));
    setTimeout(() => { req.destroy(); done(); }, timeoutMs).unref();
  });
}

// Same loop but returns the raw text so keepalive comments can be asserted
// (they keep the connection alive through proxies but must stay invisible to
// event consumers).
function collectSseRaw(path, timeoutMs) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let finished = false;
    const done = () => { if (!finished) { finished = true; resolve(raw); } };
    const req = http.get(`${BASE}${path}`, (res) => {
      res.on('data', (chunk) => { raw += chunk.toString(); });
      res.on('end', done);
      res.on('error', done);
    });
    req.on('error', (err) => (finished ? done() : reject(err)));
    setTimeout(() => { req.destroy(); done(); }, timeoutMs).unref();
  });
}

const postReport = (identity, report) =>
  fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': identity },
    body: JSON.stringify(report),
  });

test('SSE connect sends a connected frame and never fabricated wait-time events', async () => {
  await ready;
  // No reports are posted while this collection runs (serial suite, earlier
  // POST tests are finished) - any wait-time-update here would be fabricated.
  const events = await collectSseEvents('/api/events?airport=SEA', 700);
  assert.ok(events.some((e) => e.type === 'connected'), 'expected a connected frame');
  assert.equal(
    events.filter((e) => e.type === 'wait-time-update').length,
    0,
    'stream must stay silent (no fabricated updates) until a real report lands',
  );
});

test('a real report reaches scoped clients with the exact payload', async () => {
  await ready;
  const collected = collectSseEvents(
    '/api/events?airport=SEA',
    4000,
    (ev) => ev.type === 'wait-time-update',
  );
  await new Promise((r) => setTimeout(r, 150)); // let the subscription register
  const post = await postReport('sse-stream-test-1', { airport: 'SEA', checkpoint: 'Main', waitMinutes: 22 });
  assert.equal(post.status, 201);
  const events = await collected;
  const update = events.find((e) => e.type === 'wait-time-update');
  assert.ok(update, 'client must receive the broadcast');
  assert.equal(update.airport, 'SEA');
  assert.equal(update.checkpoint, 'Main');
  assert.equal(update.waitMinutes, 22);
  assert.ok(update.timestamp, 'broadcast carries the acceptance timestamp');
});

test("broadcasts are scoped: a client subscribed to another airport hears nothing", async () => {
  await ready;
  const collected = collectSseEvents('/api/events?airport=LAX', 900);
  await new Promise((r) => setTimeout(r, 150));
  const post = await postReport('sse-stream-test-2', { airport: 'JFK', checkpoint: 'Main', waitMinutes: 33 });
  assert.equal(post.status, 201);
  const events = await collected;
  assert.equal(
    events.filter((e) => e.type === 'wait-time-update').length,
    0,
    'an LAX subscriber must not receive JFK updates',
  );
});

test('unscoped clients receive every airports broadcast', async () => {
  await ready;
  const collected = collectSseEvents('/api/events', 4000, (ev) => ev.type === 'wait-time-update');
  await new Promise((r) => setTimeout(r, 150));
  const post = await postReport('sse-stream-test-3', { airport: 'JFK', checkpoint: 'Main', waitMinutes: 14 });
  assert.equal(post.status, 201);
  const events = await collected;
  const update = events.find((e) => e.type === 'wait-time-update');
  assert.ok(update && update.airport === 'JFK');
});

test('keepalive comments arrive on the wire but stay invisible to event consumers', async () => {
  await ready;
  const raw = await collectSseRaw('/api/events?airport=SEA', 700);
  assert.ok(raw.includes(': ping'), 'keepalive frames must keep Render idle-out away');
  const events = await collectSseEvents('/api/events?airport=SEA', 700);
  assert.ok(events.every((e) => e.type === 'connected'), 'keepalives parse as comments, not events');
});

// --- TIR-309: subscription redaction must never lapse -------------------------
// An FCM endpoint is a bearer credential; userId is correlatable PII. Every
// public subscription path is guarded here so the TIR-294 redaction cannot
// partially lapse again (today it leaked via flatSubscription on the DB path).

const SECRET_KEYS = ['endpoint', 'userId', 'p256dh', 'auth'];

test('GET /api/subscriptions returns only redacted records', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/subscriptions`);
  assert.equal(res.status, 200);
  const rows = (await res.json()).subscriptions;
  assert.ok(rows.length >= 1); // seeded QA fixture remains visible
  for (const row of rows) {
    for (const key of SECRET_KEYS) {
      assert.equal(row[key], undefined, `subscription record must not expose ${key}`);
    }
    assert.ok(row.id && row.airportCode);
  }
  assert.ok(rows.some((r) => r.id === 'sub-001' && r.airportCode === 'JFK'));
});

test('GET /api/notifications/subscriptions alias is equally redacted', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/notifications/subscriptions`);
  assert.equal(res.status, 200);
  for (const row of (await res.json()).subscriptions) {
    for (const key of SECRET_KEYS) assert.equal(row[key], undefined);
  }
});

test('POST /api/subscriptions 201 echo returns the caller-supplied endpoint but never the push keys', async () => {
  await ready;
  // Design (c8871f8): the subscribe echo returns the flat record with the
  // endpoint the caller just supplied. Secrets p256dh/auth are never echoed.
  const res = await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/secret-echo-test-1',
      p256dh: 'BK_echo_secret',
      auth: 'auth_echo_secret',
      airportId: 'apt-sea',
      userId: 'redaction-test-user',
    }),
  });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('x-subscription-auth'), 'auth_echo_secret');
  const body = await res.json();
  assert.equal(body.p256dh, undefined, '201 echo must not include p256dh');
  assert.equal(body.auth, undefined, '201 echo must not include auth');
  assert.ok(body.id && body.airportCode === 'SEA');
  assert.equal(body.endpoint, 'https://fcm.googleapis.com/fcm/send/secret-echo-test-1');
});

test('POST /api/subscriptions idempotent update (200) strips keys the same way', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/secret-echo-test-1',
      p256dh: 'BK_echo_secret_2',
      auth: 'auth_echo_secret_2',
      airportId: 'apt-sea',
      userId: 'redaction-test-user',
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-subscription-auth'), 'auth_echo_secret_2');
  const body = await res.json();
  assert.equal(body.p256dh, undefined, '200 echo must not include p256dh');
  assert.equal(body.auth, undefined, '200 echo must not include auth');
});

test('subscribe rejects auth values that cannot be returned safely as a capability (TIR-1758)', async () => {
  await ready;
  const invalidValues = [
    ['non-string', { key: 'not-a-push-key' }],
    ['header-newline', 'bad-capability\r\nX-Injected: true'],
    ['oversized', 'a'.repeat(513)],
  ];
  for (const [label, auth] of invalidValues) {
    const res = await fetch(`${BASE}/api/subscriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: `https://fcm.googleapis.com/fcm/send/invalid-capability-${label}`,
        p256dh: 'BK_invalid_capability',
        auth,
        airportId: 'apt-sea',
      }),
    });
    assert.equal(res.status, 400, `${label} auth must not reach response-header construction`);
    assert.ok((await res.json()).errors.some((error) => error.field === 'auth'));
  }
});

test('subscribe returns a browser-readable capability that deletes the stored record (TIR-1758)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://flyby-web.onrender.com',
    },
    body: JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/capability-lifecycle-test',
      p256dh: 'BK_capability_lifecycle',
      auth: 'auth_capability_lifecycle',
      airportId: 'apt-sea',
      userId: 'capability-lifecycle-user',
    }),
  });
  assert.equal(res.status, 201);
  const capability = res.headers.get('x-subscription-auth');
  assert.ok(capability, 'subscribe must return the capability DELETE requires');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const exposedHeaders = (res.headers.get('access-control-expose-headers') || '')
    .split(',')
    .map((header) => header.trim().toLowerCase());
  assert.ok(exposedHeaders.includes('x-subscription-auth'), 'browser code must be allowed to read the capability');
  const created = await res.json();

  const del = await fetch(`${BASE}/api/subscriptions/${created.id}`, {
    method: 'DELETE',
    headers: { 'X-Subscription-Auth': capability },
  });
  assert.equal(del.status, 200);
  assert.deepEqual(await del.json(), { success: true, id: created.id });

  const list = await fetch(`${BASE}/api/notifications/capability-lifecycle-user`);
  assert.ok(!(await list.json()).subscriptions.some((subscription) => subscription.id === created.id));
  const repeat = await fetch(`${BASE}/api/subscriptions/${created.id}`, {
    method: 'DELETE',
    headers: { 'X-Subscription-Auth': capability },
  });
  assert.equal(repeat.status, 404, 'the row is actually gone, not merely reported deleted');
});

test('per-user list (GET /api/notifications/:userId) is redacted and does not leak other users', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/notifications/redaction-test-user`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.subscriptions.length >= 1);
  for (const row of body.subscriptions) {
    for (const key of SECRET_KEYS) assert.equal(row[key], undefined);
  }
});

// --- Subscription delete aliases: same guarded handler everywhere --------------
// The alias routes used a mock handler that claimed success without deleting
// anything (DB untouched, in-memory only-if-present, no 404, no ownership
// check). The aliases must behave identically to DELETE /api/notifications/:id.

test('alias DELETE of an unknown id returns 404, not a fabricated success', async () => {
  await ready;
  for (const path of ['/api/subscriptions', '/api/push/subscriptions', '/api/notifications/subscriptions']) {
    const res = await fetch(`${BASE}${path}/sub_does_not_exist`, { method: 'DELETE' });
    assert.equal(res.status, 404, `${path} unknown id`);
    assert.deepEqual(await res.json(), { error: 'not_found', id: 'sub_does_not_exist' });
  }
});

test('alias DELETE actually removes the record', async () => {
  await ready;
  await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/alias-delete-test',
      p256dh: 'BK_alias',
      auth: 'auth_alias',
      airportId: 'apt-ord',
      userId: 'alias-delete-user',
    }),
  });
  const before = await fetch(`${BASE}/api/notifications/alias-delete-user`);
  const beforeBody = await before.json();
  const created = beforeBody.subscriptions.find((s) => s.airportCode === 'ORD');
  assert.ok(created, 'record created');

  const del = await fetch(`${BASE}/api/subscriptions/${created.id}`, {
    method: 'DELETE',
    headers: { 'X-Subscription-Auth': 'auth_alias' },
  });
  assert.equal(del.status, 200);
  assert.deepEqual(await del.json(), { success: true, id: created.id });

  const after = await fetch(`${BASE}/api/notifications/alias-delete-user`);
  const afterBody = await after.json();
  assert.ok(!afterBody.subscriptions.some((s) => s.id === created.id), 'record is gone, not merely reported gone');

  const again = await fetch(`${BASE}/api/subscriptions/${created.id}`, { method: 'DELETE' });
  assert.equal(again.status, 404, 'second delete is a truthful 404, not success');
});

test('alias DELETE enforces the ownership guard on mismatched X-User-Id', async () => {
  await ready;
  await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/alias-guard-test',
      p256dh: 'BK_guard',
      auth: 'auth_guard',
      airportId: 'apt-jfk',
      userId: 'alias-guard-owner',
    }),
  });
  const list = await fetch(`${BASE}/api/notifications/alias-guard-owner`);
  const created = (await list.json()).subscriptions.find((s) => s.airportCode === 'JFK');
  assert.ok(created, 'record created');

  const forbiddenDel = await fetch(`${BASE}/api/push/subscriptions/${created.id}`, {
    method: 'DELETE',
    headers: { 'X-User-Id': 'alias-guard-attacker', 'X-Subscription-Auth': 'auth_guard' },
  });
  assert.equal(forbiddenDel.status, 403);
  assert.deepEqual(await forbiddenDel.json(), {
    error: 'forbidden',
    message: "Cannot delete another user's subscription",
  });

  const stillThere = await fetch(`${BASE}/api/notifications/alias-guard-owner`);
  assert.ok((await stillThere.json()).subscriptions.some((s) => s.id === created.id));

  // cleanup by the owner (canonical behavior also reachable on the aliases):
  // the capability is what authorizes; the matching X-User-Id is incidental.
  const okDel = await fetch(`${BASE}/api/push/subscriptions/${created.id}`, {
    method: 'DELETE',
    headers: { 'X-User-Id': 'alias-guard-owner', 'X-Subscription-Auth': 'auth_guard' },
  });
  assert.equal(okDel.status, 200);
});

// --- TIR-1690: preference routes fail closed in production -------------------
// These tests use only the isolated in-memory store. The listener is destroyed
// after the suite, so no preference fixture survives the test run.
test('production disables cross-user preference reads and writes without changing stored prefs', async () => {
  await ready;
  const path = '/api/notifications/preferences/security-pref-victim';
  const originalNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const seed = await fetch(`${BASE}${path}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thresholdMinutes: 45 }),
    });
    assert.equal(seed.status, 200);
    assert.equal((await seed.json()).thresholdMinutes, 45);

    process.env.NODE_ENV = 'production';
    const crossUserRead = await fetch(`${BASE}${path}`, {
      headers: { 'X-User-Id': 'security-pref-attacker' },
    });
    assert.equal(crossUserRead.status, 404);
    assert.equal((await crossUserRead.json()).error, 'not_found');

    const crossUserWrite = await fetch(`${BASE}${path}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'security-pref-attacker' },
      body: JSON.stringify({ thresholdMinutes: 99, enabled: false }),
    });
    assert.equal(crossUserWrite.status, 404);
    assert.equal((await crossUserWrite.json()).error, 'not_found');
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }

  const after = await fetch(`${BASE}${path}`);
  assert.equal(after.status, 200);
  const prefsAfter = await after.json();
  assert.equal(prefsAfter.thresholdMinutes, 45);
  assert.equal(prefsAfter.enabled, true);
});

test('production disables every global preference mutation alias without changing shared prefs', async () => {
  await ready;
  const before = await (await fetch(`${BASE}/api/preferences`)).json();
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    for (const path of ['/api/notifications/preferences', '/api/notifications/prefs', '/api/preferences']) {
      const res = await fetch(`${BASE}${path}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false, minWaitChange: 99 }),
      });
      assert.equal(res.status, 404, `${path} must be disabled in production`);
      assert.deepEqual(await res.json(), { error: 'not_found', path });
    }
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }

  const after = await (await fetch(`${BASE}/api/preferences`)).json();
  assert.deepEqual(after, before);
});

// --- TIR-321: GET /api/airports/:id/wait-stats --------------------------------
// Per-airport anonymous aggregates for the Phase 2 dashboard. Endpoint tests
// run in in-memory mode (no persisted reports) so they assert the sane empty
// response; the aggregation math is covered by computeWaitStats unit tests.

const { computeWaitStats } = require('./server.js');

test('wait-stats returns 404 for an unknown airport (no fabricated stats)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/ZZZ/wait-stats`);
  assert.equal(res.status, 404);
});

test('wait-stats for an airport with no reports returns sane empty buckets, not errors', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/SEA/wait-stats`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.airport, 'SEA');
  assert.equal(body.sampleSize, 0);
  assert.deepEqual(body.overall, {
    averageMinutes: null,
    p50Minutes: null,
    p90Minutes: null,
    sampleSize: 0,
  });
  assert.equal(body.byHourOfDay.length, 24, 'all 24 hour buckets are always present');
  assert.equal(body.byDayOfWeek.length, 7, 'all 7 day-of-week buckets are always present');
  assert.ok(body.byHourOfDay.every((b, i) => b.hour === i && b.sampleSize === 0 && b.averageMinutes === null));
  assert.ok(body.byDayOfWeek.every((b, i) => b.day === i && b.sampleSize === 0 && b.averageMinutes === null));
  assert.equal(typeof body.timezone, 'string');
  assert.equal(body.latestWaitMinutes, null);
  assert.equal(body.latestReportedAt, null);
  assert.equal(body.reportAgeMinutes, null);
  assert.deepEqual(Object.keys(body).sort(),
    ['airport', 'airportName', 'byDayOfWeek', 'byHourOfDay', 'cacheTtlSeconds', 'generatedAt', 'latestReportedAt', 'latestWaitMinutes', 'overall', 'reportAgeMinutes', 'sampleSize', 'timezone'].sort(),
    'aggregate-only response: no report records, userIds, or endpoints');
});

test('wait-stats accepts the airport id (apt-jfk) as well as the code', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/airports/apt-jfk/wait-stats`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).airport, 'JFK');
});

test('computeWaitStats aggregates overall stats and percentiles', () => {
  const reports = [5, 10, 10, 20, 40, 60, 90, 120].map((minutes, i) => ({
    minutes,
    reportedAt: new Date(Date.UTC(2026, 0, 5 + i, 12, 0, 0)), // all in one hour bucket
  }));
  const stats = computeWaitStats('UTC', reports);
  assert.equal(stats.sampleSize, 8);
  assert.equal(stats.overall.averageMinutes, 44.4);
  assert.equal(stats.overall.p50Minutes, 20);
  assert.equal(stats.overall.p90Minutes, 120);
});

test('computeWaitStats buckets by airport-local hour and day-of-week', () => {
  // 2026-01-05T20:30Z is Mon 15:30 in America/New_York (UTC-5): it must land
  // in hour 15 / Monday, not the UTC-facing hour 20.
  const report = { minutes: 30, reportedAt: new Date('2026-01-05T20:30:00Z') };
  const stats = computeWaitStats('America/New_York', [report, report, report, report, report]);
  assert.equal(stats.byHourOfDay[15].sampleSize, 5);
  assert.equal(stats.byHourOfDay[15].averageMinutes, 30);
  assert.equal(stats.byHourOfDay[20].sampleSize, 0);
  assert.equal(stats.byDayOfWeek[1].sampleSize, 5, 'Monday');
  for (const day of stats.byDayOfWeek) {
    if (day.day !== 1) assert.equal(day.sampleSize, 0);
  }
});

test('computeWaitStats suppresses ALL statistics below the 5-report minimum (TIR-2147 P0 Finding 4)', () => {
  const now = Date.UTC(2026, 0, 5, 12, 0, 0);
  const reports = [7].map((minutes, i) => ({
    minutes,
    reportedAt: new Date(now - 30 * 60 * 1000 + i),
  }));
  const stats = computeWaitStats('UTC', reports, now);
  assert.equal(stats.sampleSize, 1);
  assert.equal(stats.latestWaitMinutes, 7, 'raw latest observation stays visible');
  assert.equal(stats.latestReportedAt, new Date(now - 30 * 60 * 1000).toISOString());
  assert.equal(stats.reportAgeMinutes, 30, 'observation age is exposed (Finding 3)');
  assert.equal(stats.overall.averageMinutes, null, 'no average aggregate below the minimum');
  assert.equal(stats.overall.p50Minutes, null);
  assert.equal(stats.overall.p90Minutes, null);
  assert.ok(stats.byHourOfDay.every((b) => b.averageMinutes === null && b.p50Minutes === null && b.p90Minutes === null));
  assert.ok(stats.byDayOfWeek.every((b) => b.averageMinutes === null && b.p50Minutes === null && b.p90Minutes === null));
});

test('computeWaitStats with no reports returns empty buckets, never fabricated values', () => {
  const stats = computeWaitStats('UTC', []);
  assert.equal(stats.sampleSize, 0);
  assert.equal(stats.overall.averageMinutes, null);
  assert.equal(stats.byHourOfDay.length, 24);
  assert.ok(stats.byHourOfDay.every((b) => b.sampleSize === 0 && b.p50Minutes === null && b.p90Minutes === null));
  assert.ok(stats.byDayOfWeek.every((b) => b.sampleSize === 0));
});

// --- TIR-321 (scope merge): GET /api/wait-times/summary ----------------------
// Cross-airport overview: latest reported wait + trend direction per airport.
// Endpoint tests run in in-memory mode (no persisted reports) so they assert
// the sane empty overview; trend/latest math is covered by unit tests.

const { computeWaitTimesSummary } = require('./server.js');

test('wait-times summary lists every supported airport, even with no data', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times/summary`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.airportCount, 51);
  assert.equal(body.airports.length, 51);
  assert.equal(body.airportsWithData, 0);
  const jfk = body.airports.find((a) => a.airport === 'JFK');
  assert.ok(jfk, 'JFK present');
  assert.equal(jfk.latestWaitMinutes, null);
  assert.equal(jfk.latestReportedAt, null);
  assert.equal(jfk.sampleSize, 0);
  assert.equal(jfk.trend.direction, null, 'no trend for a report-less airport, never fabricated');
  assert.equal(jfk.reportAgeMinutes, null);
  assert.deepEqual(
    Object.keys(jfk).sort(),
    ['airport', 'airportName', 'timezone', 'latestWaitMinutes', 'latestReportedAt', 'reportAgeMinutes', 'sampleSize', 'trend'].sort(),
    'aggregate-only per-airport entry: no report records or userIds'
  );
});

test('computeWaitTimesSummary picks the latest report per airport', () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  const reports = new Map([
    ['JFK', [
      { minutes: 10, reportedAt: new Date(now - 60 * 60 * 1000) },
      { minutes: 30, reportedAt: new Date(now - 30 * 60 * 1000) },
      { minutes: 20, reportedAt: new Date(now - 2 * 60 * 60 * 1000) },
    ]],
  ]);
  const summary = computeWaitTimesSummary(now, reports);
  const jfk = summary.airports.find((a) => a.airport === 'JFK');
  assert.equal(jfk.latestWaitMinutes, 30);
  assert.equal(jfk.latestReportedAt, new Date(now - 30 * 60 * 1000).toISOString());
  assert.equal(jfk.reportAgeMinutes, 30);
  assert.equal(jfk.sampleSize, 3);
  assert.equal(jfk.trend.direction, null, 'trend suppressed below the 5-report minimum (TIR-2147)');
  assert.equal(summary.airportsWithData, 1);
});

test('computeWaitTimesSummary classifies trend direction from 3h windows at the 5-report minimum', () => {
  const hour = 60 * 60 * 1000;
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  // 5 reports total (3 current, 2 previous) so the trend threshold applies.
  const mk = (cur, prev) => new Map([['JFK', [
    { minutes: cur, reportedAt: new Date(now - 0.5 * hour) },
    { minutes: cur, reportedAt: new Date(now - hour) },
    { minutes: cur, reportedAt: new Date(now - 2 * hour) },
    { minutes: prev, reportedAt: new Date(now - 4 * hour) },
    { minutes: prev, reportedAt: new Date(now - 5 * hour) },
  ]]]);
  const trendOf = (diff) => computeWaitTimesSummary(now, diff).airports.find((a) => a.airport === 'JFK').trend;
  assert.equal(trendOf(mk(25, 10)).direction, 'up', '>= 5 min rise');
  assert.equal(trendOf(mk(5, 15)).direction, 'down', '<= -5 min drop');
  assert.equal(trendOf(mk(12, 10)).direction, 'flat', 'inside the 5 min band');
  const shape = trendOf(mk(25, 10));
  assert.equal(shape.currentAverageMinutes, 25);
  assert.equal(shape.previousAverageMinutes, 10);
  assert.equal(shape.currentSampleSize, 3);
  assert.equal(shape.previousSampleSize, 2);
  assert.equal(shape.windowHours, 3);
});

test('computeWaitTimesSummary suppresses trend below 5 reports and when a window is empty', () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  const hour = 60 * 60 * 1000;
  const twoReports = new Map([['JFK', [
    { minutes: 25, reportedAt: new Date(now - hour) },
    { minutes: 10, reportedAt: new Date(now - 4 * hour) },
  ]]]);
  const below = computeWaitTimesSummary(now, twoReports).airports.find((a) => a.airport === 'JFK');
  assert.equal(below.trend.direction, null, '2 reports < 5: trend suppressed (TIR-2147)');
  assert.equal(below.trend.currentAverageMinutes, null);
  assert.equal(below.trend.previousAverageMinutes, null);
  assert.equal(below.trend.currentSampleSize, 1, 'window counts are not statistics');
  const currentOnly = new Map([['JFK', [{ minutes: 20, reportedAt: new Date(now - hour) }]]]);
  const staleOnly = new Map([['JFK', [{ minutes: 20, reportedAt: new Date(now - 5 * hour) }]]]);
  const trendOf = (r) => computeWaitTimesSummary(now, r).airports.find((a) => a.airport === 'JFK').trend;
  assert.equal(trendOf(currentOnly).direction, null, 'no baseline to compare against');
  assert.equal(trendOf(staleOnly).direction, null, 'nothing current to compare');
});

// --- TIR-325: moderation (flag endpoint + review queue) ---------------------
// The suite runs in in-memory mode (no DB), so write paths assert the
// fail-closed 503s instead of fabricated success, and guard tests assert
// 401/400 behavior. Live DB behavior of flag/queue/hide/clear is verified
// against prod in the TIR-325 completion comment.

const MOD_ADMIN_KEY = ADMIN_KEY;

test('flag endpoint rejects an invalid report id before any DB access', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/reports/bad%20id%21/flag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(res.status, 400);
});

test('flag endpoint rejects a non-string reason', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890/flag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 42 }),
  });
  assert.equal(res.status, 400);
});

test('flag endpoint rejects a non-string sessionId (TIR-337)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890/flag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 42 }),
  });
  assert.equal(res.status, 400);
});

test('flag endpoint rejects an empty sessionId (TIR-337)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890/flag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: '   ' }),
  });
  assert.equal(res.status, 400);
});

test('flag endpoint is fail-closed (503) without a database - no fabricated flag', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/reports/rpt_1234567890/flag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'spam' }),
  });
  assert.equal(res.status, 503);
});

test('review queue requires admin auth (401 without a key)', async () => {
  await ready;
  process.env.ADMIN_API_KEY = MOD_ADMIN_KEY;
  const res = await fetch(`${BASE}/api/moderation/reports`);
  assert.equal(res.status, 401);
});

test('review queue rejects an invalid status filter (400)', async () => {
  await ready;
  process.env.ADMIN_API_KEY = MOD_ADMIN_KEY;
  const res = await fetch(`${BASE}/api/moderation/reports?status=bananas`, {
    headers: { 'X-Admin-Key': MOD_ADMIN_KEY },
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).errors[0].message, /status must be one of/);
});

test('review queue is fail-closed (503) without a database', async () => {
  await ready;
  process.env.ADMIN_API_KEY = MOD_ADMIN_KEY;
  const res = await fetch(`${BASE}/api/moderation/reports?status=flagged`, {
    headers: { 'X-Admin-Key': MOD_ADMIN_KEY },
  });
  assert.equal(res.status, 503);
});

test('hide/clear actions require admin auth (401 without a key)', async () => {
  await ready;
  process.env.ADMIN_API_KEY = MOD_ADMIN_KEY;
  for (const action of ['hide', 'clear']) {
    const res = await fetch(`${BASE}/api/moderation/reports/rpt_1234567890/${action}`, { method: 'POST' });
    assert.equal(res.status, 401, `${action} without key`);
  }
});

test('hide/clear actions reject an invalid report id (400)', async () => {
  await ready;
  process.env.ADMIN_API_KEY = MOD_ADMIN_KEY;
  for (const action of ['hide', 'clear']) {
    const res = await fetch(`${BASE}/api/moderation/reports/bad%20id%21/${action}`, {
      method: 'POST', headers: { 'X-Admin-Key': MOD_ADMIN_KEY },
    });
    assert.equal(res.status, 400, `${action} invalid id`);
  }
});

// --- Report rate limiting: 30s per identity, Retry-After surfaced --------------
// The trust surface relies on this window; it had zero coverage until now.

const postWaitTime = (identity, minutes = 11) =>
  fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': identity },
    body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: minutes }),
  });

test('rate limiter: second report within 30s from the same identity answers 429 with Retry-After', async () => {
  await ready;
  const first = await postWaitTime('ratelimit-flow-a');
  assert.equal(first.status, 201);
  const second = await postWaitTime('ratelimit-flow-a');
  assert.equal(second.status, 429);
  const retryAfter = second.headers.get('Retry-After');
  assert.ok(retryAfter !== null, '429 without Retry-After breaks the client countdown');
  const seconds = parseInt(retryAfter, 10);
  assert.ok(seconds >= 1 && seconds <= 30, `Retry-After ${seconds} within the 30s window`);
  const body = await second.json();
  assert.ok(Array.isArray(body.errors) && body.errors.some((e) => e.field === 'rateLimit'));
});

test('rate limiter is per-identity, not global', async () => {
  await ready;
  const a = await postWaitTime('ratelimit-flow-b', 12);
  assert.equal(a.status, 201);
  const b = await postWaitTime('ratelimit-flow-c', 13);
  assert.equal(b.status, 201, 'a different identity must not inherit the throttle');
});

test('rate limiter buckets identities independently: aliased report body fields work too', async () => {
  await ready;
  const alias = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'ratelimit-flow-d' },
    body: JSON.stringify({ airport: 'jfk', waitTimeMinutes: 9, timestamp: new Date().toISOString() }),
  });
  assert.equal(alias.status, 201, 'waitTimeMinutes alias + lowercase airport accepted');
  const aliasBody = await alias.json();
  assert.equal(aliasBody.airport, 'JFK', 'canonical uppercase code echoed');
  const second = await postWaitTime('ratelimit-flow-d');
  assert.equal(second.status, 429, 'identity throttle applies across write paths');
});

// --- TIR-364: VAPID boot bug — API must boot without valid VAPID keys ---------
// No hardcoded VAPID fallback: /api/vapid-public-key returns 503 when
// VAPID_PUBLIC_KEY is not configured, never crashes at boot.

test('GET /api/vapid-public-key returns 503 when VAPID_PUBLIC_KEY is unset (TIR-364)', async () => {
  await ready;
  delete process.env.VAPID_PUBLIC_KEY;
  const res = await fetch(`${BASE}/api/vapid-public-key`);
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, 'Push notifications not configured: VAPID_PUBLIC_KEY is not set');
});

test('GET /api/vapid-public-key alias paths all return 503 when unset (TIR-364)', async () => {
  await ready;
  for (const path of ['/api/push/vapid-public-key', '/api/push/vapidPublicKey', '/api/notifications/vapid-public-key']) {
    const res = await fetch(`${BASE}${path}`);
    assert.equal(res.status, 503, `${path} should return 503`);
  }
});

const { vapidHandler } = require('./server.js');

test('vapidHandler returns 503 when no key is provided (TIR-364)', () => {
  const calls = [];
  const mockRes = {
    status: (code) => { calls.push({ status: code }); return mockRes; },
    json: (obj) => { calls.push({ json: obj }); return mockRes; },
  };
  vapidHandler({}, mockRes);
  assert.equal(calls[0].status, 503);
  assert.equal(calls[1].json.error, 'Push notifications not configured: VAPID_PUBLIC_KEY is not set');
});

// --- TIR-391: subscription deletion requires a capability, not a header ------
// The registering browser is the only holder of the subscription's `auth` push
// key, so deletion must demand it. X-User-Id alone never authorizes anything:
// omitting the header used to skip the ownership check entirely, and knowing
// the victim's user id used to forge it.

const deleteSub = (id, headers) =>
  fetch(`${BASE}/api/subscriptions/${id}`, { method: 'DELETE', headers });

const createSub = async (endpointSuffix, auth, userId) => {
  await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: `https://fcm.googleapis.com/fcm/send/cap-${endpointSuffix}`,
      p256dh: `BK_${endpointSuffix}`,
      auth,
      airportId: 'apt-jfk',
      userId,
    }),
  });
  const list = await fetch(`${BASE}/api/notifications/${userId}`);
  const created = (await list.json()).subscriptions.find((s) => s.airportCode === 'JFK');
  assert.ok(created, 'subscription created');
  return created;
};

test('DELETE subscription without a capability returns 401 and keeps the record (TIR-391)', async () => {
  await ready;
  const created = await createSub('noheader', 'auth_cap_noheader', 'cap-user-1');
  const del = await deleteSub(created.id, {});
  assert.equal(del.status, 401, 'missing capability must not delete (old hole: skipped ownership check)');
  assert.equal((await del.json()).error, 'unauthorized');
  const stillThere = await fetch(`${BASE}/api/notifications/cap-user-1`);
  assert.ok((await stillThere.json()).subscriptions.some((s) => s.id === created.id));
  const ok = await deleteSub(created.id, { 'X-Subscription-Auth': 'auth_cap_noheader' });
  assert.equal(ok.status, 200, 'the legitimate capability holder can still delete');
});

test('DELETE with a forged owner X-User-Id but no capability is still unauthorized (TIR-391)', async () => {
  await ready;
  const created = await createSub('forgedid', 'auth_cap_forged', 'cap-user-2');
  const del = await deleteSub(created.id, { 'X-User-Id': 'cap-user-2' });
  assert.equal(del.status, 401, 'client-asserted identity headers are not authentication');
  const stillThere = await fetch(`${BASE}/api/notifications/cap-user-2`);
  assert.ok((await stillThere.json()).subscriptions.some((s) => s.id === created.id));
  await deleteSub(created.id, { 'X-Subscription-Auth': 'auth_cap_forged' });
});

test('DELETE with a wrong capability returns 401 and keeps the record (TIR-391)', async () => {
  await ready;
  const created = await createSub('wrongcap', 'auth_cap_wrong', 'cap-user-3');
  const del = await deleteSub(created.id, { 'X-Subscription-Auth': 'not-the-real-auth-key' });
  assert.equal(del.status, 401, 'a wrong capability is a failed authentication, same as a missing one');
  assert.equal((await del.json()).error, 'unauthorized');
  const stillThere = await fetch(`${BASE}/api/notifications/cap-user-3`);
  assert.ok((await stillThere.json()).subscriptions.some((s) => s.id === created.id));
  await deleteSub(created.id, { 'X-Subscription-Auth': 'auth_cap_wrong' });
});

// --- TIR-391: report-write hardening ------------------------------------------

test('reports for checkpoints outside the shared airport data return 400 (TIR-391)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'checkpoint-guard-user' },
    body: JSON.stringify({ airport: 'JFK', checkpoint: 'Ghost Terminal Security', waitMinutes: 10 }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(
    body.errors.some((e) => e.field === 'checkpoint'),
    'error names the checkpoint field'
  );
});

test("the old implicit 'Main' default is rejected for airports without a Main checkpoint (TIR-391)", async () => {
  await ready;
  // ATL's canonical list has no 'Main'; the write path must not invent one.
  const res = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'checkpoint-guard-atl' },
    body: JSON.stringify({ airport: 'ATL', checkpoint: 'Main', waitMinutes: 10 }),
  });
  assert.equal(res.status, 400);
  // And a real ATL checkpoint is accepted.
  const ok = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'checkpoint-guard-atl-ok' },
    body: JSON.stringify({ airport: 'ATL', checkpoint: 'Domestic North Checkpoint A', waitMinutes: 12 }),
  });
  assert.equal(ok.status, 201);
});

test('report ids are collision-resistant under same-millisecond writes (TIR-391)', async () => {
  await ready;
  const [a, b, c] = await Promise.all([
    postWaitTime('collision-user-a', 14),
    postWaitTime('collision-user-b', 15),
    postWaitTime('collision-user-c', 16),
  ]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(c.status, 201);
  const ids = [(await a.json()).id, (await b.json()).id, (await c.json()).id];
  assert.equal(new Set(ids).size, 3, 'ids must be unique even within the same millisecond');
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/, 'id stays within the admin-delete charset');
});

// --- TIR-2017: idempotent report submission (duplicate report actions) --------

const { __testHooks } = require('./server.js');

test('same clientReportId replays the original report instead of duplicating (TIR-2017)', async () => {
  await ready;
  const rows = [];
  __testHooks.setDb({
    waitTimeReport: {
      findUnique: async ({ where }) =>
        rows.find((r) => (where.id ? r.id === where.id : r.clientReportId === where.clientReportId)) || null,
      create: async ({ data }) => {
        const row = { ...data, createdAt: new Date() };
        rows.push(row);
        return row;
      },
      findMany: async () => rows,
    },
  });
  const sse = openSSE('JFK');
  try {
    await sse.waitFor((ev) => ev.type === 'connected', 5000);
    const body = { airport: 'JFK', checkpoint: 'Main', waitMinutes: 18, clientReportId: 'sheet-abc-123' };
    const first = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-user-1' },
      body: JSON.stringify(body),
    });
    assert.equal(first.status, 201);
    const firstJson = await first.json();

    // Retry of the same logical submission: different identity header so the
    // 30s rate limit would not have caught it - the idempotency key must.
    const retry = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-user-2' },
      body: JSON.stringify(body),
    });
    assert.equal(retry.status, 200, 'replay answers 200, not a second 201');
    const retryJson = await retry.json();
    assert.equal(retryJson.id, firstJson.id, 'replay returns the original report id');
    assert.equal(retryJson.replayed, true);
    assert.equal(rows.length, 1, 'exactly one row persisted for one logical submission');

    const events = await sse.collectQuietly(500);
    const updates = events.filter((ev) => ev.type === 'wait-time-update');
    assert.equal(updates.length, 1, 'replayed submit is never re-broadcast over SSE');
  } finally {
    sse.close();
    __testHooks.setDb(null);
  }
});

test('distinct clientReportId values create distinct reports; invalid keys are rejected (TIR-2017)', async () => {
  await ready;
  const rows = [];
  __testHooks.setDb({
    waitTimeReport: {
      findUnique: async ({ where }) =>
        rows.find((r) => (where.id ? r.id === where.id : r.clientReportId === where.clientReportId)) || null,
      create: async ({ data }) => {
        if (data.clientReportId && rows.some((r) => r.clientReportId === data.clientReportId)) {
          const err = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = { ...data, createdAt: new Date() };
        rows.push(row);
        return row;
      },
      findMany: async () => rows,
    },
  });
  try {
    const base = { airport: 'JFK', checkpoint: 'Main', waitMinutes: 9 };
    const a = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-distinct-a' },
      body: JSON.stringify({ ...base, clientReportId: 'key-a' }),
    });
    const b = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-distinct-b' },
      body: JSON.stringify({ ...base, clientReportId: 'key-b' }),
    });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.notEqual((await a.json()).id, (await b.json()).id);
    assert.equal(rows.length, 2);

    const bad = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-bad-key' },
      body: JSON.stringify({ ...base, clientReportId: 'bad key with spaces and way too long to be valid at all!!' }),
    });
    assert.equal(bad.status, 400);
    assert.equal(rows.length, 2, 'invalid key never reaches the DB');

    // Concurrent same-key race: P2002 on insert replays the winner's row.
    const raceBody = JSON.stringify({ ...base, clientReportId: 'key-race' });
    const [r1, r2] = await Promise.all([
      fetch(`${BASE}/api/wait-times`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-race-1' },
        body: raceBody,
      }),
      fetch(`${BASE}/api/wait-times`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': 'idem-race-2' },
        body: raceBody,
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 201], 'one insert wins 201, the loser replays 200');
    assert.equal((await r1.json()).id, (await r2.json()).id, 'both responses name the same report');
    assert.equal(rows.filter((r) => r.clientReportId === 'key-race').length, 1);
  } finally {
    __testHooks.setDb(null);
  }
});

// --- TIR-392: database outage must never look like success --------------------

test('failed report persistence answers 500, is never broadcast, and reads as unavailable (TIR-392)', async () => {
  await ready;
  __testHooks.setDb({
    waitTimeReport: {
      create: async () => {
        throw new Error('boom: connection refused');
      },
      findMany: async () => {
        throw new Error('boom: connection refused');
      },
    },
  });
  const jfk = openSSE('JFK');
  try {
    await jfk.waitFor((ev) => ev.type === 'connected', 5000);

    const res = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'outage-user-1' },
      body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: 21 }),
    });
    assert.equal(res.status, 500, 'a failed database write must not answer 201');
    assert.deepEqual(await res.json(), { error: 'Database unavailable' });

    const readRes = await fetch(`${BASE}/api/wait-times?airport=JFK`);
    assert.equal(readRes.status, 500, 'a DB outage must not read as an airport with no reports');
    assert.deepEqual(await readRes.json(), { error: 'Database unavailable' });

    const events = await jfk.collectQuietly(500);
    assert.ok(
      !events.some((ev) => ev.type === 'wait-time-update'),
      'unsuccessful reports must never be broadcast over SSE'
    );
  } finally {
    jfk.close();
    __testHooks.setDb(null);
  }
});

test('report writes recover with 201 once the database is available again (TIR-392)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'outage-recovery-user' },
    body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: 22 }),
  });
  assert.equal(res.status, 201, 'after the stubbed outage the write path is healthy again');
  const body = await res.json();
  assert.equal(body.airport, 'JFK');
  assert.equal(body.waitMinutes, 22);
});

// --- TIR-1675: hardening ported from the TIR-1389 security review -------------

test('oversized JSON bodies answer 413 with a JSON error (TIR-1675)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/wait-times`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ airport: 'JFK', waitMinutes: 5, pad: 'x'.repeat(40 * 1024) }),
  });
  assert.equal(res.status, 413, 'a body over the 32 KB cap must be rejected before any handler runs');
  const body = await res.json();
  assert.equal(body.error, 'payload_too_large');
  assert.ok(body.message.includes('32 KB'));
});

test('push subscription endpoints must use HTTPS (TIR-1675)', async () => {
  await ready;
  const res = await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'http://fcm.googleapis.com/fcm/send/insecure-tir1675',
      p256dh: 'BK_insecure',
      auth: 'auth_insecure',
      airportId: 'apt-jfk',
    }),
  });
  assert.equal(res.status, 400, 'a plain-HTTP push endpoint is a leaked bearer credential in transit');
  const body = await res.json();
  assert.ok(body.errors.some((e) => e.field === 'endpoint' && /HTTPS/.test(e.message)));
});

test('subscription fields are type-checked and length-bounded (TIR-1675)', async () => {
  await ready;
  const post = (body) =>
    fetch(`${BASE}/api/subscriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const longKey = 'x'.repeat(600);
  const longUserId = 'x'.repeat(200);
  const base = { p256dh: 'BK_bounded', auth: 'auth_bounded', airportId: 'apt-jfk' };

  const nonString = await post({ ...base, endpoint: 123 });
  assert.equal(nonString.status, 400, 'endpoint must be a string');

  const oversizedEndpoint = await post({
    ...base,
    endpoint: `https://fcm.googleapis.com/fcm/send/${'x'.repeat(3000)}`,
  });
  assert.equal(oversizedEndpoint.status, 400, 'endpoint is bounded');

  const oversizedKey = await post({
    ...base,
    endpoint: 'https://fcm.googleapis.com/fcm/send/bounded-key',
    p256dh: longKey,
  });
  assert.equal(oversizedKey.status, 400, 'push keys are bounded');

  const emptyUserId = await post({
    ...base,
    endpoint: 'https://fcm.googleapis.com/fcm/send/bounded-user',
    userId: '',
  });
  assert.equal(emptyUserId.status, 400, 'userId must be a non-empty string when present');

  const oversizedUserId = await post({
    ...base,
    endpoint: 'https://fcm.googleapis.com/fcm/send/bounded-user2',
    userId: longUserId,
  });
  assert.equal(oversizedUserId.status, 400, 'userId is bounded');

  // A bounded, well-formed subscription still succeeds.
  const ok = await post({ ...base, endpoint: 'https://fcm.googleapis.com/fcm/send/bounded-ok' });
  assert.equal(ok.status, 201);
});

test('DB-path subscription deletion is atomic: a capability that no longer matches fails closed (TIR-1675)', async () => {
  await ready;
  __testHooks.setDb({
    notificationSubscription: {
      findUnique: async () => ({ id: 'sub-stub-race', auth: 'auth_stub_cap', userId: 'stub-user' }),
      findFirst: async () => null,
      // Simulates the row being re-registered with new push keys (or removed)
      // between the ownership check and the delete: the predicated statement
      // matches nothing.
      deleteMany: async () => ({ count: 0 }),
    },
  });
  try {
    const res = await fetch(`${BASE}/api/subscriptions/sub-stub-race`, {
      method: 'DELETE',
      headers: { 'X-Subscription-Auth': 'auth_stub_cap' },
    });
    assert.equal(res.status, 401, 'a zero-count predicated delete must answer 401, never a fabricated 200');
    assert.equal((await res.json()).error, 'unauthorized');
  } finally {
    __testHooks.setDb(null);
  }
});

test('DB-path subscription deletion carries id AND capability in one predicate (TIR-1675)', async () => {
  await ready;
  let seenWhere = null;
  __testHooks.setDb({
    notificationSubscription: {
      findUnique: async ({ where }) => ({ id: where.id, auth: 'auth_stub_ok', userId: 'stub-user-2' }),
      findFirst: async () => null,
      deleteMany: async ({ where }) => {
        seenWhere = where;
        return { count: 1 };
      },
    },
  });
  try {
    const res = await fetch(`${BASE}/api/subscriptions/sub-stub-atomic`, {
      method: 'DELETE',
      headers: { 'X-Subscription-Auth': 'auth_stub_ok' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(seenWhere, { id: 'sub-stub-atomic', auth: 'auth_stub_ok' });
  } finally {
    __testHooks.setDb(null);
  }
});

// --- TIR-1753: real web-push delivery ------------------------------------------
// Subscriptions were stored but nothing ever sent a push message. These tests
// exercise the delivery machinery through a stubbed transport (no real push
// service in CI) and must restore the shared seams/env afterwards.

const TIR1753_ENV = {
  VAPID_PUBLIC_KEY: 'BCk8ZxoXeDsnZCZYoBqkjUpE6hXCSqd1pYbbB-VDdQlfpQ3HApmBuhqFyX6SCpZzVI5BvBrloTVdjOiT3bw3k7E',
  VAPID_PRIVATE_KEY: 'ci-test-only-not-a-real-key',
};
const TIR1753_ENV_KEYS = Object.keys(TIR1753_ENV);

function enableTestPush() {
  for (const key of TIR1753_ENV_KEYS) process.env[key] = TIR1753_ENV[key];
}

function disableTestPush() {
  for (const key of TIR1753_ENV_KEYS) delete process.env[key];
  __testHooks.setPushTransport(null);
}

// Subscribe through the public API (in-memory mode) with a unique endpoint.
// `airportId` defaults to apt-jfk; the fan-out tests use apt-sea so the
// subscriber list is a clean slate (earlier tests subscribe JFK fixtures).
async function subscribeTIR1753(endpointSuffix, userId, airportId = 'apt-jfk') {
  const res = await fetch(`${BASE}/api/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: `https://fcm.googleapis.com/fcm/send/${endpointSuffix}`,
      p256dh: `BK_${endpointSuffix}`,
      auth: `auth_${endpointSuffix}`,
      airportId,
      ...(userId ? { userId } : {}),
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test('trigger without push keys keeps the SSE-only contract (no push attempt)', async () => {
  await ready;
  disableTestPush();
  const sub = await subscribeTIR1753('tir1753-unconfigured', 'tir1753-unconfigured-user');
  const res = await fetch(`${BASE}/api/notifications/trigger`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscriptionId: sub.id, payload: { title: 'T', body: 'B' } }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.sent, true);
  assert.ok(body.messageId, 'flat contract keeps messageId');
  assert.equal(body.push.attempted, false, 'unset keys must be reported as a non-attempt');
  assert.equal(body.push.reason, 'push_not_configured');
});

test('trigger delivers a real push payload to the targeted subscription (TIR-1753)', async () => {
  await ready;
  enableTestPush();
  const sends = [];
  __testHooks.setPushTransport(async (target, payload) => {
    sends.push({ target, payload });
  });
  try {
    const sub = await subscribeTIR1753('tir1753-deliver', 'tir1753-deliver-user');
    const res = await fetch(`${BASE}/api/notifications/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscriptionId: sub.id,
        payload: { title: 'Gate call', body: 'Security wait is short', data: { hello: 1 } },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.push.attempted, true);
    assert.equal(body.push.sent, true);
    assert.equal(sends.length, 1, 'exactly one push send for the targeted subscription');
    assert.equal(sends[0].target.endpoint, sub.endpoint);
    assert.equal(sends[0].target.keys.p256dh, `BK_tir1753-deliver`);
    assert.equal(sends[0].target.keys.auth, `auth_tir1753-deliver`);
    const delivered = JSON.parse(sends[0].payload);
    assert.equal(delivered.title, 'Gate call');
    assert.equal(delivered.body, 'Security wait is short');
    assert.equal(delivered.subscriptionId, sub.id);
    assert.equal(delivered.data.hello, 1);
  } finally {
    disableTestPush();
  }
});

test('an expired push endpoint (410/404) removes the subscription (TIR-1753)', async () => {
  await ready;
  enableTestPush();
  __testHooks.setPushTransport(async () => {
    const err = new Error('push service: subscription gone');
    err.statusCode = 410;
    throw err;
  });
  try {
    const sub = await subscribeTIR1753('tir1753-expired', 'tir1753-expired-user');
    const res = await fetch(`${BASE}/api/notifications/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: sub.id, payload: { title: 'T', body: 'B' } }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.push.expired, true);
    assert.equal(body.push.statusCode, 410);
    // The dead subscription must leave every list surface.
    const list = await (await fetch(`${BASE}/api/subscriptions`)).json();
    assert.ok(
      !list.subscriptions.some((s) => s.id === sub.id),
      'expired subscription is cleaned up after a 410',
    );
  } finally {
    disableTestPush();
  }
});

test('accepted reports fan out real pushes honoring subscriber preferences (TIR-1753)', async () => {
  await ready;
  enableTestPush();
  const sends = [];
  __testHooks.setPushTransport(async (target, payload) => {
    sends.push({ target, payload });
  });
  try {
    // Assert against sends targeting THIS test's subscription only: other
    // tests may leave live subscriber fixtures behind (default prefs), and
    // the fan-out legitimately reaches them too.
    const mine = () => sends.filter((s) => s.target.endpoint === sub.endpoint);
    const sub = await subscribeTIR1753('tir1753-fanout', 'fanout-prefs-user', 'apt-sea');
    // Deterministic prefs: DND disabled (start == end), threshold 30, hourly.
    // Hourly comes first so its cooldown is observable before any realtime
    // push resets the "last push" clock.
    const prefsRes = await fetch(`${BASE}/api/notifications/preferences/fanout-prefs-user`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dndStart: '00:00', dndEnd: '00:00', thresholdMinutes: 30, frequency: 'hourly', enabled: true }),
    });
    assert.equal(prefsRes.status, 200);

    // Above threshold -> the first qualifying report pushes with the real
    // report payload.
    const above = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-1' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 45 }),
    });
    assert.equal(above.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 1, 'a qualifying report notifies the subscribed traveler');
    const delivered = JSON.parse(mine()[0].payload);
    assert.equal(delivered.data.airport, 'SEA');
    assert.equal(delivered.data.waitMinutes, 45);
    assert.equal(delivered.data.reportId, (await above.json()).id);

    // A second qualifying report inside the hourly cooldown stays silent.
    const hourly2 = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-2' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 55 }),
    });
    assert.equal(hourly2.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 1, 'the hourly frequency cooldown suppresses repeat pushes');

    // Disabled subscriber -> no push even above threshold.
    await fetch(`${BASE}/api/notifications/preferences/fanout-prefs-user`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    const off = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-3' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 60 }),
    });
    assert.equal(off.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 1, 'a disabled subscriber receives nothing');

    // Re-enable on realtime frequency -> the next qualifying report pushes.
    await fetch(`${BASE}/api/notifications/preferences/fanout-prefs-user`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, frequency: 'realtime' }),
    });
    const live = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-4' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 65 }),
    });
    assert.equal(live.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 2, 'a re-enabled realtime subscriber is notified again');

    // Below threshold -> silent.
    const below = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-5' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 10 }),
    });
    assert.equal(below.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 2, 'reports below the subscriber threshold stay silent');

    // DND covering the whole day -> silent again.
    await fetch(`${BASE}/api/notifications/preferences/fanout-prefs-user`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frequency: 'realtime', dndStart: '00:00', dndEnd: '23:59' }),
    });
    const dnd = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'fanout-reporter-6' },
      body: JSON.stringify({ airport: 'SEA', checkpoint: 'Main', waitMinutes: 70 }),
    });
    assert.equal(dnd.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(mine().length, 2, 'a subscriber inside a do-not-disturb window stays silent');
  } finally {
    disableTestPush();
  }
});

test('push fan-out never fires when push keys are unset (TIR-1753)', async () => {
  await ready;
  disableTestPush();
  const sends = [];
  __testHooks.setPushTransport(async (target, payload) => {
    sends.push({ target, payload });
  });
  try {
    await subscribeTIR1753('tir1753-nokeys-fanout', 'nokeys-fanout-user');
    const res = await fetch(`${BASE}/api/wait-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'nokeys-fanout-reporter' },
      body: JSON.stringify({ airport: 'JFK', checkpoint: 'Main', waitMinutes: 80 }),
    });
    assert.equal(res.status, 201);
    await __testHooks.awaitReportPush();
    assert.equal(sends.length, 0, 'unconfigured environments keep the report path push-free');
  } finally {
    disableTestPush();
  }
});

// --- TIR-391: per-IP abuse ceiling (identity rotation no longer scales) -------
// NOTE: this test intentionally saturates the 127.0.0.1 per-IP window and MUST
// stay last in the file - every earlier report POST shares the same window.

// Default ceiling is 100/30s and earlier tests already consumed part of the
// window; this bound leaves headroom for the trip to happen inside the loop.
const REPORT_IP_PROBE_LIMIT = 130;

test('rotating report identities from one IP eventually hits the per-IP ceiling (TIR-391)', async () => {
  await ready;
  let saw429 = null;
  // The suite has already spent part of this window; a bounded loop proves the
  // ceiling trips without depending on the exact count consumed so far.
  for (let i = 0; i < REPORT_IP_PROBE_LIMIT; i += 1) {
    const res = await postWaitTime(`ip-rotation-probe-${i}`, 9);
    if (res.status === 429) {
      saw429 = res;
      break;
    }
    assert.equal(res.status, 201, `probe ${i} should be accepted before the ceiling`);
  }
  assert.ok(saw429, 'identity rotation must hit the per-IP ceiling, not scale forever');
  assert.ok(saw429.headers.get('Retry-After') !== null, 'ceiling 429 carries Retry-After');
  const body = await saw429.json();
  assert.ok(body.errors.some((e) => e.field === 'rateLimit'));
});
