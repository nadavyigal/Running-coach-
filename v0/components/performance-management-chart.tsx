'use client'

import { useEffect, useState } from 'react'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

type LoadPoint = {
  date: string
  acuteLoad7dAvg: number | null
  chronicLoad28dAvg: number | null
  loadBalance: number | null
}

type LoadApiResponse = {
  points?: LoadPoint[]
}

export const LOAD_SERIES_LABELS: Record<string, string> = {
  acuteLoad7dAvg: '7-day average',
  chronicLoad28dAvg: '28-day average',
  loadBalance: '28-day minus 7-day',
}

export const LOAD_EXPLAINER =
  'Load is the time of each Garmin activity (all sports), scaled by heart rate when Garmin has it. Activities without heart rate count by time only. Each line is a plain average of that daily load. When the 7-day average is above the 28-day average, your recent load is higher than usual.'

function seriesLabel(name: string | number): string {
  return LOAD_SERIES_LABELS[String(name)] ?? String(name)
}

// Shows the 7-day and 28-day rolling averages of daily training load from Garmin
// activities of any sport. Load is activity time, scaled by heart rate when it is
// available; activities without heart rate count by time alone
// (computeInternalLoad in lib/garminAcwr.ts). These are plain averages, not
// fitness/fatigue models, so the chart makes no fresh/tired verdict. A real model
// comes in analytics Stage 4.
export function PerformanceManagementChart({ userId, days = 90 }: { userId: number; days?: number }) {
  const [points, setPoints] = useState<LoadPoint[]>([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      setIsLoading(true)
      try {
        const response = await fetch(
          `/api/garmin/pmc?userId=${encodeURIComponent(String(userId))}&days=${encodeURIComponent(String(days))}`
        )

        if (!response.ok) {
          if (!cancelled) setPoints([])
          return
        }

        const data = (await response.json()) as LoadApiResponse
        if (!cancelled) {
          setPoints(Array.isArray(data.points) ? data.points : [])
        }
      } catch (error) {
        console.warn('[PerformanceManagementChart] Failed to load data:', error)
        if (!cancelled) setPoints([])
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [days, userId])

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Training load: 7-day vs 28-day average</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-sm text-foreground/60">Loading training load...</p>
        ) : points.length === 0 ? (
          <p className="text-sm text-foreground/60">
            No training load yet. This chart fills in once your Garmin activities sync.
          </p>
        ) : (
          <>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 8, right: 12, left: -8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={20} />
                  <YAxis tick={{ fontSize: 11 }} width={42} />
                  <Tooltip
                    formatter={(
                      value: number | string | Array<number | string> | null | undefined,
                      name: string | number
                    ) => {
                      const numeric = typeof value === 'number' ? value : null
                      return [numeric?.toFixed(1) ?? '--', seriesLabel(name)]
                    }}
                  />
                  <Legend formatter={(value) => seriesLabel(value)} />
                  <Line type="monotone" dataKey="chronicLoad28dAvg" stroke="#2563eb" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="acuteLoad7dAvg" stroke="#dc2626" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="loadBalance" stroke="#16a34a" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-foreground/70">
              {LOAD_EXPLAINER}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
