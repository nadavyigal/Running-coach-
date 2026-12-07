import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Run } from './db'
import { dbUtils } from './dbUtils'
import { syncUserRunData } from './run-recording'

const run = (id: number, workoutId: number) =>
  ({ id, userId: 1, workoutId, distance: 5, duration: 1800, completedAt: new Date(), createdAt: new Date() }) as Run

describe('syncUserRunData when the account changes mid-sync', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stops before the next write once the local data belongs to another account', async () => {
    vi.spyOn(dbUtils, 'getRunsByUser').mockResolvedValue([run(1, 5), run(2, 6)])
    vi.spyOn(dbUtils, 'getActivePlan').mockResolvedValue(null as never)
    const markWorkoutCompleted = vi.spyOn(dbUtils, 'markWorkoutCompleted').mockResolvedValue(undefined as never)
    const updateRun = vi.spyOn(dbUtils, 'updateRun').mockResolvedValue(undefined as never)

    let ownerUnchanged = true
    markWorkoutCompleted.mockImplementationOnce(async () => {
      ownerUnchanged = false
    })

    const result = await syncUserRunData(1, () => ownerUnchanged)

    expect(markWorkoutCompleted).toHaveBeenCalledTimes(1)
    expect(markWorkoutCompleted).toHaveBeenCalledWith(5)
    expect(updateRun).not.toHaveBeenCalled()
    expect(result).toEqual({ linkedRuns: 0, updatedGoals: 0, updatedWorkouts: 1 })
  })

  it('writes nothing when the account changed before it started', async () => {
    vi.spyOn(dbUtils, 'getRunsByUser').mockResolvedValue([run(1, 5)])
    vi.spyOn(dbUtils, 'getActivePlan').mockResolvedValue(null as never)
    const markWorkoutCompleted = vi.spyOn(dbUtils, 'markWorkoutCompleted').mockResolvedValue(undefined as never)

    await syncUserRunData(1, () => false)

    expect(markWorkoutCompleted).not.toHaveBeenCalled()
  })
})
