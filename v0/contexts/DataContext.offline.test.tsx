import Dexie from 'dexie'
import { act, render, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The real local databases (fake-indexeddb) under the real provider. Only the
// session, the server and the Garmin channel are scripted.
const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const T0 = new Date('2026-12-01T08:00:00.000Z')

const session = vi.hoisted(() => ({ userId: null as string | null, loading: false, unavailable: false }))
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({
    user: session.userId ? { id: session.userId } : null,
    loading: session.loading,
    sessionUnavailable: session.unavailable,
  }),
}))
vi.mock('@/lib/hooks/useGarminRealtime', () => ({ useGarminRealtime: () => undefined }))

import { db, resetDatabaseInstance } from '@/lib/db'
import { setRunInProgress } from '@/lib/runInProgress'
import { bindLocalDataToAccount, getLocalDataOwner, suspendLocalData } from '@/lib/userMemory'
import { DataProvider, useData, type DataContextValue } from './DataContext'

const server = { offline: false, puts: [] as any[], gets: 0, backups: {} as Record<string, any> }
let seen: DataContextValue
let mounts = 0
function Screen() {
  seen = useData()
  useEffect(() => { mounts += 1 }, [])
  return null
}
const app = () => <DataProvider><Screen /></DataProvider>

const user = (id: number, name: string) =>
  ({ id, name, onboardingComplete: true, goal: 'habit', experience: 'beginner', daysPerWeek: 3, preferredTimes: [], createdAt: T0, updatedAt: T0 }) as any
const run = (id: number, notes: string, userId = 1) =>
  ({ id, userId, type: 'easy', distance: 5, duration: 1800, notes, completedAt: T0, createdAt: T0 }) as any
const runNotes = () => seen.recentRuns.map((row) => row.notes).sort()

async function useAsA() {
  await bindLocalDataToAccount(ACCOUNT_A)
  await db.users.add(user(1, 'A'))
  await db.plans.add({ id: 1, userId: 1, title: 'plan of A', isActive: true, startDate: T0, endDate: T0, totalWeeks: 1, createdAt: T0, updatedAt: T0 } as any)
  await db.runs.add(run(1, 'A run'))
  suspendLocalData(null)
}

// These wait out the real 3 s backup limit, so they need more than the default 5 s.
describe('DataProvider when the server cannot be reached', { timeout: 20_000 }, () => {
  beforeEach(async () => {
    suspendLocalData(null)
    resetDatabaseInstance()
    for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name)
    window.localStorage.clear()
    window.sessionStorage.clear()
    Object.assign(server, { offline: false, puts: [], gets: 0, backups: {} })
    Object.assign(session, { userId: null, loading: false, unavailable: false })
    mounts = 0
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (server.offline) throw new TypeError('offline')
      const owner = (init?.headers as Record<string, string>)?.['x-runsmart-memory-owner']
      if (init?.method === 'PUT') {
        const { snapshot } = JSON.parse(String(init.body))
        server.puts.push({ owner, snapshot })
        server.backups[owner] = snapshot
        return new Response('{"ok":true}')
      }
      server.gets += 1
      return new Response(JSON.stringify({ snapshot: server.backups[owner] ?? null, profileId: null }))
    }))
  })
  afterEach(() => {
    setRunInProgress(false)
    vi.unstubAllGlobals()
  })

  it('shows the user, plan and runs used last when the session cannot be checked, and uploads nothing', async () => {
    await useAsA()
    session.unavailable = true
    server.gets = 0
    const view = render(app())
    await waitFor(() => expect(seen.user?.name).toBe('A'))
    await waitFor(() => expect(seen.plan?.title).toBe('plan of A'))
    expect(runNotes()).toEqual(['A run'])
    expect(seen.error).toBeNull()
    expect(seen.isLoading).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 2300)) // past the 2 s upload delay
    expect(server.puts).toEqual([])
    expect(server.gets).toBe(0)
    view.unmount()
  })

  it('does not wait for a slow session check to show local data', async () => {
    await useAsA()
    session.loading = true
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const view = render(app())
    await waitFor(() => expect(seen.user?.name).toBe('A'))
    vi.restoreAllMocks()
    view.unmount()
  })

  it('reports the problem when no local data can be opened safely', async () => {
    window.localStorage.setItem('last_sync_timestamp', T0.toISOString())
    const old = new (await import('@/lib/db')).RunSmartDB()
    await old.users.add(user(1, 'A'))
    old.close()
    session.unavailable = true
    const view = render(app())
    await waitFor(() => expect(seen.error).toMatch(/could not verify the account/i))
    expect(seen.user).toBeNull()
    view.unmount()
  })

  it('keeps the screen when the session of the same account is confirmed, and then uploads', async () => {
    await useAsA()
    session.unavailable = true
    const view = render(app())
    await waitFor(() => expect(seen.user?.name).toBe('A'))
    Object.assign(session, { unavailable: false, userId: ACCOUNT_A })
    view.rerender(app())
    await waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 4000 })
    expect(server.puts[0].owner).toBe(ACCOUNT_A)
    expect(mounts).toBe(1)
    view.unmount()
  })

  it('a newer backup found on reconnect is added after the run, then the screens start again', async () => {
    await useAsA()
    session.unavailable = true
    const view = render(app())
    await waitFor(() => expect(seen.user?.name).toBe('A'))
    await act(async () => setRunInProgress(true))
    server.backups[ACCOUNT_A] = {
      version: 1, capturedAt: 'other browser', user: user(1, 'A'), plan: null, workouts: [], goals: [], routes: [],
      runs: [run(1, 'A run'), run(2, 'other browser')],
    }
    server.gets = 0
    Object.assign(session, { unavailable: false, userId: ACCOUNT_A })
    view.rerender(app())
    await waitFor(() => expect(server.gets).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 2300))
    expect(mounts).toBe(1)
    expect(server.puts).toEqual([])

    await act(async () => setRunInProgress(false))
    await waitFor(() => expect(runNotes()).toEqual(['A run', 'other browser']))
    expect(mounts).toBe(2)
    await waitFor(() => expect(server.puts.at(-1)?.snapshot.runs).toHaveLength(2), { timeout: 4000 })
    view.unmount()
  })

  it.each([['another account', ACCOUNT_B], ['signed out', null]])(
    'a run being recorded keeps its account until it is saved, when the session turns out to be %s',
    async (_name, next) => {
      await useAsA()
      session.userId = ACCOUNT_A
      const view = render(app())
      await waitFor(() => expect(seen.user?.name).toBe('A'))
      await waitFor(() => expect(seen.plan?.title).toBe('plan of A'))
      await act(async () => setRunInProgress(true))
      server.puts.length = 0
      session.userId = next
      view.rerender(app())
      await db.runs.add(run(2, 'recorded'))
      window.dispatchEvent(new Event('run-saved'))
      await new Promise((resolve) => setTimeout(resolve, 2300))
      expect(mounts).toBe(1)
      expect(getLocalDataOwner()).toBe(ACCOUNT_A)
      expect(server.puts).toEqual([])

      await act(async () => setRunInProgress(false))
      await waitFor(() => expect(getLocalDataOwner()).toBe(next ?? 'signed-out'))
      await waitFor(() => expect(seen.user?.name).not.toBe('A'))
      expect(seen.recentRuns).toEqual([])
      expect(mounts).toBe(2)
      view.unmount()
    }
  )

  it('opens the account data while its backup cannot be read, and uploads only after the backup is in', async () => {
    await useAsA()
    session.userId = ACCOUNT_A
    server.offline = true
    const view = render(app())
    await waitFor(() => expect(seen.user?.name).toBe('A'))
    expect(seen.error).toBeNull()
    server.offline = false
    server.backups[ACCOUNT_A] = {
      version: 1, capturedAt: 'other browser', user: user(1, 'A'), plan: null, workouts: [], goals: [], routes: [],
      runs: [run(2, 'other browser')],
    }
    await new Promise((resolve) => setTimeout(resolve, 2300))
    expect(server.puts).toEqual([])
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(runNotes()).toEqual(['A run', 'other browser']))
    await waitFor(() => expect(server.puts.at(-1)?.snapshot.runs).toHaveLength(2), { timeout: 4000 })
    view.unmount()
  })
})
