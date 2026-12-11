/**
 * Runtime reader for the seeded airport/checkpoint catalog
 * (packages/api/prisma/seed/*.json).
 *
 * The catalog is the same JSON the Prisma seed upserts, so the migration can
 * resolve prod checkpoint names against exactly the rows the target database
 * holds. It is read from disk instead of imported: the JSON lives outside the
 * tsconfig rootDir (src/) and the package is ESM, so a static import would
 * break both the compiler and the built output.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface SeedAirportRow {
  code: string;
  name: string;
  city: string;
  state?: string | null;
  country: string;
  timezone: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface SeedCheckpointRow {
  code: string;
  name: string;
  terminal?: string | null;
}

export type SeedCheckpointCatalog = Record<string, SeedCheckpointRow[]>;

export interface SeedCatalog {
  airports: SeedAirportRow[];
  checkpoints: SeedCheckpointCatalog;
}

const MAX_PARENT_WALK = 6;

function candidatePaths(): string[] {
  const paths: string[] = [];
  let dir = resolve(process.cwd());
  for (let depth = 0; depth <= MAX_PARENT_WALK; depth += 1) {
    paths.push(join(dir, "prisma", "seed", "checkpoints.json"));
    paths.push(join(dir, "packages", "api", "prisma", "seed", "checkpoints.json"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return paths;
}

/** Absolute path of the seed catalog JSON, searched from the working directory upwards. */
export function seedCatalogPath(): string {
  for (const candidate of candidatePaths()) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `seed checkpoint catalog not found (looked in ${candidatePaths().slice(0, 4).join(", ")} and parents)`,
  );
}

function readJson<T>(relative: string): T {
  const path = seedCatalogPath().replace(/checkpoints\.json$/, relative);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** The full seed catalog: airports plus the checkpoint rows per airport code. */
export function loadSeedCatalog(): SeedCatalog {
  const checkpoints = readJson<SeedCheckpointCatalog>("checkpoints.json");
  const airports = readJson<SeedAirportRow[]>("airports.json");
  const normalized: SeedCheckpointCatalog = {};
  for (const [code, rows] of Object.entries(checkpoints)) {
    normalized[code.toUpperCase()] = Array.isArray(rows) ? rows : [];
  }
  return { airports, checkpoints: normalized };
}

/** The checkpoint rows per airport code, keyed by uppercase IATA code. */
export function loadSeedCheckpointCatalog(): SeedCheckpointCatalog {
  return loadSeedCatalog().checkpoints;
}
