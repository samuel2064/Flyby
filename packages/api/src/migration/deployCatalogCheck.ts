/**
 * Catalog parity check between the deploy repo's static airport catalog and
 * the target database's seeded rows.
 *
 * The deploy repo keeps the airport/checkpoint catalog in
 * data/airports.json - it is not a table - so the only way to prove the
 * "51 airports, checkpoints parity" criterion is to compare that file with
 * the rows the target database actually holds.
 */

import { readFileSync } from "node:fs";
import { deployNameCandidates } from "../deployNames";
import type { TargetAirport, TargetCheckpoint } from "./migrateDeployData";

export interface DeployCatalog {
  airports: string[];
  checkpointsByAirport: Record<string, string[]>;
}

export interface CatalogDifference {
  airportCode: string;
  name: string;
  matchedAs?: string;
}

export interface CatalogComparison {
  deployAirports: number;
  targetAirports: number;
  deployCheckpointNames: number;
  targetCheckpoints: number;
  missingAirports: string[];
  extraAirports: string[];
  missingCheckpoints: CatalogDifference[];
  extraCheckpoints: CatalogDifference[];
}

export function loadDeployCatalog(path: string): DeployCatalog {
  const raw = JSON.parse(readFileSync(path, "utf8")) as {
    airports?: Array<{ code?: string }>;
    checkpointsByAirport?: Record<string, string[]>;
  };
  const airports = (raw.airports ?? [])
    .map((airport) => (typeof airport.code === "string" ? airport.code.trim().toUpperCase() : ""))
    .filter((code) => code.length > 0);
  const checkpointsByAirport: Record<string, string[]> = {};
  for (const [code, names] of Object.entries(raw.checkpointsByAirport ?? {})) {
    checkpointsByAirport[code.trim().toUpperCase()] = (names ?? []).map((name) => String(name).trim());
  }
  return { airports, checkpointsByAirport };
}

function namesMatch(deployName: string, targetName: string): boolean {
  if (deployName.trim() === targetName.trim()) return true;
  const deployCandidates = deployNameCandidates(deployName);
  return deployNameCandidates(targetName).some((candidate) => deployCandidates.includes(candidate));
}

export function compareCatalogs(
  deploy: DeployCatalog,
  targetAirports: TargetAirport[],
  targetCheckpoints: TargetCheckpoint[],
): CatalogComparison {
  const targetAirportCodes = new Set(targetAirports.map((airport) => airport.code.toUpperCase()));
  const targetNamesByAirport = new Map<string, string[]>();
  for (const checkpoint of targetCheckpoints) {
    const code = checkpoint.airportCode.toUpperCase();
    const names = targetNamesByAirport.get(code) ?? [];
    names.push(checkpoint.name);
    targetNamesByAirport.set(code, names);
  }

  const deployAirportCodes = new Set(deploy.airports);
  const missingAirports = [...deployAirportCodes].filter((code) => !targetAirportCodes.has(code)).sort();
  const extraAirports = [...targetAirportCodes].filter((code) => !deployAirportCodes.has(code)).sort();

  const missingCheckpoints: CatalogDifference[] = [];
  const extraCheckpoints: CatalogDifference[] = [];
  let deployCheckpointNames = 0;

  for (const [airportCode, names] of Object.entries(deploy.checkpointsByAirport)) {
    const targetNames = targetNamesByAirport.get(airportCode) ?? [];
    for (const name of names) {
      deployCheckpointNames += 1;
      const match = targetNames.find((candidate) => namesMatch(name, candidate));
      if (!match) missingCheckpoints.push({ airportCode, name });
    }
    for (const targetName of targetNames) {
      const match = names.find((name) => namesMatch(name, targetName));
      if (!match) extraCheckpoints.push({ airportCode, name: targetName });
    }
  }

  return {
    deployAirports: deployAirportCodes.size,
    targetAirports: targetAirportCodes.size,
    deployCheckpointNames,
    targetCheckpoints: targetCheckpoints.length,
    missingAirports,
    extraAirports,
    missingCheckpoints,
    extraCheckpoints,
  };
}
