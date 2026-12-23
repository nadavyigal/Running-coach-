import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'

const bindLocalDataToAccount = vi.hoisted(() => vi.fn())
const suspendLocalData = vi.hoisted(() => vi.fn())
const resumeLastLocalData = vi.hoisted(() => vi.fn(async () => true))
const session = vi.hoisted(() => ({ userId: '00000000-0000-4000-8000-00000000000a', unavailable: false }))
const localUser = vi.hoisted(() => ({ current: null as { id: number; name: string } | null }))

vi.mock('@/lib/userMemory', () => ({
  bindLocalDataToAccount,
  captureLocalDataGuard: () => () => true,
  canUploadLocalData: () => true,
  getLocalDataOwner: () => null,
  syncUserMemory: vi.fn(async () => false),
  suspendLocalData,
  resumeLastLocalData,
  onAccountChangedInAnotherTab: () => () => undefined,
}))
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({
    user: session.unavailable ? null : { id: session.userId }, loading: false, sessionUnavailable: session.unavailable,
  }),
}))
vi.mock('@/lib/hooks/useGarminRealtime', () => ({ useGarminRealtime: () => undefined }))
vi.mock('@/lib/run-recording', () => ({
  syncUserRunData: vi.fn(async () => ({ linkedRuns: 0, updatedGoals: 0, updatedWorkouts: 0 })),
}))
vi.mock('@/lib/dbUtils', () => ({
  dbUtils: {
    getCurrentUser: async () => localUser.current,
    getUser: async () => localUser.current,
    getActivePlan: async () => ({ id: 11, title: "A's plan" }),
    getPrimaryGoal: async () => null,
    getUserGoals: async () => [],
    getRunsInTimeRange: async () => [{ id: 1, distance: 5 }],
    getUserRuns: async () => [{ id: 1, distance: 5 }],
    getRunsByUser: async () => [{ id: 1, distance: 5 }],
    getWorkoutsForDateRange: async () => [],
  },
}))

import { DataProvider, useData, type DataContextValue } from './DataContext'

let seen: DataContextValue | null = null
function Probe() {
  seen = useData()
  return null
}

describe('DataProvider account bind', () => {
  beforeEach(() => {
    bindLocalDataToAccount.mockReset()
    suspendLocalData.mockClear()
    resumeLastLocalData.mockClear()
    session.userId = ACCOUNT_A
    session.unavailable = false
    localUser.current = null
    seen = null
  })

  it('closes the local data before any child can touch it', async () => {
    bindLocalDataToAccount.mockResolvedValue(true)
    let closedBeforeChild = false
    function Child() {
      closedBeforeChild = suspendLocalData.mock.calls.some(([owner]) => owner === ACCOUNT_A)
      return null
    }
    render(<DataProvider><Child /></DataProvider>)
    expect(closedBeforeChild).toBe(true)
    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledWith(ACCOUNT_A))
  })

  it('opens the last used data without a bind when the session cannot be checked', async () => {
    session.unavailable = true
    render(<DataProvider><Probe /></DataProvider>)
    await waitFor(() => expect(resumeLastLocalData).toHaveBeenCalledTimes(1))
    expect(bindLocalDataToAccount).not.toHaveBeenCalled()
    expect(seen?.user).toBeNull()
  })

  it('never reads a default user after false or thrown binds and recovers online', async () => {
    localUser.current = { id: 1, name: 'old account' }
    bindLocalDataToAccount.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('quota')).mockResolvedValue(true)
    render(<DataProvider><Probe /></DataProvider>)
    await waitFor(() => expect(seen?.isLoading).toBe(false))
    expect(seen?.user).toBeNull()
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledTimes(2))
    expect(seen?.isLoading).toBe(false)
    expect(seen?.user).toBeNull()
    localUser.current = { id: 2, name: 'restored' }
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(seen?.user?.id).toBe(2))
  })

  it('binds again when the browser comes back online after a failed bind', async () => {
    bindLocalDataToAccount.mockResolvedValueOnce(false).mockResolvedValue(true)

    render(
      <DataProvider>
        <Probe />
      </DataProvider>
    )
    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledTimes(1))

    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledTimes(2))
    expect(bindLocalDataToAccount).toHaveBeenLastCalledWith(ACCOUNT_A)
  })

  it("drops the previous account's plan and runs when the new account has no local user", async () => {
    bindLocalDataToAccount.mockResolvedValue(true)
    localUser.current = { id: 1, name: 'A' }

    const view = render(
      <DataProvider>
        <Probe />
      </DataProvider>
    )
    await waitFor(() => expect(seen?.plan?.id).toBe(11))
    expect(seen?.recentRuns).toHaveLength(1)

    // Keep A's local rows around until B's restore finishes.
    let finishBindB: () => void = () => undefined
    bindLocalDataToAccount.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBindB = () => {
            localUser.current = null
            resolve(true)
          }
        })
    )
    session.userId = ACCOUNT_B
    view.rerender(
      <DataProvider>
        <Probe />
      </DataProvider>
    )

    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenLastCalledWith(ACCOUNT_B))
    expect(seen?.isLoading).toBe(true)
    expect(seen?.user).toBeNull()
    expect(seen?.plan).toBeNull()
    expect(seen?.recentRuns).toEqual([])
    expect(seen?.weeklyStats.runsCompleted).toBe(0)
    expect(seen?.allTimeStats.totalRuns).toBe(0)

    await act(async () => finishBindB())

    await waitFor(() => expect(seen?.isLoading).toBe(false))
    expect(seen?.user).toBeNull()
    expect(seen?.plan).toBeNull()
    expect(seen?.recentRuns).toEqual([])
    expect(seen?.weeklyStats.runsCompleted).toBe(0)
    expect(seen?.allTimeStats.totalRuns).toBe(0)
  })
})
