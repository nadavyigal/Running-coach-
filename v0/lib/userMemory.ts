import Dexie from 'dexie'
import type { Goal, Plan, Route, Run, User, Workout } from '@/lib/db'
import { db, openLocalDatabase, RunSmartDB, suspendDatabase } from '@/lib/db'
import { dbUtils } from '@/lib/dbUtils'
import { claimDatabase, DATABASE_STORAGE_KEY, findDatabase, hasAccountDatabase, registerOldDatabase } from '@/lib/localDatabases'
import { logger } from '@/lib/logger'
import { DATABASE } from '@/lib/constants'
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

// Backups exist only for a signed-in account. Each account has its own local
// database (lib/localDatabases.ts); a tab opens one at a time, and an account change
// closes it before the next one opens. Nothing local is deleted.

// The account whose data this browser opened last.
const OWNER_STORAGE_KEY = 'runsmart_memory_owner'
// `capturedAt` of the backup an account's local data last matched.
const syncedKey = (owner: string) => `runsmart_memory_synced:${owner}`

// Account data that lives in localStorage. It moves aside with its database.
const ACCOUNT_ITEMS = ['onboarding-complete', 'user-data', 'running-shoes', 'active_recording_checkpoint', 'offline_data']
const ACCOUNT_ITEM_PREFIXES = ['weeklyRecap_', 'morning-checkin:auto-prompt:', 'runsmart.garmin-first-aha.seen.']
const SYNC_CHECKPOINTS = ['device_migration_complete', 'initial_sync_complete', 'last_sync_timestamp',
  'initial_sync_timestamp', 'migration_timestamp', 'linked_profile_id', 'plan_workout_sync_complete_v2']

// Per tab: whose data is open here. The generation changes whenever that changes.
let boundOwner: string | null = null
let ownerGeneration = 0

/** The account (Supabase user id or SIGNED_OUT_OWNER) whose data is open in this tab, or null. */
export const getLocalDataOwner = (): string | null => boundOwner

/** A check that turns false once this tab's data changes owner. Long local writes test it before each write. */
export const captureLocalDataGuard = (expectedOwner?: string): (() => boolean) => {
  const generation = ownerGeneration
  if (expectedOwner !== undefined && boundOwner !== expectedOwner) return () => false
  return () => generation === ownerGeneration
}

/** Closes this tab's data unless it already belongs to `nextOwner`. A successful bind opens it again. */
export const suspendLocalData = (nextOwner: string | null): void => {
  if (typeof window === 'undefined' || (nextOwner !== null && boundOwner === nextOwner)) return
  boundOwner = null
  ownerGeneration += 1
  suspendDatabase()
}

/** Applies localStorage changes in order; null removes a key. On failure everything is put back. */
const changeStorage = (changes: Array<[key: string, value: string | null]>): void => {
  const storage = window.localStorage
  const before = new Map(changes.map(([key]) => [key, storage.getItem(key)]))
  const apply = ([key, value]: [string, string | null]) =>
    value === null ? storage.removeItem(key) : storage.setItem(key, value)
  try {
    changes.forEach(apply)
  } catch (error) {
    // Remove first, so there is room for the old values.
    for (const key of before.keys()) storage.removeItem(key)
    before.forEach((value, key) => apply([key, value]))
    throw error
  }
}

/** Opens `name` as `owner`'s data in this tab. No awaits: other code sees the old account or the new one. */
const openAs = (owner: string, name: string): void => {
  const storage = window.localStorage
  const previous = storage.getItem(DATABASE_STORAGE_KEY) ?? DATABASE.NAME
  suspendLocalData(null)

  const changes: Array<[string, string | null]> = []
  if (previous !== name) {
    // First: from here a tab still on `previous` sets its own items aside (accountItemKey).
    changes.push([DATABASE_STORAGE_KEY, name])
    const keys = Object.keys(storage)
    const isAccountItem = (key: string) =>
      ACCOUNT_ITEMS.includes(key) || ACCOUNT_ITEM_PREFIXES.some((prefix) => key.startsWith(prefix))
    const suffix = `::${name}`
    // Remove before set: a long GPS checkpoint may not fit twice.
    const move = (from: string, to: string) => changes.push([from, null], [to, storage.getItem(from)])
    keys.filter((key) => isAccountItem(key) && !key.includes('::')).forEach((key) => move(key, `${key}::${previous}`))
    keys.filter((key) => key.endsWith(suffix)).forEach((key) => move(key, key.slice(0, -suffix.length)))
  }
  if (storage.getItem(OWNER_STORAGE_KEY) !== owner) {
    SYNC_CHECKPOINTS.forEach((key) => changes.push([key, null]))
    changes.push([OWNER_STORAGE_KEY, owner])
  }
  changeStorage(changes)
  if (previous !== name) window.sessionStorage.removeItem('recording_recovery')

  boundOwner = owner
  openLocalDatabase(name)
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
  // If the account changed while the snapshot was read, drop it.
  if (!snapshot || !current()) return

  try {
    const response = await fetch('/api/user-memory', {
      method: 'PUT',
      headers: ownerHeaders(owner),
      body: JSON.stringify({ snapshot }),
    })
    if (response.ok) window.localStorage.setItem(syncedKey(owner), snapshot.capturedAt)
    else logger.warn('[user-memory] Sync failed:', response.status)
  } catch (error) {
    logger.error('[user-memory] Sync request failed:', error)
  }
}

type Backup = { snapshot: UserMemorySnapshot | null; profileId: string | null }

// The signed-in account's backup ({ snapshot: null } when it has none), or null on failure.
const fetchBackup = async (owner: string): Promise<Backup | null> => {
  try {
    const response = await fetch('/api/user-memory', {
      method: 'GET',
      headers: ownerHeaders(owner),
      cache: 'no-store',
    })
    if (!response.ok) return null

    const payload = await response.json()
    return {
      snapshot: payload?.snapshot?.user ? (payload.snapshot as UserMemorySnapshot) : null,
      profileId: payload?.profileId ?? null,
    }
  } catch (error) {
    logger.warn('[user-memory] Restore request failed:', error)
    return null
  }
}

type Row = Record<string, any>
const BACKED_UP = ['plans', 'workouts', 'goals', 'runs', 'routes'] as const
const REFERENCES = {
  plans: ['planId'], workouts: ['workoutId'], goals: ['goalId'], routes: ['routeId'],
  runs: ['runId', 'contributingActivityId'],
} as const

/**
 * Adds a backup to the account's own database, in one transaction. A backup row
 * replaces the local row that is the same record. If another browser gave the same
 * id to a different record, the local one moves to a new id and keeps its links.
 */
const mergeBackup = async (name: string, snapshot: UserMemorySnapshot): Promise<void> => {
  const user = reviveDates(snapshot.user)
  const incoming: Record<(typeof BACKED_UP)[number], Row[]> = {
    plans: snapshot.plan ? [reviveDates(snapshot.plan)] : [],
    workouts: reviveDates(snapshot.workouts ?? []),
    goals: reviveDates(snapshot.goals ?? []),
    runs: reviveDates(snapshot.runs ?? []),
    routes: reviveDates(snapshot.routes ?? []),
  }
  const createdAt = (row: Row) => (row.createdAt ? new Date(row.createdAt).getTime() : null)

  const store = new RunSmartDB(name)
  try {
    await store.transaction('rw', store.tables, async () => {
      const newIds: Array<{ fields: readonly string[]; ids: Map<number, number> }> = []

      for (const table of BACKED_UP) {
        const rows = store.table<Row, number>(table)
        const ids = new Map<number, number>()
        const lastId = ((await rows.toCollection().primaryKeys()) as number[])
          .concat(incoming[table].map((row) => row.id ?? 0))
          .reduce((max, id) => Math.max(max, id), 0)
        for (const row of incoming[table]) {
          const local = row.id === undefined ? undefined : await rows.get(row.id)
          if (!local || createdAt(local) === createdAt(row)) continue
          const id = lastId + ids.size + 1
          await rows.delete(row.id)
          await rows.add({ ...local, id })
          ids.set(row.id, id)
        }
        if (ids.size) newIds.push({ fields: REFERENCES[table], ids })
      }

      const renumberUser = (await store.users.toCollection().primaryKeys()).some((id) => id !== user.id)
      if (newIds.length || renumberUser) {
        for (const table of store.tables) {
          if (table.name === 'users') continue
          await table.toCollection().modify((row: Row) => {
            if (renumberUser && 'userId' in row) row.userId = user.id
            for (const { fields, ids } of newIds) {
              for (const field of fields) if (ids.has(row[field])) row[field] = ids.get(row[field])
            }
          })
        }
      }

      if (renumberUser) await store.users.clear()
      await store.users.put(user)
      if (incoming.plans.length) {
        await store.plans.toCollection().modify((plan) => { plan.isActive = false })
      }
      for (const table of BACKED_UP) await store.table(table).bulkPut(incoming[table])
    })
  } finally {
    store.close()
  }
}

const bindOnce = async (sessionOwner: string, isCurrent: () => boolean): Promise<boolean> => {
  if (boundOwner === sessionOwner && (await db.users.count()) > 0) return isCurrent()

  await registerOldDatabase(sessionOwner === SIGNED_OUT_OWNER ? null : sessionOwner)
  const own = await findDatabase(sessionOwner)
  if (!isCurrent()) return false

  if (sessionOwner === SIGNED_OUT_OWNER) {
    const name = own?.name ?? (await claimDatabase(SIGNED_OUT_OWNER))
    if (!isCurrent()) return false
    openAs(SIGNED_OUT_OWNER, name)
    return true
  }

  // Still the account this browser used last, with its data here: no request, so it opens offline.
  if (own?.hasUser && window.localStorage.getItem(OWNER_STORAGE_KEY) === sessionOwner) {
    openAs(sessionOwner, own.name)
    return true
  }

  const backup = await fetchBackup(sessionOwner)
  if (!backup || !isCurrent()) return false
  const name = own?.name ?? (await claimDatabase(sessionOwner, {
    profileId: backup.profileId,
    hasBackup: backup.snapshot !== null,
  }))

  if (backup.snapshot) {
    // Unchanged since this browser last matched it: local data is the same or newer.
    const upToDate = own?.hasUser &&
      window.localStorage.getItem(syncedKey(sessionOwner)) === backup.snapshot.capturedAt
    if (!upToDate) {
      await mergeBackup(name, backup.snapshot)
      window.localStorage.setItem(syncedKey(sessionOwner), backup.snapshot.capturedAt)
    }
  }
  if (!isCurrent()) return false
  openAs(sessionOwner, name)
  return true
}

// Binds and guarded writes in this tab run one at a time. Other tabs need no lock:
// they have their own open database, and claims and merges are single transactions.
let localWriteQueue: Promise<unknown> = Promise.resolve()

const enqueueLocalWrite = <T>(write: () => Promise<T>): Promise<T> => {
  const run = localWriteQueue.then(write)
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

let requestedOwner: string | null = null
let ownerRequest = 0

/**
 * Opens the session account's own local data, before any read or upload. Returns
 * true once uploads for `sessionOwner` are safe; false (network or storage error, or
 * a newer bind for another account) leaves the data closed and uploads off.
 *   - Signed out: the signed-out data of this browser. No backup is read or written.
 *   - Signed in: the account's data, brought up to date with its backup. With no
 *     backup and no data here, data used while signed out becomes the account's.
 */
export const bindLocalDataToAccount = (sessionOwner: string): Promise<boolean> => {
  if (typeof window === 'undefined') return Promise.resolve(false)

  if (requestedOwner !== sessionOwner) {
    requestedOwner = sessionOwner
    ownerRequest += 1
  }
  const request = ownerRequest
  const isCurrent = () => request === ownerRequest
  return enqueueLocalWrite(async () => {
    if (!isCurrent()) return false
    try {
      return await bindOnce(sessionOwner, isCurrent)
    } catch (error) {
      logger.error('[user-memory] Could not open the local data:', error)
      return false
    }
  })
}

/**
 * For when the session cannot be checked (offline): opens the data this browser used
 * last, so a run can still be recorded. Nobody signed out since, and nothing uploads.
 */
export const resumeLastLocalData = async (): Promise<boolean> => {
  if (typeof window === 'undefined') return false
  await registerOldDatabase()
  const lastOwner = window.localStorage.getItem(OWNER_STORAGE_KEY)
  // First start after the update: old data here may be an account's. Opening the empty
  // signed-out data instead would look like a loss, so wait until the session is known.
  if (!lastOwner && (await hasAccountDatabase())) return false
  const owner = lastOwner ?? SIGNED_OUT_OWNER
  if (owner === SIGNED_OUT_OWNER) return bindLocalDataToAccount(owner)
  const own = await findDatabase(owner)
  return own?.hasUser ? bindLocalDataToAccount(owner) : false
}

/** Calls back when another tab opened a different account than the one open here. */
export const onAccountChangedInAnotherTab = (changed: () => void): (() => void) => {
  const listener = (event: StorageEvent) => {
    if (event.key === OWNER_STORAGE_KEY && event.newValue && boundOwner && event.newValue !== boundOwner) changed()
  }
  window.addEventListener('storage', listener)
  return () => window.removeEventListener('storage', listener)
}
