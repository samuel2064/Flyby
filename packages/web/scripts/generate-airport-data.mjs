// Regenerates packages/web/src/data/airports.json from the API seed catalog.
//
// The web used to carry a hand-maintained copy of the airport catalog. It
// drifted: 36 catalog airports (including IAH, a mission airport) were missing
// from the copy, and 10 of the 15 airports it did list were missing their
// "Main" checkpoint. Since the report sheet reads this file, the only
// submission path could not submit a wait for those airports or checkpoints.
//
// The API seed catalog (packages/api/prisma/seed/*.json) is the source of
// truth: it is what `prisma/seed.ts --catalog-only` puts into the deployed
// database, so the web's copy has to be exactly what the server accepts.
//
//   node scripts/generate-airport-data.mjs          # rewrite the file
//   node scripts/generate-airport-data.mjs --check  # fail if it is stale
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const webRoot = join(here, '..')
const apiSeed = join(webRoot, '..', 'api', 'prisma', 'seed')
const target = join(webRoot, 'src', 'data', 'airports.json')

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

const catalog = readJson(join(apiSeed, 'airports.json'))
const checkpoints = readJson(join(apiSeed, 'checkpoints.json'))

const airports = catalog.map((a) => ({
  id: `apt-${a.code.toLowerCase()}`,
  code: a.code,
  name: a.name,
  city: a.city,
  timezone: a.timezone,
}))

const checkpointsByAirport = {}
for (const airport of airports) {
  const rows = checkpoints[airport.code] ?? []
  if (rows.length === 0) {
    throw new Error(`the seed catalog has no checkpoints for ${airport.code}`)
  }
  checkpointsByAirport[airport.code] = rows.map((c) => c.name)
}

const generated = `${JSON.stringify({ airports, checkpointsByAirport }, null, 2)}\n`

if (process.argv.includes('--check')) {
  const current = readFileSync(target, 'utf8')
  if (current !== generated) {
    console.error(
      'packages/web/src/data/airports.json is stale - run: node scripts/generate-airport-data.mjs',
    )
    process.exitCode = 1
  } else {
    console.log(
      `packages/web/src/data/airports.json matches the seed catalog (${airports.length} airports, ${Object.values(checkpointsByAirport).reduce((n, v) => n + v.length, 0)} checkpoints)`,
    )
  }
} else {
  writeFileSync(target, generated)
  console.log(
    `wrote packages/web/src/data/airports.json (${airports.length} airports, ${Object.values(checkpointsByAirport).reduce((n, v) => n + v.length, 0)} checkpoints)`,
  )
}
