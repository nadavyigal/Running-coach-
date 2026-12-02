// GPS points for the iOS map.
//
// The production view `garmin_activity_points` reads
// garmin_activities.telemetry_json -> 'records' as an array of
// { lat, lng, timestampMs?, altitudeM? } and drops entries without lat/lng
// (checked read-only against production on 2026-11-29).
// Garmin Activity Details samples use latitudeInDegree / longitudeInDegree /
// startTimeInSeconds / elevationInMeters.

export interface GarminTelemetryRecord {
  lat: number
  lng: number
  timestampMs?: number
  altitudeM?: number
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function firstNumber(sample: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = toFiniteNumber(sample[key])
    if (value != null) return value
  }
  return null
}

export function buildGarminTelemetryRecords(
  samples: ReadonlyArray<Record<string, unknown>>
): GarminTelemetryRecord[] {
  const records: GarminTelemetryRecord[] = []

  for (const sample of samples) {
    const lat = firstNumber(sample, ['latitudeInDegree', 'lat', 'latitude'])
    const lng = firstNumber(sample, ['longitudeInDegree', 'lng', 'lon', 'longitude'])
    if (lat == null || lng == null) continue
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue
    // Garmin uses (0, 0) for "no fix"; it is never a real run location.
    if (lat === 0 && lng === 0) continue

    const record: GarminTelemetryRecord = { lat, lng }

    const timestampMs = firstNumber(sample, ['timestampMs'])
    const startSeconds = firstNumber(sample, ['startTimeInSeconds', 'timestampInSeconds'])
    if (timestampMs != null) record.timestampMs = Math.round(timestampMs)
    else if (startSeconds != null) record.timestampMs = Math.round(startSeconds * 1000)

    const altitudeM = firstNumber(sample, ['elevationInMeters', 'altitudeM', 'altitude', 'elevation'])
    if (altitudeM != null) record.altitudeM = altitudeM

    records.push(record)
  }

  return records
}

// Adds `records` to a telemetry object when it has GPS samples and no records yet.
export function withGarminTelemetryRecords(telemetry: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(telemetry.records) && telemetry.records.length > 0) return telemetry
  const samples = Array.isArray(telemetry.samples)
    ? telemetry.samples.filter(
        (entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null
      )
    : []
  const records = buildGarminTelemetryRecords(samples)
  return records.length > 0 ? { ...telemetry, records } : telemetry
}
