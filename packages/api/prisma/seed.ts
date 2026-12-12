import { fileURLToPath } from 'url';
import { PrismaClient } from "@prisma/client";
import airports from "./seed/airports.json" with { type: "json" };
import checkpoints from "./seed/checkpoints.json" with { type: "json" };

const __filename = fileURLToPath(import.meta.url);
const prisma = new PrismaClient();

export const getCheckpointsForAirport = (code: string) => {
  const checkpointMap = checkpoints as Record<string, Array<{ code: string; name: string; terminal: string }>>;
  return checkpointMap[code] || [];
};

export const data = {
  airports: (airports as any[]),
};

export type SeedOptions = {
  reset?: boolean;
  catalogOnly?: boolean;
  syntheticReports?: boolean;
};

const hasFlag = (name: string) => process.argv.slice(2).includes(name);

export async function main(options: SeedOptions = {}) {
  // Destructive wipes are opt-in (--reset): a deployed service must never
  // delete rows that the data-parity migration imported from prod.
  const reset = options.reset ?? hasFlag("--reset");
  const catalogOnly = options.catalogOnly ?? hasFlag("--catalog-only");
  const forceSynthetic = options.syntheticReports ?? hasFlag("--synthetic-reports");

  if (reset) {
    // Every data table has to go, not only the wait times: the data-parity
    // copy writes with INSERT ... ON CONFLICT DO NOTHING, so a leftover row
    // silently swallows the prod row. Only the airport/checkpoint catalog is
    // re-created below, so the target ends up holding the catalog and nothing
    // else.
    const cleared = {
      notificationLogs: (await prisma.notificationLog.deleteMany({})).count,
      reportFlags: (await prisma.reportFlag.deleteMany({})).count,
      notificationSubscriptions: (await prisma.notificationSubscription.deleteMany({})).count,
      notificationPreferences: (await prisma.notificationPreference.deleteMany({})).count,
      waitTimes: (await prisma.waitTime.deleteMany({})).count,
      checkpoints: (await prisma.checkpoint.deleteMany({})).count,
      airports: (await prisma.airport.deleteMany({})).count,
      users: (await prisma.user.deleteMany({})).count,
    };

    console.log("[seed] Cleared data tables (catalog is re-seeded below):", cleared);
  } else {
    console.log("[seed] Non-destructive mode: existing rows preserved (use --reset to wipe)");
  }

  // Upsert airports
  for (const a of data.airports) {
    await prisma.airport.upsert({
      where: { code: a.code },
      update: {},
      create: a,
    });
  }

  // Seed checkpoints per airport
  const dbAirports = await prisma.airport.findMany();
  for (const airport of dbAirports) {
    const cps = getCheckpointsForAirport(airport.code);
    for (const cp of cps) {
      await prisma.checkpoint.upsert({
        where: {
          airportId_code: {
            airportId: airport.id,
            code: cp.code,
          },
        },
        update: {},
        create: {
          airportId: airport.id,
          code: cp.code,
          name: cp.name,
          terminal: cp.terminal,
        },
      });
    }
  }

  // Seed wait times for all checkpoints.
  // Synthetic rows are only written when the target holds no wait times at all
  // (fresh local database), when explicitly requested, or after a --reset.
  // A staging/candidate database that carries migrated prod rows keeps them.
  const existingWaitTimes = await prisma.waitTime.count();
  const writeSynthetic =
    !catalogOnly && (forceSynthetic || reset || existingWaitTimes === 0);

  if (!writeSynthetic) {
    console.log(
      "[seed] Synthetic wait times skipped",
      catalogOnly ? "(catalog-only)" : `(database already holds ${existingWaitTimes} wait times)`,
    );
  }

  const allCheckpoints = await prisma.checkpoint.findMany();
  if (writeSynthetic) {
    for (const cp of allCheckpoints) {
      const existing = await prisma.waitTime.count({ where: { checkpointId: cp.id } });
      if (existing === 0) {
        await prisma.waitTime.create({
          data: {
            checkpointId: cp.id,
            minutes: Math.floor(Math.random() * 30) + 5,
            source: "crowd",
            reportedAt: new Date(Date.now() - Math.floor(Math.random() * 3600000)),
          },
        });
        await prisma.waitTime.create({
          data: {
            checkpointId: cp.id,
            minutes: Math.floor(Math.random() * 30) + 5,
            source: "pattern",
            reportedAt: new Date(Date.now() - Math.floor(Math.random() * 3600000) - 600000),
          },
        });
      }
    }
  }

  console.log("Seed complete.", {
    reset,
    catalogOnly,
    syntheticReports: writeSynthetic,
    airports: dbAirports.length,
    checkpoints: allCheckpoints.length,
  });
}

if (process.argv[1] && (process.argv[1] === __filename || process.argv[1].replace(/\\/g, '/') === __filename)) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
