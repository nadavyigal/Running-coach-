import Dexie from 'dexie'
import type { Goal, Plan, Route, Run, User, Workout } from '@/lib/db'
import { db } from '@/lib/db'
import { dbUtils } from '@/lib/dbUtils'
import { logger } from '@/lib/logger'
import {
  NO_BACKUP_BASE,
  SIGNED_OUT_OWNER,
  USER_MEMORY_BASE_HEADER,
  USER_MEMORY_KEY_HEADER,
  USER_MEMORY_KEY_PATTERN,
  USER_MEMORY_OWNER_HEADER,
  legacyProofInput,
} from '@/lib/userMemoryKey'

const DEVICE_ID_KEY = 'runsmart_device_id'
const MEMORY_KEY_STORAGE_KEY = 'runsmart_user_memory_key'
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

export const getDeviceId = (): string | null => {
  if (typeof window === 'undefined') return null

  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY)
    if (existing) return existing

    const generated = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`
    window.localStorage.setItem(DEVICE_ID_KEY, generated)
    return generated
  } catch (error) {
    logger.warn('[user-memory] Failed to access localStorage for device ID:', error)
    return null
  }
}

// Secret that proves ownership of a signed-out backup (see app/api/user-memory/route.ts).
// Used only for that route, never sent in a URL. No weak fallback: without
// crypto.getRandomValues there is no signed-out backup.
export const getUserMemoryKey = (): string | null => {
  if (typeof window === 'undefined') return null

  try {
    const existing = window.localStorage.getItem(MEMORY_KEY_STORAGE_KEY)
    if (existing && USER_MEMORY_KEY_PATTERN.test(existing)) return existing

    if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') return null
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    const generated = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    window.localStorage.setItem(MEMORY_KEY_STORAGE_KEY, generated)
    return generated
  } catch (error) {
    logger.warn('[user-memory] Failed to access localStorage for backup key:', error)
    return null
  }
}

// Signed-in requests are identified by the Supabase session cookie, which a
// same-origin fetch sends on its own. The key header covers signed-out use.
const userMemoryHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const memoryKey = getUserMemoryKey()
  if (memoryKey) headers[USER_MEMORY_KEY_HEADER] = memoryKey
  return headers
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

const OWNER_STORAGE_KEY = 'runsmart_memory_owner'
const BASE_STORAGE_KEY = 'runsmart_memory_base'
const LEGACY_CLAIM_DONE_KEY = 'runsmart_memory_legacy_claim_done'
// Owner recorded while a bind clears or replaces local data. A bind interrupted
// midway leaves it, so the next bind treats the local data as another account's.
const BINDING_OWNER = 'binding'

// Bumped whenever the local data changes owner, so work that started before is dropped.
let ownerGeneration = 0

const readStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeStorage = (key: string, value: string | null): void => {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch (error) {
    logger.warn('[user-memory] Failed to write localStorage:', error)
  }
}

/** The account (Supabase user id or SIGNED_OUT_OWNER) that owns the local data, or null if unbound. */
export const getLocalDataOwner = (): string | null =>
  typeof window === 'undefined' ? null : readStorage(OWNER_STORAGE_KEY)

/** A check that turns false once the local data changes owner. Long local writes test it before each write. */
export const captureLocalDataGuard = (): (() => boolean) => {
  const generation = ownerGeneration
  return () => generation === ownerGeneration
}

const markLocalDataBinding = (): void => {
  ownerGeneration += 1
  writeStorage(OWNER_STORAGE_KEY, BINDING_OWNER)
  writeStorage(BASE_STORAGE_KEY, null)
}

const bindLocalData = (owner: string, base: string | null): void => {
  ownerGeneration += 1
  writeStorage(OWNER_STORAGE_KEY, owner)
  writeStorage(BASE_STORAGE_KEY, base)
}

// Clearing local data also replaces the signed-out backup key, so a signed-out
// backup from before the clear cannot be claimed into the next account.
const clearLocalData = async (): Promise<void> => {
  await dbUtils.clearDatabase()
  writeStorage(MEMORY_KEY_STORAGE_KEY, null)
}

/**
 * Uploads the local snapshot for `owner`. Resolves true when the server refused
 * the stored base as stale: the base is then cleared and the caller must bind
 * again, which restores the newer account backup before uploads resume.
 */
export const syncUserMemory = async (userId: number, owner: string): Promise<boolean> => {
  if (typeof window === 'undefined') return false
  if (getLocalDataOwner() !== owner) return false

  const generation = ownerGeneration
  // Captured before the snapshot is read, so a write by another tab in between is refused.
  const base = owner === SIGNED_OUT_OWNER ? null : readStorage(BASE_STORAGE_KEY)
  if (owner !== SIGNED_OUT_OWNER && !base) return false

  const snapshot = await buildUserMemorySnapshot(userId)
  if (!snapshot) return false

  // The account changed while the snapshot was read: it belongs to the previous one.
  if (generation !== ownerGeneration || getLocalDataOwner() !== owner) return false

  const headers = { ...userMemoryHeaders(), [USER_MEMORY_OWNER_HEADER]: owner }
  if (base) headers[USER_MEMORY_BASE_HEADER] = base

  try {
    const response = await fetch('/api/user-memory', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ snapshot }),
    })
    const payload = await response.json().catch(() => null)

    if (!response.ok) {
      logger.warn('[user-memory] Sync failed:', payload?.code ?? response.status)
      const staleBase =
        payload?.code === 'BACKUP_NOT_RESTORED' &&
        generation === ownerGeneration &&
        readStorage(BASE_STORAGE_KEY) === base
      if (staleBase) writeStorage(BASE_STORAGE_KEY, null)
      return staleBase
    }

    if (typeof payload?.updatedAt === 'string' && generation === ownerGeneration) {
      writeStorage(BASE_STORAGE_KEY, payload.updatedAt)
    }
  } catch (error) {
    logger.error('[user-memory] Sync request failed:', error)
  }
  return false
}

type StoredBackup = { snapshot: UserMemorySnapshot | null; updatedAt: string | null }

const fetchBackup = async (owner?: string): Promise<StoredBackup | null> => {
  try {
    const response = await fetch('/api/user-memory', {
      method: 'GET',
      headers: owner ? { ...userMemoryHeaders(), [USER_MEMORY_OWNER_HEADER]: owner } : userMemoryHeaders(),
      cache: 'no-store',
    })
    if (!response.ok) return null

    const payload = await response.json()
    return {
      snapshot: (payload?.snapshot as UserMemorySnapshot | null) ?? null,
      updatedAt: typeof payload?.updatedAt === 'string' ? payload.updatedAt : null,
    }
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

export const restoreUserMemory = async (): Promise<User | null> => {
  if (typeof window === 'undefined') return null

  const backup = await fetchBackup()
  if (!backup?.snapshot?.user) return null

  try {
    return await writeSnapshotToLocal(backup.snapshot)
  } catch (error) {
    logger.warn('[user-memory] Restore failed:', error)
    return null
  }
}

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const legacyProofs = async (): Promise<string[]> => {
  try {
    const users = await db.users.toArray()
    const inputs = users.map((user) => legacyProofInput(user)).filter((input): input is string => Boolean(input))
    return await Promise.all(inputs.slice(0, 10).map(sha256Hex))
  } catch (error) {
    logger.warn('[user-memory] Could not build the legacy backup proof:', error)
    return []
  }
}

// Sign-in claim (POST /api/user-memory): moves this browser's signed-out backup, or
// once per browser its legacy device-id backup, into the account if it has none.
// The legacy claim also proves that this browser holds the local user the legacy
// backup was built from.
const claimBackup = async (owner: string): Promise<{ claimed: string | null; updatedAt?: string } | null> => {
  const legacyDeviceId = readStorage(LEGACY_CLAIM_DONE_KEY) ? null : readStorage(DEVICE_ID_KEY)
  const proofs = legacyDeviceId ? await legacyProofs() : []

  try {
    const response = await fetch('/api/user-memory', {
      method: 'POST',
      headers: { ...userMemoryHeaders(), [USER_MEMORY_OWNER_HEADER]: owner },
      body: JSON.stringify(legacyDeviceId && proofs.length > 0 ? { legacyDeviceId, legacyProofs: proofs } : {}),
    })
    if (!response.ok) return null

    writeStorage(LEGACY_CLAIM_DONE_KEY, '1')
    const payload = await response.json()
    return {
      claimed: typeof payload?.claimed === 'string' ? payload.claimed : null,
      ...(typeof payload?.updatedAt === 'string' ? { updatedAt: payload.updatedAt } : {}),
    }
  } catch (error) {
    logger.warn('[user-memory] Claim request failed:', error)
    return null
  }
}

const bindOnce = async (sessionOwner: string, isCurrent: () => boolean): Promise<boolean> => {
  const localOwner = getLocalDataOwner()
  const signingIntoAccount = sessionOwner !== SIGNED_OUT_OWNER
  const hasLocalUser = (await db.users.count()) > 0
  if (!isCurrent()) return false

  // Same owner: done, unless its local data is gone or an account's base is unknown.
  if (localOwner === sessionOwner && hasLocalUser && (!signingIntoAccount || readStorage(BASE_STORAGE_KEY))) {
    return true
  }

  const localWasSignedOut = localOwner === null || localOwner === SIGNED_OUT_OWNER
  if (!localWasSignedOut && localOwner !== sessionOwner) {
    markLocalDataBinding()
    await clearLocalData()
    if (!isCurrent()) return false
  }

  if (!signingIntoAccount) {
    // A signed-out browser whose local data is gone gets its signed-out backup back.
    // Offline, it stays signed out without one rather than blocking.
    if (localWasSignedOut && !hasLocalUser) {
      const backup = await fetchBackup(SIGNED_OUT_OWNER)
      if (!isCurrent()) return false
      if (backup?.snapshot?.user) {
        markLocalDataBinding()
        await dbUtils.clearDatabase()
        if (!isCurrent()) return false
        await writeSnapshotToLocal(backup.snapshot)
        if (!isCurrent()) return false
      }
    }
    bindLocalData(SIGNED_OUT_OWNER, null)
    return true
  }

  if (localWasSignedOut) {
    const claim = await claimBackup(sessionOwner)
    if (!claim || !isCurrent()) return false
    // A claim keeps this browser's local data; with none left, the claimed backup is restored below.
    if (claim.claimed && claim.updatedAt && hasLocalUser) {
      bindLocalData(sessionOwner, claim.updatedAt)
      return true
    }
  }

  const backup = await fetchBackup(sessionOwner)
  if (!backup || !isCurrent()) return false

  if (backup.snapshot?.user) {
    markLocalDataBinding()
    await dbUtils.clearDatabase()
    if (!isCurrent()) return false
    await writeSnapshotToLocal(backup.snapshot)
    if (!isCurrent()) return false
  }
  bindLocalData(sessionOwner, backup.updatedAt ?? NO_BACKUP_BASE)
  return true
}

let bindQueue: Promise<unknown> = Promise.resolve()
let latestBindRequest = 0

/**
 * Binds the local data to the session's account before any upload. Returns true
 * once uploads for `sessionOwner` are safe; false leaves uploads off (network
 * error, or a newer bind superseded this one). Binds run one at a time, and a bind
 * that is no longer the latest stops before its next local write.
 *   - Same owner: nothing to do, unless its local data is gone (restored from its
 *     backup) or an account's base is unknown.
 *   - Signed out to an account (sign-in): claim this browser's backup into the
 *     account if it has none; otherwise the account backup replaces local data.
 *   - One account to another, or to signed out: local data is cleared first, then
 *     the new account's backup (if any) is restored.
 */
export const bindLocalDataToAccount = (sessionOwner: string): Promise<boolean> => {
  if (typeof window === 'undefined') return Promise.resolve(false)

  const request = ++latestBindRequest
  const isCurrent = () => request === latestBindRequest
  const run = bindQueue.then(() => (isCurrent() ? bindOnce(sessionOwner, isCurrent) : false))
  bindQueue = run.catch(() => undefined)
  return run
}
