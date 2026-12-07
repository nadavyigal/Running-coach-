const revokeGarminConnectionMock = vi.hoisted(() =>
  vi.fn(async () => ({ revokedUpstream: true, hadStoredTokens: true }))
)
const requireApiUserMock = vi.hoisted(() => vi.fn())
const getGarminAccountForAuthUserMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/security.middleware', () => ({
  withApiSecurity: (handler: any) => handler,
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
  },
}))

vi.mock('@/lib/api-auth', () => ({
  requireApiUser: requireApiUserMock,
}))

vi.mock('@/lib/server/garmin-oauth-store', () => ({
  getGarminAccountForAuthUser: getGarminAccountForAuthUserMock,
  revokeGarminConnection: revokeGarminConnectionMock,
}))

async function loadRoute() {
  return import('./route')
}

function disconnectRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/devices/garmin/disconnect', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function disconnect(body: unknown, headers?: Record<string, string>) {
  const { POST } = await loadRoute()
  const res = await POST(disconnectRequest(body, headers) as any)
  return { status: res.status, body: await res.json() }
}

describe('/api/devices/garmin/disconnect', () => {
  beforeEach(() => {
    revokeGarminConnectionMock.mockClear()
    requireApiUserMock.mockReset()
    requireApiUserMock.mockResolvedValue({ user: { id: 'auth-owner' } })
    getGarminAccountForAuthUserMock.mockReset()
    getGarminAccountForAuthUserMock.mockResolvedValue({
      userId: 987654321,
      profileId: '3f2b8c1e-9d4a-4e7b-8a6c-1b2d3e4f5a6b',
      hasConnection: true,
    })
  })

  it('revokes the signed-in account\'s connection, not the local user id the browser sends', async () => {
    const res = await disconnect({ userId: 3 })

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.revokedUpstream).toBe(true)
    expect(getGarminAccountForAuthUserMock).toHaveBeenCalledWith('auth-owner')
    expect(revokeGarminConnectionMock).toHaveBeenCalledWith(987654321)
  })

  it('rejects a signed-out caller, even with a matching x-user-id header', async () => {
    requireApiUserMock.mockResolvedValue({ response: new Response(null, { status: 401 }) })

    const res = await disconnect({ userId: 42 }, { 'x-user-id': '42' })

    expect(res.status).toBe(401)
    expect(res.body).toEqual({
      success: false,
      error: 'Sign in to disconnect Garmin.',
      code: 'AUTH_REQUIRED',
    })
    expect(getGarminAccountForAuthUserMock).not.toHaveBeenCalled()
    expect(revokeGarminConnectionMock).not.toHaveBeenCalled()
  })

  it.each([
    ['has no profile', null],
    ['has no Garmin connection', { userId: 5, profileId: 'p', hasConnection: false }],
  ])('returns 404 when the account %s', async (_label, account) => {
    getGarminAccountForAuthUserMock.mockResolvedValue(account)

    const res = await disconnect({ userId: 42 })

    expect(res.status).toBe(404)
    expect(res.body.success).toBe(false)
    expect(revokeGarminConnectionMock).not.toHaveBeenCalled()
  })

  it('does not revoke when the account lookup fails', async () => {
    getGarminAccountForAuthUserMock.mockRejectedValue(new Error('database unavailable'))

    const res = await disconnect({ userId: 42 })

    expect(res.status).toBe(500)
    expect(revokeGarminConnectionMock).not.toHaveBeenCalled()
  })
})
