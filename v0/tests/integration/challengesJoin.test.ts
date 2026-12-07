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
  let ordering: { column: string; ascending: boolean } | null = null
  let limit: number | null = null
  let upserted: Row[] | null = null
  let updatePayload: Row | null = null

  const matched = () => {
    if (upserted) return upserted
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
    update: (payload: Row) => {
      updatePayload = payload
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
    upsert: (payload: Row, options: { onConflict: string; ignoreDuplicates?: boolean }) => {
      const keys = options.onConflict.split(',')
      const index = rows.findIndex((row) => keys.every((key) => row[key] === payload[key]))
      if (index >= 0 && options.ignoreDuplicates) {
        upserted = []
      } else if (index >= 0) {
        rows[index] = { ...rows[index], ...payload }
        upserted = [rows[index]]
      } else {
        rows.push({ ...payload })
        upserted = [{ ...payload }]
      }
      return builder
    },
    maybeSingle: () => Promise.resolve({ data: matched()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => {
      if (updatePayload) {
        for (const row of matched()) Object.assign(row, updatePayload)
        return Promise.resolve(resolve({ data: [], error: null }))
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

function challenge(id: string, slug: string): Row {
  return { id, slug, title: slug, description: null, duration_days: 21, rules: null, created_at: id }
}

function enrollment(userId: number, authUserId: string, challengeId: string): Row {
  return {
    user_id: userId,
    auth_user_id: authUserId,
    challenge_id: challengeId,
    started_at: '2026-12-01',
    completed_at: null,
    updated_at: '2026-12-01T00:00:00.000Z',
    progress: { completedDays: ['2026-12-01'], completionSource: { '2026-12-01': 'self_report' } },
  }
}

function joinRequest(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/challenges', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function loadRoute() {
  return import('@/app/api/challenges/route')
}

async function loadProgressRoute() {
  return import('@/app/api/challenges/[id]/progress/route')
}

function joinedIds(body: { challenges: Array<{ id: string; joined: boolean }> }): string[] {
  return body.challenges.filter((entry) => entry.joined).map((entry) => entry.id)
}

describe('/api/challenges', () => {
  beforeEach(() => {
    db.sessionUserId = null
    db.tablesTouched = []
    db.tables = {
      challenges: [challenge('challenge-1', 'start-running'), challenge('challenge-2', 'base-builder')],
      challenge_enrollments: [enrollment(7, ACCOUNT_B, 'challenge-1')],
      garmin_activities: [],
      user_streaks: [],
    }
  })

  // GET takes no request, so no query or header userId can reach it.
  it('GET returns 401 and reads nothing when signed out', async () => {
    const { GET } = await loadRoute()

    const res = await GET()

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(db.tablesTouched).toEqual([])
  })

  it('POST returns 401 and writes nothing when signed out, even with a userId', async () => {
    const { POST } = await loadRoute()

    const res = await POST(joinRequest({ userId: 7, challengeId: 'challenge-2' }, { 'x-user-id': '7' }))

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(db.tablesTouched).toEqual([])
    expect(db.tables.challenge_enrollments).toHaveLength(1)
  })

  it("GET does not show B's enrollments to A", async () => {
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.challenges).toHaveLength(2)
    expect(joinedIds(body)).toEqual([])
  })

  it('POST does not let A join as B; the enrollment belongs to A', async () => {
    db.sessionUserId = ACCOUNT_A
    const { POST } = await loadRoute()

    const res = await POST(joinRequest({ userId: 7, challengeId: 'challenge-2' }, { 'x-user-id': '7' }))

    expect(res.status).toBe(201)
    const created = db.tables.challenge_enrollments.filter((row) => row.challenge_id === 'challenge-2')
    expect(created).toHaveLength(1)
    expect(created[0]?.auth_user_id).toBe(ACCOUNT_A)
    expect(created[0]?.user_id).not.toBe(7)
    expect(db.tables.challenge_enrollments.filter((row) => row.auth_user_id === ACCOUNT_B)).toEqual([
      enrollment(7, ACCOUNT_B, 'challenge-1'),
    ])
  })

  it('GET shows A its own enrollments, including rows under an older local user id', async () => {
    db.tables.challenge_enrollments.push(enrollment(42, ACCOUNT_A, 'challenge-2'))
    db.sessionUserId = ACCOUNT_A
    const { GET } = await loadRoute()

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.challenges[0]).toEqual({
      id: 'challenge-1',
      slug: 'start-running',
      title: 'start-running',
      description: null,
      durationDays: 21,
      rules: null,
      joined: false,
    })
    expect(joinedIds(body)).toEqual(['challenge-2'])
  })

  it('POST lets A join as self, and joining again keeps the existing progress', async () => {
    db.sessionUserId = ACCOUNT_A
    const { GET, POST } = await loadRoute()

    const first = await POST(joinRequest({ slug: 'base-builder' }))
    const firstBody = await first.json()

    expect(first.status).toBe(201)
    expect(firstBody).toMatchObject({
      joined: true,
      challenge: { id: 'challenge-2', slug: 'base-builder', durationDays: 21 },
      enrollment: { challenge_id: 'challenge-2', started_at: expect.any(String) },
    })
    expect(joinedIds(await (await GET()).json())).toEqual(['challenge-2'])

    const own = db.tables.challenge_enrollments.find((row) => row.auth_user_id === ACCOUNT_A)
    if (!own) throw new Error('expected an enrollment for account A')
    own.progress = { completedDays: ['2026-12-02'], completionSource: { '2026-12-02': 'garmin' } }

    const again = await POST(joinRequest({ challengeId: 'challenge-2' }))
    const againBody = await again.json()

    expect(again.status).toBe(200)
    expect(againBody.enrollment.progress).toEqual(own.progress)
    expect(db.tables.challenge_enrollments.filter((row) => row.auth_user_id === ACCOUNT_A)).toHaveLength(1)
  })

  it('a new join loads its progress through the account-scoped progress route', async () => {
    db.sessionUserId = ACCOUNT_A
    const { POST } = await loadRoute()
    const { GET: getProgress } = await loadProgressRoute()

    const joined = await POST(joinRequest({ challengeId: 'challenge-2' }))
    expect(joined.status).toBe(201)

    const res = await getProgress(new Request('http://localhost/api/challenges/challenge-2/progress?selfReport=true'), {
      params: { id: 'challenge-2' },
    })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ challengeId: 'challenge-2', completedToday: true, completedDays: 1 })
  })
})
