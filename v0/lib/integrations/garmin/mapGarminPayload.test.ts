import { describe, expect, it } from 'vitest'
import { mapGarminPayloadToNormalizedActivity } from './client'

// Activity Details payload: start time, type and distance only inside `summary`.
const detailsPayload = {
  summaryId: '9876-detail',
  activityId: 9876,
  summary: {
    startTimeInSeconds: 1771400000,
    activityType: 'RUNNING',
    distanceInMeters: 8012.4,
    durationInSeconds: 2700,
    movingDurationInSeconds: 2650,
    averageSpeedInMetersPerSecond: 2.97,
    averageHeartRateInBeatsPerMinute: 148,
    maxHeartRateInBeatsPerMinute: 171,
    activeKilocalories: 560,
    totalElevationGainInMeters: 42,
    activityName: 'Evening Run',
    deviceName: 'forerunner 965',
  },
  samples: [
    { startTimeInSeconds: 1771400000, latitudeInDegree: 32.08, longitudeInDegree: 34.78 },
    { startTimeInSeconds: 1771400005, latitudeInDegree: 32.081, longitudeInDegree: 34.781 },
  ],
}

describe('mapGarminPayloadToNormalizedActivity', () => {
  it('reads start time, type, distance and stats from a nested summary', () => {
    const activity = mapGarminPayloadToNormalizedActivity(detailsPayload)

    expect(activity).not.toBeNull()
    expect(activity?.activityId).toBe('9876')
    expect(activity?.startTime).toBe(new Date(1771400000 * 1000).toISOString())
    expect(activity?.typeKey).toBe('running')
    expect(activity?.distanceMeters).toBe(8012.4)
    expect(activity?.durationSeconds).toBe(2700)
    expect(activity?.movingDurationSeconds).toBe(2650)
    expect(activity?.averagePaceSecondsPerKm).toBe(Math.round(1000 / 2.97))
    expect(activity?.averageHeartRate).toBe(148)
    expect(activity?.maxHeartRate).toBe(171)
    expect(activity?.calories).toBe(560)
    expect(activity?.elevationGainMeters).toBe(42)
    expect(activity?.name).toBe('Evening Run')
    expect(activity?.deviceName).toBe('forerunner 965')
    expect(activity?.routePoints).toHaveLength(2)
  })

  it('prefers top-level values when both levels have them', () => {
    const activity = mapGarminPayloadToNormalizedActivity({
      ...detailsPayload,
      startTimeInSeconds: 1771500000,
      activityType: 'TRAIL_RUNNING',
      distanceInMeters: 9000,
    })

    expect(activity?.startTime).toBe(new Date(1771500000 * 1000).toISOString())
    expect(activity?.typeKey).toBe('trail_running')
    expect(activity?.distanceMeters).toBe(9000)
  })

  it('falls back to the summary when a top-level value is null', () => {
    const activity = mapGarminPayloadToNormalizedActivity({
      ...detailsPayload,
      distanceInMeters: null,
    })

    expect(activity?.distanceMeters).toBe(8012.4)
  })

  it('still returns null when no level has a start time', () => {
    expect(
      mapGarminPayloadToNormalizedActivity({ activityId: 1, summary: { distanceInMeters: 5000 } })
    ).toBeNull()
  })

  it('keeps reading flat activity summaries', () => {
    const activity = mapGarminPayloadToNormalizedActivity({
      summaryId: 's1',
      activityId: 'a1',
      activityType: 'RUNNING',
      startTimeInSeconds: 1771400000,
      distanceInMeters: 5000,
      durationInSeconds: 1500,
    })

    expect(activity?.typeKey).toBe('running')
    expect(activity?.distanceMeters).toBe(5000)
  })
})
