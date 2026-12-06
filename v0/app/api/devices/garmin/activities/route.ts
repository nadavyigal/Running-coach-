import { NextResponse } from 'next/server';
import { GARMIN_STARTER_PUSH_ONLY_REASON, isGarminPullEnabled } from '@/lib/garmin/access-policy';
import { logger } from '@/lib/logger';
import {
  isGarminAuthError,
  isInvalidPullToken,
  isMissingTimeRange,
  isFallbackWorthyWellnessStatus,
  isActivityBackfillNotProvisioned,
  summarizeUpstreamBody,
} from '@/lib/server/garmin-error-utils';
import { getValidGarminAccessToken, markGarminAuthError } from '@/lib/server/garmin-oauth-store';
import { GARMIN_HEALTH_API_BASE_URL } from '@/lib/server/garmin-endpoints';
import { blockGarminRoute } from '@/lib/server/garmin-route-guard';

export const dynamic = 'force-dynamic';

const GARMIN_MAX_WINDOW_SECONDS = 86400;
const MAX_DAYS = 30;
const DEFAULT_DAYS = 30;

type GarminSource = 'permissions' | 'wellness-upload' | 'wellness-backfill';
type GarminActivityQueryMode = 'upload' | 'backfill';

class GarminUpstreamError extends Error {
  status: number;
  body: string;
  source: GarminSource;

  constructor(source: GarminSource, status: number, body: string) {
    super(`Garmin ${source} API returned ${status}`);
    this.name = 'GarminUpstreamError';
    this.source = source;
    this.status = status;
    this.body = body;
  }
}

function parseDaysParam(rawDays: string | null): number {
  const parsed = Number.parseInt(rawDays ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DAYS;
  return Math.min(parsed, MAX_DAYS);
}

function parseJsonArray(text: string): any[] {
  if (!text) return [];
  const parsed = JSON.parse(text) as unknown;
  return Array.isArray(parsed) ? parsed : [];
}

function getActivityStartSeconds(activity: any): number | null {
  if (typeof activity?.startTimeInSeconds === 'number') {
    return activity.startTimeInSeconds;
  }

  const dateValue = activity?.startTimeGMT ?? activity?.startTimeLocal ?? null;
  if (!dateValue || typeof dateValue !== 'string') return null;
  const parsed = Date.parse(dateValue);
  if (!Number.isFinite(parsed)) return null;
  return Math.floor(parsed / 1000);
}

function dedupeActivities(rawActivities: any[]): any[] {
  const seen = new Set<string>();
  return rawActivities.filter((activity) => {
    const fallbackId = `${activity.startTimeInSeconds ?? activity.startTimeGMT ?? 'none'}-${activity.durationInSeconds ?? activity.duration ?? 'none'}-${activity.activityType ?? activity.activityType?.typeKey ?? 'unknown'}`;
    const id = String(activity.activityId ?? activity.summaryId ?? fallbackId);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function fetchGarminPermissions(accessToken: string): Promise<string[]> {
  const response = await fetch(`${GARMIN_HEALTH_API_BASE_URL}/wellness-api/rest/user/permissions`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  const responseText = await response.text();
  if (!response.ok) {
    throw new GarminUpstreamError('permissions', response.status, responseText);
  }

  try {
    const parsed: unknown = JSON.parse(responseText);
    if (Array.isArray(parsed)) {
      return parsed.filter((entry): entry is string => typeof entry === 'string');
    }

    const permissions = (parsed as { permissions?: unknown })?.permissions;
    return Array.isArray(permissions)
      ? permissions.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

async function fetchWellnessActivities(
  accessToken: string,
  startTime: number,
  endTime: number,
  mode: GarminActivityQueryMode
): Promise<any[]> {
  const source: GarminSource = mode === 'upload' ? 'wellness-upload' : 'wellness-backfill';
  const rawChunks: any[] = [];
  let windowStart = startTime;

  while (windowStart <= endTime) {
    const windowEnd = Math.min(windowStart + GARMIN_MAX_WINDOW_SECONDS - 1, endTime);
    const path =
      mode === 'upload'
        ? '/wellness-api/rest/activities'
        : '/wellness-api/rest/backfill/activities';
    const url = new URL(`${GARMIN_HEALTH_API_BASE_URL}${path}`);

    if (mode === 'upload') {
      url.searchParams.set('uploadStartTimeInSeconds', String(windowStart));
      url.searchParams.set('uploadEndTimeInSeconds', String(windowEnd));
    } else {
      url.searchParams.set('summaryStartTimeInSeconds', String(windowStart));
      url.searchParams.set('summaryEndTimeInSeconds', String(windowEnd));
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    const responseText = await response.text();
    if (!response.ok) {
      throw new GarminUpstreamError(source, response.status, responseText);
    }

    rawChunks.push(...parseJsonArray(responseText));
    windowStart = windowEnd + 1;
  }

  return dedupeActivities(rawChunks);
}

function toRunSmartActivity(activity: any) {
  const activityTypeRaw = activity.activityType?.typeKey ?? activity.activityType ?? '';
  const normalizedActivityType = String(activityTypeRaw).toLowerCase().replace(/ /g, '_');

  const startInSeconds = getActivityStartSeconds(activity);
  const startIso = startInSeconds ? new Date(startInSeconds * 1000).toISOString() : null;

  const distanceInMeters = activity.distanceInMeters ?? activity.distance ?? 0;
  const durationRaw = activity.durationInSeconds ?? activity.duration ?? 0;
  const durationInSeconds =
    typeof durationRaw === 'number'
      ? durationRaw > 100_000
        ? Math.round(durationRaw / 1000)
        : Math.round(durationRaw)
      : 0;
  const averageSpeed = activity.averageSpeedInMetersPerSecond ?? activity.averageSpeed ?? null;
  const averageHeartRate = activity.averageHeartRateInBeatsPerMinute ?? activity.averageHR ?? null;
  const maxHeartRate = activity.maxHeartRateInBeatsPerMinute ?? activity.maxHR ?? null;
  const calories = activity.activeKilocalories ?? activity.calories ?? null;
  const elevationGain = activity.totalElevationGainInMeters ?? activity.elevationGain ?? null;

  return {
    activityId: activity.activityId ?? activity.summaryId,
    activityName: activity.activityName ?? activityTypeRaw ?? 'Garmin Activity',
    activityType: normalizedActivityType,
    startTimeGMT: startIso,
    distance: distanceInMeters ? distanceInMeters / 1000 : 0,
    duration: durationInSeconds ?? 0,
    averageHR: averageHeartRate,
    maxHR: maxHeartRate,
    calories,
    averagePace: averageSpeed ? Math.round(1000 / averageSpeed) : null,
    elevationGain,
  };
}

// GET - Fetch Garmin activities via officially supported Wellness API endpoints.
export async function GET(req: Request) {
  const blocked = blockGarminRoute()
  if (blocked) return blocked

  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const days = parseDaysParam(searchParams.get('days'));

    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID is required' }, { status: 400 });
    }

    // Starter tier is push only: this route pulls and backfills activities, so it stops here.
    if (!isGarminPullEnabled()) {
      return NextResponse.json(
        {
          success: false,
          error: 'Pulling activities from Garmin is not available. New activities arrive only when Garmin sends them.',
          reason: GARMIN_STARTER_PUSH_ONLY_REASON,
        },
        { status: 409 }
      );
    }

    const parsedUserId = Number.parseInt(userId, 10);
    const authHeader = req.headers.get('authorization');
    const accessTokenFromHeader = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const accessToken =
      accessTokenFromHeader ??
      (Number.isFinite(parsedUserId) && parsedUserId > 0 ? await getValidGarminAccessToken(parsedUserId) : null);

    if (!accessToken) {
      return NextResponse.json(
        { success: false, error: 'Authorization token required', needsReauth: true },
        { status: 401 }
      );
    }
    const permissions = await fetchGarminPermissions(accessToken);
    const hasActivityExport = permissions.includes('ACTIVITY_EXPORT');
    const hasHistoricalExport = permissions.includes('HISTORICAL_DATA_EXPORT');

    if (!hasActivityExport) {
      return NextResponse.json(
        {
          success: false,
          error: 'Garmin activity sharing permission is missing for this user/app',
          source: 'permissions',
          requiredPermissions: ['ACTIVITY_EXPORT'],
          action: 'Enable ACTIVITY_EXPORT in Garmin Connect and reconnect Garmin.',
        },
        { status: 403 }
      );
    }

    const endTime = Math.floor(Date.now() / 1000);
    const startTime = Math.max(0, endTime - days * 86400 + 1);

    let source: GarminSource = 'wellness-upload';
    let rawActivities: any[];

    try {
      rawActivities = await fetchWellnessActivities(accessToken, startTime, endTime, 'upload');
    } catch (uploadError) {
      if (
        uploadError instanceof GarminUpstreamError &&
        uploadError.source === 'wellness-upload' &&
        (isInvalidPullToken(uploadError.body) ||
          isMissingTimeRange(uploadError.body) ||
          isFallbackWorthyWellnessStatus(uploadError.status))
      ) {
        if (!hasHistoricalExport) {
          return NextResponse.json(
            {
              success: false,
              error: 'Garmin upload sync token is invalid and historical backfill is not enabled',
              source: uploadError.source,
              detail: summarizeUpstreamBody(uploadError.body),
              requiredPermissions: ['HISTORICAL_DATA_EXPORT'],
              action:
                'Ask Garmin to enable CONNECT_ACTIVITY backfill for your app or reset pull token state.',
            },
            { status: 409 }
          );
        }

        logger.warn(
          `Garmin upload-window activities request failed (${uploadError.status}); retrying with backfill summary-window params`
        );
        source = 'wellness-backfill';

        try {
          rawActivities = await fetchWellnessActivities(accessToken, startTime, endTime, 'backfill');
        } catch (backfillError) {
          if (
            backfillError instanceof GarminUpstreamError &&
            backfillError.source === 'wellness-backfill' &&
            isActivityBackfillNotProvisioned(backfillError.body)
          ) {
            return NextResponse.json(
              {
                success: false,
                error: 'Garmin activity backfill endpoint is not provisioned for this app',
                source: backfillError.source,
                detail: summarizeUpstreamBody(backfillError.body),
                requiredPermissions: ['ACTIVITY_EXPORT', 'HISTORICAL_DATA_EXPORT'],
                action:
                  'Ask Garmin to enable CONNECT_ACTIVITY summary backfill on your Wellness API app.',
              },
              { status: 403 }
            );
          }

          throw backfillError;
        }
      } else {
        throw uploadError;
      }
    }

    const mapped = rawActivities.map((activity: any) => toRunSmartActivity(activity));
    const runningActivities = mapped.filter(
      (activity) => activity.activityType.includes('running') || activity.activityType.includes('run')
    );

    return NextResponse.json({
      success: true,
      activities: runningActivities,
      allActivities: mapped.length,
      runningCount: runningActivities.length,
      source,
      permissions,
    });
  } catch (error) {
    if (error instanceof Error && /reconnect garmin|refresh token|no garmin connection/i.test(error.message)) {
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          needsReauth: true,
        },
        { status: 401 }
      );
    }

    if (error instanceof GarminUpstreamError) {
      const detail = summarizeUpstreamBody(error.body);
      const needsReauth = isGarminAuthError(error.status, error.body, 'wellness');

      if (needsReauth) {
        const { searchParams } = new URL(req.url);
        const userId = Number.parseInt(searchParams.get('userId') ?? '', 10);
        if (Number.isFinite(userId) && userId > 0) {
          try {
            await markGarminAuthError(userId, detail || 'Garmin activities auth failure');
          } catch {
            // Continue returning auth error even if state persistence fails.
          }
        }
        return NextResponse.json(
          {
            success: false,
            error: 'Garmin authentication expired or invalid, please reconnect Garmin',
            needsReauth: true,
            source: error.source,
            detail,
          },
          { status: 401 }
        );
      }

      logger.error(`Garmin ${error.source} activities API error ${error.status}:`, detail);
      return NextResponse.json(
        {
          success: false,
          error: `Garmin API returned ${error.status}`,
          source: error.source,
          detail,
        },
        { status: 502 }
      );
    }

    logger.error('Garmin activities fetch error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch activities from Garmin' },
      { status: 500 }
    );
  }
}
