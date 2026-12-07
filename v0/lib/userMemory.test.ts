import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const localUser = vi.hoisted(() => ({ current: { id: 1, name: 'A' } as Record<string, unknown> }))
const usersGet = vi.hoisted(() => vi.fn())
const usersPut = vi.hoisted(() => vi.fn(async () => undefined))
const clearDatabase = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/lib/db', () => ({
  db: {
    users: { get: usersGet, put: usersPut },
    plans: {},
    workouts: {},
    goals: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
    runs: { where: () => ({ between: () => ({ reverse: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) },
    routes: { toArray: async () => [] },
    transaction: async (_mode: string, _tables: unknown, work: () => Promise<void>) => work(),
  },
}))
vi.mock('@/lib/dbUtils', () => ({ dbUtils: { getActivePlan: async () => null, clearDatabase } }))

import { bindLocalDataToAccount, getLocalDataOwner, getUserMemoryKey, restoreUserMemory, syncUserMemory } from './userMemory'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'

type Call = { method: string; headers: Record<string, string>; body: unknown }

// The server side is covered by app/api/user-memory/route.test.ts; here each
// method answers with a scripted body and every request is recorded.
function stubServer(answers: { GET?: unknown; POST?: unknown; PUT?: unknown }) {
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
      return new Response(JSON.stringify(answer), { status: 200 })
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
    expect(calls[0].body).toEqual({ legacyDeviceId: LEGACY_DEVICE_ID })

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
})
