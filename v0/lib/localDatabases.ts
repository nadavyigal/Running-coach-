import Dexie, { type EntityTable } from 'dexie'
import { RunSmartDB } from '@/lib/db'
import { DATABASE } from '@/lib/constants'
import { SIGNED_OUT_OWNER } from '@/lib/userMemoryOwner'

// Every account that used this browser has its own IndexedDB database, and so does
// signed-out use. This registry records which database belongs to whom. It lives in
// IndexedDB, not localStorage: a transaction here is exclusive across tabs in every
// browser, so two accounts can never both take the same database.

/** Data from before owners were recorded that may belong to an account. Kept, but shown to nobody without proof. */
const UNVERIFIED_OWNER = 'unverified'

type LocalDatabase = {
  name: string
  owner: string
  /** What localStorage said about the owner when an unverified database was first seen. */
  signedInAs?: string | null
  linkedProfile?: string | null
}

class Registry extends Dexie {
  databases!: EntityTable<LocalDatabase, 'name'>
  constructor() {
    super('RunSmartAccounts')
    this.version(1).stores({ databases: 'name, owner' })
  }
}

const withRegistry = async <T>(work: (registry: Registry) => Promise<T>): Promise<T> => {
  const registry = new Registry()
  try {
    return await work(registry)
  } finally {
    registry.close()
  }
}

const hasUser = async (name: string): Promise<boolean> => {
  if (!(await Dexie.exists(name))) return false
  const store = new RunSmartDB(name)
  try {
    return (await store.users.count()) > 0
  } finally {
    store.close()
  }
}

const newDatabaseName = () => `${DATABASE.NAME}:${crypto.randomUUID()}`

/**
 * Records the owner of the database older versions used. Runs before anything else
 * in a page, so a sign-in made later in the page cannot pass as earlier ownership.
 */
export const registerOldDatabase = (): Promise<void> =>
  withRegistry(async ({ databases }) => {
    if (await databases.get(DATABASE.NAME)) return

    const stored = (key: string) => window.localStorage.getItem(key)
    const signedInAs = stored('runsmart_auth_user_id')
    const linkedProfile = stored('linked_profile_id')
    const usedWithAccount = Boolean(
      signedInAs || linkedProfile ||
      ['device_migration_complete', 'initial_sync_complete', 'last_sync_timestamp', 'plan_workout_sync_complete_v2'].some(stored)
    )
    const row: LocalDatabase = usedWithAccount && (await hasUser(DATABASE.NAME))
      ? { name: DATABASE.NAME, owner: UNVERIFIED_OWNER, signedInAs, linkedProfile }
      : { name: DATABASE.NAME, owner: SIGNED_OUT_OWNER }
    // Another tab may have recorded it meanwhile; the first record stands.
    await databases.add(row).catch((error) => {
      if (error?.name !== 'ConstraintError') throw error
    })
  })

export const findDatabase = (owner: string): Promise<{ name: string; hasUser: boolean } | null> =>
  withRegistry(async ({ databases }) => {
    const row = await databases.where('owner').equals(owner).first()
    return row ? { name: row.name, hasUser: await hasUser(row.name) } : null
  })

const provenOwner = (row: LocalDatabase, accountId: string, profileId: string | null): boolean => {
  if (row.signedInAs && row.signedInAs !== accountId) return false
  if (row.linkedProfile) return row.linkedProfile === profileId
  return row.signedInAs === accountId
}

/**
 * The database of `owner`, created on first use. An account without one takes over
 * old data proven to be its own, or signed-out data when it has no backup.
 */
export const claimDatabase = (
  owner: string,
  account?: { profileId: string | null; hasBackup: boolean },
): Promise<string> =>
  withRegistry((registry) =>
    registry.transaction('rw', registry.databases, async () => {
      const ownedBy = (id: string) => registry.databases.where('owner').equals(id).first()
      const own = await ownedBy(owner)
      if (own) return own.name

      if (account) {
        const old = await ownedBy(UNVERIFIED_OWNER)
        const free = old && provenOwner(old, owner, account.profileId)
          ? old
          : account.hasBackup ? undefined : await ownedBy(SIGNED_OUT_OWNER)
        if (free) {
          await registry.databases.put({ name: free.name, owner })
          return free.name
        }
      }

      const name = newDatabaseName()
      await registry.databases.add({ name, owner })
      return name
    })
  )

/** For "reset all app data": removes the local data of every account on this browser. */
export const deleteAllLocalDatabases = async (): Promise<void> => {
  const names = await withRegistry(({ databases }) => databases.toCollection().primaryKeys()).catch(() => [])
  for (const name of new Set([...names, DATABASE.NAME, 'running-coach-db', 'RunningCoachDB', 'RunSmartAccounts'])) {
    await Dexie.delete(name)
  }
}
