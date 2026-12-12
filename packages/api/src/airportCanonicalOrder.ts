import fs from "fs";
import path from "path";

// Canonical airport display order = the shared seed file order, which matches
// the deploy repo's data/airports.json (TIR-339 M3 parity). Public surfaces
// that list airports across the network (summary, lists) must iterate in this
// order so responses byte-match the deployed contract. Unknown codes sort
// after the canonical list, alphabetically.
//
// The seed file lives outside src/ (rootDir), so it is read at runtime from
// packages/api/prisma/seed/ - the same relative layout holds for the tsc build
// (dist/) and for tsx dev (src/).
const SEED_SEGMENTS = ["prisma", "seed", "airports.json"];

// Candidate locations of the shared seed file, in priority order.
//
// `moduleDir` is the directory of this module when the runtime provides
// __dirname (the compiled CommonJS build: dist/, so the seed file is one level
// up). It is undefined in a pure ESM runtime (tsx dev), where the working
// directory is the fallback: packages/api for the dev server and the test
// suite, the repository root for a root-level run.
export function seedFileCandidates(moduleDir: string | undefined, cwd: string): string[] {
  const candidates: string[] = [];

  if (moduleDir) {
    candidates.push(path.join(moduleDir, "..", ...SEED_SEGMENTS));
    candidates.push(path.join(moduleDir, ...SEED_SEGMENTS));
  }

  candidates.push(path.resolve(cwd, ...SEED_SEGMENTS));
  candidates.push(path.resolve(cwd, "packages", "api", ...SEED_SEGMENTS));

  return candidates;
}

function resolveSeedFile(): string | undefined {
  const moduleDir = typeof __dirname !== "undefined" ? __dirname : undefined;

  for (const candidate of seedFileCandidates(moduleDir, process.cwd())) {
    try {
      fs.accessSync(candidate);
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  return undefined;
}

let ORDER_INDEX: Map<string, number> = new Map();
try {
  const seedPath = resolveSeedFile();
  if (!seedPath) throw new Error("seed airports.json not found");
  const parsed = JSON.parse(fs.readFileSync(seedPath, "utf8")) as Array<{ code: string }>;
  ORDER_INDEX = new Map(parsed.map((a, i) => [a.code.toUpperCase(), i]));
} catch (err) {
  // Canonical order is a parity nicety; fall back to caller-side ordering
  // (code asc) rather than failing startup if the seed file is absent.
  console.warn(
    `[airportCanonicalOrder] seed airports.json unreadable (${(err as Error).message}); falling back to code order`,
  );
}

export function canonicalAirportCompare(a: { code: string }, b: { code: string }): number {
  const ia = ORDER_INDEX.get(a.code.toUpperCase()) ?? Number.MAX_SAFE_INTEGER;
  const ib = ORDER_INDEX.get(b.code.toUpperCase()) ?? Number.MAX_SAFE_INTEGER;
  if (ia !== ib) return ia - ib;
  return a.code.localeCompare(b.code);
}
