import Dexie from 'dexie'
import type { Goal, Plan, Route, Run, User, Workout } from '@/lib/db'
import { db } from '@/lib/db'
import { dbUtils } from '@/lib/dbUtils'
import { logger } from '@/lib/logger'
import { SIGNED_OUT_OWNER, USER_MEMORY_OWNER_HEADER } from '@/lib/userMemoryOwner'

const SNAPSHOT_VERSION = 1
const RUN_LIMIT = 200

type UserMemorySummary = {
  name?: string
  goal?: User['goal']
  experience?: User['experience']
  daysPerWeek?: number
  onboardingComplete?: boolean
  activePlanId?: number | null
  workoutsCompleted?: number
  workoutsTotal?: number
  routesCount?: number
  runsCount?: number
  lastRunAt?: string | null
  lastSeenAt?: string
}

export type UserMemorySnapshot = {
  version: number
  user: User
  plan: Plan | null
  workouts: Workout[]
  goals: Goal[]
  runs: Run[]
  routes: Route[]
  capturedAt: string
  summary: UserMemorySummary
}

const isIsoDateString = (value: string): boolean => {
  if (!value || typeof value !== 'string') return false
  if (!value.includes('T')) return false
  const parsed = Date.parse(value)
  return !Number.isNaN(parsed)
}

const reviveDates = <T>(input: T): T => {
  if (Array.isArray(input)) {
    return input.map((item) => reviveDates(item)) as T
  }

  if (!input || typeof input !== 'object') {
    return input
  }

  const result = { ...(input as Record<string, unknown>) }
  for (const [key, value] of Object.entries(result)) {
    if (typeof value === 'string' && (key.endsWith('At') || key.endsWith('Date')) && isIsoDateString(value)) {
      result[key] = new Date(value)
      continue
    }
    if (value && typeof value === 'object') {
      result[key] = reviveDates(value as Record<string, unknown>)
    }
  }

  return result as T
}

const summarizeSnapshot = (user: User, plan: Plan | null, workouts: Workout[], routes: Route[], runs: Run[]): UserMemorySummary => {
  const completedWorkouts = workouts.filter((workout) => workout.completed).length
  const lastRun = runs.find((run) => run.completedAt) ?? null

  return {
    name: user.name,
    goal: user.goal,
    experience: user.experience,
    daysPerWeek: user.daysPerWeek,
    onboardingComplete: user.onboardingComplete,
    activePlanId: plan?.id ?? null,
    workoutsCompleted: completedWorkouts,
    workoutsTotal: workouts.length,
    routesCount: routes.length,
    runsCount: runs.length,
    lastRunAt: lastRun?.completedAt ? new Date(lastRun.completedAt).toISOString() : null,
    lastSeenAt: new Date().toISOString(),
  }
}

export const buildUserMemorySnapshot = async (userId: number): Promise<UserMemorySnapshot | null> => {
  try {
    const user = await db.users.get(userId)
    if (!user) return null

    const plan = await dbUtils.getActivePlan(userId)
    const workouts = plan?.id ? await db.workouts.where('planId').equals(plan.id).toArray() : []
    const goals = await db.goals.where('userId').equals(userId).toArray()
    const routes = await db.routes.toArray()

    const runs = await db.runs
      .where('[userId+completedAt]')
      .between([userId, Dexie.minKey], [userId, Dexie.maxKey])
      .reverse()
      .limit(RUN_LIMIT)
      .toArray()

    const summary = summarizeSnapshot(user, plan, workouts, routes, runs)

    return {
      version: SNAPSHOT_VERSION,
      user,
      plan,
      workouts,
      goals,
      runs,
      routes,
      capturedAt: new Date().toISOString(),
      summary,
    }
  } catch (error) {
    logger.error('[user-memory] Failed to build snapshot:', error)
    return null
  }
}

// Backups exist only for a signed-in account. The local data records the account
// it belongs to, and is uploaded only under that account.
const OWNER_STORAGE_KEY = 'runsmart_memory_owner'
const OWNER_REVISION = 'runsmart_memory_revision'
// Owner recorded while a bind clears or replaces local data. A bind interrupted
// midway leaves it, so the next bind treats the local data as another account's.
const BINDING_OWNER = 'binding'

// Bumped whenever the local data changes owner, so work that started before is dropped.
let ownerGeneration = 0

const readOwner = (): string | null => {
  try {
    return window.localStorage.getItem(OWNER_STORAGE_KEY)
  } catch {
    return null
  }
}

const writeOwner = (owner: string): void => {
  ownerGeneration += 1
  try {
    // Detect A → B → A between snapshot reads even if another tab owns the bind.
    window.localStorage.setItem(OWNER_REVISION, crypto.randomUUID())
    window.localStorage.setItem(OWNER_STORAGE_KEY, owner)
    for (const key of ['device_migration_complete', 'initial_sync_complete', 'last_sync_timestamp',
      'initial_sync_timestamp', 'migration_timestamp', 'linked_profile_id']) {
      window.localStorage.removeItem(key)
    }
  } catch (error) {
    logger.warn('[user-memory] Failed to write localStorage:', error)
    throw error
  }
}

/** The account (Supabase user id or SIGNED_OUT_OWNER) that owns the local data, or null if unbound. */
export const getLocalDataOwner = (): string | null => (typeof window === 'undefined' ? null : readOwner())

/** A check that turns false once the local data changes owner. Long local writes test it before each write. */
export const captureLocalDataGuard = (expectedOwner?: string): (() => boolean) => {
  const generation = ownerGeneration
  const owner = getLocalDataOwner()
  if (owner === BINDING_OWNER || (expectedOwner !== undefined && owner !== expectedOwner)) return () => false
  if (typeof window === 'undefined') return () => generation === ownerGeneration
  try {
    const revision = window.localStorage.getItem(OWNER_REVISION)
    return () => {
      try {
        return generation === ownerGeneration && getLocalDataOwner() === owner &&
          window.localStorage.getItem(OWNER_REVISION) === revision
      } catch {
        return false
      }
    }
  } catch {
    return () => false
  }
}

const ownerHeaders = (owner: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  [USER_MEMORY_OWNER_HEADER]: owner,
})

/** Uploads the local snapshot as `owner`'s backup. Signed out, nothing is uploaded. */
export const syncUserMemory = async (userId: number, owner: string): Promise<void> => {
  if (typeof window === 'undefined' || owner === SIGNED_OUT_OWNER) return
  const current = captureLocalDataGuard(owner)
  if (!current()) return
  const snapshot = await buildUserMemorySnapshot(userId)
  if (!snapshot) return

  // The account changed while the snapshot was read: it belongs to the previous one.
  if (!current()) return

  try {
    const response = await fetch('/api/user-memory', {
      method: 'PUT',
      headers: ownerHeaders(owner),
      body: JSON.stringify({ snapshot }),
    })
    if (!response.ok) logger.warn('[user-memory] Sync failed:', response.status)
  } catch (error) {
    logger.error('[user-memory] Sync request failed:', error)
  }
}

// The signed-in account's backup ({ snapshot: null } when it has none), or null on failure.
const fetchBackup = async (owner: string): Promise<{ snapshot: UserMemorySnapshot | null } | null> => {
  try {
    const response = await fetch('/api/user-memory', {
      method: 'GET',
      headers: ownerHeaders(owner),
      cache: 'no-store',
    })
    if (!response.ok) return null

    const payload = await response.json()
    return { snapshot: (payload?.snapshot as UserMemorySnapshot | null) ?? null }
  } catch (error) {
    logger.warn('[user-memory] Restore request failed:', error)
    return null
  }
}

const writeSnapshotToLocal = async (snapshot: UserMemorySnapshot): Promise<User> => {
  const restoredUser = reviveDates(snapshot.user)

  await db.transaction('rw', [db.users, db.plans, db.workouts, db.goals, db.runs, db.routes], async () => {
    await db.users.put(restoredUser)

    if (snapshot.plan) {
      await db.plans.put(reviveDates(snapshot.plan))
    }

    if (snapshot.workouts?.length) {
      await db.workouts.bulkPut(snapshot.workouts.map((workout) => reviveDates(workout)))
    }

    if (snapshot.goals?.length) {
      await db.goals.bulkPut(snapshot.goals.map((goal) => reviveDates(goal)))
    }

    if (snapshot.runs?.length) {
      await db.runs.bulkPut(snapshot.runs.map((run) => reviveDates(run)))
    }

    if (snapshot.routes?.length) {
      await db.routes.bulkPut(snapshot.routes.map((route) => reviveDates(route)))
    }
  })

  return restoredUser
}

const bindOnce = async (sessionOwner: string, isCurrent: () => boolean): Promise<boolean> => {
  // An inaccessible owner marker is not proof that a database is unowned.
  const localOwner = window.localStorage.getItem(OWNER_STORAGE_KEY)
  const signedIn = sessionOwner !== SIGNED_OUT_OWNER
  const hasLocalUser = (await db.users.count()) > 0
  if (!isCurrent()) return false

  // Same owner: done, unless a signed-in account's local data is gone.
  if (localOwner === sessionOwner && (!signedIn || hasLocalUser)) return true

  const localWasSignedOut = localOwner === null || localOwner === SIGNED_OUT_OWNER
  if (!localWasSignedOut && localOwner !== sessionOwner) {
    writeOwner(BINDING_OWNER)
    await dbUtils.clearDatabase()
    if (!isCurrent()) return false
  }

  if (!signedIn) {
    writeOwner(SIGNED_OUT_OWNER)
    return true
  }

  const backup = await fetchBackup(sessionOwner)
  if (!backup || !isCurrent()) return false

  if (backup.snapshot?.user) {
    writeOwner(BINDING_OWNER)
    await dbUtils.clearDatabase()
    if (!isCurrent()) return false
    await writeSnapshotToLocal(backup.snapshot)
    if (!isCurrent()) return false
  }
  writeOwner(sessionOwner)
  return true
}

let localWriteQueue: Promise<unknown> = Promise.resolve()
let latestBindRequest = 0

const enqueueLocalWrite = <T>(write: () => Promise<T>): Promise<T> => {
  // The database is shared by tabs. Hold the same origin-wide lock across
  // the entire bind (including restore) and every guarded sync mutation.
  const run = localWriteQueue.then(async (): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      return await navigator.locks.request('coachrunner-local-account', write)
    }
    return write()
  })
  localWriteQueue = run.catch(() => undefined)
  return run
}

/** Check ownership after earlier binds finish, then keep another bind from replacing the data during this write. */
export const writeForCurrentLocalData = (
  isCurrent: () => boolean,
  write: () => Promise<unknown>,
): Promise<boolean> =>
  enqueueLocalWrite(async () => {
    if (!isCurrent()) return false
    await write()
    return true
  })

/**
 * Binds the local data to the session's account before any upload. Returns true
 * once uploads for `sessionOwner` are safe; false leaves uploads off (network
 * error, or a newer bind superseded this one). Binds run one at a time, and a bind
 * that is no longer the latest stops before its next local write.
 *   - Signed out: no backup is read or written. Local data of an account is cleared.
 *   - Signed in: the account's backup, if any, replaces the local data; with no
 *     backup, local data used while signed out becomes the account's.
 *   - Another account's local data is cleared first, so it is never uploaded here.
 */
export const bindLocalDataToAccount = (sessionOwner: string): Promise<boolean> => {
  if (typeof window === 'undefined') return Promise.resolve(false)

  const request = ++latestBindRequest
  const isCurrent = () => request === latestBindRequest
  return enqueueLocalWrite(() => (isCurrent() ? bindOnce(sessionOwner, isCurrent) : Promise.resolve(false)))
}
