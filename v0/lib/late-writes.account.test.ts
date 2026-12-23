import Dexie from 'dexie'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Real storage. The account changes in this tab while something of A is still being saved.
const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const NOW = new Date('2026-12-01T08:00:00.000Z')

const planData = {
  plan: { userId: 1, title: 'new plan of A', startDate: NOW, endDate: NOW, totalWeeks: 1, isActive: true, planType: 'basic' },
  workouts: ['Mon', 'Wed', 'Fri'].map((day) => ({ planId: 0, week: 1, day, type: 'easy', distance: 5, completed: false, scheduledDate: NOW })),
}
vi.mock('@/lib/planGenerator', () => ({
  generatePlan: async () => structuredClone(planData), generateFallbackPlan: async () => structuredClone(planData),
}))

let close = () => {}
let answers: Record<string, () => Promise<Response>> = {}

async function openAsA() {
  vi.resetModules()
  const database = await import('./db')
  const memory = await import('./userMemory')
  const { dbUtils } = await import('./dbUtils')
  close = () => database.resetDatabaseInstance()
  const { db } = database
  const fill = async (name: string) => {
    await db.users.add({ id: 1, name, experience: 'beginner', createdAt: NOW, updatedAt: NOW } as any)
    await db.goals.add({ id: 1, userId: 1, title: `${name} goal`, status: 'active', createdAt: NOW, updatedAt: NOW } as any)
    await db.runs.add({
      id: 1, userId: 1, type: 'easy', distance: 5, duration: 1800, notes: name, completedAt: NOW, createdAt: NOW, importSource: 'garmin',
    } as any)
  }
  await memory.bindLocalDataToAccount(ACCOUNT_A)
  await fill('A')
  let filled = Promise.resolve()
  const switchToB = () => (filled = memory.bindLocalDataToAccount(ACCOUNT_B).then(() => fill('B')))
  const switchDuring = (method: 'createPlan') => {
    const original = dbUtils[method]
    vi.spyOn(dbUtils, method).mockImplementation(async (...args) => {
      const id = await (original as any)(...args)
      void switchToB()
      await new Promise((resolve) => setTimeout(resolve, 100))
      return id
    })
  }
  return { db, dbUtils, switchToB, switchDuring, switched: () => filled }
}

beforeEach(() => {
  answers = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = Object.keys(answers).find((key) => url.startsWith(key))
    return path ? answers[path]!() : new Response(JSON.stringify({ snapshot: null, profileId: null }))
  }))
})

afterEach(async () => {
  close()
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name)
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('a late report of an imported run is not saved into the run of the next account', async () => {
  const tab = await openAsA()
  const { triggerRunReportsForNewGarminRuns } = await import('./garmin/client-sync')
  let answer = (_: Response) => {}
  answers['/api/run-report'] = () => new Promise((resolve) => { answer = resolve })
  await triggerRunReportsForNewGarminRuns(1)
  await tab.switchToB()
  answer(new Response(JSON.stringify({ report: { text: 'about A' }, source: 'ai' })))
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await tab.db.runs.toArray()).map((run) => [run.notes, run.runReport])).toEqual([['B', undefined]])
})

it('runs being imported for one account do not continue into the next', async () => {
  const tab = await openAsA()
  const { mirrorRecentGarminRunsToDexie } = await import('./garmin/client-sync')
  const runs = Array.from({ length: 30 }, (_, i) => ({ source_activity_id: `a-${i}`, type: 'easy', completed_at: NOW.toISOString() }))
  answers['/api/devices/garmin/runs'] = async () => new Response(JSON.stringify({ success: true, runs }))
  const add = tab.db.runs.add.bind(tab.db.runs)
  let writes = 0
  const importing = mirrorRecentGarminRunsToDexie(1)
  while (writes < 200 && (await tab.db.runs.count().catch(() => 0)) < 5) writes += 1
  void add
  const switching = tab.switchToB()
  await importing.catch(() => undefined)
  await switching
  expect((await tab.db.runs.toArray()).map((run) => run.notes)).toEqual(['B'])
})

it.each(['regeneration', 'onboarding'])('a plan being saved by %s stays whole in its own account', async (source) => {
  const tab = await openAsA()
  const user = (await tab.db.users.get(1))!
  tab.switchDuring('createPlan')
  if (source === 'regeneration') {
    const { regenerateTrainingPlan } = await import('./plan-regeneration')
    await regenerateTrainingPlan(1, (await tab.db.goals.get(1))!).catch(() => null)
  } else {
    const { onboardingManager } = await import('./onboardingManager')
    await onboardingManager.generateTrainingPlan(user, {} as any).catch(() => null)
  }
  await tab.switched()
  expect(await tab.db.plans.count()).toBe(0)
  expect(await tab.db.workouts.count()).toBe(0)
  expect((await tab.db.goals.toArray()).map((goal) => [goal.title, goal.planId])).toEqual([['B goal', undefined]])
})
