import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// These tests run on fake-indexeddb, so they check what is really stored.
// openTab() loads a fresh copy of the modules: same browser storage, no shared
// memory, which is what a second tab is. jsdom has no navigator.locks, so every
// two-tab test here also covers a browser without Web Locks.

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'
const T0 = '2026-12-01T08:00:00.000Z'

type Tab = Awaited<ReturnType<typeof openTab>>
const openTabs: Array<{ close: () => void }> = []

async function openTab() {
  vi.resetModules()
  const database = await import('./db')
  const memory = await import('./userMemory')
  const { dbUtils } = await import('./dbUtils')
  const tab = { ...memory, db: database.db, database, dbUtils, close: () => database.resetDatabaseInstance() }
  openTabs.push(tab)
  return tab
}

type Call = { method: string; url: string; owner: string; body: any }

// One server for all tabs: backups per account, as app/api/user-memory/route.ts keeps them.
function server(backups: Record<string, unknown> = {}, profiles: Record<string, string> = {}) {
  const calls: Call[] = []
  const state = { offline: false, calls, backups }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (state.offline) throw new TypeError('offline')
    const owner = (init.headers as Record<string, string>)['x-runsmart-memory-owner']
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method: init.method ?? 'GET', url, owner, body })
    if (init.method === 'PUT') {
      backups[owner] = body.snapshot
      return new Response(JSON.stringify({ ok: true }))
    }
    return new Response(JSON.stringify({ snapshot: backups[owner] ?? null, profileId: profiles[owner] ?? null }))
  }))
  return state
}

const user = (id: number, name: string) =>
  ({ id, name, onboardingComplete: true, createdAt: new Date(T0), updatedAt: new Date(T0) }) as any
const run = (id: number, notes: string, createdAt = T0, userId = 1) =>
  ({ id, userId, type: 'easy', distance: 5, duration: 1800, notes, completedAt: createdAt, createdAt }) as any
const backup = (name: string, extra: Record<string, unknown> = {}) => ({
  version: 1, user: { id: 1, name, onboardingComplete: true, createdAt: T0, updatedAt: T0 }, plan: null,
  workouts: [], goals: [], runs: [], routes: [], capturedAt: `captured-${name}`, ...extra,
})

const wellness = (notes: string) => ({ userId: 1, date: new Date(T0), notes }) as any
const names = async (tab: Tab) => (await tab.db.users.toArray()).map((row) => row.name)
const notes = async (tab: Tab, table: 'runs' | 'subjectiveWellness') =>
  (await tab.db.table(table).toArray()).map((row) => row.notes).sort()

async function wipeBrowser() {
  openTabs.splice(0).forEach((tab) => tab.close())
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name)
  window.localStorage.clear()
  window.sessionStorage.clear()
}

describe('local data and backups per account', () => {
  beforeEach(wipeBrowser)
  afterEach(async () => {
    vi.unstubAllGlobals()
    await wipeBrowser()
  })

  describe('switching accounts keeps data that is outside the backup', () => {
    it('A signs out, B signs in, A returns: nobody sees another account, and A gets everything back', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.subjectiveWellness.add(wellness('A slept badly'))
      await tab.db.chatMessages.add({ userId: 1, role: 'user', content: 'A chat', timestamp: new Date() } as any)
      await tab.db.plans.bulkAdd([
        { id: 1, userId: 1, title: 'old plan', isActive: false, createdAt: new Date(T0) },
        { id: 2, userId: 1, title: 'active plan', isActive: true, createdAt: new Date(T0) },
      ] as any)
      await tab.syncUserMemory(1, ACCOUNT_A)

      expect(await tab.bindLocalDataToAccount('signed-out')).toBe(true)
      expect(await names(tab)).toEqual([])
      expect(await tab.db.subjectiveWellness.count()).toBe(0)

      expect(await tab.bindLocalDataToAccount(ACCOUNT_B)).toBe(true)
      expect(await names(tab)).toEqual([])
      expect(await tab.db.chatMessages.count()).toBe(0)
      await tab.db.users.add(user(1, 'B'))
      await tab.syncUserMemory(1, ACCOUNT_B)
      expect(JSON.stringify(api.backups[ACCOUNT_B])).not.toContain('"A"')

      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(tab)).toEqual(['A'])
      expect(await notes(tab, 'subjectiveWellness')).toEqual(['A slept badly'])
      expect((await tab.db.chatMessages.toArray())[0].content).toBe('A chat')
      expect((await tab.db.plans.toArray()).map((plan) => plan.title)).toEqual(['old plan', 'active plan'])
    })

    it('keeps an unfinished run and other browser-stored items with their account', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      window.localStorage.setItem('active_recording_checkpoint', 'A route')
      window.localStorage.setItem('running-shoes', 'A shoes')
      window.localStorage.setItem('weeklyRecap_1_x', 'A recap')
      window.sessionStorage.setItem('recording_recovery', 'A route')

      await tab.bindLocalDataToAccount(ACCOUNT_B)
      for (const key of ['active_recording_checkpoint', 'running-shoes', 'weeklyRecap_1_x']) {
        expect(window.localStorage.getItem(key)).toBeNull()
      }
      expect(window.sessionStorage.getItem('recording_recovery')).toBeNull()

      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(window.localStorage.getItem('active_recording_checkpoint')).toBe('A route')
      expect(window.localStorage.getItem('running-shoes')).toBe('A shoes')
    })

    it('refuses the switch and loses nothing if the browser cannot set the items aside', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      window.localStorage.setItem('running-shoes', 'A shoes')
      const original = Storage.prototype.setItem
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key.includes('::')) throw new DOMException('full', 'QuotaExceededError')
        return original.call(this, key, value)
      })

      await expect(tab.bindLocalDataToAccount(ACCOUNT_B)).resolves.toBe(false)
      setItem.mockRestore()

      expect(window.localStorage.getItem('running-shoes')).toBe('A shoes')
      expect(tab.database.getDatabase()).toBeNull()
    })

    it.each(['runsmart_memory_database', 'runsmart_memory_owner'])(
      'puts every item back if the browser cannot record the switch in %s',
      async (marker) => {
        server()
        const tab = await openTab()
        await tab.bindLocalDataToAccount(ACCOUNT_B)
        window.localStorage.setItem('running-shoes', 'B shoes')
        await tab.bindLocalDataToAccount(ACCOUNT_A)
        window.localStorage.setItem('running-shoes', 'A shoes')
        window.localStorage.setItem('last_sync_timestamp', T0)
        const before = { ...window.localStorage }
        const original = Storage.prototype.setItem
        let failed = false
        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
          if (key === marker && !failed) {
            failed = true
            throw new DOMException('full', 'QuotaExceededError')
          }
          return original.call(this, key, value)
        })

        await expect(tab.bindLocalDataToAccount(ACCOUNT_B)).resolves.toBe(false)
        setItem.mockRestore()

        expect(failed).toBe(true)
        expect({ ...window.localStorage }).toEqual(before)
        expect(await tab.bindLocalDataToAccount(ACCOUNT_B)).toBe(true)
        expect(window.localStorage.getItem('running-shoes')).toBe('B shoes')
      },
    )
  })

  describe('returning to an account another browser used meanwhile', () => {
    it('adds the newer backup and keeps local rows whose ids it reuses', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.plans.bulkAdd([
        { id: 1, userId: 1, title: 'old plan', isActive: false, createdAt: new Date(T0) },
        { id: 2, userId: 1, title: 'local plan', isActive: true, createdAt: new Date(T0) },
      ] as any)
      await tab.db.workouts.add({ id: 1, planId: 2, notes: 'local workout', createdAt: new Date(T0) } as any)
      await tab.db.runs.add({ ...run(1, 'local run'), workoutId: 1 })
      await tab.db.goals.add({ id: 1, userId: 1, title: 'g', createdAt: new Date(T0) } as any)
      await tab.db.personalRecords.add({ userId: 1, runId: 1, recordType: 'longest_run' } as any)
      await tab.syncUserMemory(1, ACCOUNT_A)
      await tab.bindLocalDataToAccount('signed-out')

      const later = '2026-12-10T08:00:00.000Z'
      api.backups[ACCOUNT_A] = backup('A phone', {
        plan: { id: 2, userId: 1, title: 'phone plan', isActive: true, createdAt: later },
        workouts: [{ id: 1, planId: 2, notes: 'phone workout', createdAt: later }],
        runs: [run(1, 'phone run', later), run(2, 'phone run 2', later)],
      })
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)

      expect(await names(tab)).toEqual(['A phone'])
      expect(await notes(tab, 'runs')).toEqual(['local run', 'phone run', 'phone run 2'])
      const plans = await tab.db.plans.toArray()
      expect(plans.map((plan) => [plan.title, plan.isActive]).sort()).toEqual([
        ['local plan', false], ['old plan', false], ['phone plan', true],
      ])
      const localRun = (await tab.db.runs.toArray()).find((row) => row.notes === 'local run')!
      const localWorkout = await tab.db.workouts.get(localRun.workoutId!)
      expect(localWorkout?.notes).toBe('local workout')
      expect((await tab.db.plans.get(localWorkout!.planId))?.title).toBe('local plan')
      expect((await tab.db.personalRecords.toArray())[0].runId).toBe(localRun.id)
    })

    it('moves local rows to the backup user id when the two browsers numbered the user differently', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.subjectiveWellness.add(wellness('kept'))
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('A', { user: { id: 7, name: 'A', createdAt: T0 } })

      await tab.bindLocalDataToAccount(ACCOUNT_A)

      expect((await tab.db.users.toArray()).map((row) => row.id)).toEqual([7])
      expect((await tab.db.subjectiveWellness.toArray())[0].userId).toBe(7)
    })

    it('leaves unsent local edits alone when the backup is the one this browser saved', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.syncUserMemory(1, ACCOUNT_A)
      api.offline = true
      await tab.db.users.update(1, { name: 'A renamed offline' })
      await tab.bindLocalDataToAccount('signed-out')
      api.offline = false

      await tab.bindLocalDataToAccount(ACCOUNT_A)

      expect(await names(tab)).toEqual(['A renamed offline'])
    })

    it('keeps one copy of a built-in route or an imported run that both browsers created for themselves', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      const route = (id: number, name: string, createdAt: string, createdBy = 'system') => ({ id, name, createdBy, createdAt })
      const imported = (id: number, activity: string, createdAt = T0) =>
        ({ ...run(id, activity, createdAt), importSource: 'garmin', importRequestId: activity })
      await tab.db.routes.bulkAdd([route(1, 'Beach', T0), route(2, 'Park', T0), route(3, 'Mine', T0, 'user')] as any)
      await tab.db.runs.bulkAdd([imported(1, 'x'), imported(2, 'y'), { ...run(3, 'own'), routeId: 1 }])
      await tab.db.personalRecords.add({ userId: 1, runId: 1, recordType: 'longest_run' } as any)
      await tab.bindLocalDataToAccount('signed-out')

      const later = '2026-12-10T08:00:00.000Z'
      // The other browser numbered them the other way round.
      api.backups[ACCOUNT_A] = backup('A', {
        routes: [route(1, 'Park', later), route(2, 'Beach', later), route(3, 'Mine', later, 'user')],
        runs: [imported(1, 'y', later), imported(2, 'x', later)],
      })
      await tab.bindLocalDataToAccount(ACCOUNT_A)

      const routes = await tab.db.routes.toArray()
      expect(routes.map((row) => row.name).sort()).toEqual(['Beach', 'Mine', 'Mine', 'Park'])
      const runs = await tab.db.runs.toArray()
      expect(runs.map((row) => row.notes).sort()).toEqual(['own', 'x', 'y'])
      const ownRoute = runs.find((row) => row.notes === 'own')!.routeId
      expect(routes.find((row) => row.id === ownRoute)?.name).toBe('Beach')
      const recordRun = (await tab.db.personalRecords.toArray())[0].runId
      expect(runs.find((row) => row.id === recordRun)?.notes).toBe('x')
    })

    it('keeps imported runs apart that got the same id and time in two browsers', async () => {
      const imported = (id: number, activity: string) =>
        ({ ...run(id, activity), importSource: 'garmin', importRequestId: activity })
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.runs.bulkAdd([imported(1, 'X'), imported(2, 'Y')])
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('A', { runs: [imported(1, 'Z'), imported(2, 'X')] })
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await notes(tab, 'runs')).toEqual(['X', 'Y', 'Z'])
    })

    it('syncs everything to the cloud again when a merge gave rows new ids, and only then', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.runs.add(run(1, 'local run'))
      const later = '2026-12-10T08:00:00.000Z'
      const restart = async (snapshot: unknown) => {
        window.localStorage.setItem('last_sync_timestamp', later)
        window.localStorage.setItem('plan_workout_sync_complete_v2', 'true')
        api.backups[ACCOUNT_A] = snapshot
        await (await openTab()).bindLocalDataToAccount(ACCOUNT_A)
        return [window.localStorage.getItem('last_sync_timestamp'), window.localStorage.getItem('plan_workout_sync_complete_v2')]
      }

      expect(await restart(backup('one', { runs: [run(1, 'local run')] }))).toEqual([later, 'true'])
      expect(await restart(backup('two', { runs: [run(1, 'phone run', later)] }))).toEqual([null, null])
    })
  })

  describe('two tabs without Web Locks', () => {
    it('restoring two accounts at the same time never mixes their rows', async () => {
      expect((navigator as { locks?: unknown }).locks).toBeUndefined()
      const runs = (from: number, label: string) => Array.from({ length: 50 }, (_, i) => run(from + i, label))
      server({
        [ACCOUNT_A]: backup('A', { user: { id: 1, name: 'A' }, runs: runs(1, 'A') }),
        [ACCOUNT_B]: backup('B', { user: { id: 2, name: 'B' }, runs: runs(1001, 'B') }),
      })
      const tab1 = await openTab()
      const tab2 = await openTab()

      expect(await Promise.all([tab1.bindLocalDataToAccount(ACCOUNT_A), tab2.bindLocalDataToAccount(ACCOUNT_B)]))
        .toEqual([true, true])

      expect(await names(tab1)).toEqual(['A'])
      expect(new Set(await notes(tab1, 'runs'))).toEqual(new Set(['A']))
      expect(await tab1.db.runs.count()).toBe(50)
      expect(await names(tab2)).toEqual(['B'])
      expect(new Set(await notes(tab2, 'runs'))).toEqual(new Set(['B']))
      expect(await tab2.db.runs.count()).toBe(50)
    })

    it('only one account can take over the signed-out data', async () => {
      server()
      const guest = await openTab()
      await guest.bindLocalDataToAccount('signed-out')
      await guest.db.users.add(user(1, 'guest'))
      const tab1 = await openTab()
      const tab2 = await openTab()

      await Promise.all([tab1.bindLocalDataToAccount(ACCOUNT_A), tab2.bindLocalDataToAccount(ACCOUNT_B)])

      expect([...(await names(tab1)), ...(await names(tab2))]).toEqual(['guest'])
    })

    it('both tabs on the same account restore it once', async () => {
      server({ [ACCOUNT_A]: backup('A', { runs: [run(1, 'one'), run(2, 'two')] }) })
      const tab1 = await openTab()
      const tab2 = await openTab()

      await Promise.all([tab1.bindLocalDataToAccount(ACCOUNT_A), tab2.bindLocalDataToAccount(ACCOUNT_A)])

      expect(await notes(tab1, 'runs')).toEqual(['one', 'two'])
      expect(await notes(tab2, 'runs')).toEqual(['one', 'two'])
    })

    it('a tab still on A keeps writing and uploading A only, after another tab moved to B', async () => {
      const api = server()
      const tab1 = await openTab()
      await tab1.bindLocalDataToAccount(ACCOUNT_A)
      await tab1.db.users.add(user(1, 'A'))
      const tab2 = await openTab()
      await tab2.bindLocalDataToAccount(ACCOUNT_B)
      await tab2.db.users.add(user(1, 'B'))

      await tab1.db.runs.add(run(1, 'late A run'))
      await tab1.syncUserMemory(1, ACCOUNT_A)

      expect(await tab2.db.runs.count()).toBe(0)
      expect((api.backups[ACCOUNT_A] as any).user.name).toBe('A')
      expect(api.backups[ACCOUNT_B]).toBeUndefined()
    })
  })

  describe('no startup code can create a user before the bind succeeds', () => {
    it('offline with empty local data: no default user, and the backup is restored on reconnect', async () => {
      const api = server({ [ACCOUNT_A]: backup('A from backup') })
      const first = await openTab()
      await first.bindLocalDataToAccount(ACCOUNT_A)
      await first.db.users.clear()

      const tab = await openTab()
      tab.suspendLocalData(ACCOUNT_A)
      api.offline = true
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(false)

      let startupUser: { name?: string } | null | undefined
      const startup = tab.dbUtils.ensureUserReady().then((row) => { startupUser = row })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(startupUser).toBeUndefined()
      expect(tab.database.getDatabase()).toBeNull()

      api.offline = false
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      await startup
      expect(startupUser?.name).toBe('A from backup')
      expect(await names(tab)).toEqual(['A from backup'])
    })

    it('work left over from the previous account fails instead of reaching the next one', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      tab.suspendLocalData(ACCOUNT_B)

      await expect(tab.dbUtils.ensureUserReady()).rejects.toThrow('Database not available')
    })
  })

  describe('local data whose owner is not known', () => {
    // What a browser holds after using a version that did not record owners.
    async function oldData(localStorageItems: Record<string, string> = {}) {
      const old = await openTab()
      await old.db.users.add(user(1, 'A'))
      await old.db.subjectiveWellness.add(wellness('A private'))
      old.close()
      for (const [key, value] of Object.entries(localStorageItems)) window.localStorage.setItem(key, value)
    }

    it('never used with an account: signed-out data, and the first account without a backup takes it over', async () => {
      await oldData()
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount('signed-out')
      expect(await names(tab)).toEqual(['A'])

      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.syncUserMemory(1, ACCOUNT_A)
      expect(await names(tab)).toEqual(['A'])
      expect(api.calls.map((call) => call.method)).toEqual(['GET', 'PUT'])
    })

    it("B, without a backup, does not get A's rows", async () => {
      await oldData({ linked_profile_id: 'profile-a', device_migration_complete: 'true' })
      const api = server({}, { [ACCOUNT_A]: 'profile-a', [ACCOUNT_B]: 'profile-b' })
      const tab = await openTab()

      await tab.bindLocalDataToAccount(ACCOUNT_B)
      await tab.syncUserMemory(1, ACCOUNT_B)
      expect(await names(tab)).toEqual([])
      expect(api.calls.filter((call) => call.method === 'PUT')).toEqual([])

      await tab.bindLocalDataToAccount('signed-out')
      expect(await names(tab)).toEqual([])

      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(tab)).toEqual(['A'])
      expect(await notes(tab, 'subjectiveWellness')).toEqual(['A private'])
    })

    it('a sign-in that records its account id after the first look proves nothing', async () => {
      await oldData({ last_sync_timestamp: T0 })
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount('signed-out')
      window.localStorage.setItem('runsmart_auth_user_id', ACCOUNT_B)

      await tab.bindLocalDataToAccount(ACCOUNT_B)

      expect(await names(tab)).toEqual([])
    })

    it('an account that was signed in before the update keeps its data', async () => {
      await oldData({ runsmart_auth_user_id: ACCOUNT_A })
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(tab)).toEqual(['A'])
    })

    it('an account still signed in at the update keeps old data that names no account', async () => {
      await oldData({ last_sync_timestamp: T0 })
      const api = server({ [ACCOUNT_A]: backup('A from backup') })
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(tab)).toEqual(['A from backup'])
      expect(await notes(tab, 'subjectiveWellness')).toEqual(['A private'])
      expect(api.calls.map((call) => call.method)).toEqual(['GET'])
    })

    it('a session does not override the account the old data names', async () => {
      await oldData({ linked_profile_id: 'profile-a' })
      server({}, { [ACCOUNT_A]: 'profile-a', [ACCOUNT_B]: 'profile-b' })
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_B)
      expect(await names(tab)).toEqual([])
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(tab)).toEqual(['A'])
    })

    it.each([true, false])('a sign-in on the page (first look finished: %s) is not a session from before the update', async (finished) => {
      await oldData({ last_sync_timestamp: T0 })
      server()
      const tab = await openTab()
      const { registerOldDatabase } = await import('./localDatabases')
      const look = registerOldDatabase()
      if (finished) await look
      window.localStorage.setItem('runsmart_auth_user_id', ACCOUNT_B) // what the sign-in forms do first
      await tab.bindLocalDataToAccount(ACCOUNT_B)
      expect(await names(tab)).toEqual([])
      const reloaded = await openTab()
      window.localStorage.removeItem('runsmart_auth_user_id')
      await reloaded.bindLocalDataToAccount(ACCOUNT_B)
      expect(await names(reloaded)).toEqual([])
    })

    it('lost localStorage markers do not hand A data to B', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      window.localStorage.clear()

      const next = await openTab()
      await next.bindLocalDataToAccount(ACCOUNT_B)
      expect(await names(next)).toEqual([])
      await next.bindLocalDataToAccount('signed-out')
      expect(await names(next)).toEqual([])
      await next.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(next)).toEqual(['A'])
    })
  })

  describe('requests', () => {
    it('signed out makes no backup request', async () => {
      const api = server()
      const tab = await openTab()
      expect(await tab.bindLocalDataToAccount('signed-out')).toBe(true)
      await tab.db.users.add(user(1, 'guest'))
      await tab.syncUserMemory(1, 'signed-out')
      expect(api.calls).toEqual([])
    })

    it('never sends the old device id', async () => {
      window.localStorage.setItem('runsmart_device_id', LEGACY_DEVICE_ID)
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.syncUserMemory(1, ACCOUNT_A)
      expect(api.calls).toHaveLength(2)
      expect(JSON.stringify(api.calls)).not.toContain(LEGACY_DEVICE_ID)
    })

    it('drops an upload that was in flight when the account changed', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      const upload = tab.syncUserMemory(1, ACCOUNT_A)
      tab.suspendLocalData(ACCOUNT_B)
      await upload
      expect(api.calls.filter((call) => call.method === 'PUT')).toEqual([])
    })

    it('an account used before reloads offline', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      api.offline = true
      const reloaded = await openTab()
      expect(await reloaded.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(reloaded)).toEqual(['A'])
    })
  })

  describe('order of binds and guarded writes', () => {
    it('a sign-out during a sign-in restore wins', async () => {
      server()
      const tab = await openTab()
      let answer: () => void = () => undefined
      vi.stubGlobal('fetch', vi.fn(async () => {
        await new Promise<void>((resolve) => (answer = resolve))
        return new Response(JSON.stringify({ snapshot: backup('A') }))
      }))
      const signIn = tab.bindLocalDataToAccount(ACCOUNT_A)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const signOut = tab.bindLocalDataToAccount('signed-out')
      answer()

      expect(await signIn).toBe(false)
      expect(await signOut).toBe(true)
      expect(tab.getLocalDataOwner()).toBe('signed-out')
      expect(await names(tab)).toEqual([])
    })

    it('two binds for the same account do not cancel each other', async () => {
      server()
      const tab = await openTab()
      expect(await Promise.all([tab.bindLocalDataToAccount(ACCOUNT_A), tab.bindLocalDataToAccount(ACCOUNT_A)]))
        .toEqual([true, true])
    })

    it('waits for a guarded write, then refuses guarded writes of the old account', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      const guard = tab.captureLocalDataGuard()
      let finish: () => void = () => undefined
      const write = tab.writeForCurrentLocalData(guard, () => new Promise<void>((resolve) => (finish = resolve)))
      await vi.waitFor(() => expect(finish).not.toBe(undefined))
      const switched = tab.bindLocalDataToAccount(ACCOUNT_B)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(tab.getLocalDataOwner()).toBe(ACCOUNT_A)
      finish()
      expect(await write).toBe(true)
      expect(await switched).toBe(true)
      const late = vi.fn(async () => undefined)
      expect(await tab.writeForCurrentLocalData(guard, late)).toBe(false)
      expect(late).not.toHaveBeenCalled()
    })

    it("does not carry A's sync checkpoints to B", async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      const keys = ['last_sync_timestamp', 'initial_sync_complete', 'device_migration_complete', 'plan_workout_sync_complete_v2']
      keys.forEach((key) => window.localStorage.setItem(key, 'true'))
      await tab.bindLocalDataToAccount(ACCOUNT_B)
      expect(keys.map((key) => window.localStorage.getItem(key))).toEqual([null, null, null, null])
    })
  })

  describe('session cannot be checked (offline)', () => {
    it('opens the data last used here without uploading or changing its owner', async () => {
      const api = server()
      const first = await openTab()
      await first.bindLocalDataToAccount(ACCOUNT_A)
      await first.db.users.add(user(1, 'A'))
      const tab = await openTab()
      tab.suspendLocalData(null)
      api.calls.length = 0

      expect(await tab.resumeLastLocalData()).toBe(true)
      expect(await names(tab)).toEqual(['A'])
      expect(api.calls).toEqual([])
    })

    it.each([
      { last_sync_timestamp: T0 },
      { runsmart_auth_user_id: ACCOUNT_A },
      { linked_profile_id: 'profile-a' },
    ])('first start after the update: does not open empty data over old data (%o)', async (items) => {
      const old = await openTab()
      await old.db.users.add(user(1, 'A'))
      old.close()
      for (const [key, value] of Object.entries(items)) window.localStorage.setItem(key, value as string)
      const api = server({}, { [ACCOUNT_A]: 'profile-a' })
      api.offline = true
      const offline = await openTab()
      offline.suspendLocalData(null)
      expect(await offline.resumeLastLocalData()).toBe(false)
      expect(offline.database.getDatabase()).toBeNull()
      expect(window.localStorage.getItem('runsmart_memory_owner')).toBeNull()

      api.offline = false
      const online = await openTab()
      expect(await online.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(online)).toEqual(['A'])
    })

    it('first start after the update: data never used with an account still opens', async () => {
      const old = await openTab()
      await old.db.users.add(user(1, 'guest'))
      old.close()
      const tab = await openTab()
      tab.suspendLocalData(null)
      expect(await tab.resumeLastLocalData()).toBe(true)
      expect(await names(tab)).toEqual(['guest'])
    })
  })

  describe('a browser that was not used for a while', () => {
    const later = (day: number) => `2026-12-${String(day).padStart(2, '0')}T08:00:00.000Z`

    it('keeps the newer version of each row when the backup is the older one', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add({ ...user(1, 'A new name'), updatedAt: new Date(later(10)) })
      await tab.db.plans.bulkAdd([
        { id: 1, userId: 1, title: 'old plan', isActive: false, createdAt: new Date(T0), updatedAt: new Date(later(10)) },
        { id: 2, userId: 1, title: 'new plan', isActive: true, createdAt: new Date(later(10)), updatedAt: new Date(later(10)) },
      ] as any)
      await tab.db.runs.bulkAdd([
        { ...run(1, 'edited here'), updatedAt: new Date(later(10)) },
        { ...run(2, 'not edited here'), updatedAt: new Date(T0) },
      ])
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('A old name', {
        plan: { id: 1, userId: 1, title: 'old plan', isActive: true, createdAt: T0, updatedAt: later(2) },
        runs: [{ ...run(1, 'before the edit'), updatedAt: later(2) }, { ...run(2, 'edited there'), updatedAt: later(3) }],
      })

      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)

      expect(await names(tab)).toEqual(['A new name'])
      expect(await notes(tab, 'runs')).toEqual(['edited here', 'edited there'])
      expect((await tab.db.plans.toArray()).map((plan) => [plan.title, plan.isActive])).toEqual([
        ['old plan', false], ['new plan', true],
      ])
    })

    it('an older plan from the backup does not replace the active one', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.db.plans.add({ id: 5, userId: 1, title: 'newer plan', isActive: true, createdAt: new Date(later(10)), updatedAt: new Date(later(10)) } as any)
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('A', {
        plan: { id: 3, userId: 1, title: 'older plan', isActive: true, createdAt: T0, updatedAt: later(2) },
      })
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect((await tab.db.plans.toArray()).filter((plan) => plan.isActive).map((plan) => plan.title)).toEqual(['newer plan'])
    })

    describe('one browser replaced the workouts of the plan that both have', () => {
      const EARLIER = '2026-12-02T08:00:00.000Z'
      const LATER = '2026-12-05T08:00:00.000Z'
      const MONDAY = '2026-12-07T08:00:00.000Z'
      const TUESDAY = '2026-12-08T08:00:00.000Z'
      const plan = () => ({
        id: 1, userId: 1, title: 'plan', isActive: true, totalWeeks: 1,
        startDate: new Date(T0), endDate: new Date(LATER), createdAt: new Date(T0), updatedAt: new Date(T0),
      }) as any
      const workout = (id: number, distance: number, createdAt: string, extra: Record<string, unknown> = {}) => ({
        id, planId: 1, week: 1, day: 'Mon', type: 'easy', distance, completed: false,
        scheduledDate: new Date(MONDAY), createdAt: new Date(createdAt), updatedAt: new Date(createdAt), ...extra,
      }) as any

      const merge = async (local: any[], incoming: any[], localRuns: any[] = [], localPlan = plan(), backupPlan = plan(), backupRuns: any[] = []) => {
        const api = server()
        const tab = await openTab()
        await tab.bindLocalDataToAccount(ACCOUNT_A)
        await tab.db.users.add(user(1, 'A'))
        await tab.db.plans.add(localPlan)
        await tab.db.workouts.bulkAdd(local)
        await tab.db.runs.bulkAdd(localRuns)
        await tab.bindLocalDataToAccount('signed-out')
        api.backups[ACCOUNT_A] = backup('A', { plan: backupPlan, workouts: incoming, runs: backupRuns })
        await tab.bindLocalDataToAccount(ACCOUNT_A)
        return tab
      }
      const distances = async (tab: Tab) =>
        (await tab.db.workouts.toArray()).map((row) => row.distance).sort((a, b) => a! - b!)

      it('takes the new workouts of the backup instead of adding them to the old ones', async () => {
        const tab = await merge([workout(1, 5, T0)], [workout(2, 8, LATER)])
        expect(await distances(tab)).toEqual([8])
      })

      it('does not bring the old workouts back from an older backup', async () => {
        const tab = await merge([workout(2, 8, LATER)], [workout(1, 5, T0)])
        expect(await distances(tab)).toEqual([8])
      })

      it('keeps a workout that was added by hand in either browser', async () => {
        const shared = workout(1, 5, T0)
        const tab = await merge([shared, workout(2, 3, LATER)], [shared, workout(3, 4, EARLIER)])
        expect(await distances(tab)).toEqual([3, 4, 5])
      })

      it('keeps a completed old workout and does not plan that day twice', async () => {
        const done = workout(1, 5, T0, { completed: true, updatedAt: new Date(LATER) })
        const tab = await merge([done], [
          workout(2, 8, LATER), workout(3, 9, LATER, { day: 'Tue', scheduledDate: new Date(TUESDAY) }),
        ])
        expect(await distances(tab)).toEqual([5, 9])
      })

      it('stays right when a browser with the old workouts merges after an earlier merge kept a completed one', async () => {
        const done = workout(1, 5, T0, { completed: true })
        const old = [done, workout(2, 6, T0, { scheduledDate: new Date(TUESDAY) })]
        const first = await merge(old, [workout(3, 8, LATER, { scheduledDate: new Date(TUESDAY) })])
        expect(await distances(first)).toEqual([5, 8])
        const merged = await first.db.workouts.toArray()
        const [mergedPlan] = await first.db.plans.toArray()

        for (const [local, incoming, localPlan, backupPlan] of [
          [old, merged, plan(), mergedPlan], [merged, old, mergedPlan, plan()],
        ] as any[]) {
          await wipeBrowser()
          expect(await distances(await merge(local, incoming, [], localPlan, backupPlan))).toEqual([5, 8])
        }
      })

      it.each(['updatePlanWithAIWorkouts', 'completeOnboardingAtomic'])('%s records when it replaced the workouts', async (writer) => {
        server()
        const tab = await openTab()
        await tab.bindLocalDataToAccount(ACCOUNT_A)
        await tab.db.users.add(user(1, 'A'))
        await tab.db.plans.add(plan())
        if (writer === 'updatePlanWithAIWorkouts') {
          await tab.dbUtils.updatePlanWithAIWorkouts(1, { workouts: [{ week: 1, day: 'Mon', type: 'easy', distance: 9 }] })
        } else {
          await tab.dbUtils.completeOnboardingAtomic({
            goal: 'habit', experience: 'beginner', daysPerWeek: 3, preferredTimes: ['morning'],
            consents: { data: true, gdpr: true, push: false },
          } as any)
        }
        const replacedAt = (await tab.db.plans.get(1))?.workoutsReplacedAt?.getTime()
        const created = (await tab.db.workouts.toArray()).map((row) => row.createdAt.getTime())
        expect(created.length).toBeGreaterThan(0)
        expect(replacedAt).toBeGreaterThan(new Date(T0).getTime())
        expect(replacedAt).toBeLessThanOrEqual(Math.min(...created))
      })

      it('keeps a second workout added to a day that already has a completed old one', async () => {
        const replaced = { ...plan(), workoutsReplacedAt: new Date(EARLIER) }
        const rows = [workout(1, 5, T0, { completed: true }), workout(2, 3, LATER)]
        expect(await distances(await merge(rows, rows, [], replaced, replaced))).toEqual([3, 5])
      })

      it('keeps the run link of an old workout that only the backup knows is completed', async () => {
        const replaced = { ...plan(), workoutsReplacedAt: new Date(LATER) }
        const linked = { ...run(1, 'linked'), workoutId: 1 }
        const done = workout(1, 5, T0, { completed: true, updatedAt: new Date(LATER) })
        const tab = await merge([workout(1, 5, T0)], [done], [linked], plan(), replaced)
        expect((await tab.db.workouts.toArray()).map((row) => row.completed)).toEqual([true])
        expect((await tab.db.runs.toArray())[0].workoutId).toBe(1)
      })

      it('recognises a workout and a run that another browser moved to a new id', async () => {
        const base = workout(1, 5, T0)
        const own = workout(2, 6, EARLIER)
        const first = await merge(
          [base, own], [base, workout(2, 7, LATER)], [run(1, 'own', EARLIER)], plan(), plan(), [run(1, 'other', LATER)])
        const workouts = await first.db.workouts.toArray()
        const runs = await first.db.runs.toArray()
        const [mergedPlan] = await first.db.plans.toArray()
        expect(workouts).toHaveLength(3)

        // The third browser still has the first ids.
        for (let round = 0; round < 2; round += 1) {
          await wipeBrowser()
          const third = await merge([base, own], workouts, [run(1, 'own', EARLIER)], plan(), mergedPlan, runs)
          expect(await distances(third)).toEqual([5, 6, 7])
          expect(await notes(third, 'runs')).toEqual(['other', 'own'])
        }
      })

      it('a run from the backup does not link to an unrelated local workout', async () => {
        // The run belongs to an older plan, whose workouts are not in the backup.
        const linked = { ...run(5, 'of an older plan'), workoutId: 9 }
        const tab = await merge([workout(9, 5, LATER)], [], [], { ...plan(), createdAt: new Date(LATER) }, { ...plan(), id: 2 }, [linked])
        expect((await tab.db.runs.toArray()).map((row) => row.workoutId)).toEqual([undefined])
      })

      it('drops a backup link to a workout outside the backup, so that no later workout can take its id', async () => {
        const linked = { ...run(5, 'of an older plan'), workoutId: 9 }
        const tab = await merge([workout(1, 5, T0)], [workout(1, 5, T0)], [], plan(), plan(), [linked])
        expect((await tab.db.runs.toArray()).map((row) => row.workoutId)).toEqual([undefined])
      })

      it.each([
        ['a workout of the backup', [workout(5, 8, LATER, { scheduledDate: new Date(TUESDAY) })], 5],
        ['a local workout that moves', [workout(1, 8, LATER, { scheduledDate: new Date(TUESDAY) })], 2],
      ])('a local run whose workout is gone does not link to %s that gets the same id', async (_name, incoming, goneId) => {
        const linked = { ...run(1, 'linked'), workoutId: goneId }
        const tab = await merge([workout(1, 5, EARLIER, { completed: true })], incoming, [linked])
        expect((await tab.db.workouts.toArray()).map((row) => row.id)).toContain(goneId)
        expect((await tab.db.runs.toArray()).map((row) => row.workoutId)).toEqual([undefined])
      })

      it('a run that both browsers have keeps its local link', async () => {
        const linked = { ...run(5, 'both'), workoutId: 9 }
        const newer = { ...linked, updatedAt: LATER }
        const tab = await merge([workout(9, 5, T0)], [], [linked], plan(), { ...plan(), id: 2 }, [newer])
        expect((await tab.db.runs.toArray()).map((row) => row.workoutId)).toEqual([9])
      })

      it('keeps the completed copy of a replaced workout, also when the open one changed later', async () => {
        const replaced = { ...plan(), workoutsReplacedAt: new Date(LATER) }
        const done = workout(1, 5, T0, { completed: true, updatedAt: new Date(EARLIER) })
        const open = workout(1, 5, T0, { updatedAt: new Date(LATER) })
        for (const [local, incoming] of [[open, done], [done, open]]) {
          const tab = await merge([local], [incoming], [], replaced, replaced)
          expect((await tab.db.workouts.toArray()).map((row) => row.completed)).toEqual([true])
          await wipeBrowser()
        }
      })

      it('does not record a replacement that did not happen', async () => {
        const tab = await merge([workout(1, 5, T0)], [workout(1, 5, T0)])
        expect((await tab.db.plans.get(1))?.workoutsReplacedAt).toBeUndefined()
      })

      it('a run of a removed workout does not link to the new workout with the same id', async () => {
        const linked = { ...run(1, 'linked'), workoutId: 1 }
        const tab = await merge([workout(1, 5, T0)], [workout(1, 8, LATER)], [linked])
        expect(await distances(tab)).toEqual([8])
        expect((await tab.db.runs.toArray()).find((row) => row.notes === 'linked')?.workoutId).toBeUndefined()
      })
    })

    it('an account set up on another browser wins over a blank local user, however new that is', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add({ ...user(1, 'New Runner'), onboardingComplete: false, updatedAt: new Date(later(20)) })
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('A')
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      expect(await names(tab)).toEqual(['A'])
    })

    it('adds the backup of the other browser before it uploads its own', async () => {
      const api = server()
      const stale = await openTab()
      await stale.bindLocalDataToAccount(ACCOUNT_A)
      await stale.db.users.add(user(1, 'A'))
      await stale.db.runs.add(run(1, 'here'))
      await stale.syncUserMemory(1, ACCOUNT_A)
      stale.close()
      api.backups[ACCOUNT_A] = backup('A', { runs: [run(1, 'here'), run(2, 'other browser', later(9))] })

      const tab = await openTab()
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      await tab.syncUserMemory(1, ACCOUNT_A)

      expect((api.backups[ACCOUNT_A] as any).runs.map((row: any) => row.notes).sort()).toEqual(['here', 'other browser'])
    })
  })

  describe('the backup cannot be read', () => {
    const oldData = async (items: Record<string, string>) => {
      const old = await openTab()
      await old.db.users.add(user(1, 'A'))
      await old.db.runs.add(run(1, 'old run'))
      old.close()
      for (const [key, value] of Object.entries(items)) window.localStorage.setItem(key, value)
    }

    it('first start after the update: opens old data that names this account, and uploads nothing until the backup is in', async () => {
      await oldData({ runsmart_auth_user_id: ACCOUNT_A })
      const api = server({ [ACCOUNT_A]: backup('A', { runs: [run(9, 'other browser')] }) })
      api.offline = true
      const tab = await openTab()

      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await notes(tab, 'runs')).toEqual(['old run'])
      expect(tab.canUploadLocalData(ACCOUNT_A)).toBe(false)
      api.offline = false
      await tab.syncUserMemory(1, ACCOUNT_A)
      expect(api.calls).toEqual([])

      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(tab.canUploadLocalData(ACCOUNT_A)).toBe(true)
      expect(await notes(tab, 'runs')).toEqual(['old run', 'other browser'])
    })

    it.each([
      { linked_profile_id: 'profile-a', runsmart_auth_user_id: ACCOUNT_A },
      { runsmart_auth_user_id: ACCOUNT_B },
    ])('does not open old data that may belong to somebody else (%o)', async (items) => {
      await oldData(items as Record<string, string>)
      server().offline = true
      const tab = await openTab()
      tab.suspendLocalData(null)
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(false)
      expect(tab.database.getDatabase()).toBeNull()
    })

    it('an account that returns opens its own data', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.bindLocalDataToAccount('signed-out')
      api.offline = true
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(tab)).toEqual(['A'])
      expect(tab.canUploadLocalData(ACCOUNT_A)).toBe(false)
    })

    it('a server that does not answer does not keep the account waiting for its own data', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.bindLocalDataToAccount('signed-out')
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(tab)).toEqual(['A'])
      expect(tab.canUploadLocalData(ACCOUNT_A)).toBe(false)
    })

    it('a backup that cannot be merged leaves the open data as it is', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.bindLocalDataToAccount('signed-out')
      api.backups[ACCOUNT_A] = backup('broken', { runs: [{ ...run(1, 'bad'), id: { not: 'a key' } }] })
      expect(await tab.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(await names(tab)).toEqual(['A'])
      expect(tab.canUploadLocalData(ACCOUNT_A)).toBe(false)
    })
  })

  describe('the connection returns during a run', () => {
    it('a newer backup waits until the run is saved', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      const offline = await openTab()
      expect(await offline.resumeLastLocalData()).toBe(true)
      expect(offline.canUploadLocalData(ACCOUNT_A)).toBe(false)
      const { setRunInProgress } = await import('./runInProgress')
      setRunInProgress(true)
      const sameData = offline.captureLocalDataGuard(ACCOUNT_A)
      api.backups[ACCOUNT_A] = backup('A', { user: { ...user(7, 'A') }, runs: [run(2, 'other browser', T0, 7)] })

      expect(await offline.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(sameData()).toBe(true)
      expect((await offline.db.users.toArray()).map((row) => row.id)).toEqual([1])
      expect(offline.canUploadLocalData(ACCOUNT_A)).toBe(false)

      setRunInProgress(false)
      expect(await offline.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(sameData()).toBe(false)
      expect((await offline.db.users.toArray()).map((row) => row.id)).toEqual([7])
      expect(offline.canUploadLocalData(ACCOUNT_A)).toBe(true)
    })

    it('a run started while the backup is being merged keeps its screen until it is saved', async () => {
      const api = server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      const offline = await openTab()
      await offline.resumeLastLocalData()
      const { setRunInProgress } = await import('./runInProgress')
      const sameData = offline.captureLocalDataGuard(ACCOUNT_A)
      api.backups[ACCOUNT_A] = backup('A', { runs: [run(2, 'other browser')] })
      // The runner presses start after the check, before the merge has finished.
      const { RunSmartDB } = offline.database
      const transaction = vi.spyOn(RunSmartDB.prototype, 'transaction').mockImplementationOnce(function (this: any, ...args: any[]) {
        setRunInProgress(true)
        return (Dexie.prototype.transaction as any).apply(this, args)
      } as any)

      expect(await offline.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(transaction).toHaveBeenCalled()
      transaction.mockRestore()
      expect(sameData()).toBe(true)

      setRunInProgress(false)
      expect(await offline.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(sameData()).toBe(false)
      expect(offline.canUploadLocalData(ACCOUNT_A)).toBe(true)
      expect(await notes(offline, 'runs')).toEqual(['other browser'])
    })

    it('with nothing new in the backup, uploads start and the open data is not touched', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      await tab.db.users.add(user(1, 'A'))
      await tab.syncUserMemory(1, ACCOUNT_A)
      const offline = await openTab()
      await offline.resumeLastLocalData()
      const sameData = offline.captureLocalDataGuard(ACCOUNT_A)
      expect(await offline.bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
      expect(sameData()).toBe(true)
      expect(offline.canUploadLocalData(ACCOUNT_A)).toBe(true)
    })

    it('another account opened in another tab is followed only after the run', async () => {
      server()
      const tab = await openTab()
      await tab.bindLocalDataToAccount(ACCOUNT_A)
      const { setRunInProgress } = await import('./runInProgress')
      const changed = vi.fn()
      const stop = tab.onAccountChangedInAnotherTab(changed)
      setRunInProgress(true)
      window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_B)
      window.dispatchEvent(new StorageEvent('storage', { key: 'runsmart_memory_owner', newValue: ACCOUNT_B }))
      expect(changed).not.toHaveBeenCalled()
      setRunInProgress(false)
      expect(changed).toHaveBeenCalledTimes(1)
      stop()
    })
  })

  it('a backup merged in one tab makes the other tab of that account start again', async () => {
    server()
    const tab = await openTab()
    await tab.bindLocalDataToAccount(ACCOUNT_A)
    const changed = vi.fn()
    const stop = tab.onAccountChangedInAnotherTab(changed)
    const merged = (owner: string) => window.dispatchEvent(
      new StorageEvent('storage', { key: 'runsmart_memory_merged', newValue: `${owner} id` }))
    merged(ACCOUNT_B)
    expect(changed).not.toHaveBeenCalled()
    merged(ACCOUNT_A)
    expect(changed).toHaveBeenCalledTimes(1)
    stop()
  })

  it('after a sign-out, a start that cannot check the session does not open the account data', async () => {
    server()
    const tab = await openTab()
    await tab.bindLocalDataToAccount(ACCOUNT_A)
    await tab.db.users.add(user(1, 'A'))
    window.localStorage.setItem('last_sync_timestamp', T0)
    tab.rememberSignedOut()
    const next = await openTab()
    next.suspendLocalData(null)
    expect(await next.resumeLastLocalData()).toBe(true)
    expect(next.getLocalDataOwner()).toBe('signed-out')
    expect(await names(next)).toEqual([])
    expect(window.localStorage.getItem('last_sync_timestamp')).toBeNull()
  })

  it('restarting onboarding keeps what other accounts have set aside', async () => {
    server()
    const tab = await openTab()
    await tab.bindLocalDataToAccount(ACCOUNT_B)
    window.localStorage.setItem('running-shoes', 'B shoes')
    await tab.bindLocalDataToAccount(ACCOUNT_A)
    window.localStorage.setItem('running-shoes', 'A shoes')
    window.localStorage.setItem('some-setting', 'x')
    tab.clearAccountItems()
    expect(window.localStorage.getItem('running-shoes')).toBeNull()
    expect(window.localStorage.getItem('some-setting')).toBeNull()
    expect(window.localStorage.getItem('runsmart_memory_owner')).toBe(ACCOUNT_A)
    await tab.bindLocalDataToAccount(ACCOUNT_B)
    expect(window.localStorage.getItem('running-shoes')).toBe('B shoes')
  })

  it('reset deletes every local database', async () => {
    server()
    const tab = await openTab()
    await tab.bindLocalDataToAccount(ACCOUNT_A)
    await tab.db.users.add(user(1, 'A'))
    await tab.bindLocalDataToAccount(ACCOUNT_B)
    await tab.db.users.add(user(1, 'B'))
    const { deleteAllLocalDatabases } = await import('./localDatabases')
    await deleteAllLocalDatabases()
    expect(await Dexie.getDatabaseNames()).toEqual([])
  })
})
