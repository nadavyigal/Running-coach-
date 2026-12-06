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
  base: number | null
  recentLoad: number | null
  freshness: number | null
  loadRatio: number | null
}

type LoadApiResponse = {
  points?: LoadPoint[]
}

export const LOAD_SERIES_LABELS: Record<string, string> = {
  base: 'Base',
  recentLoad: 'Recent load',
  freshness: 'Freshness',
}

function seriesLabel(name: string | number): string {
  return LOAD_SERIES_LABELS[String(name)] ?? String(name)
}

// Base (42-day) and recent load (7-day) are exponentially weighted run load from
// Garmin activities with heart rate; freshness is yesterday's base minus yesterday's
// recent load. 100 load points = one hour at threshold effort. Descriptive only:
// no good/bad verdict and no risk colours (spec: specs/runsmart-training-analytics.md).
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
        <CardTitle className="text-base">Training load: base and recent load</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-sm text-foreground/60">Loading training load...</p>
        ) : points.length === 0 ? (
          <p className="text-sm text-foreground/60">
            No training load yet. This chart needs Garmin runs with heart rate, including one steady 45-75 minute
            run to estimate your threshold heart rate.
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
                  <Line type="monotone" dataKey="base" stroke="#2563eb" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="recentLoad" stroke="#7c3aed" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="freshness" stroke="#64748b" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-foreground/70">
              Base is your load over about six weeks; recent load is the last week. Freshness below zero means your
              recent week was heavier than your usual training. Heart-rate threshold is estimated from your own runs.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
