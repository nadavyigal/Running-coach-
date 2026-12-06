import { describe, expect, it } from 'vitest'
import { buildGarminTelemetryRecords, withGarminTelemetryRecords } from './telemetryRecords'

describe('buildGarminTelemetryRecords', () => {
  it('maps Garmin Activity Details samples to the view shape', () => {
    const records = buildGarminTelemetryRecords([
      { startTimeInSeconds: 1771400000, latitudeInDegree: 32.08, longitudeInDegree: 34.78, elevationInMeters: 12.5, heartRate: 140 },
      { startTimeInSeconds: 1771400005, latitudeInDegree: '32.081', longitudeInDegree: '34.781' },
    ])

    expect(records).toEqual([
      { lat: 32.08, lng: 34.78, timestampMs: 1771400000000, altitudeM: 12.5 },
      { lat: 32.081, lng: 34.781, timestampMs: 1771400005000 },
    ])
  })

  it('drops samples without a usable position', () => {
    const records = buildGarminTelemetryRecords([
      { startTimeInSeconds: 1, heartRate: 120 },
      { latitudeInDegree: 0, longitudeInDegree: 0 },
      { latitudeInDegree: 95, longitudeInDegree: 10 },
      { latitudeInDegree: 32.1, longitudeInDegree: 34.8 },
    ])

    expect(records).toEqual([{ lat: 32.1, lng: 34.8 }])
  })
})

describe('withGarminTelemetryRecords', () => {
  it('adds records from samples and keeps the other telemetry keys', () => {
    const result = withGarminTelemetryRecords({
      activityId: 'a1',
      samples: [{ latitudeInDegree: 32.1, longitudeInDegree: 34.8 }],
    })

    expect(result.activityId).toBe('a1')
    expect(result.records).toEqual([{ lat: 32.1, lng: 34.8 }])
  })

  it('keeps existing records and leaves telemetry without GPS unchanged', () => {
    const existing = { records: [{ lat: 1, lng: 2 }], samples: [{ latitudeInDegree: 3, longitudeInDegree: 4 }] }
    expect(withGarminTelemetryRecords(existing)).toBe(existing)

    const noGps = { samples: [{ heartRate: 150 }] }
    expect(withGarminTelemetryRecords(noGps)).toBe(noGps)
  })
})
