type Row = Record<string, unknown>

const ACCOUNT_A = '00000000-0000-0000-0000-00000000000a'
const ACCOUNT_B = '00000000-0000-0000-0000-00000000000b'

const db = vi.hoisted(() => ({
  sessionUserId: null as string | null,
  tables: {} as Record<string, Row[]>,
  tablesTouched: [] as string[],
}))

const createClientMock = vi.hoisted(() =>
  vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: db.sessionUserId ? { id: db.sessionUserId } : null },
      })),
    },
  }))
)

function fakeQuery(table: string) {
  const rows = (db.tables[table] ??= [])
  const filters: Array<(row: Row) => boolean> = []
  let updatePayload: Row | null = null
  let limit: number | null = null
  let ordering: { column: string; ascending: boolean } | null = null

  const matched = () => {
    const found = rows.filter((row) => filters.every((filter) => filter(row)))
    if (ordering) {
      const { column, ascending } = ordering
      found.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1))
    }
    return limit === null ? found : found.slice(0, limit)
  }

  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value)
      return builder
    },
    gte: (column: string, value: string) => {
      filters.push((row) => String(row[column]) >= value)
      return builder
    },
    lt: (column: string, value: string) => {
      filters.push((row) => String(row[column]) < value)
      return builder
    },
    order: (column: string, options?: { ascending?: boolean }) => {
      ordering = { column, ascending: options?.ascending ?? true }
      return builder
    },
    limit: (count: number) => {
      limit = count
      return builder
    },
    update: (payload: Row) => {
      updatePayload = payload
      return builder
    },
    upsert: (payload: Row) => {
      const index = rows.findIndex((row) => row.user_id === payload.user_id)
      if (index >= 0) rows[index] = { ...rows[index], ...payload }
      else rows.push({ ...payload })
      return Promise.resolve({ error: null })
    },
    maybeSingle: () => Promise.resolve({ data: matched()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[] | null; error: null }) => unknown) => {
      if (updatePayload) {
        for (const row of matched()) Object.assign(row, updatePayload)
        return Promise.resolve(resolve({ data: null, error: null }))
      }
      return Promise.resolve(resolve({ data: matched(), error: null }))
    },
  }

  return builder
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from(table: string) {
      db.tablesTouched.push(table)
      return fakeQuery(table)
    },
  })),
}))

function todayKey(): string {
  const today = new Date()
  return `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, '0')}-${`${today.getDate()}`.padStart(2, '0')}`
}

function dayKeyOffset(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`
}

function enrollment(userId: number, authUserId: string, startedAt: string): Row {
  return {
    user_id: userId,
    auth_user_id: authUserId,
    challenge_id: 'challenge-1',
    started_at: startedAt,
    completed_at: null,
    updated_at: '2026-12-01T00:00:00.000Z',
    progress: { completedDays: [], completionSource: {} },
    challenges: { duration_days: 21, slug: 'start-running', title: '21-Day Start Running' },
  }
}

function garminActivity(userId: number, authUserId: string, day: string): Row {
  return { user_id: userId, auth_user_id: authUserId, start_time: `${day}T12:00:00.000Z` }
}

function progressRequest(query = '', headers: Record<string, string> = {}) {
  return new Request(`http://localhost/api/challenges/challenge-1/progress${query}`, { method: 'GET', headers })
}

async function loadRoute() {
  return import('@/app/api/challenges/[id]/progress/route')
}

describe('/api/challenges/[id]/progress', () => {
  beforeEach(() => {
    db.sessionUserId = null
    db.tablesTouched = []
    db.tables = {
      challenge_enrollments: [],
      garmin_activities: [],
      user_streaks: [],
    }
  })

  it('returns 401 and no data when signed out, even with a userId', async () => {
    const startedAt = dayKeyOffset(-2)
    db.tables.challenge_enrollments.push(enrollment(7, ACCOUNT_B, startedAt))
    db.tables.garmin_activities.push(garminActivity(7, ACCOUNT_B, startedAt))
    const { GET } = await loadRoute()

    const res = await GET(progressRequest('?userId=7&selfReport=true', { 'x-user-id': '7' }), {
      params: { id: 'challenge-1' },
    })
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body).toEqual({ error: 'Unauthorized' })
    expect(db.tablesTouched).toEqual([])
  })

  it("does not let account A read or change B's progress by passing B's userId", async () => {
    const startedAt = dayKeyOffset(-2)
    db.tables.challenge_enrollments.push(enrollment(7, ACCOUNT_B, startedAt))
    db.tables.garmin_activities.push(
      garminActivity(7, ACCOUNT_B, startedAt),
      garminActivity(7, ACCOUNT_B, dayKeyOffset(-1))
    )
    db.tables.user_streaks.push({ user_id: 7, auth_user_id: ACCOUNT_B, best_streak: 9 })
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET(progressRequest('?userId=7&selfReport=true', { 'x-user-id': '7' }), {
      params: { id: 'challenge-1' },
    })
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body).toEqual({ error: 'Challenge enrollment not found' })
    expect(db.tables.challenge_enrollments[0]?.progress).toEqual({ completedDays: [], completionSource: {} })
    expect(db.tables.user_streaks).toEqual([{ user_id: 7, auth_user_id: ACCOUNT_B, best_streak: 9 }])
  })

  it("returns only A's own progress when A is enrolled and passes B's userId", async () => {
    const startedAt = dayKeyOffset(-2)
    db.tables.challenge_enrollments.push(enrollment(42, ACCOUNT_A, startedAt), enrollment(7, ACCOUNT_B, startedAt))
    db.tables.garmin_activities.push(
      garminActivity(42, ACCOUNT_A, startedAt),
      garminActivity(7, ACCOUNT_B, startedAt),
      garminActivity(7, ACCOUNT_B, dayKeyOffset(-1))
    )
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET(progressRequest('?userId=7', { 'x-user-id': '7' }), { params: { id: 'challenge-1' } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.completedDays).toBe(1)
    expect(body.sourceBreakdown).toEqual({ garmin: 1, selfReport: 0 })
    const accountB = db.tables.challenge_enrollments.find((row) => row.auth_user_id === ACCOUNT_B)
    expect(accountB?.progress).toEqual({ completedDays: [], completionSource: {} })
  })

  it('lets A read and self-report its own progress without passing a userId', async () => {
    db.tables.challenge_enrollments.push(enrollment(42, ACCOUNT_A, todayKey()))
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET(progressRequest('?selfReport=true'), { params: { id: 'challenge-1' } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      challengeId: 'challenge-1',
      challengeSlug: 'start-running',
      challengeTitle: '21-Day Start Running',
      completedToday: true,
      completedDays: 1,
      progressPercent: 5,
      streak: { current: 1, best: 1 },
      sourceBreakdown: { garmin: 0, selfReport: 1 },
    })
    expect(db.tables.user_streaks).toEqual([
      expect.objectContaining({ user_id: 42, auth_user_id: ACCOUNT_A, best_streak: 1 }),
    ])
  })

  it("uses the account's newest enrollment when it holds several for the challenge", async () => {
    const older = { ...enrollment(41, ACCOUNT_A, dayKeyOffset(-5)), updated_at: '2026-11-01T00:00:00.000Z' }
    const newer = { ...enrollment(42, ACCOUNT_A, todayKey()), updated_at: '2026-12-01T00:00:00.000Z' }
    db.tables.challenge_enrollments.push(older, newer)
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET(progressRequest('?selfReport=true'), { params: { id: 'challenge-1' } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.startedAt).toBe(todayKey())
    expect(newer.progress).toMatchObject({ completedDays: [todayKey()] })
    expect(older.progress).toEqual({ completedDays: [], completionSource: {} })
  })

  it("neither reads nor overwrites a streak row that another account owns under the same local id", async () => {
    db.tables.challenge_enrollments.push(enrollment(42, ACCOUNT_A, todayKey()))
    db.tables.user_streaks.push({ user_id: 42, auth_user_id: ACCOUNT_B, best_streak: 30 })
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET(progressRequest(), { params: { id: 'challenge-1' } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.streak.best).toBe(0)
    expect(db.tables.user_streaks).toEqual([{ user_id: 42, auth_user_id: ACCOUNT_B, best_streak: 30 }])
  })
})
