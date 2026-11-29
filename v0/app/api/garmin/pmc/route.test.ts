import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const rows = [
  { date: '2026-11-27', acute_load_7d: 42.5, chronic_load_28d: 38 },
  { date: '2026-11-28', acute_load_7d: null, chronic_load_28d: 37.5 },
]

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'auth-user-1' } }, error: null }) },
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        gte: () => builder,
        order: async () => ({ data: rows, error: null }),
      }
      return builder
    },
  }),
}))

describe('/api/garmin/pmc', () => {
  it('returns rolling averages under honest names, with no fitness/fatigue fields', async () => {
    const { GET } = await import('./route')

    const res = await GET(new NextRequest('http://localhost/api/garmin/pmc?userId=42&days=30'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.model).toBe('rolling_mean_7d_28d')
    expect(body.points).toEqual([
      { date: '2026-11-27', acuteLoad7dAvg: 42.5, chronicLoad28dAvg: 38, loadBalance: -4.5 },
      { date: '2026-11-28', acuteLoad7dAvg: null, chronicLoad28dAvg: 37.5, loadBalance: null },
    ])
    expect(JSON.stringify(body)).not.toMatch(/"(atl|ctl|tsb)"/)
  })
})
