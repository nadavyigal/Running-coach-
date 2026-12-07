import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'

const bindLocalDataToAccount = vi.hoisted(() => vi.fn())
const session = vi.hoisted(() => ({ userId: '00000000-0000-4000-8000-00000000000a' }))
const localUser = vi.hoisted(() => ({ current: null as { id: number; name: string } | null }))

vi.mock('@/lib/userMemory', () => ({
  bindLocalDataToAccount,
  captureLocalDataGuard: () => () => true,
  syncUserMemory: vi.fn(async () => false),
}))
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: session.userId }, loading: false }),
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
    session.userId = ACCOUNT_A
    localUser.current = null
    seen = null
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

    // B's bind clears the local data only after the in-flight refresh re-read A's.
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
    await waitFor(() => expect(seen?.isLoading).toBe(false))
    expect(seen?.plan?.id).toBe(11)

    await act(async () => finishBindB())

    await waitFor(() => expect(seen?.user).toBeNull())
    expect(seen?.plan).toBeNull()
    expect(seen?.recentRuns).toEqual([])
    expect(seen?.weeklyStats.runsCompleted).toBe(0)
    expect(seen?.allTimeStats.totalRuns).toBe(0)
  })
})
