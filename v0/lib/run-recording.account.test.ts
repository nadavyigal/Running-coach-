import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Real storage. The account changes in this tab while a run of A is being processed.
const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const NOW = new Date('2026-12-01T08:00:00.000Z')

const generatePlan = vi.hoisted(() => vi.fn())
vi.mock('@/lib/planGenerator', () => ({ generatePlan, generateFallbackPlan: generatePlan }))
vi.mock('@/lib/featureFlags', async (original) => ({ ...(await original<object>()), ENABLE_COMPLETION_LOOP: true }))

vi.mock('@/lib/analytics', () => ({
  trackAnalyticsEvent: async () => undefined, trackActivationOnce: async () => undefined,
}))

const requests: string[] = []
const adjustmentOwners: Array<string | undefined> = []
let close = () => {}

async function openAsA() {
  vi.resetModules()
  const database = await import('./db')
  const memory = await import('./userMemory')
  const { dbUtils } = await import('./dbUtils')
  const recording = await import('./run-recording')
  close = () => database.resetDatabaseInstance()
  const { db } = database
  const fill = async (name: string) => {
    await db.users.add({ id: 1, name, experience: 'beginner', createdAt: NOW, updatedAt: NOW } as any)
    await db.plans.add({ id: 1, userId: 1, title: `${name} plan`, totalWeeks: 4, isActive: true, createdAt: NOW, updatedAt: NOW } as any)
    await db.workouts.add({ id: 1, planId: 1, type: 'easy', distance: 10, completed: false, scheduledDate: NOW, createdAt: NOW, updatedAt: NOW } as any)
  }
  await memory.bindLocalDataToAccount(ACCOUNT_A)
  await fill('A')
  const switchToB = async () => {
    await memory.bindLocalDataToAccount(ACCOUNT_B)
    await fill('B')
  }
  const contents = async () => ({
    plans: (await db.plans.toArray()).map((plan) => [plan.title, plan.isActive]),
    workouts: (await db.workouts.toArray()).map((workout) => [workout.planId, workout.completed]),
    runs: await db.runs.count(),
    locations: await db.locationQuality.count(),
  })
  return { ...memory, ...recording, db, dbUtils, switchToB, contents }
}

const untouchedB = { plans: [['B plan', true]], workouts: [[1, false]], runs: 0, locations: 0 }
const planData = {
  plan: { userId: 1, title: 'new', description: 'd', totalWeeks: 4, isActive: true },
  workouts: [{ type: 'easy', distance: 3, completed: false, scheduledDate: NOW }],
}
const runInput = {
  userId: 1, distanceKm: 5, durationSeconds: 1800, completedAt: NOW, workoutId: 1,
  gpsPath: JSON.stringify([{ lat: 1, lng: 2 }]), averageAccuracy: 5, gpsMetadata: JSON.stringify({ acceptedPoints: 1, rejectedPoints: 0 }),
}

async function wipeBrowser() {
  close()
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name)
  window.localStorage.clear()
}

describe('a run of A while the tab moves to B', () => {
  beforeEach(async () => {
    await wipeBrowser()
    requests.length = 0
    generatePlan.mockReset()
    adjustmentOwners.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requests.push(url)
      if (url === '/api/plan/adjustments') {
        adjustmentOwners.push((init?.headers as Record<string, string>)['x-runsmart-memory-owner'])
      }
      return new Response(JSON.stringify({ snapshot: null, profileId: null }))
    }))
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    await wipeBrowser()
  })

  it('a plan generated meanwhile reaches neither account, and A keeps its active plan', async () => {
    const app = await openAsA()
    generatePlan.mockImplementation(async () => {
      await app.switchToB()
      return planData
    })

    const result = await app.recordRunWithSideEffects(runInput)

    expect(generatePlan).toHaveBeenCalledOnce()
    expect(result.adaptation).toMatchObject({ status: 'failed', retryable: false })
    expect(await app.contents()).toEqual(untouchedB)
    expect(requests).not.toContain('/api/plan/adjustments')
    await app.bindLocalDataToAccount(ACCOUNT_A)
    expect((await app.contents()).plans).toEqual([['A plan', true]])
    expect(await app.db.runs.count()).toBe(1)
  })

  it('a retried plan update does not reach B either', async () => {
    const app = await openAsA()
    await app.db.runs.add({ id: 1, userId: 1, type: 'easy', distance: 5, duration: 1800, completedAt: NOW, createdAt: NOW } as any)
    generatePlan.mockImplementation(async () => {
      await app.switchToB()
      return planData
    })
    const result = await app.retryPostRunAdaptation({ userId: 1, planId: 1, runId: 1, adaptationReason: 'distance_not_met' })
    expect(result.status).toBe('failed')
    expect(await app.contents()).toEqual(untouchedB)
  })

  it('refuses to save the run into B', async () => {
    const app = await openAsA()
    const getWorkout = app.dbUtils.getWorkoutById
    vi.spyOn(app.dbUtils, 'getWorkoutById').mockImplementationOnce(async (id) => {
      const workout = await getWorkout(id)
      await app.switchToB()
      return workout
    })
    await expect(app.recordRunWithSideEffects(runInput)).rejects.toThrow(/account changed/i)
    expect(await app.contents()).toEqual(untouchedB)
  })

  it('a plan regenerated for a goal does not reach B', async () => {
    const app = await openAsA()
    const { regenerateTrainingPlan } = await import('./plan-regeneration')
    generatePlan.mockImplementation(async () => {
      await app.switchToB()
      return planData
    })
    expect(await regenerateTrainingPlan(1, { id: 1, userId: 1 } as any)).toBeNull()
    expect(generatePlan).toHaveBeenCalledOnce()
    expect(await app.contents()).toEqual(untouchedB)
  })

  it('onboarding that was still running neither adds a plan to B nor cleans up its data', async () => {
    const app = await openAsA()
    await app.db.users.clear()
    const { OnboardingManager } = await import('./onboardingManager')
    generatePlan.mockImplementation(async () => {
      await app.switchToB()
      return planData
    })
    const result = await OnboardingManager.getInstance().createUserWithProfile({
      goal: 'habit', experience: 'beginner', preferredTimes: ['morning'], daysPerWeek: 3,
      consents: { data: true, gdpr: true, push: false }, onboardingComplete: true,
    })
    expect(generatePlan).toHaveBeenCalled()
    expect(result.success).toBe(false)
    expect(await app.contents()).toEqual(untouchedB)
    expect((await app.db.users.toArray()).map((row) => row.name)).toEqual(['B'])
  })

  describe('a plan the server is still generating', () => {
    // The answer of /api/generate-plan arrives after the tab moved to B.
    const answerAfterSwitch = (switchToB: () => Promise<void>) =>
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        requests.push(url)
        if (url !== '/api/generate-plan') return new Response(JSON.stringify({ snapshot: null, profileId: null }))
        await switchToB()
        return new Response(JSON.stringify({ plan: { title: 'plan for A', workouts: [{ week: 1, day: 'Mon', type: 'easy', distance: 3 }] } }))
      }))

    it('for a challenge does not reach B', async () => {
      const app = await openAsA()
      const { syncPlanWithChallenge } = await import('./challenge-plan-sync')
      answerAfterSwitch(app.switchToB)
      const result = await syncPlanWithChallenge(1, 1, { slug: 's', name: 'n', durationDays: 21 } as any)
      expect(result.planUpdated).toBe(false)
      expect(requests).toContain('/api/generate-plan')
      expect(await app.contents()).toEqual(untouchedB)
    })

    it('after feedback does not reach B', async () => {
      const app = await openAsA()
      const { planAdaptationEngine } = await import('./planAdaptationEngine')
      answerAfterSwitch(app.switchToB)
      await expect(planAdaptationEngine.adaptExistingPlan(1, 'feedback')).rejects.toThrow(/account changed/i)
      expect(await app.contents()).toEqual(untouchedB)
    })

    it('after feedback replaces the plan when the account stays the same', async () => {
      const app = await openAsA()
      const { planAdaptationEngine } = await import('./planAdaptationEngine')
      answerAfterSwitch(async () => undefined)
      await planAdaptationEngine.adaptExistingPlan(1, 'feedback')
      expect((await app.contents()).plans).toEqual([['plan for A', true], ['A plan', false]].reverse())
    })
  })

  it('imported runs that arrive late do not reach B', async () => {
    const app = await openAsA()
    const { mirrorRecentGarminRunsToDexie } = await import('./garmin/client-sync')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!url.startsWith('/api/devices/garmin/runs')) return new Response(JSON.stringify({ snapshot: null, profileId: null }))
      await app.switchToB()
      return new Response(JSON.stringify({ success: true, runs: [{ source_activity_id: 'x', distance: 5, duration: 1800 }] }))
    }))
    expect(await mirrorRecentGarminRunsToDexie(1)).toBe(0)
    expect(await app.contents()).toEqual(untouchedB)
  })

  it('the plan change log names the account whose run it holds', async () => {
    const app = await openAsA()
    generatePlan.mockResolvedValue(planData)
    await app.recordRunWithSideEffects(runInput)
    expect(adjustmentOwners).toEqual([ACCOUNT_A])
  })

  it('without a change of account, the plan is updated', async () => {
    const app = await openAsA()
    generatePlan.mockResolvedValue(planData)
    const result = await app.recordRunWithSideEffects(runInput)
    expect(result.adaptation.status).toBe('completed')
    expect((await app.contents()).plans).toEqual([['A plan', false], ['A plan (Adapted)', true]])
    expect(await app.db.locationQuality.count()).toBe(1)
  })
})
