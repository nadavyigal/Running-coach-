import { beforeEach, describe, expect, it, vi } from 'vitest'

const createClient = vi.hoisted(() => vi.fn())
const performInitialSync = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/lib/supabase/client', () => ({ createClient }))
vi.mock('@/lib/sync/initial-sync', () => ({ performInitialSync, hasCompletedInitialSync: () => false }))
vi.mock('@/lib/analytics', () => ({ trackAuthEvent: vi.fn(async () => undefined) }))

import { linkDeviceToUser } from './migrate-device-data'

describe('linkDeviceToUser', () => {
  beforeEach(() => {
    window.localStorage.clear()
    createClient.mockReset()
    performInitialSync.mockClear()
  })

  it('leaves old device-id backup rows untouched and still runs the initial sync', async () => {
    window.localStorage.setItem('runsmart_device_id', '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34')

    await linkDeviceToUser('profile-1')

    expect(createClient).not.toHaveBeenCalled()
    expect(performInitialSync).toHaveBeenCalledWith('profile-1')
    expect(window.localStorage.getItem('device_migration_complete')).toBe('true')
  })
})
