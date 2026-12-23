import { beforeEach, describe, expect, it, vi } from 'vitest'

const recordPlanAdjustment = vi.hoisted(() => vi.fn(async () => undefined))
const session = vi.hoisted(() => ({ user: null as { id: string } | null }))
vi.mock('@/lib/server/plan-adjustments', () => ({ recordPlanAdjustment, getLatestPlanAdjustments: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) } }),
}))

import { POST } from './route'

const post = (owner?: string) =>
  POST(new Request('https://app.test/api/plan/adjustments', {
    method: 'POST',
    headers: owner ? { 'x-runsmart-memory-owner': owner } : {},
    body: JSON.stringify({ userId: 1, evidence: { recentRun: {} } }),
  }))

describe('POST /api/plan/adjustments', () => {
  beforeEach(() => {
    recordPlanAdjustment.mockClear()
    session.user = { id: 'b' }
  })

  it.each(['a', 'signed-out'])('refuses data of %s under the session of b', async (owner) => {
    expect((await post(owner)).status).toBe(409)
    expect(recordPlanAdjustment).not.toHaveBeenCalled()
  })

  it.each(['b', undefined])('stores data of %s under the session of b', async (owner) => {
    expect((await post(owner)).status).toBe(200)
    expect(recordPlanAdjustment).toHaveBeenCalledWith(expect.objectContaining({ authUserId: 'b' }))
  })
})
