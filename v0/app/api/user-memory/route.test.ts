import { beforeEach, describe, expect, it, vi } from 'vitest'

// Disposable in-memory stand-in for user_memory_snapshots, keyed by the unique
// device_id. It offers only the two calls the route needs and records every key
// read or written. No real database or user is touched.
type Row = { device_id: string; snapshot: unknown }
const table = new Map<string, Row>()
const touchedKeys: string[] = []

function fakeTable() {
  return {
    select: () => ({
      eq: (_column: string, key: string) => ({
        maybeSingle: async () => {
          touchedKeys.push(key)
          return { data: table.get(key) ?? null, error: null }
        },
      }),
    }),
    upsert: async (row: Row) => {
      touchedKeys.push(row.device_id)
      table.set(row.device_id, row)
      return { error: null }
    },
  }
}

const profileLookup = vi.hoisted(() => vi.fn())
const adminFrom = (name: string) =>
  name === 'profiles'
    ? { select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: () => profileLookup(id) }) }) }
    : fakeTable()

const createAdminClientMock = vi.hoisted(() => vi.fn())
const requireApiUserMock = vi.hoisted(() => vi.fn())

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }))
vi.mock('@/lib/api-auth', () => ({ requireApiUser: requireApiUserMock }))

import { GET, PUT } from './route'

const USER_A = { id: '00000000-0000-4000-8000-00000000000a' }
const USER_B = { id: '00000000-0000-4000-8000-00000000000b' }
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'
const GARMIN_ROW = 'garmin_export:12345:activities:abc'
const authKey = (user: { id: string }) => `user_memory:auth:${user.id}`

function signedIn(user: { id: string } | null) {
  requireApiUserMock.mockResolvedValue(user ? { user } : { response: new Response(null, { status: 401 }) })
}

function getRequest(owner?: string, query = '') {
  const headers: Record<string, string> = {}
  if (owner) headers['x-runsmart-memory-owner'] = owner
  return new Request(`http://localhost/api/user-memory${query}`, { headers })
}

function putRequest(body: unknown, owner?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (owner) headers['x-runsmart-memory-owner'] = owner
  return new Request('http://localhost/api/user-memory', { method: 'PUT', headers, body: JSON.stringify(body) })
}

async function saveAs(user: { id: string }, snapshot: unknown) {
  signedIn(user)
  const res = await PUT(putRequest({ snapshot }, user.id))
  expect(res.status).toBe(200)
}

describe('/api/user-memory', () => {
  beforeEach(() => {
    table.clear()
    touchedKeys.length = 0
    requireApiUserMock.mockReset()
    signedIn(null)
    createAdminClientMock.mockReset()
    createAdminClientMock.mockReturnValue({ from: adminFrom })
    profileLookup.mockReset()
    profileLookup.mockResolvedValue({ data: null, error: null })
  })

  it('denies a stale A request after a session switch and returns only B even with A selectors', async () => {
    await saveAs(USER_A, { privateNote: 'A only' })
    await saveAs(USER_B, { privateNote: 'B only' })
    touchedKeys.length = 0
    const stale = getRequest(USER_A.id)
    signedIn(USER_B)
    expect((await GET(stale)).status).toBe(409)
    expect(touchedKeys).toEqual([])

    const response = await GET(getRequest(USER_B.id, `?deviceId=${authKey(USER_A)}&userId=${USER_A.id}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ snapshot: { privateNote: 'B only' }, profileId: null })
    expect(touchedKeys).toEqual([authKey(USER_B)])
  })

  it("returns the session account's own profile id, which proves who old local data belongs to", async () => {
    signedIn(USER_A)
    profileLookup.mockImplementation(async (id: string) => ({ data: { id: `profile-of-${id}` }, error: null }))
    expect((await (await GET(getRequest(USER_A.id, `?userId=${USER_B.id}`))).json()).profileId).toBe(`profile-of-${USER_A.id}`)
  })

  it('fails instead of answering without a profile id when the lookup fails', async () => {
    signedIn(USER_A)
    profileLookup.mockResolvedValue({ data: null, error: { message: 'down' } })
    expect((await GET(getRequest(USER_A.id))).status).toBe(500)
  })

  it('A reads and restores its own backup', async () => {
    await saveAs(USER_A, { owner: 'A', runs: 3 })

    signedIn(USER_A)
    const res = await GET(getRequest(USER_A.id))

    expect(res.status).toBe(200)
    expect((await res.json()).snapshot).toEqual({ owner: 'A', runs: 3 })
  })

  it('another account cannot read or overwrite the backup, even by sending its ids', async () => {
    await saveAs(USER_A, { owner: 'A' })

    signedIn(USER_B)
    expect((await (await GET(getRequest(USER_B.id))).json()).snapshot).toBeNull()
    await PUT(putRequest({ deviceId: authKey(USER_A), userId: 1, snapshot: { owner: 'B' } }, USER_B.id))

    expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'A' })
    expect(table.get(authKey(USER_B))?.snapshot).toEqual({ owner: 'B' })
  })

  it('A signs out, B signs in: an upload or restore made for A is refused under B with 409', async () => {
    await saveAs(USER_B, { owner: 'B' })

    signedIn(USER_B)
    const put = await PUT(putRequest({ snapshot: { owner: 'A' } }, USER_A.id))
    const get = await GET(getRequest(USER_A.id))

    expect(put.status).toBe(409)
    expect((await put.json()).code).toBe('BACKUP_OWNER_MISMATCH')
    expect(get.status).toBe(409)
    expect(table.get(authKey(USER_B))?.snapshot).toEqual({ owner: 'B' })
    expect(table.has(authKey(USER_A))).toBe(false)
  })

  it('refuses a request with no owner with 409', async () => {
    signedIn(USER_A)

    expect((await PUT(putRequest({ snapshot: { owner: 'A' } }))).status).toBe(409)
    expect((await GET(getRequest())).status).toBe(409)
    expect(createAdminClientMock).not.toHaveBeenCalled()
  })

  it('signed out, there is no backup to read or write', async () => {
    const get = await GET(getRequest('signed-out'))
    const put = await PUT(putRequest({ snapshot: { owner: 'signed-out' } }, 'signed-out'))

    expect(get.status).toBe(401)
    expect(put.status).toBe(401)
    expect(createAdminClientMock).not.toHaveBeenCalled()
  })

  describe('old device-id backups and Garmin export rows', () => {
    beforeEach(() => {
      table.set(LEGACY_DEVICE_ID, { device_id: LEGACY_DEVICE_ID, snapshot: { owner: 'legacy' } })
      table.set(GARMIN_ROW, { device_id: GARMIN_ROW, snapshot: { raw: true } })
    })

    it('are never read or modified, whatever ids the client sends', async () => {
      signedIn(USER_A)
      await GET(getRequest(USER_A.id, `?deviceId=${LEGACY_DEVICE_ID}`))
      await PUT(putRequest({ deviceId: LEGACY_DEVICE_ID, snapshot: { owner: 'attacker' } }, USER_A.id))
      await PUT(putRequest({ deviceId: GARMIN_ROW, snapshot: { owner: 'attacker' } }, USER_A.id))

      signedIn(null)
      await GET(getRequest(undefined, `?deviceId=${LEGACY_DEVICE_ID}`))

      expect(touchedKeys.every((key) => key === authKey(USER_A))).toBe(true)
      expect(table.get(LEGACY_DEVICE_ID)?.snapshot).toEqual({ owner: 'legacy' })
      expect(table.get(GARMIN_ROW)?.snapshot).toEqual({ raw: true })
    })

    it('the route has no claim endpoint', async () => {
      const route = await import('./route')

      expect('POST' in route).toBe(false)
    })
  })

  it('rejects a missing snapshot', async () => {
    signedIn(USER_A)
    const res = await PUT(putRequest({ snapshot: null }, USER_A.id))

    expect(res.status).toBe(400)
    expect(table.size).toBe(0)
  })
})
