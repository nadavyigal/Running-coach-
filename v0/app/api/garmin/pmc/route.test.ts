import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const rows = vi.hoisted(() => ({ value: [] as Array<Record<string, unknown>> }))
const eqCalls = vi.hoisted(() => [] as Array<[string, unknown]>)

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'auth-user-1' } }, error: null }) },
    from: () => {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          eqCalls.push([column, value])
          return builder
        },
        gte: () => builder,
        order: async () => ({ data: rows.value, error: null }),
      }
      return builder
    },
  }),
}))

function daysAgo(n: number): string {
  const d = new Date()
  d.setUTCHours(7, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString()
}

describe('/api/garmin/pmc', () => {
  it('returns base, recent load and freshness with honest names', async () => {
    // One steady 50-minute run every other day at 160 bpm; the 50-minute runs set the threshold estimate.
    rows.value = Array.from({ length: 40 }, (_, i) => ({
      start_time: daysAgo(i * 2),
      duration_s: 3000,
      avg_hr: 160,
      distance_m: 10000,
    })).reverse()
    const { GET } = await import('./route')

    const res = await GET(new NextRequest('http://localhost/api/garmin/pmc?userId=42&days=30'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.model).toBe('ewma_42d_7d')
    expect(body.points).toHaveLength(30)
    const last = body.points[body.points.length - 1]
    expect(Object.keys(last).sort()).toEqual(['base', 'date', 'freshness', 'loadRatio', 'recentLoad'])
    expect(last.base).toBeGreaterThan(0)
    expect(JSON.stringify(body)).not.toMatch(/"(atl|ctl|tsb|acuteLoad7dAvg)"/)
  })

  it('returns no points when the runner has no runs', async () => {
    rows.value = []
    const { GET } = await import('./route')

    const res = await GET(new NextRequest('http://localhost/api/garmin/pmc?userId=42&days=30'))
    const body = await res.json()

    expect(body.points).toEqual([])
  })

  it('reads the signed-in account\'s activities and ignores the local userId', async () => {
    rows.value = []
    eqCalls.length = 0
    const { GET } = await import('./route')

    const res = await GET(new NextRequest('http://localhost/api/garmin/pmc?userId=1&days=30'))

    expect(res.status).toBe(200)
    expect(eqCalls).toEqual([['auth_user_id', 'auth-user-1']])
  })
})
