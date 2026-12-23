import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecordingCheckpoint } from './recording-checkpoint'

// Real storage (fake-indexeddb + jsdom localStorage). openTab() is a second tab:
// the same browser storage, no shared memory.
const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'
const KEY = 'active_recording_checkpoint'

const openTabs: Array<() => void> = []
async function openTab(account: string) {
  vi.resetModules()
  const database = await import('./db')
  const memory = await import('./userMemory')
  const { RecordingCheckpointService } = await import('./recording-checkpoint')
  openTabs.push(() => database.resetDatabaseInstance())
  expect(await memory.bindLocalDataToAccount(account)).toBe(true)
  return { ...memory, db: database.db, service: () => new RecordingCheckpointService(1) }
}

const route = (label: string): RecordingCheckpoint => ({
  userId: 1, status: 'recording', startedAt: 1, lastCheckpointAt: 1, distanceKm: 1, durationSeconds: 60,
  elapsedRunMs: 60000, gpsPath: [], routeName: label, autoPauseCount: 0, acceptedPointCount: 1, rejectedPointCount: 0,
})

async function wipeBrowser() {
  openTabs.splice(0).forEach((close) => close())
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name)
  window.localStorage.clear()
  window.sessionStorage.clear()
}

describe('recording checkpoints when the account changes', () => {
  beforeEach(async () => {
    await wipeBrowser()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ snapshot: null, profileId: null }))))
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    await wipeBrowser()
  })

  it('a tab still recording as A never puts its route in the data of B, and A gets it back', async () => {
    const tabA = await openTab(ACCOUNT_A)
    const recording = tabA.service()
    recording.saveToLocalStorage(route('A start'))
    const tabB = await openTab(ACCOUNT_B)

    recording.saveToLocalStorage(route('A later'))
    await recording.flushToDatabase()

    expect(window.localStorage.getItem(KEY)).toBeNull()
    expect(await tabB.service().getIncompleteSession(1)).toBeNull()
    expect(await tabB.db.activeRecordingSessions.count()).toBe(0)

    await tabB.bindLocalDataToAccount(ACCOUNT_A)
    expect((await tabB.service().getIncompleteSession(1))?.routeName).toBe('A later')
  })

  it('A finishing its run does not remove the unfinished run of B', async () => {
    const tabA = await openTab(ACCOUNT_A)
    const recordingA = tabA.service()
    recordingA.saveToLocalStorage(route('A'))
    await recordingA.flushToDatabase()
    const tabB = await openTab(ACCOUNT_B)
    const recordingB = tabB.service()
    recordingB.saveToLocalStorage(route('B'))
    await recordingB.flushToDatabase()

    await recordingA.clearCheckpoint()

    expect((await tabB.service().getIncompleteSession(1))?.routeName).toBe('B')
    expect(await tabB.db.activeRecordingSessions.count()).toBe(1)
    expect(await tabA.db.activeRecordingSessions.count()).toBe(0)
  })

  it('a recording left over in the same tab stays with A after the tab moves to B', async () => {
    const tab = await openTab(ACCOUNT_A)
    const recording = tab.service()
    recording.saveToLocalStorage(route('A'))
    await tab.bindLocalDataToAccount(ACCOUNT_B)

    recording.saveToLocalStorage(route('A later'))
    await recording.flushToDatabase()

    expect(window.localStorage.getItem(KEY)).toBeNull()
    expect(await tab.db.activeRecordingSessions.count()).toBe(0)
    await tab.bindLocalDataToAccount(ACCOUNT_A)
    expect((await tab.db.activeRecordingSessions.toArray()).map((row) => row.routeName)).toEqual(['A later'])
  })

  it('ignores a checkpoint that names other data, for writes that raced a switch', async () => {
    const tab = await openTab(ACCOUNT_A)
    tab.service().saveToLocalStorage(route('A'))
    const stored = window.localStorage.getItem(KEY)!
    await tab.bindLocalDataToAccount(ACCOUNT_B)
    window.localStorage.setItem(KEY, stored)

    expect(await tab.service().getIncompleteSession(1)).toBeNull()
    await tab.service().flushToDatabase()
    expect(await tab.db.activeRecordingSessions.count()).toBe(0)
  })
})
