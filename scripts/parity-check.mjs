/**
 * Prod <-> candidate data-parity check (TIR-339 S2).
 *
 * Usage:
 *   node scripts/parity-check.mjs \
 *     --prod https://flyby-api.onrender.com \
 *     --candidate https://flyby-api-staging.onrender.com \
 *     --report tmp/parity-check.json
 *
 * Read-only. It GETs the public surfaces of both deployments and compares:
 *   - airport codes
 *   - checkpoint names per airport
 *   - wait-time rows per airport (count + report ids)
 *   - subscriptions (count + per-airport)
 *
 * Exit 0 = parity, 1 = differences (the report is written either way).
 *
 * The surfaces are the ones the CTO's S2 criterion names: "51 airports,
 * checkpoints, wait-times, subscriptions parity".
 */
import { writeFileSync } from "node:fs";

export const DEFAULT_PROD = process.env.PROD_API_URL || "https://flyby-api.onrender.com";
export const DEFAULT_CANDIDATE = process.env.STAGING_API_URL || "https://flyby-api-staging.onrender.com";

export function parseArgs(argv) {
  const arg = (flag, dflt) => {
    const index = argv.indexOf(flag);
    if (index < 0) return dflt;
    const value = argv[index + 1];
    return value !== undefined && !value.startsWith("--") ? value : dflt;
  };
  return {
    prod: arg("--prod", DEFAULT_PROD).replace(/\/+$/, ""),
    candidate: arg("--candidate", DEFAULT_CANDIDATE).replace(/\/+$/, ""),
    report: arg("--report", ""),
    timeoutMs: Number(arg("--timeout-ms", "60000")),
  };
}

function asArray(json, key) {
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json[key])) return json[key];
  return [];
}

async function getJson(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/** Collect the public surfaces of one deployment. */
export async function collectSurfaces(fetchImpl, baseUrl, timeoutMs = 60000) {
  const airportsResponse = await getJson(fetchImpl, `${baseUrl}/api/airports`, timeoutMs);
  const checkpointsResponse = await getJson(fetchImpl, `${baseUrl}/api/checkpoints`, timeoutMs);
  const waitTimesResponse = await getJson(fetchImpl, `${baseUrl}/api/wait-times`, timeoutMs);
  const subscriptionsResponse = await getJson(fetchImpl, `${baseUrl}/api/subscriptions`, timeoutMs);

  const airports = asArray(airportsResponse.json, "airports");
  const checkpoints = asArray(checkpointsResponse.json, "checkpoints");
  const waitTimes = asArray(waitTimesResponse.json, "waitTimes");
  const subscriptions = asArray(subscriptionsResponse.json, "subscriptions");

  const checkpointsByAirport = new Map();
  for (const checkpoint of checkpoints) {
    const code = String(checkpoint.airport ?? "").toUpperCase();
    const names = checkpointsByAirport.get(code) ?? [];
    names.push(String(checkpoint.name ?? ""));
    checkpointsByAirport.set(code, names);
  }

  const waitTimesByAirport = new Map();
  const waitTimeIds = new Map();
  for (const row of waitTimes) {
    const code = String(row.airport ?? "").toUpperCase();
    waitTimesByAirport.set(code, (waitTimesByAirport.get(code) ?? 0) + 1);
    const ids = waitTimeIds.get(code) ?? [];
    ids.push(String(row.id ?? ""));
    waitTimeIds.set(code, ids);
  }

  const subscriptionsByAirport = new Map();
  for (const subscription of subscriptions) {
    const code = String(subscription.airportCode ?? "").toUpperCase();
    subscriptionsByAirport.set(code, (subscriptionsByAirport.get(code) ?? 0) + 1);
  }

  return {
    airportCodes: airports.map((airport) => String(airport.code ?? "").toUpperCase()).filter(Boolean).sort(),
    checkpointsByAirport,
    waitTimesByAirport,
    waitTimeIds,
    subscriptions: subscriptions.length,
    subscriptionsByAirport,
    statuses: {
      airports: airportsResponse.status,
      checkpoints: checkpointsResponse.status,
      waitTimes: waitTimesResponse.status,
      subscriptions: subscriptionsResponse.status,
    },
  };
}

function diffSets(left, right) {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return {
    onlyInProd: [...leftSet].filter((value) => !rightSet.has(value)).sort(),
    onlyInCandidate: [...rightSet].filter((value) => !leftSet.has(value)).sort(),
  };
}

function compareCounts(prodCounts, candidateCounts) {
  const codes = new Set([...prodCounts.keys(), ...candidateCounts.keys()]);
  const differences = [];
  for (const code of [...codes].sort()) {
    const prod = prodCounts.get(code) ?? 0;
    const candidate = candidateCounts.get(code) ?? 0;
    if (prod !== candidate) differences.push({ airportCode: code, prod, candidate });
  }
  return differences;
}

/** Compare two collected surface snapshots. */
export function compareSurfaces(prod, candidate) {
  const airports = diffSets(prod.airportCodes, candidate.airportCodes);
  const checkpointDifferences = [];
  const codes = new Set([...prod.checkpointsByAirport.keys(), ...candidate.checkpointsByAirport.keys()]);
  for (const code of [...codes].sort()) {
    const diff = diffSets(
      prod.checkpointsByAirport.get(code) ?? [],
      candidate.checkpointsByAirport.get(code) ?? [],
    );
    if (diff.onlyInProd.length > 0 || diff.onlyInCandidate.length > 0) {
      checkpointDifferences.push({ airportCode: code, ...diff });
    }
  }
  const waitTimes = compareCounts(prod.waitTimesByAirport, candidate.waitTimesByAirport);
  const waitTimeIds = diffSets(
    [...prod.waitTimeIds.values()].flat(),
    [...candidate.waitTimeIds.values()].flat(),
  );
  const subscriptions = compareCounts(prod.subscriptionsByAirport, candidate.subscriptionsByAirport);

  const differences = {
    airports,
    checkpoints: checkpointDifferences,
    waitTimes,
    waitTimeIds,
    subscriptions,
    subscriptionTotals: { prod: prod.subscriptions, candidate: candidate.subscriptions },
  };
  const parity =
    airports.onlyInProd.length === 0 &&
    airports.onlyInCandidate.length === 0 &&
    checkpointDifferences.length === 0 &&
    waitTimes.length === 0 &&
    waitTimeIds.onlyInProd.length === 0 &&
    waitTimeIds.onlyInCandidate.length === 0 &&
    subscriptions.length === 0 &&
    prod.subscriptions === candidate.subscriptions;

  return { parity, differences };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const prod = await collectSurfaces(fetch, args.prod, args.timeoutMs);
  const candidate = await collectSurfaces(fetch, args.candidate, args.timeoutMs);
  const comparison = compareSurfaces(prod, candidate);
  const report = {
    generatedAt: new Date().toISOString(),
    prod: args.prod,
    candidate: args.candidate,
    parity: comparison.parity,
    differences: comparison.differences,
    prodTotals: {
      airports: prod.airportCodes.length,
      checkpoints: [...prod.checkpointsByAirport.values()].reduce((total, names) => total + names.length, 0),
      waitTimes: [...prod.waitTimesByAirport.values()].reduce((total, count) => total + count, 0),
      subscriptions: prod.subscriptions,
    },
    candidateTotals: {
      airports: candidate.airportCodes.length,
      checkpoints: [...candidate.checkpointsByAirport.values()].reduce((total, names) => total + names.length, 0),
      waitTimes: [...candidate.waitTimesByAirport.values()].reduce((total, count) => total + count, 0),
      subscriptions: candidate.subscriptions,
    },
    statuses: { prod: prod.statuses, candidate: candidate.statuses },
  };
  console.log(JSON.stringify(report, null, 2));
  if (args.report) writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);
  console.error(
    `[parity-check] ${comparison.parity ? "PARITY" : "DIFFERENCES"}: airports ${report.prodTotals.airports}/${report.candidateTotals.airports}, ` +
      `checkpoints ${report.prodTotals.checkpoints}/${report.candidateTotals.checkpoints}, ` +
      `waitTimes ${report.prodTotals.waitTimes}/${report.candidateTotals.waitTimes}, ` +
      `subscriptions ${report.prodTotals.subscriptions}/${report.candidateTotals.subscriptions}`,
  );
  process.exit(comparison.parity ? 0 : 1);
}

if (process.argv[1] && process.argv[1].endsWith("parity-check.mjs")) {
  main().catch((err) => {
    console.error("[parity-check] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
