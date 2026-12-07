import { createHash } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const localUser = vi.hoisted(() => ({
  current: { id: 1, name: 'A', createdAt: new Date('2025-03-14T09:26:53.589Z') } as Record<string, unknown>,
}))
// Number of users in the local database; 0 means the local data is gone.
const localUserCount = vi.hoisted(() => ({ current: 1 }))
const usersGet = vi.hoisted(() => vi.fn())
const usersPut = vi.hoisted(() => vi.fn(async () => undefined))
const clearDatabase = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/lib/db', () => ({
  db: {
    users: {
      get: usersGet,
      put: usersPut,
      count: async () => localUserCount.current,
      toArray: async () => (localUserCount.current > 0 ? [localUser.current] : []),
    },
    plans: {},
    workouts: {},
    goals: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
    runs: { where: () => ({ between: () => ({ reverse: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) },
    routes: { toArray: async () => [] },
    transaction: async (_mode: string, _tables: unknown, work: () => Promise<void>) => work(),
  },
}))
vi.mock('@/lib/dbUtils', () => ({ dbUtils: { getActivePlan: async () => null, clearDatabase } }))

import {
  bindLocalDataToAccount,
  getLocalDataOwner,
  getUserMemoryKey,
  restoreUserMemory,
  syncUserMemory,
} from './userMemory'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'

// Proof that this browser holds the local user the legacy backup was built from.
const LEGACY_PROOF = createHash('sha256').update('1:2025-03-14T09:26:53.589Z').digest('hex')

type Call = { method: string; headers: Record<string, string>; body: unknown }

// The server side is covered by app/api/user-memory/route.test.ts; here each
// method answers with a scripted body and every request is recorded.
function stubServer(
  answers: { GET?: unknown; POST?: unknown; PUT?: unknown },
  statuses: { GET?: number; POST?: number; PUT?: number } = {}
) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const method = init.method ?? 'GET'
      calls.push({
        method,
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      })
      const answer = answers[method as keyof typeof answers] ?? {}
      return new Response(JSON.stringify(answer), { status: statuses[method as keyof typeof statuses] ?? 200 })
    })
  )
  return calls
}

describe('user memory backup key', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('creates one 256-bit hex key and reuses it', () => {
    const first = getUserMemoryKey()

    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(getUserMemoryKey()).toBe(first)
  })

  it('sends the key in a header and no device id in the URL', async () => {
    window.localStorage.setItem('runsmart_device_id', LEGACY_DEVICE_ID)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ snapshot: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await restoreUserMemory()

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/user-memory')
    expect((init.headers as Record<string, string>)['x-runsmart-memory-key']).toBe(getUserMemoryKey())
  })
})

describe('local data bound to the signed-in account', () => {
  beforeEach(async () => {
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

  it('A signs out, B signs in on the same browser: A\'s data is cleared and never uploaded under B', async () => {
    stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    expect(getLocalDataOwner()).toBe(ACCOUNT_A)

    await bindLocalDataToAccount('signed-out')
    expect(clearDatabase).toHaveBeenCalledTimes(1)

    const calls = stubServer({
      POST: { claimed: null },
      GET: { snapshot: null, updatedAt: null },
      PUT: { ok: true, updatedAt: 't1' },
    })
    await bindLocalDataToAccount(ACCOUNT_B)
    await syncUserMemory(1, ACCOUNT_A)
    await syncUserMemory(1, ACCOUNT_B)

    const puts = calls.filter((call) => call.method === 'PUT')
    expect(puts).toHaveLength(1)
    expect(puts[0].headers['x-runsmart-memory-owner']).toBe(ACCOUNT_B)
  })

  it('switching straight from A to B clears A\'s data before reading B\'s backup', async () => {
    stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })
    await bindLocalDataToAccount(ACCOUNT_A)

    const calls = stubServer({ GET: { snapshot: null, updatedAt: null } })
    await bindLocalDataToAccount(ACCOUNT_B)

    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(calls.map((call) => call.method)).toEqual(['GET'])
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('a fresh browser restores the account backup instead of overwriting it', async () => {
    const calls = stubServer({
      POST: { claimed: null },
      GET: { snapshot: { version: 1, user: { id: 7, name: 'A from backup' } }, updatedAt: 't-backup' },
      PUT: { ok: true, updatedAt: 't-next' },
    })

    await bindLocalDataToAccount(ACCOUNT_A)
    await syncUserMemory(7, ACCOUNT_A)

    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 7, name: 'A from backup' }))
    const put = calls.find((call) => call.method === 'PUT')
    expect(put?.headers['x-runsmart-memory-base']).toBe('t-backup')
  })

  it('a browser with no restore yet does not upload to an account', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    const calls = stubServer({ PUT: { ok: true } })

    await syncUserMemory(1, ACCOUNT_A)

    expect(calls).toHaveLength(0)
  })

  it('claims the signed-out backup at sign-in and keeps the local data', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    const calls = stubServer({ POST: { claimed: 'signed_out', updatedAt: 't-claimed' }, PUT: { ok: true } })

    await bindLocalDataToAccount(ACCOUNT_A)
    await syncUserMemory(1, ACCOUNT_A)

    expect(clearDatabase).not.toHaveBeenCalled()
    expect(calls.map((call) => call.method)).toEqual(['POST', 'PUT'])
    expect(calls[0].headers['x-runsmart-memory-key']).toBe(getUserMemoryKey())
    expect(calls[1].headers['x-runsmart-memory-base']).toBe('t-claimed')
  })

  it('offers the legacy device id only on the first sign-in of this browser', async () => {
    window.localStorage.setItem('runsmart_device_id', LEGACY_DEVICE_ID)
    let calls = stubServer({ POST: { claimed: 'legacy', updatedAt: 't-legacy' } })
    await bindLocalDataToAccount(ACCOUNT_A)
    expect(calls[0].body).toEqual({ legacyDeviceId: LEGACY_DEVICE_ID, legacyProofs: [LEGACY_PROOF] })

    await bindLocalDataToAccount('signed-out')
    calls = stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })
    await bindLocalDataToAccount(ACCOUNT_B)

    expect(calls[0].method).toBe('POST')
    expect(calls[0].body).toEqual({})
  })

  it('drops a sync that was in flight when the account changed', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't-a')
    let releaseSnapshotRead: () => void = () => undefined
    usersGet.mockImplementationOnce(
      () => new Promise((resolve) => (releaseSnapshotRead = () => resolve(localUser.current)))
    )
    const calls = stubServer({ PUT: { ok: true }, POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })

    const inFlight = syncUserMemory(1, ACCOUNT_A)
    await bindLocalDataToAccount('signed-out')
    releaseSnapshotRead()
    await inFlight

    expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0)
  })

  it('does not offer the legacy device id without a local user to prove it', async () => {
    window.localStorage.setItem('runsmart_device_id', LEGACY_DEVICE_ID)
    localUserCount.current = 0
    const calls = stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })

    await bindLocalDataToAccount(ACCOUNT_A)

    expect(calls[0].body).toEqual({})
  })

  it('overlapping binds: a sign-out during a sign-in restore wins and A\'s backup is not written', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    let releaseRestore: () => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        if (init.method === 'POST') return new Response(JSON.stringify({ claimed: null }))
        await new Promise<void>((resolve) => (releaseRestore = resolve))
        return new Response(JSON.stringify({ snapshot: { version: 1, user: { id: 9, name: 'A' } }, updatedAt: 't-a' }))
      })
    )

    const signIn = bindLocalDataToAccount(ACCOUNT_A)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    const signOut = bindLocalDataToAccount('signed-out')
    releaseRestore()

    expect(await signIn).toBe(false)
    expect(await signOut).toBe(true)
    expect(usersPut).not.toHaveBeenCalled()
    expect(clearDatabase).not.toHaveBeenCalled()
    expect(getLocalDataOwner()).toBe('signed-out')
  })

  it('a bind already superseded before it starts makes no request', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    const calls = stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })

    const staleSignIn = bindLocalDataToAccount(ACCOUNT_A)
    const signInB = bindLocalDataToAccount(ACCOUNT_B)

    expect(await staleSignIn).toBe(false)
    expect(await signInB).toBe(true)
    expect(calls.every((call) => call.headers['x-runsmart-memory-owner'] === ACCOUNT_B)).toBe(true)
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('an interrupted bind leaves the local data marked, so the next account clears it', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'binding')
    stubServer({ GET: { snapshot: null, updatedAt: null } })

    await bindLocalDataToAccount(ACCOUNT_B)

    expect(clearDatabase).toHaveBeenCalledTimes(1)
    expect(getLocalDataOwner()).toBe(ACCOUNT_B)
  })

  it('same account with a base but an empty local database restores the backup', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't-a')
    localUserCount.current = 0
    const calls = stubServer({ GET: { snapshot: { version: 1, user: { id: 7, name: 'A' } }, updatedAt: 't-a2' } })

    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(true)

    expect(calls.map((call) => call.method)).toEqual(['GET'])
    expect(calls[0].headers['x-runsmart-memory-owner']).toBe(ACCOUNT_A)
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }))
    expect(window.localStorage.getItem('runsmart_memory_base')).toBe('t-a2')
  })

  it('after a claim with no local data, restores the claimed backup', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    localUserCount.current = 0
    const calls = stubServer({
      POST: { claimed: 'signed_out', updatedAt: 't-claimed' },
      GET: { snapshot: { version: 1, user: { id: 3, name: 'claimed' } }, updatedAt: 't-claimed' },
    })

    await bindLocalDataToAccount(ACCOUNT_A)

    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET'])
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }))
    expect(window.localStorage.getItem('runsmart_memory_base')).toBe('t-claimed')
  })

  it('replaces the signed-out backup key when the local data is cleared', async () => {
    stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })
    await bindLocalDataToAccount(ACCOUNT_A)
    const keyBeforeClear = getUserMemoryKey()

    await bindLocalDataToAccount('signed-out')

    expect(getUserMemoryKey()).not.toBe(keyBeforeClear)
  })

  it('a stale base after a 409 is cleared and the next bind restores, so uploads resume', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't-old')
    stubServer({ PUT: { code: 'BACKUP_NOT_RESTORED' } }, { PUT: 409 })

    expect(await syncUserMemory(1, ACCOUNT_A)).toBe(true)
    expect(window.localStorage.getItem('runsmart_memory_base')).toBeNull()

    const calls = stubServer({
      GET: { snapshot: { version: 1, user: { id: 1, name: 'newer' } }, updatedAt: 't-new' },
      PUT: { ok: true, updatedAt: 't-next' },
    })
    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
    await syncUserMemory(1, ACCOUNT_A)

    expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT'])
    expect(calls[1].headers['x-runsmart-memory-base']).toBe('t-new')
  })

  it('a 409 for another reason does not ask for a rebind', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't-a')
    stubServer({ PUT: { code: 'BACKUP_OWNER_MISMATCH' } }, { PUT: 409 })

    expect(await syncUserMemory(1, ACCOUNT_A)).toBe(false)
    expect(window.localStorage.getItem('runsmart_memory_base')).toBe('t-a')
  })

  it('uses the base read before the snapshot, so a newer write by another tab is not overwritten', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't1')
    let releaseSnapshotRead: () => void = () => undefined
    usersGet.mockImplementationOnce(
      () => new Promise((resolve) => (releaseSnapshotRead = () => resolve(localUser.current)))
    )
    const calls = stubServer({ PUT: { ok: true, updatedAt: 't3' } })

    const inFlight = syncUserMemory(1, ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't2')
    releaseSnapshotRead()
    await inFlight

    expect(calls[0].headers['x-runsmart-memory-base']).toBe('t1')
  })

  it('a failed bind can be retried and then succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))
    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(false)
    expect(getLocalDataOwner()).not.toBe(ACCOUNT_A)

    stubServer({ POST: { claimed: null }, GET: { snapshot: null, updatedAt: null } })
    expect(await bindLocalDataToAccount(ACCOUNT_A)).toBe(true)
    expect(getLocalDataOwner()).toBe(ACCOUNT_A)
  })

  it('a signed-out browser with an empty local database restores its signed-out backup', async () => {
    window.localStorage.setItem('runsmart_memory_owner', 'signed-out')
    localUserCount.current = 0
    const calls = stubServer({ GET: { snapshot: { version: 1, user: { id: 4, name: 'signed-out runner' } }, updatedAt: 't' } })

    expect(await bindLocalDataToAccount('signed-out')).toBe(true)

    expect(calls.map((call) => call.method)).toEqual(['GET'])
    expect(calls[0].headers['x-runsmart-memory-owner']).toBe('signed-out')
    expect(calls[0].headers['x-runsmart-memory-key']).toBe(getUserMemoryKey())
    expect(usersPut).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))
    expect(getLocalDataOwner()).toBe('signed-out')
  })

  it('signing out of an account does not restore a signed-out backup into the cleared data', async () => {
    window.localStorage.setItem('runsmart_memory_owner', ACCOUNT_A)
    window.localStorage.setItem('runsmart_memory_base', 't-a')
    localUserCount.current = 0
    const calls = stubServer({ GET: { snapshot: { version: 1, user: { id: 4 } }, updatedAt: 't' } })

    await bindLocalDataToAccount('signed-out')

    expect(calls).toHaveLength(0)
    expect(usersPut).not.toHaveBeenCalled()
  })
})
