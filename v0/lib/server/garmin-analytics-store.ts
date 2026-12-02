import 'server-only'

import { extractBodyBatteryDailySummary } from '@/lib/garmin/bodyBatteryTimeSeries'
import type { GarminDatasetKey } from '@/lib/server/garmin-export-store'
import { getGarminOAuthState } from '@/lib/server/garmin-oauth-store'
import { createAdminClient } from '@/lib/supabase/admin'
import { withGarminTelemetryRecords } from '@/lib/integrations/garmin/telemetryRecords'

interface GarminSyncActivity {
  activityId: string | null
  activityName: string
  activityType: string
  startTimeGMT: string | null
  distance: number
  duration: number
  averageHR: number | null
  maxHR: number | null
  calories: number | null
  averagePace: number | null
  elevationGain: number | null
  elevationLoss?: number | null
  maxSpeedMps?: number | null
  averageCadence?: number | null
  maxCadence?: number | null
  lapSummaries?: Record<string, unknown>[]
  splitSummaries?: Record<string, unknown>[]
  intervalSummaries?: Record<string, unknown>[]
  telemetry?: Record<string, unknown>
  deviceName?: string | null
}

interface GarminSyncSleepRecord {
  date: string
  totalSleepSeconds: number | null
  sleepScores: {
    overall?: {
      value?: number
    }
  } | null
}

export interface PersistGarminSyncInput {
  userId: number
  activities: GarminSyncActivity[]
  sleep: GarminSyncSleepRecord[]
  datasets: Record<GarminDatasetKey, Record<string, unknown>[]>
}

export interface PersistGarminSyncResult {
  activitiesUpserted: number
  dailyMetricsUpserted: number
}

interface DailyMetricAccumulator {
  date: string
  steps: number | null
  sleepScore: number | null
  sleepDurationS: number | null
  hrv: number | null
  restingHr: number | null
  stress: number | null
  bodyBattery: number | null
  bodyBatteryStart: number | null
  bodyBatteryPeak: number | null
  bodyBatteryEnd: number | null
  bodyBatteryCharged: number | null
  bodyBatteryDrained: number | null
  bodyBatteryBalance: number | null
  trainingReadiness: number | null
  vo2max: number | null
  weight: number | null
  spo2: number | null
  respirationRate: number | null
  skinTempC: number | null
  bloodPressureSystolic: number | null
  bloodPressureDiastolic: number | null
  rawJson: Record<string, unknown>
}

function getString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => asRecord(entry))
    .filter((entry) => Object.keys(entry).length > 0)
}

function getNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function getDateString(value: unknown): string | null {
  const raw = getString(value)
  if (!raw) return null

  const dateOnlyMatch = raw.match(/^\d{4}-\d{2}-\d{2}$/)
  if (dateOnlyMatch) return raw

  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10)
}

function getDateFromEpochSeconds(value: unknown): string | null {
  const seconds = getNumber(value)
  if (seconds == null) return null
  const parsed = new Date(seconds * 1000)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10)
}

function pickNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = getNumber(record[key])
    if (value != null) return value
  }
  return null
}

function pickNestedNumber(record: Record<string, unknown>, paths: string[][]): number | null {
  for (const path of paths) {
    let current: unknown = record
    for (const key of path) {
      if (!current || typeof current !== 'object') {
        current = null
        break
      }
      current = (current as Record<string, unknown>)[key]
    }
    const value = getNumber(current)
    if (value != null) return value
  }
  return null
}

function normalizeWeightKg(value: number | null): number | null {
  if (value == null) return null
  if (value > 250) return Number((value / 1000).toFixed(2))
  return Number(value.toFixed(2))
}

function getOrCreateDailyMetric(map: Map<string, DailyMetricAccumulator>, date: string): DailyMetricAccumulator {
  const existing = map.get(date)
  if (existing) return existing

  const created: DailyMetricAccumulator = {
    date,
    steps: null,
    sleepScore: null,
    sleepDurationS: null,
    hrv: null,
    restingHr: null,
    stress: null,
    bodyBattery: null,
    bodyBatteryStart: null,
    bodyBatteryPeak: null,
    bodyBatteryEnd: null,
    bodyBatteryCharged: null,
    bodyBatteryDrained: null,
    bodyBatteryBalance: null,
    trainingReadiness: null,
    vo2max: null,
    weight: null,
    spo2: null,
    respirationRate: null,
    skinTempC: null,
    bloodPressureSystolic: null,
    bloodPressureDiastolic: null,
    rawJson: {},
  }

  map.set(date, created)
  return created
}

function addRawDataset(
  metric: DailyMetricAccumulator,
  datasetKey: GarminDatasetKey,
  payload: Record<string, unknown>
): void {
  const existing = metric.rawJson[datasetKey]
  if (Array.isArray(existing)) {
    metric.rawJson[datasetKey] = [...existing, payload]
    return
  }
  metric.rawJson[datasetKey] = [payload]
}

function buildDailyMetricsRows(input: {
  datasets: Record<GarminDatasetKey, Record<string, unknown>[]>
  sleep: GarminSyncSleepRecord[]
}): DailyMetricAccumulator[] {
  const { datasets, sleep } = input
  const byDate = new Map<string, DailyMetricAccumulator>()

  for (const entry of sleep) {
    const date = getDateString(entry.date)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.sleepDurationS = entry.totalSleepSeconds ?? metric.sleepDurationS
    const score = getNumber(entry.sleepScores?.overall?.value)
    metric.sleepScore = score ?? metric.sleepScore
  }

  for (const sleepRecord of datasets.sleeps ?? []) {
    const date =
      getDateString(sleepRecord.calendarDate) ??
      getDateString(sleepRecord.date) ??
      getDateFromEpochSeconds(sleepRecord.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.sleepDurationS =
      pickNumber(sleepRecord, ['durationInSeconds', 'totalSleepSeconds']) ?? metric.sleepDurationS
    metric.sleepScore =
      pickNumber(sleepRecord, ['overallSleepScore', 'sleepScore']) ??
      pickNestedNumber(sleepRecord, [['sleepScores', 'overall', 'value']]) ??
      metric.sleepScore
    addRawDataset(metric, 'sleeps', sleepRecord)
  }

  for (const daily of datasets.dailies ?? []) {
    const date =
      getDateString(daily.calendarDate) ??
      getDateString(daily.date) ??
      getDateFromEpochSeconds(daily.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.steps = pickNumber(daily, ['steps', 'totalSteps', 'stepsCount']) ?? metric.steps
    metric.restingHr =
      pickNumber(daily, ['restingHeartRateInBeatsPerMinute', 'restingHeartRate', 'restingHeartRateBpm']) ??
      metric.restingHr
    metric.stress =
      pickNumber(daily, ['averageStressLevel', 'stressLevel', 'overallStressLevel']) ?? metric.stress
    metric.bodyBattery =
      pickNumber(daily, ['bodyBattery', 'bodyBatteryMostRecentValue', 'bodyBatteryValue']) ?? metric.bodyBattery
    metric.bodyBatteryCharged = pickNumber(daily, ['bodyBatteryChargedValue']) ?? metric.bodyBatteryCharged
    metric.bodyBatteryDrained = pickNumber(daily, ['bodyBatteryDrainedValue']) ?? metric.bodyBatteryDrained
    metric.bodyBatteryBalance =
      pickNumber(daily, ['bodyBatteryBalance']) ??
      (metric.bodyBatteryCharged != null && metric.bodyBatteryDrained != null
        ? Number((metric.bodyBatteryCharged - metric.bodyBatteryDrained).toFixed(2))
        : metric.bodyBatteryBalance)
    metric.trainingReadiness =
      pickNumber(daily, ['trainingReadiness', 'trainingReadinessScore']) ?? metric.trainingReadiness
    addRawDataset(metric, 'dailies', daily)
  }

  for (const metricRow of datasets.userMetrics ?? []) {
    const date =
      getDateString(metricRow.calendarDate) ??
      getDateString(metricRow.measurementDate) ??
      getDateString(metricRow.date)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.vo2max = pickNumber(metricRow, ['vo2Max', 'vo2max']) ?? metric.vo2max
    metric.weight = normalizeWeightKg(pickNumber(metricRow, ['weight', 'bodyMassInKilograms'])) ?? metric.weight
    addRawDataset(metric, 'userMetrics', metricRow)
  }

  for (const metricRow of datasets.bodyComps ?? []) {
    const date =
      getDateString(metricRow.calendarDate) ??
      getDateString(metricRow.measurementDate) ??
      getDateString(metricRow.date)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.weight = normalizeWeightKg(pickNumber(metricRow, ['weight', 'bodyMassInGrams', 'bodyMass'])) ?? metric.weight
    addRawDataset(metric, 'bodyComps', metricRow)
  }

  for (const hrv of datasets.hrv ?? []) {
    const date =
      getDateString(hrv.calendarDate) ??
      getDateString(hrv.date) ??
      getDateFromEpochSeconds(hrv.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.hrv = pickNumber(hrv, ['lastNight', 'weeklyAvg', 'lastNightAvg', 'dailyAvg', 'hrvValue', 'value']) ?? metric.hrv
    addRawDataset(metric, 'hrv', hrv)
  }

  for (const stressDetail of datasets.stressDetails ?? []) {
    const date =
      getDateString(stressDetail.calendarDate) ??
      getDateString(stressDetail.date) ??
      getDateFromEpochSeconds(stressDetail.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.stress =
      pickNumber(stressDetail, ['stressLevel', 'averageStressLevel', 'stressLevelValue']) ?? metric.stress

    // A day can have multiple stressDetails entries (e.g. multiple sync segments); merge
    // extremes across all of them instead of letting the last-processed entry win.
    const bodyBatterySummary = extractBodyBatteryDailySummary(stressDetail.timeOffsetBodyBatteryValues)
    if (bodyBatterySummary.start != null) {
      metric.bodyBatteryStart =
        metric.bodyBatteryStart == null
          ? bodyBatterySummary.start
          : Math.min(metric.bodyBatteryStart, bodyBatterySummary.start)
    }
    if (bodyBatterySummary.peak != null) {
      metric.bodyBatteryPeak =
        metric.bodyBatteryPeak == null
          ? bodyBatterySummary.peak
          : Math.max(metric.bodyBatteryPeak, bodyBatterySummary.peak)
    }
    if (bodyBatterySummary.end != null) {
      metric.bodyBatteryEnd =
        metric.bodyBatteryEnd == null
          ? bodyBatterySummary.end
          : Math.max(metric.bodyBatteryEnd, bodyBatterySummary.end)
      metric.bodyBattery = metric.bodyBatteryEnd
    }

    addRawDataset(metric, 'stressDetails', stressDetail)
  }

  for (const pulseoxEntry of datasets.pulseox ?? []) {
    const date =
      getDateString(pulseoxEntry.calendarDate) ??
      getDateString(pulseoxEntry.date) ??
      getDateFromEpochSeconds(pulseoxEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.spo2 =
      pickNumber(pulseoxEntry, ['averageSpo2', 'spo2Value', 'spo2', 'latestSpo2', 'value']) ?? metric.spo2
    addRawDataset(metric, 'pulseox', pulseoxEntry)
  }

  for (const respirationEntry of datasets.allDayRespiration ?? []) {
    const date =
      getDateString(respirationEntry.calendarDate) ??
      getDateString(respirationEntry.date) ??
      getDateFromEpochSeconds(respirationEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.respirationRate =
      pickNumber(respirationEntry, [
        'avgWakingRespirationValue',
        'avgSleepRespirationValue',
        'avgRespirationValue',
        'value',
      ]) ?? metric.respirationRate
    addRawDataset(metric, 'allDayRespiration', respirationEntry)
  }

  for (const skinTempEntry of datasets.skinTemp ?? []) {
    const date =
      getDateString(skinTempEntry.calendarDate) ??
      getDateString(skinTempEntry.date) ??
      getDateFromEpochSeconds(skinTempEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.skinTempC =
      pickNumber(skinTempEntry, ['averageSkinTemp', 'skinTemp', 'value', 'nightAvg']) ?? metric.skinTempC
    addRawDataset(metric, 'skinTemp', skinTempEntry)
  }

  for (const bpEntry of datasets.bloodPressures ?? []) {
    const date =
      getDateString(bpEntry.calendarDate) ??
      getDateString(bpEntry.measurementDate) ??
      getDateString(bpEntry.date) ??
      getDateFromEpochSeconds(bpEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    metric.bloodPressureSystolic =
      pickNumber(bpEntry, ['systolic', 'systolicValue', 'systolicBloodPressure']) ?? metric.bloodPressureSystolic
    metric.bloodPressureDiastolic =
      pickNumber(bpEntry, ['diastolic', 'diastolicValue', 'diastolicBloodPressure']) ?? metric.bloodPressureDiastolic
    addRawDataset(metric, 'bloodPressures', bpEntry)
  }

  // epochs and healthSnapshot — store in raw_json only (high-cardinality time-series)
  for (const epochEntry of datasets.epochs ?? []) {
    const date =
      getDateString(epochEntry.calendarDate) ??
      getDateString(epochEntry.date) ??
      getDateFromEpochSeconds(epochEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    addRawDataset(metric, 'epochs', epochEntry)
  }

  for (const snapshotEntry of datasets.healthSnapshot ?? []) {
    const date =
      getDateString(snapshotEntry.calendarDate) ??
      getDateString(snapshotEntry.date) ??
      getDateFromEpochSeconds(snapshotEntry.startTimeInSeconds)
    if (!date) continue

    const metric = getOrCreateDailyMetric(byDate, date)
    addRawDataset(metric, 'healthSnapshot', snapshotEntry)
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

function dedupeByKey<T>(items: T[], keySelector: (item: T) => string): T[] {
  const deduped = new Map<string, T>()
  for (const item of items) {
    deduped.set(keySelector(item), item)
  }
  return Array.from(deduped.values())
}

function hasRouteRecords(telemetry: unknown): telemetry is { records: unknown[] } {
  const records = (telemetry as { records?: unknown } | null)?.records
  return Array.isArray(records) && records.length > 0
}

// A summary-only snapshot has no GPS samples, so its telemetry_json has no
// `records`. The batch upsert writes the whole telemetry_json column, which would
// wipe a route stored by an earlier delivery. Read the stored records for those
// activities first and carry them over.
async function loadStoredRouteRecords(
  supabase: ReturnType<typeof createAdminClient>,
  userId: number,
  activityIds: string[]
): Promise<Map<string, unknown[]>> {
  const stored = new Map<string, unknown[]>()
  for (const idChunk of chunk(activityIds, 200)) {
    if (idChunk.length === 0) continue
    const { data, error } = await supabase
      .from('garmin_activities')
      .select('activity_id, telemetry_json')
      .eq('user_id', userId)
      .in('activity_id', idChunk)
    if (error) {
      throw new Error(`Failed to read stored garmin_activities routes: ${error.message}`)
    }
    for (const row of (data ?? []) as Array<{ activity_id: unknown; telemetry_json: unknown }>) {
      if (typeof row.activity_id === 'string' && hasRouteRecords(row.telemetry_json)) {
        stored.set(row.activity_id, row.telemetry_json.records)
      }
    }
  }
  return stored
}

export async function persistGarminSyncSnapshot(input: PersistGarminSyncInput): Promise<PersistGarminSyncResult> {
  const { userId, activities, sleep, datasets } = input

  const supabase = createAdminClient()
  const oauthState = await getGarminOAuthState(userId)
  const authUserId = oauthState?.authUserId ?? null
  const nowIso = new Date().toISOString()

  const activityRows = dedupeByKey(
    activities
    .filter((activity) => typeof activity.activityId === 'string' && activity.activityId.length > 0)
    .map((activity) => ({
      user_id: userId,
      auth_user_id: authUserId,
      activity_id: String(activity.activityId),
      start_time: activity.startTimeGMT,
      sport: activity.activityType,
      duration_s: Number.isFinite(activity.duration) ? Math.round(activity.duration) : null,
      distance_m: Number.isFinite(activity.distance) ? Number((activity.distance * 1000).toFixed(2)) : null,
      avg_hr: activity.averageHR,
      max_hr: activity.maxHR,
      avg_pace: activity.averagePace,
      elevation_gain_m: activity.elevationGain,
      elevation_loss_m: activity.elevationLoss ?? null,
      max_speed_mps: activity.maxSpeedMps ?? null,
      avg_cadence_spm: activity.averageCadence ?? null,
      max_cadence_spm: activity.maxCadence ?? null,
      lap_summaries: asRecordArray(activity.lapSummaries),
      split_summaries: asRecordArray(activity.splitSummaries),
      interval_summaries: asRecordArray(activity.intervalSummaries),
      calories: activity.calories,
      source: 'garmin_sync',
      device_name: activity.deviceName ?? null,
      raw_json: activity,
      // Adds telemetry_json.records (GPS points for the iOS map) when samples exist.
      telemetry_json: withGarminTelemetryRecords(asRecord(activity.telemetry)),
      updated_at: nowIso,
    })),
    (row) => `${row.user_id}:${row.activity_id}`
  )

  const dailyRows = dedupeByKey(
    buildDailyMetricsRows({ datasets, sleep }).map((row) => ({
      user_id: userId,
      auth_user_id: authUserId,
      date: row.date,
      steps: row.steps,
      sleep_score: row.sleepScore,
      sleep_duration_s: row.sleepDurationS,
      hrv: row.hrv,
      resting_hr: row.restingHr,
      stress: row.stress,
      body_battery: row.bodyBattery,
      body_battery_start: row.bodyBatteryStart,
      body_battery_peak: row.bodyBatteryPeak,
      body_battery_end: row.bodyBatteryEnd,
      body_battery_charged: row.bodyBatteryCharged,
      body_battery_drained: row.bodyBatteryDrained,
      body_battery_balance: row.bodyBatteryBalance,
      training_readiness: row.trainingReadiness,
      vo2max: row.vo2max,
      weight: row.weight,
      spo2: row.spo2,
      respiration_rate: row.respirationRate,
      skin_temp_c: row.skinTempC,
      blood_pressure_systolic: row.bloodPressureSystolic,
      blood_pressure_diastolic: row.bloodPressureDiastolic,
      raw_json: row.rawJson,
      updated_at: nowIso,
    })),
    (row) => `${row.user_id}:${row.date}`
  )

  const routelessIds = activityRows
    .filter((row) => !hasRouteRecords(row.telemetry_json))
    .map((row) => row.activity_id)
  const storedRoutes = await loadStoredRouteRecords(supabase, userId, routelessIds)
  for (const row of activityRows) {
    const storedRecords = storedRoutes.get(row.activity_id)
    if (storedRecords && !hasRouteRecords(row.telemetry_json)) {
      row.telemetry_json = { ...row.telemetry_json, records: storedRecords }
    }
  }

  for (const activityChunk of chunk(activityRows, 500)) {
    if (activityChunk.length === 0) continue
    const { error } = await supabase
      .from('garmin_activities')
      .upsert(activityChunk, { onConflict: 'user_id,activity_id' })
    if (error) {
      throw new Error(`Failed to upsert garmin_activities: ${error.message}`)
    }
  }

  // Garmin only reports device identity on activity records, never on daily/wellness
  // summaries - cache the most recently seen device name on the connection row so Recovery
  // dashboard and Garmin Wellness can attribute to a specific device, not just "Garmin".
  const latestDeviceName = activityRows
    .slice()
    .sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? ''))
    .reverse()
    .find((row) => row.device_name)?.device_name

  if (latestDeviceName) {
    const { error: deviceNameError } = await supabase
      .from('garmin_connections')
      .update({ device_name: latestDeviceName })
      .eq('user_id', userId)
    if (deviceNameError) {
      throw new Error(`Failed to update garmin_connections.device_name: ${deviceNameError.message}`)
    }
  }

  for (const dailyChunk of chunk(dailyRows, 500)) {
    if (dailyChunk.length === 0) continue
    const { error } = await supabase
      .from('garmin_daily_metrics')
      .upsert(dailyChunk, { onConflict: 'user_id,date' })
    if (error) {
      throw new Error(`Failed to upsert garmin_daily_metrics: ${error.message}`)
    }
  }

  return {
    activitiesUpserted: activityRows.length,
    dailyMetricsUpserted: dailyRows.length,
  }
}
