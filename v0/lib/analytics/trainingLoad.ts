// Training-load math shared with iOS (spec: specs/runsmart-training-analytics.md).
//
// The reference implementation is scripts/analytics/load_vectors.py. This file
// and the Swift version (iOS Services/Analytics/TrainingAnalytics.swift) must
// reproduce lib/analytics/fixtures/load-vectors.json; see trainingLoad.test.ts.
// Change the Python first, regenerate the fixture, then update both ports.

export const ANALYTICS_CONSTANTS = {
  earthRadiusMeters: 6371000,
  maxSegmentSeconds: 30,
  maxSpeedMps: 10,
  gradeLimit: 0.45,
  rollingSeconds: 30,
  minSeriesSeconds: 60,
  ratioCap: 1.5,
  rpeThreshold: 7,
  baseDays: 42,
  recentDays: 7,
  thresholdWindowSeconds: 2700,
  thresholdMaxRunSeconds: 4500,
} as const

export const BEST_EFFORT_SECONDS = [60, 300, 600, 1200, 1800, 3600] as const
export const BEST_EFFORT_METERS = [1000, 5000, 10000] as const

export interface RoutePoint {
  /** Seconds from any fixed origin. */
  t: number
  lat: number
  lon: number
  alt?: number | null
}

export type LoadMethod = 'pace' | 'heart_rate' | 'rpe' | 'none'

export interface RunLoadInput {
  movingSeconds: number
  hillAdjustedSpeed?: number | null
  thresholdSpeed?: number | null
  averageHR?: number | null
  thresholdHR?: number | null
  rpe?: number | null
}

export interface RunLoadResult {
  load: number | null
  method: LoadMethod
}

export interface TrendPoint {
  base: number
  recent: number
  freshness: number
  ratio: number | null
  weeklyRamp: number | null
}

export interface ThresholdRun {
  movingSeconds: number
  distanceMeters: number
  averageHR?: number | null
  route?: RoutePoint[] | null
}

export interface ThresholdEstimate {
  thresholdSpeed: number | null
  thresholdHR: number | null
}

const C = ANALYTICS_CONSTANTS

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = toRadians(lat1)
  const p2 = toRadians(lat2)
  const dp = p2 - p1
  const dl = toRadians(lon2 - lon1)
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * C.earthRadiusMeters * Math.asin(Math.sqrt(a))
}

/** Energy cost of running on grade g relative to flat (Minetti et al. 2002). */
export function gradeCostFactor(g: number): number {
  const cost = 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6
  return cost / 3.6
}

/** One value per second of valid movement: grade-adjusted and raw speed (m/s). */
export function perSecondSeries(points: RoutePoint[]): { adjusted: number[]; raw: number[] } {
  const adjusted: number[] = []
  const raw: number[] = []
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]
    const cur = points[i]
    const dt = cur.t - prev.t
    if (dt <= 0 || dt > C.maxSegmentSeconds) continue
    const d = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon)
    const v = d / dt
    if (v > C.maxSpeedMps) continue
    let g = 0
    if (prev.alt != null && cur.alt != null && d >= 1) {
      g = Math.max(-C.gradeLimit, Math.min(C.gradeLimit, (cur.alt - prev.alt) / d))
    }
    const n = Math.max(1, Math.floor(dt + 0.5))
    const vAdjusted = v * gradeCostFactor(g)
    for (let k = 0; k < n; k += 1) {
      adjusted.push(vAdjusted)
      raw.push(v)
    }
  }
  return { adjusted, raw }
}

/** Hill-adjusted speed in m/s, or null when there is under a minute of usable GPS. */
export function hillAdjustedSpeed(points: RoutePoint[]): number | null {
  const { adjusted } = perSecondSeries(points)
  if (adjusted.length < C.minSeriesSeconds) return null
  const w = C.rollingSeconds
  let window = 0
  for (let i = 0; i < w; i += 1) window += adjusted[i]
  const rolling: number[] = [window / w]
  for (let i = w; i < adjusted.length; i += 1) {
    window += adjusted[i] - adjusted[i - w]
    rolling.push(window / w)
  }
  let sum4 = 0
  for (const r of rolling) sum4 += r ** 4
  return (sum4 / rolling.length) ** 0.25
}

export function bestWindowSpeed(raw: number[], seconds: number): number | null {
  if (seconds <= 0 || raw.length < seconds) return null
  let window = 0
  for (let i = 0; i < seconds; i += 1) window += raw[i]
  let best = window
  for (let i = seconds; i < raw.length; i += 1) {
    window += raw[i] - raw[i - seconds]
    if (window > best) best = window
  }
  return best / seconds
}

export function bestDistanceSeconds(raw: number[], meters: number): number | null {
  const cum: number[] = [0]
  for (const v of raw) cum.push(cum[cum.length - 1] + v)
  let best: number | null = null
  let j = 0
  for (let k = 1; k < cum.length; k += 1) {
    while (j < k && cum[k] - cum[j + 1] >= meters) j += 1
    if (cum[k] - cum[j] >= meters) {
      const span = k - j
      best = best == null ? span : Math.min(best, span)
    }
  }
  return best
}

export function bestEfforts(points: RoutePoint[]): {
  bySeconds: Record<string, number | null>
  byMeters: Record<string, number | null>
} {
  const { raw } = perSecondSeries(points)
  const bySeconds: Record<string, number | null> = {}
  const byMeters: Record<string, number | null> = {}
  for (const s of BEST_EFFORT_SECONDS) bySeconds[String(s)] = bestWindowSpeed(raw, s)
  for (const m of BEST_EFFORT_METERS) byMeters[String(m)] = bestDistanceSeconds(raw, m)
  return { bySeconds, byMeters }
}

/** 100 points = one hour at threshold effort. Method order: pace, heart rate, effort rating, none. */
export function runLoad(input: RunLoadInput): RunLoadResult {
  const seconds = input.movingSeconds ?? 0
  if (!(seconds > 0)) return { load: null, method: 'none' }
  const hours = seconds / 3600
  const { thresholdSpeed, hillAdjustedSpeed: adj, thresholdHR, averageHR, rpe } = input
  let ratio: number
  let method: LoadMethod
  if (thresholdSpeed != null && thresholdSpeed > 0 && adj != null && adj > 0) {
    ratio = Math.min(adj / thresholdSpeed, C.ratioCap)
    method = 'pace'
  } else if (thresholdHR != null && thresholdHR > 0 && averageHR != null && averageHR > 0) {
    ratio = Math.min(averageHR / thresholdHR, C.ratioCap)
    method = 'heart_rate'
  } else if (rpe != null && rpe >= 1 && rpe <= 10) {
    ratio = rpe / C.rpeThreshold
    method = 'rpe'
  } else {
    return { load: null, method: 'none' }
  }
  return { load: hours * ratio * ratio * 100, method }
}

/** Base (42-day) and recent (7-day) exponentially weighted load, one point per day, oldest first. */
export function loadTrends(dailyLoads: number[]): TrendPoint[] {
  const out: TrendPoint[] = []
  const bases: number[] = []
  let base = 0
  let recent = 0
  dailyLoads.forEach((load, i) => {
    const prevBase = base
    const prevRecent = recent
    base = prevBase + (load - prevBase) / C.baseDays
    recent = prevRecent + (load - prevRecent) / C.recentDays
    bases.push(base)
    out.push({
      base,
      recent,
      freshness: prevBase - prevRecent,
      ratio: base > 0 ? recent / base : null,
      weeklyRamp: i >= 7 ? base - bases[i - 7] : null,
    })
  })
  return out
}

/** Threshold estimate from the runner's own best ~45-minute efforts. Rough; show as "estimated". */
export function estimateThresholds(runs: ThresholdRun[]): ThresholdEstimate {
  const speeds: number[] = []
  const hrs: number[] = []
  for (const run of runs) {
    const moving = run.movingSeconds || 0
    const distance = run.distanceMeters || 0
    const wholeRun = moving >= C.thresholdWindowSeconds && moving <= C.thresholdMaxRunSeconds
    if (run.route && run.route.length > 0) {
      const best = bestWindowSpeed(perSecondSeries(run.route).raw, C.thresholdWindowSeconds)
      if (best) speeds.push(best)
    }
    if (wholeRun && distance > 0) speeds.push(distance / moving)
    if (wholeRun && run.averageHR) hrs.push(run.averageHR)
  }
  return {
    thresholdSpeed: speeds.length > 0 ? Math.max(...speeds) : null,
    thresholdHR: hrs.length > 0 ? Math.max(...hrs) : null,
  }
}
