import { describe, expect, it } from 'vitest'
import { loadTrends } from '@/lib/analytics/trainingLoad'
import { buildDerivedEvidence, computeGarminAcwrMetrics, GARMIN_LOAD_HISTORY_DAYS } from '@/lib/garminAcwr'
import { computeGarminReadiness, type GarminReadinessDay } from '@/lib/garminReadinessComputer'

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const base = Date.parse(`${dateIso}T00:00:00.000Z`)
  const dayMs = 24 * 60 * 60 * 1000
  return new Date(base + deltaDays * dayMs).toISOString().slice(0, 10)
}

describe('computeGarminAcwrMetrics', () => {
  const endDate = '2026-02-21'

  function steadyRuns(days: number, averageHeartRate: number | null) {
    return Array.from({ length: days }, (_, index) => ({
      startTime: `${shiftIsoDate(endDate, -(days - 1 - index))}T06:00:00.000Z`,
      durationSeconds: 3000,
      averageHeartRate,
      distanceMeters: 10000,
    }))
  }

  it('uses a threshold estimated from the runner\'s own runs and exponentially weighted trends', () => {
    const result = computeGarminAcwrMetrics({ activities: steadyRuns(28, 160), endDate })

    // Every run is 50 min at the estimated threshold (160 bpm): 50/60 * 100 load points.
    const dailyLoad = (3000 / 3600) * 100
    const expected = loadTrends([...Array(GARMIN_LOAD_HISTORY_DAYS - 28).fill(0), ...Array(28).fill(dailyLoad)])
    const last = expected[expected.length - 1]

    expect(result.thresholdHeartRate).toBe(160)
    expect(result.thresholdSource).toBe('estimated')
    expect(result.loadMethodCounts.heart_rate).toBe(28)
    expect(result.recentLoad).toBeCloseTo(last.recent, 2)
    expect(result.baseLoad).toBeCloseTo(last.base, 2)
    expect(result.acuteLoad7d).toBe(result.recentLoad)
    expect(result.chronicLoad28d).toBe(result.baseLoad)
    expect(result.acwr).toBeCloseTo(last.ratio as number, 2)
    expect(result.timeline28).toHaveLength(28)
    expect(result.evidence.dataPointsUsed).toBe(28)
    expect(result.flags).toContain('Threshold heart rate is estimated from your own runs')
  })

  it('gives no load when no run has heart rate, instead of assuming an effort', () => {
    const result = computeGarminAcwrMetrics({ activities: steadyRuns(10, null), endDate })

    expect(result.thresholdHeartRate).toBeNull()
    expect(result.loadMethodCounts.none).toBe(10)
    expect(result.acwr).toBeNull()
    expect(result.recentLoad).toBe(0)
    expect(result.insight).toMatch(/No training load yet/)
    expect(result.flags.some((flag) => flag.startsWith('No threshold heart rate yet'))).toBe(true)
  })

  it('ignores non-running sports when estimating the running threshold', () => {
    const rides = steadyRuns(10, 175).map((ride) => ({ ...ride, sport: 'cycling' }))
    const runs = steadyRuns(4, 165).map((run) => ({ ...run, sport: 'running' }))
    const result = computeGarminAcwrMetrics({ activities: [...rides, ...runs], endDate })

    expect(result.thresholdHeartRate).toBe(165)
  })

  it('prefers a threshold the runner provided over the estimate', () => {
    const result = computeGarminAcwrMetrics({ activities: steadyRuns(14, 160), endDate, thresholdHeartRate: 170 })

    expect(result.thresholdHeartRate).toBe(170)
    expect(result.thresholdSource).toBe('provided')
  })

  it('describes load with neutral words, never as risk', () => {
    const spike = [...steadyRuns(28, 140), ...Array.from({ length: 5 }, (_, i) => ({
      startTime: `${shiftIsoDate(endDate, i + 1)}T06:00:00.000Z`,
      durationSeconds: 5400,
      averageHeartRate: 175,
      distanceMeters: 16000,
    }))]
    const result = computeGarminAcwrMetrics({ activities: spike, endDate: shiftIsoDate(endDate, 5) })

    expect(['higher', 'much_higher']).toContain(result.zone)
    expect(`${result.insight} ${result.flags.join(' ')}`).not.toMatch(/risk|danger|sweet/i)
  })
})

describe('computeGarminReadiness', () => {
  function buildReadinessTimeline(
    endDate: string,
    template: Omit<GarminReadinessDay, 'date'>,
    count = 28
  ): GarminReadinessDay[] {
    return Array.from({ length: count }, (_, index) => ({
      date: shiftIsoDate(endDate, -(count - 1 - index)),
      ...template,
    }))
  }

  it('returns excellent readiness (>80) for strong recovery signals', () => {
    const endDate = '2026-02-21'
    const days = buildReadinessTimeline(endDate, {
      hrv: 50,
      sleepScore: 80,
      restingHr: 50,
      stress: 40,
    })
    days[days.length - 1] = {
      date: endDate,
      hrv: 70,
      sleepScore: 90,
      restingHr: 45,
      stress: 15,
    }

    const result = computeGarminReadiness({
      days,
      endDate,
    })

    expect(result.score).toBeGreaterThan(80)
    expect(result.label).toContain('may indicate')
    expect(result.insight).toContain('This is not medical advice.')
  })

  it('returns poor readiness (<40) for weak recovery signals', () => {
    const endDate = '2026-02-21'
    const days = buildReadinessTimeline(endDate, {
      hrv: 60,
      sleepScore: 70,
      restingHr: 50,
      stress: 30,
    })
    days[days.length - 1] = {
      date: endDate,
      hrv: 40,
      sleepScore: 45,
      restingHr: 58,
      stress: 90,
    }

    const result = computeGarminReadiness({
      days,
      endDate,
    })

    expect(result.score).toBeLessThan(40)
    expect(result.label).toContain('may indicate')
  })
})

describe('buildDerivedEvidence', () => {
  it('marks medium confidence when 10 of 28 days are missing', () => {
    const evidence = buildDerivedEvidence({
      dataPointsUsed: 18,
      windowDays: 28,
    })

    expect(evidence.missingDays).toBe(10)
    expect(evidence.confidence).toBe('medium')
    expect(evidence.flags.some((flag) => flag.includes('Missing data for 10 days'))).toBe(true)
  })
})
