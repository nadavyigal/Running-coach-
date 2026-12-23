import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'

const local = vi.hoisted(() => ({ owner: null as string | null, uploads: true }))
const upserts = vi.hoisted(() => [] as string[])
const onUpsert = vi.hoisted(() => ({ run: (_table: string) => undefined as void }))

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }))
vi.mock('@/lib/analytics', () => ({ trackSyncEvent: vi.fn() }))
vi.mock('@/lib/userMemory', () => ({
  canUploadLocalData: (owner: string) => local.uploads && local.owner === owner,
  captureLocalDataGuard: (owner: string) => () => local.owner === owner,
}))
vi.mock('@/lib/supabase/client', () => {
  const from = (table: string) => ({
    select: () => ({
      eq: () => ({
        single: async () => ({ data: { id: 'profile-a' }, error: null }),
        in: async () => ({ data: [], error: null }),
      }),
    }),
    upsert: (rows: Array<{ local_id: number }>) => {
      upserts.push(table)
      onUpsert.run(table)
      const done = Promise.resolve({ data: rows.map((row) => ({ id: 'remote', local_id: row.local_id })), error: null })
      return Object.assign(done, { select: () => done })
    },
  })
  const client = { auth: { getSession: async () => ({ data: { session: { user: { id: ACCOUNT_A } } } }) }, from }
  return { createClient: () => client }
})

import { db } from '@/lib/db'
import { performInitialSync } from '../initial-sync'
import { SyncService } from '../sync-service'

const now = new Date('2026-12-01T08:00:00.000Z')
const dates = { createdAt: now, updatedAt: now }

describe('cloud sync uploads only the open data of the signed-in account', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    localStorage.clear()
    upserts.length = 0
    onUpsert.run = () => undefined
    local.owner = ACCOUNT_A
    local.uploads = true
    await db.plans.add({ id: 1, userId: 1, title: 'p', startDate: now, endDate: now, totalWeeks: 1, isActive: true, ...dates } as any)
    await db.workouts.add({ id: 1, planId: 1, week: 1, day: 'Mon', type: 'easy', distance: 5, completed: false, scheduledDate: now, ...dates } as any)
    await db.runs.add({ id: 1, type: 'easy', distance: 5, duration: 1800, completedAt: now, ...dates } as any)
    await db.goals.add({ id: 1, title: 'g', ...dates } as any)
    await db.shoes.add({ id: 1, name: 's', startDate: now, isActive: true, ...dates } as any)
  })
  afterEach(() => SyncService.getInstance().stopAutoSync())

  const incremental = () => SyncService.getInstance().syncIncrementalChanges()

  it("uploads the account's own data", async () => {
    await incremental()
    expect(upserts).toEqual(['plans', 'workouts', 'runs', 'goals', 'shoes'])
    expect(localStorage.getItem('last_sync_timestamp')).not.toBeNull()
  })

  it.each([
    ["another account's data is open", () => { local.owner = ACCOUNT_B }],
    ['no data is open', () => { local.owner = null }],
    ['the backup is not merged yet', () => { local.uploads = false }],
  ])('uploads nothing while %s', async (_name, arrange) => {
    arrange()
    await incremental()
    await expect(performInitialSync('profile-a')).rejects.toThrow()
    expect(upserts).toEqual([])
    expect(localStorage.getItem('last_sync_timestamp')).toBeNull()
    expect(localStorage.getItem('plan_workout_sync_complete_v2')).toBeNull()
    expect(localStorage.getItem('initial_sync_complete')).toBeNull()
  })

  it.each(['plans', 'workouts', 'runs', 'goals', 'shoes'])('stops when the account changes during the %s upload', async (table) => {
    for (const sync of [incremental, () => performInitialSync('profile-a').catch(() => undefined)]) {
      local.owner = ACCOUNT_A
      upserts.length = 0
      onUpsert.run = (uploaded) => { if (uploaded === table) local.owner = ACCOUNT_B }
      await sync()
      expect(upserts.at(-1)).toBe(table)
      expect(localStorage.getItem('last_sync_timestamp')).toBeNull()
      expect(localStorage.getItem('plan_workout_sync_complete_v2')).toBeNull()
      expect(localStorage.getItem('initial_sync_complete')).toBeNull()
    }
  })

  it('does not carry the last sync time of one account to the next', async () => {
    await incremental()
    localStorage.clear() // an account change clears the sync checkpoints
    upserts.length = 0
    await incremental()
    expect(upserts).toEqual(['plans', 'workouts', 'runs', 'goals', 'shoes'])
  })
})
