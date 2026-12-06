import { afterEach, describe, expect, it, vi } from 'vitest'

const enqueueGarminSyncJobMock = vi.hoisted(() => vi.fn(async () => ({ queued: true, jobId: 'job-1' })))
const syncGarminUserMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/server/garmin-sync-queue', () => ({
  enqueueGarminSyncJob: enqueueGarminSyncJobMock,
}))

vi.mock('@/lib/garmin/sync/syncUser', () => ({
  syncGarminUser: syncGarminUserMock,
}))

function backfillRequest() {
  return new Request('http://localhost/api/devices/garmin/backfill', {
    method: 'POST',
    headers: { 'x-user-id': '42' },
  })
}

describe('/api/devices/garmin/backfill', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    enqueueGarminSyncJobMock.mockClear()
    syncGarminUserMock.mockClear()
  })

  it('refuses history backfill on the Starter tier without queuing or syncing', async () => {
    const { POST } = await import('./route')

    const res = await POST(backfillRequest())
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body.reason).toBe('starter_push_only')
    expect(enqueueGarminSyncJobMock).not.toHaveBeenCalled()
    expect(syncGarminUserMock).not.toHaveBeenCalled()
  })

  it('queues a backfill on the enterprise tier', async () => {
    vi.stubEnv('GARMIN_ACCESS_TIER', 'enterprise')
    const { POST } = await import('./route')

    const res = await POST(backfillRequest())

    expect(res.status).toBe(202)
    expect(enqueueGarminSyncJobMock).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'backfill' }))
  })
})
