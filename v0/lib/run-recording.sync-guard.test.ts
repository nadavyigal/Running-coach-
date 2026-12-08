import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Goal, Run } from './db'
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

  it('skips baseline repair and progress history when ownership changes during the goal read', async () => {
    const staleGoal = {
      id: 5, userId: 1, goalType: 'distance_achievement', baselineValue: 1,
      currentValue: 0, progressPercentage: 0, targetValue: 10, createdAt: new Date(0),
    } as Goal
    vi.spyOn(dbUtils, 'getRunsByUser').mockResolvedValue([run(1, 5)])
    vi.spyOn(dbUtils, 'getActivePlan').mockResolvedValue(null as never)
    vi.spyOn(dbUtils, 'markWorkoutCompleted').mockResolvedValue(undefined as never)
    const repair = vi.spyOn(dbUtils, 'updateGoal').mockResolvedValue(undefined)
    const record = vi.spyOn(dbUtils, 'recordGoalProgress').mockResolvedValue(1)
    let ownerUnchanged = true
    vi.spyOn(dbUtils, 'getUserGoals').mockImplementationOnce(async () => {
      ownerUnchanged = false
      return [staleGoal]
    })

    const result = await syncUserRunData(1, () => ownerUnchanged)

    expect(repair).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(result.updatedGoals).toBe(0)
  })

  it('skips progress history when ownership changes during baseline repair', async () => {
    const staleGoal = {
      id: 5, userId: 1, goalType: 'distance_achievement', baselineValue: 1,
      currentValue: 0, progressPercentage: 0, targetValue: 10, createdAt: new Date(0),
    } as Goal
    vi.spyOn(dbUtils, 'getRunsByUser').mockResolvedValue([run(1, 5)])
    vi.spyOn(dbUtils, 'getActivePlan').mockResolvedValue(null as never)
    vi.spyOn(dbUtils, 'markWorkoutCompleted').mockResolvedValue(undefined as never)
    vi.spyOn(dbUtils, 'getUserGoals').mockResolvedValue([staleGoal])
    let ownerUnchanged = true
    const repair = vi.spyOn(dbUtils, 'updateGoal').mockImplementationOnce(async () => {
      ownerUnchanged = false
    })
    const record = vi.spyOn(dbUtils, 'recordGoalProgress').mockResolvedValue(1)

    const result = await syncUserRunData(1, () => ownerUnchanged)

    expect(repair).toHaveBeenCalledOnce()
    expect(record).not.toHaveBeenCalled()
    expect(result.updatedGoals).toBe(1)
  })

  it('writes nothing when the account changed before it started', async () => {
    vi.spyOn(dbUtils, 'getRunsByUser').mockResolvedValue([run(1, 5)])
    vi.spyOn(dbUtils, 'getActivePlan').mockResolvedValue(null as never)
    const markWorkoutCompleted = vi.spyOn(dbUtils, 'markWorkoutCompleted').mockResolvedValue(undefined as never)

    await syncUserRunData(1, () => false)

    expect(markWorkoutCompleted).not.toHaveBeenCalled()
  })
})
