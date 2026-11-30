import { NextRequest, NextResponse } from 'next/server'

import { computeGarminLoadTimeline, GARMIN_LOAD_HISTORY_DAYS } from '@/lib/garminAcwr'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

function parseUserId(value: string | null): number | null {
  if (!value) return null
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parseDays(value: string | null): number {
  if (!value) return 90
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return 90
  return Math.min(365, Math.max(7, parsed))
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const userId = parseUserId(searchParams.get('userId'))
  const days = parseDays(searchParams.get('days'))

  if (!userId) {
    return NextResponse.json({ error: 'Valid userId is required' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Base needs about six weeks of history before the first plotted day.
  const rangeStart = new Date()
  rangeStart.setHours(0, 0, 0, 0)
  rangeStart.setDate(rangeStart.getDate() - (days - 1) - GARMIN_LOAD_HISTORY_DAYS)
  const endDate = new Date().toISOString().slice(0, 10)

  const { data, error } = await supabase
    .from('garmin_activities')
    .select('start_time, duration_s, avg_hr, distance_m, sport')
    .eq('user_id', userId)
    .eq('auth_user_id', user.id)
    .gte('start_time', rangeStart.toISOString())
    .order('start_time', { ascending: true })

  if (error) {
    console.error('[api/garmin/pmc] Query failed:', error)
    return NextResponse.json({ error: 'Failed to fetch training load' }, { status: 500 })
  }

  const activities = (data ?? [])
    .filter((row) => typeof row.start_time === 'string')
    .map((row) => ({
      startTime: row.start_time as string,
      durationSeconds: typeof row.duration_s === 'number' ? row.duration_s : null,
      averageHeartRate: typeof row.avg_hr === 'number' ? row.avg_hr : null,
      distanceMeters: typeof row.distance_m === 'number' ? row.distance_m : null,
      sport: typeof row.sport === 'string' ? row.sport : null,
    }))

  // Run load (100 = one hour at threshold) with the threshold heart rate estimated from
  // this runner's own runs; base = 42-day and recent = 7-day exponentially weighted load.
  const hasLoad = activities.length > 0
  const timeline = hasLoad
    ? computeGarminLoadTimeline({ activities, endDate }, days).map((point) => ({
        date: point.date,
        base: point.base,
        recentLoad: point.recent,
        freshness: point.freshness,
        loadRatio: point.ratio,
      }))
    : []
  const anyLoad = timeline.some((point) => point.base > 0 || point.recentLoad > 0)

  return NextResponse.json({ model: 'ewma_42d_7d', source: 'garmin', points: anyLoad ? timeline : [] })
}
