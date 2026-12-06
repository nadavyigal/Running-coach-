import { beforeEach, describe, expect, it, vi } from 'vitest'

import { importGarminActivity } from '@/lib/integrations/garmin/importGarminActivity'
import type { GarminNormalizedActivity, GarminOAuthConnection } from '@/lib/integrations/garmin/types'

const runsRows: Array<Record<string, unknown>> = []
const upsertedRuns: Array<Record<string, unknown>> = []
const upsertedGarminActivities: Array<Record<string, unknown>> = []

const createAdminClientMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}))

function createQueryBuilder(table: string) {
  const state: Record<string, unknown> = {}

  return {
    from() {
      return this
    },
    select() {
      return this
    },
    eq(column: string, value: unknown) {
      state[column] = value
      return this
    },
    gte() {
      return this
    },
    lte() {
      return this
    },
    limit() {
      if (table === 'runs') {
        return Promise.resolve({
          data: runsRows,
          error: null,
        })
      }
      return Promise.resolve({ data: [], error: null })
    },
    upsert(payload: Record<string, unknown>) {
      if (table === 'runs') {
        upsertedRuns.push(payload)
        return {
          select() {
            return {
              single: async () => ({
                data: { id: 'run-1' },
                error: null,
              }),
            }
          },
        }
      }

      if (table === 'garmin_activities') upsertedGarminActivities.push(payload)
      return Promise.resolve({ error: null })
    },
  }
}

describe('importGarminActivity', () => {
  beforeEach(() => {
    runsRows.length = 0
    upsertedRuns.length = 0
    upsertedGarminActivities.length = 0
    createAdminClientMock.mockImplementation(() => ({
      from(table: string) {
        return createQueryBuilder(table)
      },
    }))
  })

  it('skips a backfill import when a live Garmin row already matches by heuristic dedupe', async () => {
    runsRows.push({
      id: 'existing-run',
      distance: 10.05,
      duration: 3005,
      completed_at: '2026-03-01T06:33:00.000Z',
      source_provider: 'garmin',
      source_activity_id: 'live-run-1',
    })

    const connection: GarminOAuthConnection = {
      userId: 42,
      profileId: 'profile-1',
      authUserId: 'auth-user-1',
      providerUserId: 'garmin-user-1',
      scopes: ['ACTIVITY_EXPORT'],
      status: 'connected',
      connectedAt: '2026-03-01T00:00:00.000Z',
      lastSyncAt: null,
      lastSuccessfulSyncAt: null,
      lastWebhookReceivedAt: null,
      lastSyncError: null,
    }

    const activity: GarminNormalizedActivity = {
      activityId: 'backfill-run-1',
      sourceProvider: 'garmin',
      sourceExternalId: null,
      sourcePayloadRef: null,
      name: 'Morning Run',
      typeKey: 'running',
      startTime: '2026-03-01T06:30:00.000Z',
      timezone: 'UTC',
      distanceMeters: 10000,
      durationSeconds: 3000,
      movingDurationSeconds: null,
      averagePaceSecondsPerKm: 300,
      elevationGainMeters: 50,
      averageHeartRate: 150,
      maxHeartRate: 171,
      calories: 600,
      routePoints: [],
      polyline: null,
      lapSummaries: [],
      splitSummaries: [],
      raw: { activityId: 'backfill-run-1' },
    }

    const result = await importGarminActivity({ connection, activity })

    expect(result).toMatchObject({
      imported: false,
      duplicate: true,
      skipped: true,
      reason: 'heuristic_duplicate',
    })
    expect(upsertedRuns).toHaveLength(0)
  })

  it('writes GPS samples to telemetry_json.records for the iOS map', async () => {
    await importGarminActivity({
      connection: baseConnection(),
      activity: baseActivity({
        activityId: 'gps-run-1',
        routePoints: [
          { startTimeInSeconds: 1772346600, latitudeInDegree: 32.08, longitudeInDegree: 34.78, elevationInMeters: 10 },
          { startTimeInSeconds: 1772346605, latitudeInDegree: 32.081, longitudeInDegree: 34.781 },
          { startTimeInSeconds: 1772346610, heartRate: 150 },
        ],
      }),
    })

    expect(upsertedGarminActivities).toHaveLength(1)
    expect(upsertedGarminActivities[0].telemetry_json).toEqual({
      records: [
        { lat: 32.08, lng: 34.78, timestampMs: 1772346600000, altitudeM: 10 },
        { lat: 32.081, lng: 34.781, timestampMs: 1772346605000 },
      ],
    })
  })

  it('does not send telemetry_json when the payload has no GPS points', async () => {
    await importGarminActivity({
      connection: baseConnection(),
      activity: baseActivity({ activityId: 'no-gps-run-1', routePoints: [] }),
    })

    expect(upsertedGarminActivities).toHaveLength(1)
    expect(upsertedGarminActivities[0]).not.toHaveProperty('telemetry_json')
  })
})

function baseConnection(): GarminOAuthConnection {
  return {
    userId: 42,
    profileId: 'profile-1',
    authUserId: 'auth-user-1',
    providerUserId: 'garmin-user-1',
    scopes: ['ACTIVITY_EXPORT'],
    status: 'connected',
    connectedAt: '2026-03-01T00:00:00.000Z',
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastWebhookReceivedAt: null,
    lastSyncError: null,
  }
}

function baseActivity(overrides: Partial<GarminNormalizedActivity>): GarminNormalizedActivity {
  return {
    activityId: 'run-1',
    sourceProvider: 'garmin',
    sourceExternalId: null,
    sourcePayloadRef: null,
    name: 'Morning Run',
    typeKey: 'running',
    startTime: '2026-03-01T06:30:00.000Z',
    timezone: 'UTC',
    distanceMeters: 10000,
    durationSeconds: 3000,
    movingDurationSeconds: null,
    averagePaceSecondsPerKm: 300,
    elevationGainMeters: 50,
    averageHeartRate: 150,
    maxHeartRate: 171,
    calories: 600,
    routePoints: [],
    polyline: null,
    lapSummaries: [],
    splitSummaries: [],
    raw: { activityId: overrides.activityId ?? 'run-1' },
    ...overrides,
  }
}
