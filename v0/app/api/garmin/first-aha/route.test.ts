import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.hoisted(() => vi.fn())
const getGarminOAuthStateMock = vi.hoisted(() => vi.fn())
const getGarminAccountForAuthUserMock = vi.hoisted(() => vi.fn())
const generateGarminFirstAhaMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock },
  })),
}))

vi.mock('@/lib/server/garmin-oauth-store', () => ({
  getGarminAccountForAuthUser: getGarminAccountForAuthUserMock,
  getGarminOAuthState: getGarminOAuthStateMock,
}))

// auth-1 connected for the first time: its Garmin key is derived from its profile,
// not the local Dexie id 1 that the browser sends.
const ACCOUNT_KEY = 987654321

vi.mock('@/lib/server/garmin-first-aha-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/garmin-first-aha-service')>()
  return {
    ...actual,
    generateGarminFirstAha: generateGarminFirstAhaMock,
  }
})

async function loadRoute() {
  return import('./route')
}

describe('GET /api/garmin/first-aha', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGarminAccountForAuthUserMock.mockResolvedValue({
      userId: ACCOUNT_KEY,
      profileId: '3f2b8c1e-9d4a-4e7b-8a6c-1b2d3e4f5a6b',
      hasConnection: true,
      activeConnectionUserIds: [ACCOUNT_KEY],
    })
  })

  it('rejects unauthenticated users', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null }, error: null })

    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/garmin/first-aha?userId=1'))

    expect(res.status).toBe(401)
  })

  it('returns stable response shape for authenticated users', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminOAuthStateMock.mockResolvedValueOnce({ authUserId: 'auth-1', profileId: 10 })
    generateGarminFirstAhaMock.mockResolvedValueOnce({
      status: 'partial',
      generatedAt: '2026-06-30T12:00:00.000Z',
      dataWindow: { activitiesDays: 28 },
      profile: {
        runnerType: 'Building consistency',
        headline: 'Building consistency based on your recent Garmin runs',
        summaryBullets: ['2 runs in the last 14 days'],
        confidence: 'medium',
      },
      signals: {
        consistency: { runsLast14Days: 1, runsLast28Days: 2, weeklyPatternLabel: 'Low' },
        load: { acwrLabel: 'stable' },
        intensity: { label: 'Mixed', source: 'insufficient' },
      },
      guardrails: { level: 'green', message: 'Stable', reasons: [] },
      starterPlan: { title: '14-day block', rationale: 'Easy', days: [] },
      recommendedChallenge: {
        id: 'start-running',
        title: 'Start Running',
        reason: 'Fit',
        fitScoreLabel: 'Good fit',
      },
      disclaimers: [],
    })

    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/garmin/first-aha?userId=1', {
        headers: { 'x-user-id': '1' },
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.status).toBe('partial')
    expect(body.profile.runnerType).toBeTruthy()
    expect(body.recommendedChallenge.id).toBe('start-running')
  })

  it('after a first connect, reads the account connection, not the local id the browser sends', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminOAuthStateMock.mockImplementation(async (key: number) =>
      key === ACCOUNT_KEY ? { authUserId: 'auth-1', profileId: 'p' } : null
    )
    generateGarminFirstAhaMock.mockResolvedValueOnce({ status: 'partial' })

    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/garmin/first-aha?userId=1', { headers: { 'x-user-id': '1' } })
    )

    expect(res.status).toBe(200)
    expect(getGarminAccountForAuthUserMock).toHaveBeenCalledWith('auth-1')
    expect(getGarminOAuthStateMock).toHaveBeenCalledWith(ACCOUNT_KEY)
    expect(getGarminOAuthStateMock).not.toHaveBeenCalledWith(1)
    expect(generateGarminFirstAhaMock).toHaveBeenCalledWith(ACCOUNT_KEY, expect.anything())
  })

  it('never reads another account\'s connection when the local id collides with its key', async () => {
    // Key 1 belongs to someone else; auth-1 has no connection of its own.
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminAccountForAuthUserMock.mockResolvedValueOnce({
      userId: ACCOUNT_KEY,
      profileId: 'p',
      hasConnection: false,
      activeConnectionUserIds: [],
    })
    getGarminOAuthStateMock.mockResolvedValue({ authUserId: 'someone-else', profileId: 'other' })

    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/garmin/first-aha?userId=1', { headers: { 'x-user-id': '1' } })
    )
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.status).toBe('error')
    expect(getGarminOAuthStateMock).not.toHaveBeenCalled()
    expect(generateGarminFirstAhaMock).not.toHaveBeenCalled()
  })

  it('serves an older connection with no auth_user_id that the account lookup matched by profile', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminOAuthStateMock.mockResolvedValueOnce({ authUserId: null, profileId: 'p' })
    generateGarminFirstAhaMock.mockResolvedValueOnce({ status: 'partial' })

    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/garmin/first-aha'))

    expect(res.status).toBe(200)
    expect(generateGarminFirstAhaMock).toHaveBeenCalledWith(ACCOUNT_KEY, expect.anything())
  })

  it('returns the rich unavailable fallback (not a bare error) when no Garmin connection exists', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminOAuthStateMock.mockResolvedValueOnce(null)

    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/garmin/first-aha?userId=1', {
        headers: { 'x-user-id': '1' },
      })
    )
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.status).toBe('error')
    expect(body.profile.headline).toBeTruthy()
    expect(generateGarminFirstAhaMock).not.toHaveBeenCalled()
  })

  it('returns insufficient_data without 500 for empty history', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    getGarminOAuthStateMock.mockResolvedValueOnce({ authUserId: 'auth-1', profileId: 10 })
    generateGarminFirstAhaMock.mockResolvedValueOnce({
      status: 'insufficient_data',
      generatedAt: '2026-06-30T12:00:00.000Z',
      dataWindow: { activitiesDays: 28 },
      profile: {
        runnerType: 'Getting started',
        headline: 'Getting started',
        summaryBullets: [],
        confidence: 'low',
      },
      signals: {
        consistency: { runsLast14Days: 0, runsLast28Days: 0, weeklyPatternLabel: 'None' },
        load: { acwrLabel: 'unknown' },
        intensity: { label: 'No data', source: 'insufficient' },
      },
      guardrails: { level: 'yellow', message: 'Limited data', reasons: [] },
      starterPlan: { title: 'Starter', rationale: 'Conservative', days: [] },
      recommendedChallenge: {
        id: 'start-running',
        title: 'Start Running',
        reason: 'Safe start',
        fitScoreLabel: 'Good fit',
      },
      disclaimers: [],
    })

    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/garmin/first-aha?userId=1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.status).toBe('insufficient_data')
  })
})
