import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  identifyUser: vi.fn(),
  resetIdentity: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  profile: vi.fn(),
  authListener: { current: null as null | ((event: string, session: unknown) => Promise<void> | void) },
}))

vi.mock('@/lib/analytics-identity', () => ({
  identifyUser: (...args: unknown[]) => mocks.identifyUser(...args),
  resetIdentity: (...args: unknown[]) => mocks.resetIdentity(...args),
}))

vi.mock('@/lib/supabase/client', () => {
  const profileQuery = {
    select: () => profileQuery,
    eq: () => profileQuery,
    single: () => mocks.profile(),
  }
  const client = {
    auth: {
      getSession: (...args: unknown[]) => mocks.getSession(...args),
      signOut: () => mocks.signOut(),
      onAuthStateChange: (callback: (event: string, session: unknown) => void) => {
        mocks.authListener.current = callback
        return { data: { subscription: { unsubscribe: () => undefined } } }
      },
    },
    from: () => profileQuery,
  }
  return { createClient: () => client }
})

import { AuthProvider, useAuth } from './auth-context'

const session = (id: string) => ({ user: { id, email: `${id}@example.com` } })

async function emit(event: string, value: unknown) {
  await act(async () => {
    await mocks.authListener.current?.(event, value)
  })
}

describe('AuthProvider PostHog identity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.profile.mockResolvedValue({ data: { id: 'profile-1' }, error: null })
    mocks.authListener.current = null
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: null }), { status: 200 })))
  })

  it('distinguishes an unavailable cookie check from a confirmed sign-out', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
    let auth: ReturnType<typeof useAuth> | undefined
    function Probe() { auth = useAuth(); return null }
    render(<AuthProvider><Probe /></AuthProvider>)
    await waitFor(() => expect(auth?.loading).toBe(false))
    expect(auth?.sessionUnavailable).toBe(true)
    await emit('SIGNED_OUT', null)
    await waitFor(() => expect(auth?.sessionUnavailable).toBe(false))
  })

  it('signs out without a data-loss warning, because local data is kept', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('current-account') }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    const confirm = vi.spyOn(window, 'confirm')
    let auth: ReturnType<typeof useAuth> | undefined
    function Probe() { auth = useAuth(); return null }

    render(<AuthProvider><Probe /></AuthProvider>)
    await waitFor(() => expect(auth?.user?.id).toBe('current-account'))
    await act(async () => { await auth?.signOut() })

    expect(confirm).not.toHaveBeenCalled()
    expect(auth?.user).toBeNull()
    confirm.mockRestore()
  })

  it('checks the session again when the connection returns, and every 30 seconds until it can', async () => {
    vi.useFakeTimers()
    try {
      mocks.getSession.mockResolvedValue({ data: { session: null }, error: new Error('offline') })
      let auth: ReturnType<typeof useAuth> | undefined
      function Probe() { auth = useAuth(); return null }
      const view = render(<AuthProvider><Probe /></AuthProvider>)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(auth?.sessionUnavailable).toBe(true)

      await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(0) })
      expect(mocks.getSession).toHaveBeenCalledTimes(2)
      expect(auth?.sessionUnavailable).toBe(true)

      mocks.getSession.mockResolvedValue({ data: { session: session('back-again') }, error: null })
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
      expect(auth?.sessionUnavailable).toBe(false)
      expect(auth?.user?.id).toBe('back-again')

      await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(60_000) })
      expect(mocks.getSession).toHaveBeenCalledTimes(3)
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('records the sign-out before the page can reload', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('account-a') }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    window.localStorage.setItem('runsmart_memory_owner', 'account-a')
    let auth: ReturnType<typeof useAuth> | undefined
    function Probe() { auth = useAuth(); return null }
    render(<AuthProvider><Probe /></AuthProvider>)
    await waitFor(() => expect(auth?.user?.id).toBe('account-a'))
    await act(async () => { await auth?.signOut() })
    expect(window.localStorage.getItem('runsmart_memory_owner')).toBe('signed-out')
  })

  it('keeps the profile id while the same account refreshes its token', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('account-a') }, error: null })
    let auth: ReturnType<typeof useAuth> | undefined
    function Probe() { auth = useAuth(); return null }
    render(<AuthProvider><Probe /></AuthProvider>)
    await waitFor(() => expect(auth?.profileId).toBe('profile-1'))

    // The profile lookup of the refresh does not answer yet.
    mocks.profile.mockReturnValue(new Promise(() => undefined))
    await act(async () => { void mocks.authListener.current?.('TOKEN_REFRESHED', session('account-a')) })
    expect(auth?.profileId).toBe('profile-1')
    await act(async () => { void mocks.authListener.current?.('SIGNED_IN', session('account-b')) })
    expect(auth?.profileId).toBeNull()
  })

  it('identifies the user on SIGNED_IN', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    render(<AuthProvider><div /></AuthProvider>)
    await waitFor(() => expect(mocks.authListener.current).not.toBeNull())

    await emit('SIGNED_IN', session('user-uuid-1'))

    await waitFor(() => expect(mocks.identifyUser).toHaveBeenCalledWith('user-uuid-1'))
    expect(mocks.resetIdentity).not.toHaveBeenCalled()
  })

  it('identifies a returning user on initial session restore, before any auth event', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('returning-uuid') }, error: null })

    render(<AuthProvider><div /></AuthProvider>)

    await waitFor(() => expect(mocks.identifyUser).toHaveBeenCalledWith('returning-uuid'))
  })

  it('identifies a user restored from the server cookie fallback', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ user: { id: 'cookie-uuid' }, profileId: 'p' }), { status: 200 }))
    )

    render(<AuthProvider><div /></AuthProvider>)

    await waitFor(() => expect(mocks.identifyUser).toHaveBeenCalledWith('cookie-uuid'))
  })

  it('does not re-identify on token refresh for the same user', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('user-uuid-2') }, error: null })
    render(<AuthProvider><div /></AuthProvider>)
    await waitFor(() => expect(mocks.identifyUser).toHaveBeenCalledTimes(1))

    await emit('TOKEN_REFRESHED', session('user-uuid-2'))
    await emit('SIGNED_IN', session('user-uuid-2'))

    expect(mocks.identifyUser).toHaveBeenCalledTimes(1)
  })

  it('resets identity on SIGNED_OUT', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: session('user-uuid-3') }, error: null })
    render(<AuthProvider><div /></AuthProvider>)
    await waitFor(() => expect(mocks.identifyUser).toHaveBeenCalledWith('user-uuid-3'))

    await emit('SIGNED_OUT', null)

    await waitFor(() => expect(mocks.resetIdentity).toHaveBeenCalledTimes(1))
  })

  it('never resets an anonymous visitor who was not signed in', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    render(<AuthProvider><div /></AuthProvider>)
    await waitFor(() => expect(mocks.authListener.current).not.toBeNull())

    await emit('INITIAL_SESSION', null)

    expect(mocks.resetIdentity).not.toHaveBeenCalled()
    expect(mocks.identifyUser).not.toHaveBeenCalled()
  })
})
