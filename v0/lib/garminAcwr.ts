import { estimateThresholds, loadTrends, runLoad, type LoadMethod } from '@/lib/analytics/trainingLoad'

export type DerivedConfidence = 'high' | 'medium' | 'low'

export interface DerivedEvidence {
  dataPointsUsed: number
  missingDays: number
  confidence: DerivedConfidence
  flags: string[]
  userExplanation: string
}

export interface GarminActivityLoadSample {
  startTime: string | Date
  durationSeconds: number | null
  averageHeartRate?: number | null
  thresholdHeartRate?: number | null
  distanceMeters?: number | null
  /** Garmin sport key when known. Only runs feed the threshold estimate. */
  sport?: string | null
}

function isRunningSport(sport: string | null | undefined): boolean {
  // Unknown sport (older rows) still counts; a known non-running sport never sets the running threshold.
  if (sport == null || sport.trim() === '') return true
  return sport.toLowerCase().includes('run')
}

export interface ComputeGarminAcwrInput {
  activities: GarminActivityLoadSample[]
  endDate?: string | Date
  /** The runner's own threshold HR when they set one. Never a global default. */
  thresholdHeartRate?: number | null
}

/**
 * How recent load compares with the runner's base. Descriptive only: this is
 * not an injury-risk scale (spec: specs/runsmart-training-analytics.md).
 */
export type AcwrZone = 'lower' | 'usual' | 'higher' | 'much_higher'

export interface GarminAcwrMetrics {
  /** Recent load: 7-day exponentially weighted run load. Name kept for the stored `acute_load_7d` column. */
  acuteLoad7d: number
  /** Base: 42-day exponentially weighted run load. Name kept for the stored `chronic_load_28d` column. */
  chronicLoad28d: number
  /** Load ratio = recent load / base. */
  acwr: number | null
  recentLoad: number
  baseLoad: number
  /** Yesterday's base minus yesterday's recent load. */
  freshness: number
  weeklyRamp: number | null
  thresholdHeartRate: number | null
  thresholdSource: 'provided' | 'estimated' | null
  loadMethodCounts: Record<LoadMethod, number>
  /** Last 28 days of base, recent load and load ratio, oldest first (what the charts plot). */
  timeline28: GarminLoadTimelinePoint[]
  monotony7d: number | null
  strain7d: number
  weeklyVolumeMeters7d: number | null
  zone: AcwrZone
  evidence: DerivedEvidence
  flags: string[]
  insight: string
  disclaimer: string
  dailyLoads7d: number[]
  dailyLoads28d: number[]
}

const MEDICAL_DISCLAIMER =
  'This is not medical advice. If you experience pain or dizziness, stop and consult a professional.'

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000

function round(value: number, precision = 2): number {
  const factor = 10 ** precision
  return Math.round(value * factor) / factor
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function resolveDateString(value: string | Date): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().slice(0, 10)
  }

  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return null
  return new Date(parsed).toISOString().slice(0, 10)
}

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const parsed = Date.parse(`${dateIso}T00:00:00.000Z`)
  return new Date(parsed + deltaDays * MILLISECONDS_PER_DAY).toISOString().slice(0, 10)
}

function mean(values: number[]): number {
  if (values.length === 0) return 0
  const total = values.reduce((sum, value) => sum + value, 0)
  return total / values.length
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) return 0
  const average = mean(values)
  const variance = mean(values.map((value) => (value - average) ** 2))
  return Math.sqrt(variance)
}

function computeConfidenceLevel(dataPointsUsed: number): DerivedConfidence {
  if (dataPointsUsed >= 21) return 'high'
  if (dataPointsUsed < 7) return 'low'
  return 'medium'
}

export function buildDerivedEvidence(params: {
  dataPointsUsed: number
  windowDays?: number
  dataLabel?: string
}): DerivedEvidence {
  const windowDays = params.windowDays ?? 28
  const dataPointsUsed = Math.max(0, Math.min(windowDays, Math.round(params.dataPointsUsed)))
  const missingDays = Math.max(0, windowDays - dataPointsUsed)
  const confidence = computeConfidenceLevel(dataPointsUsed)
  const dataLabel = params.dataLabel ?? 'data'
  const flags: string[] = []

  if (missingDays > 0) {
    flags.push(`Missing ${dataLabel} for ${missingDays} days`)
  }

  if (confidence === 'low') {
    flags.push('Low data confidence')
  }

  return {
    dataPointsUsed,
    missingDays,
    confidence,
    flags,
    userExplanation: `Based on your last ${windowDays} days of training.`,
  }
}

function resolveAcwrZone(ratio: number | null): AcwrZone {
  if (ratio == null || ratio < 0.8) return 'lower'
  if (ratio < 1.3) return 'usual'
  if (ratio < 1.5) return 'higher'
  return 'much_higher'
}

function buildAcwrInsight(zone: AcwrZone, hasLoad: boolean): string {
  if (!hasLoad) {
    return 'No training load yet. It needs Garmin runs with heart rate, including one steady 45-75 minute run to estimate your threshold heart rate.'
  }
  if (zone === 'usual') return 'Your recent load is about the same as your usual training.'
  if (zone === 'lower') return 'Your recent load is lower than your usual training.'
  if (zone === 'higher') return 'Your recent load is higher than your usual training. An easy day fits well.'
  return `Your recent load is much higher than your usual training. Plan some easier days. ${MEDICAL_DISCLAIMER}`
}

/** Days of history used for base (42-day EWMA) and the threshold estimate. */
export const GARMIN_LOAD_HISTORY_DAYS = 120

export interface GarminLoadTimelinePoint {
  date: string
  dailyLoad: number
  base: number
  recent: number
  freshness: number
  ratio: number | null
  weeklyRamp: number | null
}

interface GarminLoadSeries {
  timeline: GarminLoadTimelinePoint[]
  distanceByDate: Map<string, number>
  thresholdHeartRate: number | null
  thresholdSource: 'provided' | 'estimated' | null
  methodCounts: Record<LoadMethod, number>
}

function computeGarminLoadSeries(input: ComputeGarminAcwrInput, endDate: string): GarminLoadSeries {
  const startDate = shiftIsoDate(endDate, -(GARMIN_LOAD_HISTORY_DAYS - 1))
  const inWindow = input.activities.filter((activity) => {
    const date = resolveDateString(activity.startTime)
    return date != null && date >= startDate && date <= endDate
  })

  const provided = toNumber(input.thresholdHeartRate)
  const estimate = estimateThresholds(
    inWindow.filter((activity) => isRunningSport(activity.sport)).map((activity) => ({
      movingSeconds: toNumber(activity.durationSeconds) ?? 0,
      distanceMeters: toNumber(activity.distanceMeters) ?? 0,
      averageHR: toNumber(activity.averageHeartRate),
    }))
  )
  const thresholdHeartRate = provided != null && provided > 0 ? provided : estimate.thresholdHR
  const thresholdSource = provided != null && provided > 0 ? 'provided' : estimate.thresholdHR != null ? 'estimated' : null

  const methodCounts: Record<LoadMethod, number> = { pace: 0, heart_rate: 0, rpe: 0, none: 0 }
  const loadByDate = new Map<string, number>()
  const distanceByDate = new Map<string, number>()
  for (const activity of inWindow) {
    const date = resolveDateString(activity.startTime) as string
    const result = runLoad({
      movingSeconds: toNumber(activity.durationSeconds) ?? 0,
      averageHR: toNumber(activity.averageHeartRate),
      thresholdHR: toNumber(activity.thresholdHeartRate) ?? thresholdHeartRate,
    })
    methodCounts[result.method] += 1
    if (result.load != null) loadByDate.set(date, (loadByDate.get(date) ?? 0) + result.load)
    const distanceMeters = toNumber(activity.distanceMeters)
    if (distanceMeters != null && distanceMeters > 0) {
      distanceByDate.set(date, (distanceByDate.get(date) ?? 0) + distanceMeters)
    }
  }

  const dates: string[] = []
  for (let offset = GARMIN_LOAD_HISTORY_DAYS - 1; offset >= 0; offset -= 1) dates.push(shiftIsoDate(endDate, -offset))
  const dailyLoads = dates.map((date) => loadByDate.get(date) ?? 0)
  const trends = loadTrends(dailyLoads)
  const timeline = dates.map((date, i) => ({ date, dailyLoad: dailyLoads[i], ...trends[i] }))
  return { timeline, distanceByDate, thresholdHeartRate, thresholdSource, methodCounts }
}

/** Day-by-day base, recent load and freshness ending at `endDate` (the last `days` days). */
export function computeGarminLoadTimeline(input: ComputeGarminAcwrInput, days: number): GarminLoadTimelinePoint[] {
  const endDate = resolveEndDate(input)
  const { timeline } = computeGarminLoadSeries(input, endDate)
  return timeline.slice(-Math.max(1, Math.min(days, timeline.length)))
}

function resolveEndDate(input: ComputeGarminAcwrInput): string {
  const explicit = input.endDate ? resolveDateString(input.endDate) : null
  if (explicit) return explicit

  const latestActivityDate = input.activities
    .map((activity) => resolveDateString(activity.startTime))
    .filter((value): value is string => value != null)
    .sort()
    .pop()
  if (latestActivityDate) return latestActivityDate

  return new Date().toISOString().slice(0, 10)
}

export function computeGarminAcwrMetrics(input: ComputeGarminAcwrInput): GarminAcwrMetrics {
  const endDate = resolveEndDate(input)
  const series = computeGarminLoadSeries(input, endDate)
  const last28 = series.timeline.slice(-28)
  const latest = series.timeline[series.timeline.length - 1]

  const dailyLoads28d = last28.map((point) => round(point.dailyLoad, 4))
  const dailyLoads7d = dailyLoads28d.slice(-7)
  const dataPointsUsed = dailyLoads28d.filter((load) => load > 0).length
  const hasLoad = series.timeline.some((point) => point.dailyLoad > 0)

  const recentLoad = round(latest.recent)
  const baseLoad = round(latest.base)
  const acwr = hasLoad && latest.ratio != null ? round(latest.ratio, 3) : null
  const meanLoad7d = mean(dailyLoads7d)
  const monotonyStdDev = standardDeviation(dailyLoads7d)
  const monotony7d = monotonyStdDev > 0 ? round(meanLoad7d / monotonyStdDev, 3) : null
  const strain7d = round(dailyLoads7d.reduce((sum, value) => sum + value, 0) * (monotony7d ?? 0))
  const weeklyVolumeMetersRaw = last28
    .slice(-7)
    .reduce((sum, point) => sum + (series.distanceByDate.get(point.date) ?? 0), 0)
  const weeklyVolumeMeters7d = weeklyVolumeMetersRaw > 0 ? round(weeklyVolumeMetersRaw, 2) : null

  const evidence = buildDerivedEvidence({
    dataPointsUsed,
    windowDays: 28,
    dataLabel: 'training data',
  })
  const zone = resolveAcwrZone(acwr)
  const flags = [...evidence.flags]
  if (series.thresholdHeartRate == null) {
    flags.push('No threshold heart rate yet: load needs one steady 45-75 minute run with heart rate')
  } else if (series.thresholdSource === 'estimated') {
    flags.push('Threshold heart rate is estimated from your own runs')
  }
  if (zone === 'higher' || zone === 'much_higher') flags.push('Recent load is higher than your usual training')
  if (monotony7d != null && monotony7d >= 2) flags.push('Your last 7 days had very similar load every day')

  return {
    acuteLoad7d: recentLoad,
    chronicLoad28d: baseLoad,
    acwr,
    recentLoad,
    baseLoad,
    freshness: round(latest.freshness),
    weeklyRamp: latest.weeklyRamp == null ? null : round(latest.weeklyRamp),
    thresholdHeartRate: series.thresholdHeartRate,
    thresholdSource: series.thresholdSource,
    loadMethodCounts: series.methodCounts,
    timeline28: last28,
    monotony7d,
    strain7d,
    weeklyVolumeMeters7d,
    zone,
    evidence,
    flags,
    insight: buildAcwrInsight(zone, hasLoad),
    disclaimer: MEDICAL_DISCLAIMER,
    dailyLoads7d,
    dailyLoads28d,
  }
}
