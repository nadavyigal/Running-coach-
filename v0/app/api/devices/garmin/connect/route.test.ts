const generateSignedStateMock = vi.hoisted(() => vi.fn(() => 'signed-state'))
const generateCodeVerifierMock = vi.hoisted(() => vi.fn(() => 'pkce-verifier'))
const generateCodeChallengeMock = vi.hoisted(() => vi.fn(async () => 'pkce-challenge'))
const resolveGarminOAuthClientIdMock = vi.hoisted(() =>
  vi.fn(() => ({ clientId: 'garmin-client-id', mode: 'commercial' }))
)


const PROFILE_ID = '3f2b8c1e-9d4a-4e7b-8a6c-1b2d3e4f5a6b'

// Signed in as auth-user-1, whose Garmin key is 42. Body ids are ignored.
vi.mock('@/lib/api-auth', () => ({
  requireApiUser: async () => ({ user: { id: 'auth-user-1' } }),
}))

vi.mock('@/lib/server/garmin-oauth-store', () => ({
  getGarminAccountForAuthUser: async (authUserId: string) =>
    authUserId === 'auth-user-1' ? { userId: 42, profileId: PROFILE_ID, hasConnection: false } : null,
}))

vi.mock('@/lib/security.middleware', () => ({
  withApiSecurity: (handler: any) => handler,
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('../oauth-state', () => ({
  generateSignedState: generateSignedStateMock,
  generateCodeVerifier: generateCodeVerifierMock,
  generateCodeChallenge: generateCodeChallengeMock,
}))

vi.mock('@/lib/server/garmin-credentials', () => ({
  resolveGarminOAuthClientId: resolveGarminOAuthClientIdMock,
}))

async function loadRoute() {
  return import('./route')
}

describe('/api/devices/garmin/connect', () => {
  beforeEach(() => {
    process.env.GARMIN_OAUTH_REDIRECT_URI = 'https://runsmart-ai.com/garmin/callback'
    resolveGarminOAuthClientIdMock.mockReturnValue({ clientId: 'garmin-client-id', mode: 'commercial' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    generateSignedStateMock.mockClear()
    generateCodeVerifierMock.mockClear()
    generateCodeChallengeMock.mockClear()
    resolveGarminOAuthClientIdMock.mockReset()
    delete process.env.GARMIN_OAUTH_REDIRECT_URI
    delete process.env.GARMIN_CONNECT_ENABLED
  })

  it('builds Garmin OAuth URL without scope parameter', async () => {
    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 42 }),
    })

    const res = await POST(req as any)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(typeof body.authUrl).toBe('string')

    const authUrl = new URL(body.authUrl)
    expect(authUrl.origin).toBe('https://connect.garmin.com')
    expect(authUrl.searchParams.get('client_id')).toBe('garmin-client-id')
    expect(authUrl.searchParams.get('response_type')).toBe('code')
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://runsmart-ai.com/garmin/callback')
    expect(authUrl.searchParams.get('state')).toBe('signed-state')
    expect(authUrl.searchParams.get('code_challenge')).toBe('pkce-challenge')
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authUrl.searchParams.get('scope')).toBeNull()
  })

  it('prefers a request redirect URI and carries the session account in signed state', async () => {
    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: 7,
        authUserId: 'auth-someone-else',
        profileId: 'profile-7',
        redirectUri: 'https://preview.runsmart-ai.com/garmin/callback',
      }),
    })

    const res = await POST(req as any)
    const body = await res.json()
    const authUrl = new URL(body.authUrl)

    expect(res.status).toBe(200)
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://preview.runsmart-ai.com/garmin/callback')
    expect(generateSignedStateMock).toHaveBeenCalledWith(
      42,
      'https://preview.runsmart-ai.com/garmin/callback',
      'pkce-verifier',
      'auth-user-1',
      PROFILE_ID,
      'w'
    )
  })

  it('sends native app requests to the registered HTTPS redirect with a relay flag', async () => {
    const { POST } = await loadRoute()

    const req = new Request('https://www.runsmart-ai.com/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: 42,
        authUserId: 'auth-user-1',
        profileId: 'profile-1',
        redirectUri: 'runsmart://garmin/callback',
      }),
    })

    const res = await POST(req as any)
    const body = await res.json()
    const authUrl = new URL(body.authUrl)

    expect(res.status).toBe(200)
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://runsmart-ai.com/garmin/callback')
    expect(generateSignedStateMock).toHaveBeenCalledWith(
      42,
      'https://runsmart-ai.com/garmin/callback',
      'pkce-verifier',
      'auth-user-1',
      PROFILE_ID,
      'n'
    )
  })

  it('uses this deployment origin for native requests when no redirect env is set', async () => {
    delete process.env.GARMIN_OAUTH_REDIRECT_URI
    const { POST } = await loadRoute()

    const req = new Request('https://www.runsmart-ai.com/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 42, redirectUri: 'runsmart://garmin/callback' }),
    })

    const res = await POST(req as any)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(new URL(body.authUrl).searchParams.get('redirect_uri')).toBe(
      'https://www.runsmart-ai.com/garmin/callback'
    )
  })

  it('rejects custom-scheme redirects outside the app allowlist', async () => {
    const { POST } = await loadRoute()

    const req = new Request('https://www.runsmart-ai.com/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 42, redirectUri: 'runsmart://somewhere/else' }),
    })

    const res = await POST(req as any)

    expect(res.status).toBe(400)
    expect(generateSignedStateMock).not.toHaveBeenCalled()
  })

  it('maps the legacy native connected URL to the registered HTTPS redirect', async () => {
    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: 42,
        authUserId: 'auth-user-1',
        profileId: 'profile-1',
        redirectUri: 'runsmart://garmin/connected',
      }),
    })

    const res = await POST(req as any)
    const body = await res.json()
    const authUrl = new URL(body.authUrl)

    expect(res.status).toBe(200)
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://runsmart-ai.com/garmin/callback')
    expect(generateSignedStateMock).toHaveBeenLastCalledWith(
      42,
      'https://runsmart-ai.com/garmin/callback',
      'pkce-verifier',
      'auth-user-1',
      PROFILE_ID,
      'c'
    )
  })

  it('fails closed when Garmin credentials are not allowed', async () => {
    resolveGarminOAuthClientIdMock.mockImplementationOnce(() => {
      throw new Error('Production Garmin OAuth cannot use internal-test credentials')
    })

    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 42 }),
    })

    const res = await POST(req as any)
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Service configuration error')
  })

  it('with GARMIN_CONNECT_ENABLED=true, keys the OAuth state by the session account, not the local user id', async () => {
    process.env.GARMIN_CONNECT_ENABLED = 'true'
    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 3 }),
    })

    const res = await POST(req as any)

    expect(res.status).toBe(200)
    expect(generateSignedStateMock).toHaveBeenLastCalledWith(
      42,
      'https://runsmart-ai.com/garmin/callback',
      'pkce-verifier',
      'auth-user-1',
      PROFILE_ID,
      'w'
    )
  })

  it('blocks new OAuth connections when Garmin connect is disabled', async () => {
    process.env.GARMIN_CONNECT_ENABLED = 'false'

    const { POST } = await loadRoute()

    const req = new Request('http://localhost/api/devices/garmin/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 42 }),
    })

    const res = await POST(req as any)
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.success).toBe(false)
    expect(body.error).toBe(
      "Garmin sync is temporarily unavailable while we complete Garmin production approval. Existing activity data remains in CoachRunner. We'll notify you when reconnection is available."
    )
    expect(resolveGarminOAuthClientIdMock).not.toHaveBeenCalled()
    expect(generateSignedStateMock).not.toHaveBeenCalled()
  })
})
