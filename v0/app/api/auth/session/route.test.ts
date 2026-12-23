import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('not needed') } }))

import { GET } from './route'

const ask = (session?: object) =>
  GET(new NextRequest('https://app.test/api/auth/session', session
    ? { headers: { cookie: `sb-project-auth-token=${encodeURIComponent(JSON.stringify(session))}` } }
    : {}))
const now = () => Math.floor(Date.now() / 1000)

describe('/api/auth/session', () => {
  beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co') })

  it('answers "signed out" only when there is no session', async () => {
    const response = await ask()
    expect(response.status).toBe(200)
    expect((await response.json()).user).toBeNull()
  })

  it('returns the user of a valid session', async () => {
    const response = await ask({ user: { id: 'a' }, expires_at: now() + 600 })
    expect((await response.json()).user.id).toBe('a')
  })

  // The middleware refreshes the token first, and drops the cookie of a session that has ended.
  it('does not call a session that could not be refreshed a sign-out', async () => {
    expect((await ask({ user: { id: 'a' }, expires_at: now() - 600 })).status).toBe(503)
  })
})
