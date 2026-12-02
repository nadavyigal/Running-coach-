import { createHash } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Disposable in-memory stand-in for user_memory_snapshots, keyed by device_id.
// No real database, user or key is touched.
const table = new Map<string, Record<string, unknown>>()
const createAdminClientMock = vi.hoisted(() => vi.fn())
const requireApiUserMock = vi.hoisted(() => vi.fn())

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }))
vi.mock('@/lib/api-auth', () => ({ requireApiUser: requireApiUserMock }))

import { GET, PUT } from './route'

const HEADER = 'x-runsmart-memory-key'
const USER_A = { id: '00000000-0000-4000-8000-00000000000a' }
const USER_B = { id: '00000000-0000-4000-8000-00000000000b' }
const KEY_1 = 'a'.repeat(64)
const KEY_2 = 'b'.repeat(64)
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'

function signedIn(user: { id: string } | null) {
  requireApiUserMock.mockResolvedValue(
    user ? { user } : { response: new Response(null, { status: 401 }) }
  )
}

function getRequest(opts: { key?: string; query?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.key) headers[HEADER] = opts.key
  return new Request(`http://localhost/api/user-memory${opts.query ?? ''}`, { headers })
}

function putRequest(body: unknown, key?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key) headers[HEADER] = key
  return new Request('http://localhost/api/user-memory', {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  })
}

async function readSnapshot(res: Response) {
  expect(res.status).toBe(200)
  return (await res.json()).snapshot
}

describe('/api/user-memory', () => {
  beforeEach(() => {
    table.clear()
    requireApiUserMock.mockReset()
    signedIn(null)
    createAdminClientMock.mockReset()
    createAdminClientMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: (_column: string, value: string) => ({
            maybeSingle: async () => ({ data: table.get(value) ?? null, error: null }),
          }),
        }),
        upsert: async (row: Record<string, unknown>) => {
          table.set(String(row.device_id), row)
          return { error: null }
        },
      }),
    })
  })

  describe('signed-in owner', () => {
    it('another account cannot read the backup', async () => {
      signedIn(USER_A)
      await PUT(putRequest({ snapshot: { owner: 'A' } }))
      expect(await readSnapshot(await GET(getRequest()))).toEqual({ owner: 'A' })

      signedIn(USER_B)
      expect(await readSnapshot(await GET(getRequest()))).toBeNull()
    })

    it('another account cannot overwrite the backup, even by sending its ids', async () => {
      signedIn(USER_A)
      await PUT(putRequest({ snapshot: { owner: 'A' } }))

      signedIn(USER_B)
      await PUT(
        putRequest({ deviceId: `user_memory:auth:${USER_A.id}`, userId: 1, snapshot: { owner: 'B' } })
      )

      signedIn(USER_A)
      expect(await readSnapshot(await GET(getRequest()))).toEqual({ owner: 'A' })
      expect(table.get(`user_memory:auth:${USER_B.id}`)?.snapshot).toEqual({ owner: 'B' })
    })

    it('uses the session, not a backup key, when both are present', async () => {
      signedIn(USER_A)
      await PUT(putRequest({ snapshot: { owner: 'A' } }, KEY_1))

      expect(Array.from(table.keys())).toEqual([`user_memory:auth:${USER_A.id}`])
    })
  })

  describe('signed-out backup key', () => {
    it('a different key cannot read or overwrite the backup', async () => {
      await PUT(putRequest({ snapshot: { owner: 'key-1' } }, KEY_1))

      expect(await readSnapshot(await GET(getRequest({ key: KEY_2 })))).toBeNull()

      await PUT(putRequest({ snapshot: { owner: 'key-2' } }, KEY_2))
      expect(await readSnapshot(await GET(getRequest({ key: KEY_1 })))).toEqual({ owner: 'key-1' })
    })

    it('stores only a hash of the key', async () => {
      await PUT(putRequest({ snapshot: { owner: 'key-1' } }, KEY_1))

      const digest = createHash('sha256').update(KEY_1).digest('hex')
      expect(Array.from(table.keys())).toEqual([`user_memory:cap:${digest}`])
      expect(JSON.stringify(Array.from(table.entries()))).not.toContain(KEY_1)
    })

    it.each(['', 'short', 'g'.repeat(64), LEGACY_DEVICE_ID, `${KEY_1}0`])(
      'rejects key %j without touching the table',
      async (key) => {
        const getRes = await GET(getRequest({ key }))
        const putRes = await PUT(putRequest({ snapshot: { version: 1 } }, key))

        expect(getRes.status).toBe(401)
        expect(putRes.status).toBe(401)
        expect(createAdminClientMock).not.toHaveBeenCalled()
      }
    )
  })

  describe('client-chosen identifiers', () => {
    beforeEach(() => {
      table.set(LEGACY_DEVICE_ID, { device_id: LEGACY_DEVICE_ID, snapshot: { owner: 'legacy' } })
      table.set('garmin_export:12345:activities:abc', { snapshot: { raw: true } })
    })

    it('a device id alone reads nothing', async () => {
      const res = await GET(getRequest({ query: `?deviceId=${LEGACY_DEVICE_ID}` }))

      expect(res.status).toBe(401)
      expect(createAdminClientMock).not.toHaveBeenCalled()
    })

    it('a device id in the body cannot overwrite a stored row', async () => {
      await PUT(putRequest({ deviceId: LEGACY_DEVICE_ID, snapshot: { owner: 'attacker' } }, KEY_2))
      await PUT(putRequest({ deviceId: 'garmin_export:12345:activities:abc', snapshot: { x: 1 } }, KEY_2))

      expect(table.get(LEGACY_DEVICE_ID)?.snapshot).toEqual({ owner: 'legacy' })
      expect(table.get('garmin_export:12345:activities:abc')?.snapshot).toEqual({ raw: true })
    })
  })

  it('rejects a missing snapshot', async () => {
    const res = await PUT(putRequest({ snapshot: null }, KEY_1))

    expect(res.status).toBe(400)
    expect(table.size).toBe(0)
  })
})
