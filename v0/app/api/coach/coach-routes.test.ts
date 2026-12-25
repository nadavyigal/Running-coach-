import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Result = { data: unknown; error: unknown }
const db = vi.hoisted(() => ({
  user: null as { id: string } | null,
  userError: null as unknown,
  tables: {} as Record<string, unknown>,
  rpc: vi.fn(),
  filters: [] as unknown[][],
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: db.user }, error: db.userError }) },
    rpc: db.rpc,
    from: (table: string) => {
      const result = async () => db.tables[table] as Result
      const query: Record<string, unknown> = {
        eq: (...args: unknown[]) => (db.filters.push([table, ...args]), query),
        maybeSingle: result,
        then: (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
          result().then(resolve, reject),
      }
      for (const name of ['select', 'order', 'limit']) query[name] = () => query
      return query
    },
  }),
}))

import { POST as logout } from '../auth/logout/route'
import { GET as overview } from './overview/route'
import { POST as setup } from './setup/route'

const ok = (data: unknown): Result => ({ data, error: null })
const fail = (message: string, code?: string): Result => ({ data: null, error: { message, code } })

beforeEach(() => {
  db.user = { id: 'coach-1' }
  db.userError = null
  db.filters = []
  db.tables = {
    coach_profiles: ok({ display_name: 'דנה' }),
    coach_groups: ok([{ id: 'club-1', name: 'My club' }]),
  }
  db.rpc.mockReset().mockImplementation(async (name: string) =>
    name === 'coach_list_athletes' ? ok([]) : ok('K7M2QX')
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/coach/overview', () => {
  it('returns the code and an empty roster for a new coach', async () => {
    const response = await overview()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      status: 'ready',
      coachName: 'דנה',
      clubs: [{ id: 'club-1', name: 'My club', code: 'K7M2QX', problem: null }],
      athletes: [],
    })
    // Only the caller's own rows are asked for.
    expect(db.filters).toEqual([
      ['coach_profiles', 'user_id', 'coach-1'],
      ['coach_groups', 'coach_id', 'coach-1'],
    ])
  })

  it('returns athletes, and no name for the server placeholder', async () => {
    const row = { athlete_id: 'a', linked_at: '2026-12-23T10:00:00Z', has_active_plan: true }
    db.rpc.mockImplementation(async (name: string) =>
      name === 'coach_list_athletes'
        ? ok([{ ...row, display_name: 'Noa' }, { ...row, athlete_id: 'b', display_name: 'Athlete', has_active_plan: false }])
        : ok('K7M2QX')
    )
    const body = await (await overview()).json()
    expect(body.athletes).toEqual([
      { id: 'a', name: 'Noa', joinedAt: row.linked_at, hasPlan: true },
      { id: 'b', name: null, joinedAt: row.linked_at, hasPlan: false },
    ])
  })

  it('says signed out only when there is no session', async () => {
    db.user = null
    expect((await overview()).status).toBe(401)
    db.userError = { name: 'AuthSessionMissingError', status: 400 }
    expect((await overview()).status).toBe(401)
    db.userError = { name: 'AuthRetryableFetchError', status: 0 }
    expect((await overview()).status).toBe(503)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('separates "not a coach" from a failed read', async () => {
    db.tables.coach_profiles = ok(null)
    expect(await (await overview()).json()).toEqual({ status: 'not_coach' })
    db.tables.coach_profiles = fail('timeout')
    expect((await overview()).status).toBe(503)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('keeps the code when the roster fails, and never calls it empty', async () => {
    db.rpc.mockImplementation(async (name: string) =>
      name === 'coach_list_athletes' ? fail('timeout') : ok('K7M2QX')
    )
    const body = await (await overview()).json()
    expect(body.athletes).toBeNull()
    expect(body.clubs[0].code).toBe('K7M2QX')
  })

  it('explains a club without a code', async () => {
    db.rpc.mockImplementation(async (name: string) =>
      name === 'coach_list_athletes' ? ok([]) : fail('plan_mode_not_set', 'P0001')
    )
    expect((await (await overview()).json()).clubs[0]).toMatchObject({ code: null, problem: 'needs_plan_settings' })
    db.rpc.mockImplementation(async (name: string) => (name === 'coach_list_athletes' ? ok([]) : fail('timeout')))
    expect((await (await overview()).json()).clubs[0]).toMatchObject({ code: null, problem: 'unavailable' })
  })
})

describe('POST /api/coach/setup', () => {
  it('creates one individual club for a coach without clubs', async () => {
    db.tables.coach_groups = ok([])
    db.rpc.mockResolvedValue(ok({ group_id: 'club-1', name: 'My club', plan_mode: 'individual', code: 'K7M2QX' }))
    expect((await setup()).status).toBe(201)
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('create_coach_group', {
      p_name: 'My club',
      p_plan_mode: 'individual',
    })
  })

  it('writes nothing when a club exists, the read fails, or nobody is signed in', async () => {
    expect(await (await setup()).json()).toEqual({ created: false })
    db.tables.coach_groups = fail('timeout')
    expect((await setup()).status).toBe(503)
    db.user = null
    expect((await setup()).status).toBe(401)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('refuses an account that is not a coach', async () => {
    db.tables.coach_groups = ok([])
    db.rpc.mockResolvedValue(fail('not a coach', '42501'))
    expect((await setup()).status).toBe(403)
  })
})

describe('POST /api/auth/logout', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('clears the split session cookies too, and leaves others alone', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co')
    const request = new NextRequest('https://www.runsmart-ai.com/api/auth/logout', {
      method: 'POST',
      headers: { cookie: 'sb-ref-auth-token.0=a; sb-ref-auth-token.1=b; other=c' },
    })
    const cleared = (await logout(request)).cookies.getAll()
    expect(cleared.map((cookie) => cookie.name)).toEqual([
      'sb-ref-auth-token', 'sb-ref-auth-token.0', 'sb-ref-auth-token.1',
    ])
    expect(cleared.every((cookie) => cookie.maxAge === 0)).toBe(true)
  })
})
