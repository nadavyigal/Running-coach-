import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const localUser = vi.hoisted(() => ({ current: { id: 1, name: 'A' } as Record<string, unknown> }))
// Number of users in the local database; 0 means the local data is gone.
const localUserCount = vi.hoisted(() => ({ current: 1 }))
const runsPut = vi.hoisted(() => vi.fn(async () => undefined))
const usersGet = vi.hoisted(() => vi.fn())
const usersPut = vi.hoisted(() => vi.fn(async () => undefined))
const clearDatabase = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/lib/db', () => ({
  db: {
    users: { get: usersGet, put: usersPut, count: async () => localUserCount.current },
    plans: {},
    workouts: {},
    goals: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
    runs: { bulkPut: runsPut, where: () => ({ between: () => ({ reverse: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) },
    routes: { toArray: async () => [] },
    transaction: async (_mode: string, _tables: unknown, work: () => Promise<void>) => work(),
  },
}))
vi.mock('@/lib/dbUtils', () => ({ dbUtils: { getActivePlan: async () => null, clearDatabase } }))

import { bindLocalDataToAccount, captureLocalDataGuard, getLocalDataOwner, syncUserMemory, writeForCurrentLocalData } from './userMemory'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown }

// The server side is covered by app/api/user-memory/route.test.ts; here each
// method answers with a scripted body and every request is recorded.
function stubServer(answers: { GET?: unknown; PUT?: unknown }) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const method = init.method ?? 'GET'
      calls.push({
        method,
        url,
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      })
      return new Response(JSON.stringify(answers[method as keyof typeof answers] ?? {}), { status: 200 })
    })
  )
  return calls
}

const backupOf = (id: number, name: string) => ({ snapshot: { version: 1, user: { id, name } } })

describe('user memory backup bound to the signed-in account', () => {
  beforeEach(() => {
    window.localStorage.clear()
    clearDatabase.mockClear()
    usersPut.mockClear()
    usersGet.mockReset()
    usersGet.mockImplementation(async () => localUser.current)
    localUserCount.current = 1
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('waits for a goal write in another tab before replacing the local account', async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    let release!: () => void
    let started!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const writing = new Promise<void>((resolve) => { started = resolve })
    let queue = Promise.resolve()
    const request = vi.fn((_name: string, work: () => Promise<void>) => {
      const result = queue.then(work)
      queue = result.catch(() => undefined)
      return result
    })
    vi.stubGlobal('navigator', { locks: { request } })
    vi.resetModules()
    const otherTab = await import('./userMemory')
    const goal = writeForCurrentLocalData(captureLocalDataGuard(), async () => {
      started()
      await held
    })
    await writing
    const switched = otherTab.bindLocalDataToAccount(ACCOUNT_B)
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
      expect(request.mock.calls[0]?.[0]).toEqual(request.mock.calls[1]?.[0])
      expect(clearDatabase).not.toHaveBeenCalled()
      expect(getLocalDataOwner()).toBe(ACCOUNT_A)
    } finally {
      release()
      await goal
      await switched
    }
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('signed out makes no backup request', async () => {
    const calls = stubServer({})

    expect(await bindLocalDataToAccount('signed-out')).toBe(true)
    await syncUserMemory(1, 'signed-out')
    localUserCount.current = 0
    expect(await bindLocalDataToAccount('signed-out')).toBe(true)

    expect(calls).toHaveLength(0)
    expect(getLocalDataOwner()).toBe('signed-out')
  })

  it('rejects a stale owner and an A to B to A switch in another tab during snapshot reads', async () => {
    const calls = stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    expect(captureLocalDataGuard(ACCOUNT_B)()).toBe(false)
    usersGet.mockImplementationOnce(async () => {
      window.localStorage.setItem('runsmart_memory_revision', 'changed-in-another-tab')
      return localUser.current
    })
    await syncUserMemory(1, ACCOUNT_A)
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([])
  })

  it('discards A sync checkpoints before restoring B with older runs', async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    window.localStorage.setItem('last_sync_timestamp', '2026-12-21T00:00:00Z')
    window.localStorage.setItem('initial_sync_complete', 'true')
    window.localStorage.setItem('device_migration_complete', 'true')
    const restored = { id: 2, userId: 2, updatedAt: '2026-11-01T00:00:00Z' }
    const snapshot = { ...backupOf(2, 'B').snapshot, runs: [restored] }
    stubServer({ GET: { snapshot } })
    expect(await bindLocalDataToAccount(ACCOUNT_B)).toBe(true)
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
    expect(window.localStorage.getItem('device_migration_complete')).toBeNull()
    expect(window.localStorage.getItem('initial_sync_complete')).toBeNull()
    expect(window.localStorage.getItem('last_sync_timestamp')).toBeNull()
    expect(runsPut).toHaveBeenCalledWith([expect.objectContaining({ id: 2, userId: 2 })])
  })

  it('A signs out, B signs in on the same browser: nothing of A is uploaded under B', async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    expect(getLocalDataOwner()).toBe(ACCOUNT_A)

    await bindLocalDataToAccount('signed-out')
    expect(clearDatabase).toHaveBeenCalledTimes(1)

    const calls = stubServer({ GET: { snapshot: null }, PUT: { ok: true } })
    await bindLocalDataToAccount(ACCOUNT_B)
    await syncUserMemory(1, ACCOUNT_A)
    await syncUserMemory(1, ACCOUNT_B)

    const puts = calls.filter((call) => call.method === 'PUT')
    expect(puts).toHaveLength(1)
    expect(puts[0].headers['x-runsmart-memory-owner']).toBe(ACCOUNT_B)
  })

  it("switching straight from A to B clears A's data before reading B's backup", async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)

    const calls = stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_B)

    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(calls.map((call) => [call.method, call.headers['x-runsmart-memory-owner']])).toEqual([['GET', ACCOUNT_B]])
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('drops a sync that was in flight when the account changed', async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    let releaseSnapshotRead: () => void = () => undefined
    usersGet.mockImplementationOnce(
      () => new Promise((resolve) => (releaseSnapshotRead = () => resolve(localUser.current)))
    )
    const calls = stubServer({ GET: { snapshot: null }, PUT: { ok: true } })

    const inFlight = syncUserMemory(1, ACCOUNT_A)
    await bindLocalDataToAccount('signed-out')
    releaseSnapshotRead()
    await inFlight

    expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0)
  })

  it('A reads and restores its own backup on a browser with other local data', async () => {
    const calls = stubServer({ GET: backupOf(7, 'A from backup'), PUT: { ok: true } })

    await bindLocalDataToAccount(ACCOUNT_A)
    await syncUserMemory(7, ACCOUNT_A)

    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/user-memory' })
    expect(calls[0].headers['x-runsmart-memory-owner']).toBe(ACCOUNT_A)
    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 7, name: 'A from backup' }))
    expect(calls[1].method).toBe('PUT')
  })

  it("A restores its backup when A's local data is gone", async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    localUserCount.current = 0
    const calls = stubServer({ GET: backupOf(7, 'A') })

    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(true)

    expect(calls.map((call) => call.method)).toEqual(['GET'])
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }))
  })

  it('local data used while signed out becomes the account data when the account has no backup', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    const calls = stubServer({ GET: { snapshot: null }, PUT: { ok: true } })

    await bindLocalDataToAccount(ACCOUNT_A)
    await syncUserMemory(1, ACCOUNT_A)

    expect(clearDatabase).not.toHaveBeenCalled()
    expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT'])
  })

  it('never sends the old device id', async () => {
    window.localStorage.setItem('runsmart_device_id', LEGACY_DEVICE_ID)
    const calls = stubServer({ GET: { snapshot: null }, PUT: { ok: true } })

    await bindLocalDataToAccount(ACCOUNT_A)
    await syncUserMemory(1, ACCOUNT_A)

    expect(calls).toHaveLength(2)
    expect(JSON.stringify(calls)).not.toContain(LEGACY_DEVICE_ID)
  })

  it('waits for an in-flight guarded write before clearing the account data', async () => {
    stubServer({ GET: { snapshot: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    const events: string[] = []
    clearDatabase.mockImplementationOnce(async () => { events.push('clear') })

    let beginWrite: () => void = () => undefined
    let finishWrite: () => void = () => undefined
    const started = new Promise<void>((resolve) => { beginWrite = resolve })
    const writing = new Promise<void>((resolve) => { finishWrite = resolve })
    const write = writeForCurrentLocalData(captureLocalDataGuard(), async () => {
      beginWrite()
      await writing
      events.push('write committed')
    })

    await started
    const switchAccount = bindLocalDataToAccount(ACCOUNT_B)
    await Promise.resolve()
    await Promise.resolve()
    finishWrite()

    await expect(write).resolves.toBe(true)
    await expect(switchAccount).resolves.toBe(true)
    expect(events).toEqual(['write committed', 'clear'])
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('overlapping binds: a sign-out during a sign-in restore wins and the backup is not written', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    let releaseRestore: () => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await new Promise<void>((resolve) => (releaseRestore = resolve))
        return new Response(JSON.stringify(backupOf(9, 'A')))
      })
    )

    const signIn = bindLocalDataToAccount(ACCOUNT_A)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    const signOut = bindLocalDataToAccount('signed-out')
    releaseRestore()

    expect(await signIn).toBe(false)
    expect(await signOut).toBe(true)
    expect(usersPut).not.toHaveBeenCalled()
    expect(clearDatabase).not.toHaveBeenCalled()
    expect(getLocalDataOwner()).toBe('signed-out')
  })

  it('a bind already superseded before it starts makes no request', async () => {
    const calls = stubServer({ GET: { snapshot: null } })

    const staleSignIn = bindLocalDataToAccount(ACCOUNT_A)
    const signInB = bindLocalDataToAccount(ACCOUNT_B)

    expect(await staleSignIn).toBe(false)
    expect(await signInB).toBe(true)
    expect(calls.every((call) => call.headers['x-runsmart-memory-owner'] === ACCOUNT_B)).toBe(true)
  })

  it('an interrupted bind leaves the local data marked, so the next account clears it', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'binding')
    stubServer({ GET: { snapshot: null } })

    await bindLocalDataToAccount(ACCOUNT_B)

    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('a failed bind can be retried and then succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))
    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(false)
    expect(getLocalDataOwner()).not.toBe(ACCOUNT_A)

    stubServer({ GET: { snapshot: null } })
    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
    expect(getLocalDataOwner()).toBe(ACCOUNT_A)
  })
})
