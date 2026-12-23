import Dexie from 'dexie'
import type { Goal, Plan, Route, Run, User, Workout } from '@/lib/db'
import { db, openLocalDatabase, RunSmartDB, suspendDatabase } from '@/lib/db'
import { dbUtils } from '@/lib/dbUtils'
import {
  claimDatabase, claimProvenDatabase, DATABASE_STORAGE_KEY, findDatabase, hasAccountDatabase, registerOldDatabase,
} from '@/lib/localDatabases'
import { logger } from '@/lib/logger'
import { DATABASE } from '@/lib/constants'
import { isRunInProgress, onRunInProgressChange } from '@/lib/runInProgress'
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
// Changes when a tab merged a backup into an account's data: other tabs on it start again.
const MERGED_STORAGE_KEY = 'runsmart_memory_merged'
// `capturedAt` of the backup an account's local data last matched.
const syncedKey = (owner: string) => `runsmart_memory_synced:${owner}`

// Account data that lives in localStorage. It moves aside with its database.
const ACCOUNT_ITEMS = ['onboarding-complete', 'user-data', 'running-shoes', 'active_recording_checkpoint', 'offline_data']
const ACCOUNT_ITEM_PREFIXES = ['weeklyRecap_', 'morning-checkin:auto-prompt:', 'runsmart.garmin-first-aha.seen.']
const SYNC_CHECKPOINTS = ['device_migration_complete', 'initial_sync_complete', 'last_sync_timestamp',
  'initial_sync_timestamp', 'migration_timestamp', 'linked_profile_id', 'plan_workout_sync_complete_v2']

// Without these the next cloud sync sends every row, not only the changed ones.
const RESYNC_KEYS = ['last_sync_timestamp', 'plan_workout_sync_complete_v2']

// Per tab: whose data is open here. The generation changes whenever that changes.
let boundOwner: string | null = null
let ownerGeneration = 0
// True once the account's backup is part of the open data. Until then nothing uploads,
// or an old local copy could replace a newer backup.
let backupMerged = false

/** The account (Supabase user id or SIGNED_OUT_OWNER) whose data is open in this tab, or null. */
export const getLocalDataOwner = (): string | null => boundOwner

/** True if `owner`'s data is open here and its backup is merged, so uploading it is safe. */
export const canUploadLocalData = (owner: string): boolean =>
  owner !== SIGNED_OUT_OWNER && boundOwner === owner && backupMerged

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
  backupMerged = false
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
const openAs = (owner: string, name: string, merged: boolean): void => {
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
  backupMerged = merged
  restartAfterRun = false
  openLocalDatabase(name)
}

/**
 * Records a sign-out before the page reloads. Without it, a next start that cannot
 * check the session would open the data of the account that just signed out.
 */
export const rememberSignedOut = (): void =>
  changeStorage([
    ...SYNC_CHECKPOINTS.map((key): [string, null] => [key, null]),
    [OWNER_STORAGE_KEY, SIGNED_OUT_OWNER],
  ])

/** Clears localStorage, except what other accounts have set aside and whose data is whose. */
export const clearAccountItems = (): void =>
  Object.keys(window.localStorage)
    .filter((key) => !key.includes('::') && !key.startsWith('runsmart_memory_'))
    .forEach((key) => window.localStorage.removeItem(key))

const ownerHeaders = (owner: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  [USER_MEMORY_OWNER_HEADER]: owner,
})

/** Uploads the local snapshot as `owner`'s backup. Signed out, nothing is uploaded. */
export const syncUserMemory = async (userId: number, owner: string): Promise<void> => {
  if (typeof window === 'undefined' || !canUploadLocalData(owner)) return
  const current = captureLocalDataGuard(owner)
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
type BackedUp = (typeof BACKED_UP)[number]
const REFERENCES: Record<BackedUp, readonly string[]> = {
  plans: ['planId'], workouts: ['workoutId'], goals: ['goalId'], routes: ['routeId'],
  runs: ['runId', 'contributingActivityId'],
}

const time = (value: unknown): number => (value ? new Date(value as string | Date).getTime() || 0 : 0)
const changedAt = (row: Row): number => time(row.updatedAt ?? row.createdAt)

// The same record has the same key in every browser: its first id and creation time. A row
// that a merge moves to another id remembers this key.
const rowKey = (row: Row): string => row.originKey ?? `${row.id} ${time(row.createdAt)}`

// Built-in routes and imported runs are created by each browser on its own, so the same
// one has another id and creation time there. This names it; undefined for other rows.
const sharedName = (row: Row): string | undefined => {
  if (row.importRequestId) return `${row.importSource}:${row.importRequestId}`
  return row.createdBy === 'system' && row.name ? `route:${row.name}` : undefined
}

/**
 * Making a plan new again removes all its workouts and adds others. Open workouts from
 * before that must go from both sides: together they would double the training.
 * Completed ones stay as history, and take the place of the new workout of that day,
 * except where one side already has both.
 */
const replacedWorkouts = (local: Row[], backup: Row[], replacedAt: number): Set<Row> => {
  const day = (row: Row) => new Date(row.scheduledDate).toDateString()
  const isOld = (row: Row) => time(row.createdAt) < replacedAt
  const all = [...local, ...backup]
  const done = new Set(all.filter((row) => row.completed).map(rowKey))
  const removed = new Set(all.filter((row) => isOld(row) && !done.has(rowKey(row))))
  for (const [side, other] of [[local, backup], [backup, local]] as const) {
    const known = new Set(side.map(rowKey))
    const doneDays = new Set(other.filter((row) => row.completed && isOld(row) && !known.has(rowKey(row))).map(day))
    side.filter((row) => !isOld(row) && !done.has(rowKey(row)) && doneDays.has(day(row))).forEach((row) => removed.add(row))
  }
  return removed
}

// Plans changed before `workoutsReplacedAt` existed: the side whose oldest workout is newer replaced them.
const guessReplacedAt = (local: Row[], backup: Row[]): number => {
  const start = (rows: Row[]) => rows.reduce((min, row) => Math.min(min, time(row.createdAt)), Infinity)
  if (!local.length || !backup.length || start(local) === start(backup)) return 0
  return Math.max(start(local), start(backup))
}

/**
 * Adds a backup to the account's own database, in one transaction. Of the same
 * record, the version changed last stays. If another browser gave the same id to a
 * different record, the local one moves to a new id and keeps its links.
 * Returns true if local rows got new ids.
 */
const mergeBackup = async (name: string, snapshot: UserMemorySnapshot): Promise<boolean> => {
  const user = reviveDates(snapshot.user)
  const incoming: Record<BackedUp, Row[]> = {
    plans: snapshot.plan ? [reviveDates(snapshot.plan)] : [],
    workouts: reviveDates(snapshot.workouts ?? []),
    goals: reviveDates(snapshot.goals ?? []),
    runs: reviveDates(snapshot.runs ?? []),
    routes: reviveDates(snapshot.routes ?? []),
  }

  const store = new RunSmartDB(name)
  try {
    return await store.transaction('rw', store.tables, async () => {
      const changed: Array<[table: string, rows: Row[]]> = []
      const newIds = new Map<BackedUp, Map<number, number | undefined>>()
      let rowsMoved = false
      // Backup rows that this browser has too, with the local version.
      const localVersions = new Map<Row, Row>()
      let samePlan: { mine: number; theirs: number } | undefined
      let replacedAt = 0

      for (const table of BACKED_UP) {
        const rows = store.table<Row, number>(table)
        const local = await rows.toArray()
        const byKey = new Map(local.map((row) => [rowKey(row), row]))
        const byName = new Map(local.map((row) => [sharedName(row), row]))

        // The backup's version of each local row that it has too.
        const versions = new Map<Row, Row>()
        const unmatched = incoming[table].filter((row) => {
          const same = byKey.get(rowKey(row))
          // Two imports can get the same id and time; their activity tells them apart.
          if (!same || row.importRequestId !== same.importRequestId) return true
          versions.set(same, row)
          return false
        })
        for (const row of unmatched) {
          const sameName = sharedName(row) && byName.get(sharedName(row))
          if (sameName && !versions.has(sameName)) versions.set(sameName, row)
        }

        versions.forEach((theirs, mine) => localVersions.set(theirs, mine))

        if (table === 'plans') {
          for (const [mine, theirs] of versions) {
            samePlan = { mine: mine.id, theirs: theirs.id }
            replacedAt = Math.max(time(mine.workoutsReplacedAt), time(theirs.workoutsReplacedAt))
          }
        }
        let removed = new Set<Row>()
        if (table === 'workouts' && samePlan) {
          const { mine, theirs } = samePlan
          const sides = [
            local.filter((row) => row.planId === mine), incoming.workouts.filter((row) => row.planId === theirs),
          ] as const
          replacedAt ||= guessReplacedAt(...sides)
          removed = replacedWorkouts(...sides, replacedAt)
        }

        const backupIds = new Set(incoming[table].map((row) => row.id))
        let lastId = [...local.map((row) => row.id), ...backupIds].reduce((max, id) => Math.max(max, id ?? 0), 0)
        const ids = new Map<number, number | undefined>()
        const moved: Row[] = []
        const older = new Set<Row>(removed)
        for (const row of local) {
          if (removed.has(row)) {
            ids.set(row.id, undefined) // runs of it lose the link
            continue
          }
          const version = versions.get(row)
          const id = version ? version.id : backupIds.has(row.id) ? (lastId += 1) : row.id
          if (id !== row.id) ids.set(row.id, id)
          // Of a replaced workout, the completed version stays: it is history.
          const isHistory = table === 'workouts' && row.planId === samePlan?.mine && time(row.createdAt) < replacedAt
          const localStays = !version || (isHistory && row.completed !== version.completed
            ? row.completed
            : changedAt(row) > changedAt(version))
          if (version && localStays) older.add(version)
          if (localStays && id !== row.id) moved.push({ ...row, id, originKey: rowKey(version ?? row) })
        }
        rowsMoved ||= ids.size > 0
        await rows.bulkDelete([...ids.keys()])
        await rows.bulkPut(moved)
        changed.push([table, incoming[table].filter((row) => !older.has(row))])
        // A link can outlive its row. Clear it before another row gets that id.
        const localIds = new Set(local.map((row) => row.id))
        for (const id of [...backupIds, ...moved.map((row) => row.id)]) {
          if (!localIds.has(id)) ids.set(id, undefined)
        }
        if (ids.size) newIds.set(table, ids)
      }

      // An account that finished onboarding always wins over a blank new user.
      const localUser = await store.users.toCollection().first()
      const keepLocalUser = localUser && (localUser.onboardingComplete !== user.onboardingComplete
        ? localUser.onboardingComplete
        : changedAt(localUser) > changedAt(user))
      const renumberUser = (await store.users.toCollection().primaryKeys()).some((id) => id !== user.id)
      if (newIds.size || renumberUser) {
        for (const table of store.tables) {
          if (table.name === 'users') continue
          await table.toCollection().modify((row: Row) => {
            if (renumberUser && 'userId' in row) row.userId = user.id
            for (const [target, ids] of newIds) {
              for (const field of REFERENCES[target]) if (ids.has(row[field])) row[field] = ids.get(row[field])
            }
          })
        }
      }

      if (renumberUser) await store.users.clear()
      await store.users.put(keepLocalUser ? { ...localUser, id: user.id! } : user)
      // Links between backup rows are right already. A link to a row that is not in the backup,
      // such as a workout of an older plan, says nothing here: a local row can have or get that id.
      for (const target of BACKED_UP) {
        const inBackup = new Set(incoming[target].map((row) => row.id))
        for (const [, rows] of changed) {
          for (const row of rows) {
            for (const field of REFERENCES[target]) {
              if (row[field] == null || inBackup.has(row[field])) continue
              const mine = localVersions.get(row)?.[field]
              const ids = newIds.get(target)
              row[field] = mine != null && ids?.has(mine) ? ids.get(mine) : mine
            }
          }
        }
      }
      // Written last, so that the new local ids above do not change them.
      for (const [table, rows] of changed) await store.table(table).bulkPut(rows)
      // Kept whichever version of the plan won, for the next merge.
      if (samePlan && replacedAt) {
        await store.plans.update(samePlan.theirs, { workoutsReplacedAt: new Date(replacedAt) })
      }

      // One active plan: the one changed last.
      const active = (await store.plans.toArray()).filter((plan) => plan.isActive)
      const latest = active.reduce((max, plan) => Math.max(max, changedAt(plan)), 0)
      const [backupPlan] = incoming.plans
      const current = active.find((plan) => plan.id === backupPlan?.id && changedAt(plan) === latest)
        ?? active.find((plan) => changedAt(plan) === latest)
      if (backupPlan) {
        await store.plans.bulkPut(active.filter((plan) => plan !== current).map((plan) => ({ ...plan, isActive: false })))
      }
      return rowsMoved
    })
  } finally {
    store.close()
  }
}

// The merged data waits for the end of a run before the screens start again on it.
let restartAfterRun = false

// How long an account with data on this browser waits for its backup before it opens.
const BACKUP_WAIT_MS = 3000

/**
 * `early` is the backup when it was already read because the account's data is open.
 * Returns true once the account's data is open; canUploadLocalData() says whether its
 * backup is merged too. If not, bind again later.
 */
const bindOnce = async (sessionOwner: string, isCurrent: () => boolean, early?: Backup): Promise<boolean> => {
  const isOpen = boundOwner === sessionOwner
  if (isOpen && (sessionOwner === SIGNED_OUT_OWNER || backupMerged)) return isCurrent()

  await registerOldDatabase(sessionOwner === SIGNED_OUT_OWNER ? null : sessionOwner)
  const own = await findDatabase(sessionOwner)
  if (!isCurrent()) return false

  if (sessionOwner === SIGNED_OUT_OWNER) {
    const name = own?.name ?? (await claimDatabase(SIGNED_OUT_OWNER))
    if (!isCurrent()) return false
    openAs(SIGNED_OUT_OWNER, name, false)
    return true
  }

  const request = early ? Promise.resolve(early) : fetchBackup(sessionOwner)
  let backup = await Promise.race([
    request,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), BACKUP_WAIT_MS)),
  ])
  if (!isCurrent()) return false
  if (!backup) {
    if (isOpen) return true
    // Offline, or the server is slow: open data this browser alone proves to be the account's.
    const name = own ? own.hasUser && own.name : await claimProvenDatabase(sessionOwner)
    if (!isCurrent()) return false
    if (name) {
      openAs(sessionOwner, name, false)
      return true
    }
    backup = await request
    if (!backup || !isCurrent()) return false
  }

  const name = own?.name ?? (await claimDatabase(sessionOwner, {
    profileId: backup.profileId,
    hasBackup: backup.snapshot !== null,
  }))
  if (!isCurrent()) return false

  // Unchanged since this browser last matched it: local data is the same or newer.
  const upToDate = !backup.snapshot || Boolean(own?.hasUser &&
    window.localStorage.getItem(syncedKey(sessionOwner)) === backup.snapshot.capturedAt)
  if (isOpen && upToDate && !restartAfterRun) {
    backupMerged = true
    return true
  }
  if (backup.snapshot && !upToDate) {
    // A merge can give rows new ids, so not under a run that is being recorded.
    if (isOpen && isRunInProgress()) return true
    try {
      const newIds = await mergeBackup(name, backup.snapshot)
      // The cloud copy of runs and goals is keyed by local id: send all of them again.
      if (newIds) RESYNC_KEYS.forEach((key) => window.localStorage.removeItem(key))
      window.localStorage.setItem(syncedKey(sessionOwner), backup.snapshot.capturedAt)
      window.localStorage.setItem(MERGED_STORAGE_KEY, `${sessionOwner} ${crypto.randomUUID()}`)
    } catch (error) {
      if (!own?.hasUser) throw error
      logger.error('[user-memory] Could not merge the backup:', error)
      if (!isCurrent()) return false
      if (!isOpen) openAs(sessionOwner, name, false)
      return true
    }
  }
  if (!isCurrent()) return false
  // A run started during the merge: its screen stays, and the next bind finishes this.
  if (isOpen && isRunInProgress()) {
    restartAfterRun = true
    return true
  }
  openAs(sessionOwner, name, true)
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

/** Runs `open` for `owner` in the queue. A newer request for another owner makes this one stale. */
const requestOwner = (owner: string, open: (isCurrent: () => boolean) => Promise<boolean>): Promise<boolean> => {
  if (requestedOwner !== owner) {
    requestedOwner = owner
    ownerRequest += 1
  }
  const request = ownerRequest
  const isCurrent = () => request === ownerRequest
  return enqueueLocalWrite(async () => {
    if (!isCurrent()) return false
    try {
      return await open(isCurrent)
    } catch (error) {
      logger.error('[user-memory] Could not open the local data:', error)
      return false
    }
  })
}

/**
 * Opens the session account's own local data, before any read or upload. Returns true
 * once it is open; false (network or storage error, or a newer bind for another
 * account) leaves the data closed.
 *   - Signed out: the signed-out data of this browser. No backup is read or written.
 *   - Signed in: the account's data, brought up to date with its backup. With no
 *     backup and no data here, data used while signed out becomes the account's.
 *     If the backup cannot be read, data that is surely the account's opens anyway and
 *     canUploadLocalData() stays false until a later bind has merged the backup.
 */
export const bindLocalDataToAccount = async (sessionOwner: string): Promise<boolean> => {
  if (typeof window === 'undefined') return false

  // The data is open and in use: read the backup first, so a slow answer does not hold
  // up the queue that a finished run is saved through.
  let early: Backup | undefined
  if (boundOwner === sessionOwner && sessionOwner !== SIGNED_OUT_OWNER && !backupMerged) {
    const current = captureLocalDataGuard()
    const backup = await fetchBackup(sessionOwner)
    if (!backup || !current()) return current()
    early = backup
  }
  return requestOwner(sessionOwner, (isCurrent) => bindOnce(sessionOwner, isCurrent, early))
}

/**
 * For when the session cannot be checked (offline): opens the data this browser used
 * last, so the runner can see it and record a run. Nothing uploads until
 * bindLocalDataToAccount() runs for a known session.
 */
export const resumeLastLocalData = async (): Promise<boolean> => {
  if (typeof window === 'undefined') return false
  const request = ownerRequest
  await registerOldDatabase()
  const lastOwner = window.localStorage.getItem(OWNER_STORAGE_KEY)
  // First start after the update: old data here may be an account's. Opening the empty
  // signed-out data instead would look like a loss, so wait until the session is known.
  if (!lastOwner && (await hasAccountDatabase())) return false
  const owner = lastOwner ?? SIGNED_OUT_OWNER
  const own = await findDatabase(owner)
  if (request !== ownerRequest) return false // The session became known meanwhile.
  if (owner === SIGNED_OUT_OWNER) return bindLocalDataToAccount(owner)
  if (!own?.hasUser) return false
  return requestOwner(owner, async () => {
    if (boundOwner !== owner) openAs(owner, own.name, false)
    return true
  })
}

/**
 * Calls back when another tab opened a different account than the one open here, or
 * merged a backup into it. During a run it waits until the run is saved.
 */
export const onAccountChangedInAnotherTab = (changed: () => void): (() => void) => {
  let merged = false
  const check = () => {
    const last = window.localStorage.getItem(OWNER_STORAGE_KEY)
    if (!boundOwner || isRunInProgress() || !(merged || (last && last !== boundOwner))) return
    merged = false
    changed()
  }
  const listener = (event: StorageEvent) => {
    if (event.key === MERGED_STORAGE_KEY && boundOwner && event.newValue?.startsWith(`${boundOwner} `)) merged = true
    if (event.key === OWNER_STORAGE_KEY || merged) check()
  }
  window.addEventListener('storage', listener)
  const stopRunListener = onRunInProgressChange(check)
  return () => {
    window.removeEventListener('storage', listener)
    stopRunListener()
  }
}
