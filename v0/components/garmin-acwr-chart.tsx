"use client"

import {
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip,
  XAxis,
  YAxis,
  ResponsiveContainer,
} from "recharts"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { GarminSyncStatusBar } from "@/components/garmin-sync-status-bar"
import { formatShortDate, type GarminAcwrTimelinePoint } from "@/lib/garminDashboardData"
import type { GarminAcwrMetrics } from "@/lib/garminAcwr"

interface GarminAcwrChartProps {
  data: GarminAcwrTimelinePoint[]
  acwr: GarminAcwrMetrics
  confidenceBadge?: string
  lastSyncAt: Date | null
  onRefresh?: () => Promise<void> | void
  isRefreshing?: boolean
}

export function GarminAcwrChart({
  data,
  acwr,
  confidenceBadge,
  lastSyncAt,
  onRefresh,
  isRefreshing = false,
}: GarminAcwrChartProps) {
  const resolvedConfidenceBadge =
    confidenceBadge ??
    (acwr.evidence.confidence === "low"
      ? `Low confidence: missing training data for ${acwr.evidence.missingDays} days`
      : `Confidence: ${acwr.evidence.confidence}`)

  // Descriptive words, no danger scale (spec: specs/runsmart-training-analytics.md).
  const zoneLabel =
    acwr.acwr == null
      ? "Building"
      : acwr.zone === "usual"
        ? "About usual"
        : acwr.zone === "lower"
          ? "Lower than usual"
          : acwr.zone === "higher"
            ? "Higher than usual"
            : "Much higher than usual"

  return (
    <Card className="mx-auto w-full max-w-md" data-testid="garmin-acwr-chart">
      <CardHeader className="space-y-3 pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">Training load: recent vs base</CardTitle>
          <Badge variant="outline">{zoneLabel}</Badge>
        </div>

        <GarminSyncStatusBar lastSyncAt={lastSyncAt} onRefresh={onRefresh} isRefreshing={isRefreshing} />

        <p className="text-xs text-muted-foreground">
          Recent load (7-day) against your base (42-day), from Garmin runs with heart rate.
          {acwr.thresholdSource === "estimated" ? " Your threshold heart rate is estimated from your own runs." : ""}
        </p>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="text-xs">
            {resolvedConfidenceBadge}
          </Badge>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis
                dataKey="date"
                tickFormatter={formatShortDate}
                tick={{ fontSize: 11 }}
                interval={6}
                minTickGap={10}
              />
              <YAxis
                yAxisId="load"
                tick={{ fontSize: 11 }}
                width={36}
                domain={[0, "auto"]}
              />
              <YAxis
                yAxisId="ratio"
                orientation="right"
                tick={{ fontSize: 11 }}
                width={34}
                domain={[0, 2.2]}
              />

              <Tooltip
                formatter={(value: number, name: string) => {
                  if (name === "acwr") return [value?.toFixed?.(2) ?? value, "Load ratio"]
                  return [Math.round(value ?? 0), name === "acute" ? "Recent load" : "Base"]
                }}
                labelFormatter={(label) => formatShortDate(String(label))}
              />

              <Line
                yAxisId="load"
                type="monotone"
                dataKey="acute"
                stroke="#2563eb"
                strokeWidth={2}
                dot={false}
                name="acute"
              />
              <Line
                yAxisId="load"
                type="monotone"
                dataKey="chronic"
                stroke="#0f766e"
                strokeWidth={2}
                dot={false}
                name="chronic"
              />
              <Line
                yAxisId="ratio"
                type="monotone"
                dataKey="acwr"
                stroke="#7c3aed"
                strokeDasharray="5 4"
                strokeWidth={2}
                dot={false}
                name="acwr"
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <p className="text-xs text-muted-foreground" data-testid="garmin-acwr-insight">
          {acwr.insight}
        </p>
      </CardContent>
    </Card>
  )
}
