import { createHash } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Disposable in-memory stand-in for user_memory_snapshots, keyed by the unique
// device_id. Every write bumps updated_at like the table's trigger does.
// No real database, user or key is touched.
type Row = { device_id: string; snapshot: unknown; updated_at: string }
const table = new Map<string, Row>()
let clock = 0
const nextUpdatedAt = () => `2026-12-07T10:00:00.${String(++clock).padStart(6, '0')}+00:00`
const UNIQUE_VIOLATION = { code: '23505', message: 'duplicate key value violates unique constraint' }

function fakeTable() {
  return {
    select: () => ({
      eq: (_column: string, key: string) => ({
        maybeSingle: async () => ({ data: table.get(key) ?? null, error: null }),
      }),
    }),
    upsert: async (row: Row) => {
      table.set(row.device_id, { ...row, updated_at: nextUpdatedAt() })
      return { error: null }
    },
    insert: (row: Row) => ({
      select: () => ({
        single: async () => {
          if (table.has(row.device_id)) return { data: null, error: UNIQUE_VIOLATION }
          const stored = { ...row, updated_at: nextUpdatedAt() }
          table.set(row.device_id, stored)
          return { data: stored, error: null }
        },
      }),
    }),
    update: (patch: Partial<Row>) => {
      const filters: Array<[keyof Row, string]> = []
      const builder = {
        eq: (column: keyof Row, value: string) => {
          filters.push([column, value])
          return builder
        },
        select: async () => {
          const matches = [...table.values()].filter((row) => filters.every(([c, v]) => row[c] === v))
          const nextKey = patch.device_id
          if (nextKey && matches.some((row) => row.device_id !== nextKey) && table.has(nextKey)) {
            return { data: null, error: UNIQUE_VIOLATION }
          }
          const updated = matches.map((row) => {
            table.delete(row.device_id)
            const next = { ...row, ...patch, updated_at: nextUpdatedAt() }
            table.set(next.device_id, next)
            return next
          })
          return { data: updated, error: null }
        },
      }
      return builder
    },
  }
}

const createAdminClientMock = vi.hoisted(() => vi.fn())
const requireApiUserMock = vi.hoisted(() => vi.fn())

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }))
vi.mock('@/lib/api-auth', () => ({ requireApiUser: requireApiUserMock }))

import { GET, POST, PUT } from './route'

const KEY_HEADER = 'x-runsmart-memory-key'
const USER_A = { id: '00000000-0000-4000-8000-00000000000a' }
const USER_B = { id: '00000000-0000-4000-8000-00000000000b' }
const KEY_1 = 'a'.repeat(64)
const KEY_2 = 'b'.repeat(64)
const LEGACY_DEVICE_ID = '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34'
const LEGACY_USER = { id: 1, createdAt: '2025-03-14T09:26:53.589Z' }
const LEGACY_SNAPSHOT = { owner: 'legacy', user: LEGACY_USER }
const LEGACY_PROOF = createHash('sha256').update(`${LEGACY_USER.id}:${LEGACY_USER.createdAt}`).digest('hex')
const legacyClaim = (legacyDeviceId: string, legacyProofs: unknown = [LEGACY_PROOF]) => ({ legacyDeviceId, legacyProofs })
const authKey = (user: { id: string }) => `user_memory:auth:${user.id}`
const capKey = (key: string) => `user_memory:cap:${createHash('sha256').update(key).digest('hex')}`

let sessionUser: { id: string } | null = null

function signedIn(user: { id: string } | null) {
  sessionUser = user
  requireApiUserMock.mockResolvedValue(user ? { user } : { response: new Response(null, { status: 401 }) })
}

function getRequest(opts: { key?: string; query?: string; owner?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.key) headers[KEY_HEADER] = opts.key
  if (opts.owner) headers['x-runsmart-memory-owner'] = opts.owner
  return new Request(`http://localhost/api/user-memory${opts.query ?? ''}`, { headers })
}

function putRequest(body: unknown, opts: { key?: string; owner?: string; base?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (opts.key) headers[KEY_HEADER] = opts.key
  if (opts.owner) headers['x-runsmart-memory-owner'] = opts.owner
  if (opts.base) headers['x-runsmart-memory-base'] = opts.base
  return new Request('http://localhost/api/user-memory', { method: 'PUT', headers, body: JSON.stringify(body) })
}

// Sent for the current session's account unless `owner` names another.
function claimRequest(body: unknown, key?: string, owner = sessionUser?.id ?? 'signed-out') {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-runsmart-memory-owner': owner }
  if (key) headers[KEY_HEADER] = key
  return new Request('http://localhost/api/user-memory', { method: 'POST', headers, body: JSON.stringify(body) })
}

async function readBackup(res: Response) {
  expect(res.status).toBe(200)
  return res.json() as Promise<{ snapshot: unknown; updatedAt: string | null }>
}

// A first write to an account with no backup, as a browser that saw "none".
async function firstAccountWrite(user: { id: string }, snapshot: unknown) {
  signedIn(user)
  const res = await PUT(putRequest({ snapshot }, { owner: user.id, base: 'none' }))
  expect(res.status).toBe(200)
  return (await res.json()).updatedAt as string
}

describe('/api/user-memory', () => {
  beforeEach(() => {
    table.clear()
    requireApiUserMock.mockReset()
    signedIn(null)
    createAdminClientMock.mockReset()
    createAdminClientMock.mockReturnValue({ from: () => fakeTable() })
  })

  describe('signed-in owner', () => {
    it('another account cannot read the backup', async () => {
      await firstAccountWrite(USER_A, { owner: 'A' })
      signedIn(USER_A)
      expect((await readBackup(await GET(getRequest()))).snapshot).toEqual({ owner: 'A' })

      signedIn(USER_B)
      expect((await readBackup(await GET(getRequest()))).snapshot).toBeNull()
    })

    it('a restore asked for A while the session is B returns nothing', async () => {
      await firstAccountWrite(USER_B, { owner: 'B' })

      signedIn(USER_B)
      const res = await GET(getRequest({ owner: USER_A.id }))

      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('BACKUP_OWNER_MISMATCH')
      expect((await readBackup(await GET(getRequest({ owner: USER_B.id })))).snapshot).toEqual({ owner: 'B' })
    })

    it('another account cannot overwrite the backup, even by sending its ids', async () => {
      await firstAccountWrite(USER_A, { owner: 'A' })

      signedIn(USER_B)
      await PUT(
        putRequest(
          { deviceId: authKey(USER_A), userId: 1, snapshot: { owner: 'B' } },
          { owner: USER_B.id, base: 'none' }
        )
      )

      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'A' })
      expect(table.get(authKey(USER_B))?.snapshot).toEqual({ owner: 'B' })
    })

    it('uses the session, not a backup key, when both are present', async () => {
      signedIn(USER_A)
      await PUT(putRequest({ snapshot: { owner: 'A' } }, { key: KEY_1, owner: USER_A.id, base: 'none' }))

      expect(Array.from(table.keys())).toEqual([authKey(USER_A)])
    })

    it('A signs out, B signs in on the same browser: an upload built for A is refused under B', async () => {
      await firstAccountWrite(USER_B, { owner: 'B' })

      // The browser still holds A's data and labels the upload with A; the session is B.
      signedIn(USER_B)
      const res = await PUT(putRequest({ snapshot: { owner: 'A' } }, { owner: USER_A.id, base: 'none' }))

      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('BACKUP_OWNER_MISMATCH')
      expect(table.get(authKey(USER_B))?.snapshot).toEqual({ owner: 'B' })
      expect(table.has(authKey(USER_A))).toBe(false)
    })

    it('refuses an upload with no owner', async () => {
      signedIn(USER_A)
      const res = await PUT(putRequest({ snapshot: { owner: 'A' } }, { base: 'none' }))

      expect(res.status).toBe(409)
      expect(table.size).toBe(0)
    })
  })

  describe('account backup is replaced only after this browser restored it', () => {
    it('a fresh browser that did not restore cannot overwrite the account backup', async () => {
      await firstAccountWrite(USER_A, { owner: 'A', runs: 40 })

      signedIn(USER_A)
      const noBase = await PUT(putRequest({ snapshot: { fresh: true } }, { owner: USER_A.id }))
      const sawNone = await PUT(putRequest({ snapshot: { fresh: true } }, { owner: USER_A.id, base: 'none' }))

      expect(noBase.status).toBe(409)
      expect(sawNone.status).toBe(409)
      expect((await sawNone.json()).code).toBe('BACKUP_NOT_RESTORED')
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'A', runs: 40 })
    })

    it('a stale browser cannot overwrite a newer backup from another browser', async () => {
      const firstWrite = await firstAccountWrite(USER_A, { version: 1 })
      signedIn(USER_A)
      const second = await PUT(putRequest({ snapshot: { version: 2 } }, { owner: USER_A.id, base: firstWrite }))
      expect(second.status).toBe(200)

      const stale = await PUT(putRequest({ snapshot: { version: 'stale' } }, { owner: USER_A.id, base: firstWrite }))

      expect(stale.status).toBe(409)
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ version: 2 })
    })

    it('after restoring, the browser can replace the backup and keeps the new base', async () => {
      await firstAccountWrite(USER_A, { version: 1 })
      signedIn(USER_A)
      const restored = await readBackup(await GET(getRequest()))

      const res = await PUT(putRequest({ snapshot: { version: 2 } }, { owner: USER_A.id, base: restored.updatedAt! }))
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body.updatedAt).toBe(table.get(authKey(USER_A))?.updated_at)
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ version: 2 })
    })
  })

  describe('signed-out backup key', () => {
    it('a different key cannot read or overwrite the backup', async () => {
      await PUT(putRequest({ snapshot: { owner: 'key-1' } }, { key: KEY_1, owner: 'signed-out' }))

      expect((await readBackup(await GET(getRequest({ key: KEY_2 })))).snapshot).toBeNull()

      await PUT(putRequest({ snapshot: { owner: 'key-2' } }, { key: KEY_2, owner: 'signed-out' }))
      expect((await readBackup(await GET(getRequest({ key: KEY_1 })))).snapshot).toEqual({ owner: 'key-1' })
    })

    it('stores only a hash of the key', async () => {
      await PUT(putRequest({ snapshot: { owner: 'key-1' } }, { key: KEY_1, owner: 'signed-out' }))

      expect(Array.from(table.keys())).toEqual([capKey(KEY_1)])
      expect(JSON.stringify(Array.from(table.entries()))).not.toContain(KEY_1)
    })

    it('refuses a signed-out upload labelled with an account', async () => {
      const res = await PUT(putRequest({ snapshot: { owner: 'A' } }, { key: KEY_1, owner: USER_A.id }))

      expect(res.status).toBe(409)
      expect(table.size).toBe(0)
    })

    it.each(['', 'short', 'g'.repeat(64), LEGACY_DEVICE_ID, `${KEY_1}0`])(
      'rejects key %j without touching the table',
      async (key) => {
        const getRes = await GET(getRequest({ key }))
        const putRes = await PUT(putRequest({ snapshot: { version: 1 } }, { key, owner: 'signed-out' }))

        expect(getRes.status).toBe(401)
        expect(putRes.status).toBe(401)
        expect(createAdminClientMock).not.toHaveBeenCalled()
      }
    )
  })

  describe('sign-in claim', () => {
    it('moves the signed-out backup into the empty account row', async () => {
      await PUT(putRequest({ snapshot: { owner: 'signed-out runner' } }, { key: KEY_1, owner: 'signed-out' }))

      signedIn(USER_A)
      const res = await POST(claimRequest({}, KEY_1))
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body.claimed).toBe('signed_out')
      expect(body.updatedAt).toBe(table.get(authKey(USER_A))?.updated_at)
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'signed-out runner' })
      expect(table.has(capKey(KEY_1))).toBe(false)
      expect((await readBackup(await GET(getRequest()))).snapshot).toEqual({ owner: 'signed-out runner' })
    })

    it('does not replace an existing account backup', async () => {
      await firstAccountWrite(USER_A, { owner: 'A' })
      signedIn(null)
      await PUT(putRequest({ snapshot: { owner: 'signed-out runner' } }, { key: KEY_1, owner: 'signed-out' }))

      signedIn(USER_A)
      const body = await (await POST(claimRequest({ legacyDeviceId: LEGACY_DEVICE_ID }, KEY_1))).json()

      expect(body.claimed).toBeNull()
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'A' })
      expect(table.get(capKey(KEY_1))?.snapshot).toEqual({ owner: 'signed-out runner' })
    })

    it('refuses a claim sent for another account than the session', async () => {
      await PUT(putRequest({ snapshot: { owner: 'signed-out runner' } }, { key: KEY_1, owner: 'signed-out' }))

      signedIn(USER_B)
      const res = await POST(claimRequest({}, KEY_1, USER_A.id))

      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('BACKUP_OWNER_MISMATCH')
      expect(table.has(authKey(USER_B))).toBe(false)
      expect(table.has(capKey(KEY_1))).toBe(true)
    })

    it('needs a signed-in session', async () => {
      const res = await POST(claimRequest({ legacyDeviceId: LEGACY_DEVICE_ID }, KEY_1))

      expect(res.status).toBe(401)
      expect(createAdminClientMock).not.toHaveBeenCalled()
    })
  })

  describe('legacy device-id backup', () => {
    beforeEach(() => {
      table.set(LEGACY_DEVICE_ID, { device_id: LEGACY_DEVICE_ID, snapshot: LEGACY_SNAPSHOT, updated_at: nextUpdatedAt() })
      table.set('garmin_export:12345:activities:abc', {
        device_id: 'garmin_export:12345:activities:abc',
        snapshot: { raw: true },
        updated_at: nextUpdatedAt(),
      })
    })

    it('is claimed once into an empty account and refused to a second account', async () => {
      signedIn(USER_A)
      const first = await (await POST(claimRequest(legacyClaim(LEGACY_DEVICE_ID)))).json()

      signedIn(USER_B)
      const second = await (await POST(claimRequest(legacyClaim(LEGACY_DEVICE_ID)))).json()

      expect(first.claimed).toBe('legacy')
      expect(second.claimed).toBeNull()
      expect(table.get(authKey(USER_A))?.snapshot).toEqual(LEGACY_SNAPSHOT)
      expect(table.has(authKey(USER_B))).toBe(false)
      expect(table.has(LEGACY_DEVICE_ID)).toBe(false)
    })

    it('is not claimed into an account that already has a backup', async () => {
      await firstAccountWrite(USER_A, { owner: 'A' })

      signedIn(USER_A)
      const body = await (await POST(claimRequest(legacyClaim(LEGACY_DEVICE_ID)))).json()

      expect(body.claimed).toBeNull()
      expect(table.get(authKey(USER_A))?.snapshot).toEqual({ owner: 'A' })
      expect(table.get(LEGACY_DEVICE_ID)?.snapshot).toEqual(LEGACY_SNAPSHOT)
    })

    it.each(['garmin_export:12345:activities:abc', authKey(USER_B), capKey(KEY_1), '%'])(
      'refuses to claim the non-device-id row %j',
      async (legacyDeviceId) => {
        signedIn(USER_A)
        const res = await POST(claimRequest(legacyClaim(legacyDeviceId)))

        expect((await res.json()).claimed).toBeNull()
        expect(table.has(authKey(USER_A))).toBe(false)
      }
    )

    it.each([
      ['no proof', null],
      ['an empty proof list', []],
      ['a proof of another local user', [createHash('sha256').update('1:2020-01-01T00:00:00.000Z').digest('hex')]],
      ['a malformed proof', ['not-a-hash']],
    ])('a leaked device id with %s claims nothing', async (_label, legacyProofs) => {
      signedIn(USER_A)
      const body = await (await POST(claimRequest(legacyClaim(LEGACY_DEVICE_ID, legacyProofs)))).json()

      expect(body.claimed).toBeNull()
      expect(table.has(authKey(USER_A))).toBe(false)
      expect(table.get(LEGACY_DEVICE_ID)?.snapshot).toEqual(LEGACY_SNAPSHOT)
    })

    it('a device id alone reads nothing', async () => {
      const res = await GET(getRequest({ query: `?deviceId=${LEGACY_DEVICE_ID}` }))

      expect(res.status).toBe(401)
      expect(createAdminClientMock).not.toHaveBeenCalled()
    })

    it('a device id in the body cannot overwrite a stored row', async () => {
      await PUT(putRequest({ deviceId: LEGACY_DEVICE_ID, snapshot: { owner: 'attacker' } }, { key: KEY_2, owner: 'signed-out' }))

      expect(table.get(LEGACY_DEVICE_ID)?.snapshot).toEqual(LEGACY_SNAPSHOT)
      expect(table.get('garmin_export:12345:activities:abc')?.snapshot).toEqual({ raw: true })
    })
  })

  it('rejects a missing snapshot', async () => {
    const res = await PUT(putRequest({ snapshot: null }, { key: KEY_1, owner: 'signed-out' }))

    expect(res.status).toBe(400)
    expect(table.size).toBe(0)
  })
})
