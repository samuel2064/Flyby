import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  waitTimeDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  checkpointDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  airportDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  userDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  notificationLogDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  reportFlagDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  notificationSubscriptionDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  notificationPreferenceDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  waitTimeCreate: vi.fn().mockResolvedValue({}),
  waitTimeCount: vi.fn().mockResolvedValue(0),
  checkpointFindMany: vi.fn().mockResolvedValue([]),
  airportFindMany: vi.fn().mockResolvedValue([]),
  airportUpsert: vi.fn().mockResolvedValue({ id: 'air-1' }),
  checkpointUpsert: vi.fn().mockResolvedValue({ id: 'cp-1' }),
}))

// Mock PrismaClient before seed.ts imports it.
// Factory must be self-contained (no references to top-level variables)
// because Vitest hoists vi.mock() above everything else.
vi.mock('@prisma/client', () => {
  return {
    PrismaClient: class {
      $connect = vi.fn()
      $disconnect = vi.fn()
      $queryRaw = vi.fn().mockResolvedValue([{ now: new Date() }])
      user = {
        deleteMany: mocks.userDeleteMany,
        count: vi.fn().mockResolvedValue(0),
      }
      airport = {
        deleteMany: mocks.airportDeleteMany,
        upsert: mocks.airportUpsert,
        findMany: mocks.airportFindMany,
        findUnique: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      }
      checkpoint = {
        upsert: mocks.checkpointUpsert,
        deleteMany: mocks.checkpointDeleteMany,
        findMany: mocks.checkpointFindMany,
        findUnique: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      }
      waitTime = {
        create: mocks.waitTimeCreate,
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: mocks.waitTimeDeleteMany,
        count: mocks.waitTimeCount,
      }
      reportFlag = {
        deleteMany: mocks.reportFlagDeleteMany,
      }
      notificationLog = {
        deleteMany: mocks.notificationLogDeleteMany,
      }
      notificationSubscription = {
        deleteMany: mocks.notificationSubscriptionDeleteMany,
      }
      notificationPreference = {
        deleteMany: mocks.notificationPreferenceDeleteMany,
      }
    },
  }
})

// Import seed.ts *after* the PrismaClient mock is registered.
import { main as seedMain, getCheckpointsForAirport, data } from '../prisma/seed'

describe('Seed logic', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.waitTimeCount.mockResolvedValue(0)
    mocks.checkpointFindMany.mockResolvedValue([])
    mocks.airportFindMany.mockResolvedValue([])
  })

  it('exports airports array with at least 50 airports', () => {
    expect(Array.isArray(data.airports)).toBe(true)
    expect(data.airports.length).toBeGreaterThanOrEqual(50)
  })

  it('returns checkpoints for known airport codes', () => {
    expect(getCheckpointsForAirport('JFK').length).toBeGreaterThan(0)
    expect(getCheckpointsForAirport('LAX').length).toBeGreaterThan(0)
    expect(getCheckpointsForAirport('DEN').length).toBeGreaterThan(0)
    expect(getCheckpointsForAirport('NONEXISTENT')).toEqual([])
  })

  it('seed function runs without error', async () => {
    await expect(seedMain()).resolves.toBeUndefined()
  })

  it('does not wipe existing rows by default', async () => {
    await seedMain({ reset: false })

    expect(mocks.waitTimeDeleteMany).not.toHaveBeenCalled()
    expect(mocks.checkpointDeleteMany).not.toHaveBeenCalled()
    expect(mocks.airportDeleteMany).not.toHaveBeenCalled()
    expect(mocks.userDeleteMany).not.toHaveBeenCalled()
    expect(mocks.reportFlagDeleteMany).not.toHaveBeenCalled()
    expect(mocks.notificationSubscriptionDeleteMany).not.toHaveBeenCalled()
    expect(mocks.notificationPreferenceDeleteMany).not.toHaveBeenCalled()
    expect(mocks.notificationLogDeleteMany).not.toHaveBeenCalled()
  })

  it('wipes mutable tables only when reset is requested', async () => {
    await seedMain({ reset: true })

    expect(mocks.waitTimeDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.checkpointDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.airportDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.userDeleteMany).toHaveBeenCalledTimes(1)
  })

  // TIR-803: the parity copy writes with INSERT ... ON CONFLICT DO NOTHING,
  // so a leftover push subscription / notification preference / user would
  // silently swallow the prod row and break the per-table parity gate.
  it('reset clears every data table, not only the wait times', async () => {
    await seedMain({ reset: true })

    expect(mocks.notificationLogDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.reportFlagDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.notificationSubscriptionDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.notificationPreferenceDeleteMany).toHaveBeenCalledTimes(1)
  })

  it('writes synthetic wait times only into an empty database', async () => {
    mocks.checkpointFindMany.mockResolvedValue([{ id: 'cp-1' }])
    mocks.waitTimeCount.mockResolvedValue(5)

    await seedMain({ reset: false })

    expect(mocks.waitTimeCreate).not.toHaveBeenCalled()
  })

  it('catalog-only mode never writes synthetic wait times', async () => {
    mocks.checkpointFindMany.mockResolvedValue([{ id: 'cp-1' }])
    mocks.waitTimeCount.mockResolvedValue(0)

    await seedMain({ catalogOnly: true })

    expect(mocks.waitTimeCreate).not.toHaveBeenCalled()
  })

  it('synthetic reports can be forced explicitly', async () => {
    mocks.checkpointFindMany.mockResolvedValue([{ id: 'cp-1' }])
    // First count() call is the global table count (non-empty), the per
    // checkpoint count that follows returns 0.
    mocks.waitTimeCount.mockResolvedValueOnce(5)
    mocks.waitTimeCount.mockResolvedValue(0)

    await seedMain({ syntheticReports: true })

    expect(mocks.waitTimeCreate).toHaveBeenCalledTimes(2)
  })

  // TIR-339 S2 target preparation: the runbook's command is
  // `prisma/seed.ts --reset --catalog-only` - it must wipe the staging
  // database's synthetic rows, re-create the catalog and write no synthetic
  // wait times, otherwise the per-airport count parity gate against prod can
  // never pass.
  it('reset + catalog-only wipes the data and re-seeds only the catalog', async () => {
    mocks.airportFindMany.mockResolvedValue(
      data.airports.map((a) => ({ id: `air-${a.code}`, code: a.code })),
    )
    mocks.checkpointFindMany.mockResolvedValue([{ id: 'cp-1' }])

    await seedMain({ reset: true, catalogOnly: true })

    expect(mocks.waitTimeDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.checkpointDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.airportDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.userDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.reportFlagDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.notificationSubscriptionDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.notificationPreferenceDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.notificationLogDeleteMany).toHaveBeenCalledTimes(1)
    expect(mocks.airportUpsert).toHaveBeenCalledTimes(data.airports.length)
    expect(mocks.checkpointUpsert).toHaveBeenCalledTimes(208)
    expect(mocks.waitTimeCreate).not.toHaveBeenCalled()
  })
})
