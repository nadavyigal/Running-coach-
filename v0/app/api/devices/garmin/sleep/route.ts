import { NextResponse } from 'next/server';
import { GARMIN_STARTER_PUSH_ONLY_REASON, isGarminPullEnabled } from '@/lib/garmin/access-policy';
import { logger } from '@/lib/logger';
import {
  isGarminAuthError,
  isInvalidPullToken,
  isMissingTimeRange,
  isFallbackWorthyWellnessStatus,
  isSleepEndpointNotProvisioned,
  summarizeUpstreamBody,
} from '@/lib/server/garmin-error-utils';
import { getValidGarminAccessToken, markGarminAuthError } from '@/lib/server/garmin-oauth-store';
import { GARMIN_HEALTH_API_BASE_URL } from '@/lib/server/garmin-endpoints';
import { blockGarminRoute } from '@/lib/server/garmin-route-guard';

export const dynamic = 'force-dynamic';

const GARMIN_MAX_WINDOW_SECONDS = 86400;
const MAX_DAYS = 30;
const DEFAULT_DAYS = 30;

type GarminSleepSource = 'permissions' | 'sleep-upload' | 'sleep-backfill';
type GarminSleepQueryMode = 'upload' | 'backfill';

class GarminSleepUpstreamError extends Error {
  status: number;
  body: string;
  source: GarminSleepSource;

  constructor(source: GarminSleepSource, status: number, body: string) {
    super(`Garmin ${source} API returned ${status}`);
    this.name = 'GarminSleepUpstreamError';
    this.status = status;
    this.body = body;
    this.source = source;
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

async function fetchGarminPermissions(accessToken: string): Promise<string[]> {
  const response = await fetch(`${GARMIN_HEALTH_API_BASE_URL}/wellness-api/rest/user/permissions`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  const responseText = await response.text();
  if (!response.ok) {
    throw new GarminSleepUpstreamError('permissions', response.status, responseText);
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

async function fetchSleepData(
  accessToken: string,
  startTime: number,
  endTime: number,
  mode: GarminSleepQueryMode
): Promise<any[]> {
  const source: GarminSleepSource = mode === 'upload' ? 'sleep-upload' : 'sleep-backfill';
  const rawChunks: any[] = [];
  let windowStart = startTime;

  while (windowStart <= endTime) {
    const windowEnd = Math.min(windowStart + GARMIN_MAX_WINDOW_SECONDS - 1, endTime);
    const path = mode === 'upload' ? '/wellness-api/rest/sleeps' : '/wellness-api/rest/backfill/sleeps';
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
      throw new GarminSleepUpstreamError(source, response.status, responseText);
    }

    rawChunks.push(...parseJsonArray(responseText));
    windowStart = windowEnd + 1;
  }

  return rawChunks;
}

// GET - Fetch Garmin sleep data via officially supported Wellness API endpoints.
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

    // Starter tier is push only: this route exists to pull, so it stops here.
    if (!isGarminPullEnabled()) {
      return NextResponse.json(
        {
          success: false,
          error: 'Pulling sleep data from Garmin is not available. New data arrives only when Garmin sends it.',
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
    const hasHealthExport = permissions.includes('HEALTH_EXPORT');
    const hasHistoricalExport = permissions.includes('HISTORICAL_DATA_EXPORT');

    if (!hasHealthExport) {
      return NextResponse.json(
        {
          success: false,
          error: 'Garmin health sharing permission is missing for this user/app',
          source: 'permissions',
          requiredPermissions: ['HEALTH_EXPORT'],
          action: 'Enable HEALTH_EXPORT in Garmin Connect and reconnect Garmin.',
        },
        { status: 403 }
      );
    }

    const endTime = Math.floor(Date.now() / 1000);
    const startTime = Math.max(0, endTime - days * 86400 + 1);

    let source: GarminSleepSource = 'sleep-upload';
    let rawChunks: any[];

    try {
      rawChunks = await fetchSleepData(accessToken, startTime, endTime, 'upload');
    } catch (uploadError) {
      if (
        uploadError instanceof GarminSleepUpstreamError &&
        uploadError.source === 'sleep-upload' &&
        (isInvalidPullToken(uploadError.body) ||
          isMissingTimeRange(uploadError.body) ||
          isFallbackWorthyWellnessStatus(uploadError.status))
      ) {
        if (!hasHistoricalExport) {
          if (isSleepEndpointNotProvisioned(uploadError.status, uploadError.body)) {
            return NextResponse.json(
              {
                success: false,
                error: 'Garmin sleep endpoint is not provisioned for this app',
                source: uploadError.source,
                detail: summarizeUpstreamBody(uploadError.body),
                requiredPermissions: ['HEALTH_EXPORT'],
                action: 'Ask Garmin to enable CONNECT_SLEEP export on your Wellness API app.',
              },
              { status: 403 }
            );
          }

          return NextResponse.json(
            {
              success: false,
              error: 'Garmin sleep upload sync token is invalid and historical backfill is not enabled',
              source: uploadError.source,
              detail: summarizeUpstreamBody(uploadError.body),
              requiredPermissions: ['HISTORICAL_DATA_EXPORT'],
              action:
                'Ask Garmin to enable CONNECT_SLEEP backfill for your app or reset pull token state.',
            },
            { status: 409 }
          );
        }

        logger.warn(
          `Garmin upload-window sleep request failed (${uploadError.status}); retrying with backfill summary-window params`
        );
        source = 'sleep-backfill';

        try {
          rawChunks = await fetchSleepData(accessToken, startTime, endTime, 'backfill');
        } catch (backfillError) {
          if (
            backfillError instanceof GarminSleepUpstreamError &&
            backfillError.source === 'sleep-backfill' &&
            isSleepEndpointNotProvisioned(backfillError.status, backfillError.body)
          ) {
            return NextResponse.json(
              {
                success: false,
                error: 'Garmin sleep backfill endpoint is not provisioned for this app',
                source: backfillError.source,
                detail: summarizeUpstreamBody(backfillError.body),
                requiredPermissions: ['HEALTH_EXPORT', 'HISTORICAL_DATA_EXPORT'],
                action: 'Ask Garmin to enable CONNECT_SLEEP summary backfill on your Wellness API app.',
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

    const seenSleepIds = new Set<string>();
    const raw = rawChunks.filter((s: any) => {
      const fallbackId = `${s.calendarDate ?? 'none'}-${s.startTimeInSeconds ?? 'none'}`;
      const key = String(s.sleepSummaryId ?? fallbackId);
      if (seenSleepIds.has(key)) return false;
      seenSleepIds.add(key);
      return true;
    });

    const sleepRecords = raw
      .map((s: any) => {
        const calendarDate: string | null = s.calendarDate ?? null;
        if (!calendarDate) return null;

        return {
          date: calendarDate,
          sleepStartTimestampGMT: s.startTimeInSeconds ? s.startTimeInSeconds * 1000 : null,
          sleepEndTimestampGMT:
            s.startTimeInSeconds && s.durationInSeconds
              ? (s.startTimeInSeconds + s.durationInSeconds) * 1000
              : null,
          totalSleepSeconds: s.durationInSeconds ?? null,
          deepSleepSeconds: s.deepSleepDurationInSeconds ?? null,
          lightSleepSeconds: s.lightSleepDurationInSeconds ?? null,
          remSleepSeconds: s.remSleepInSeconds ?? null,
          awakeSleepSeconds: s.awakeDurationInSeconds ?? null,
          sleepScores: s.overallSleepScore
            ? { overall: { value: s.overallSleepScore?.value ?? s.overallSleepScore } }
            : null,
        };
      })
      .filter(Boolean);

    return NextResponse.json({ success: true, source, sleep: sleepRecords, permissions });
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

    if (error instanceof GarminSleepUpstreamError) {
      const detail = summarizeUpstreamBody(error.body);
      const needsReauth = isGarminAuthError(error.status, error.body, 'wellness');

      if (needsReauth) {
        const { searchParams } = new URL(req.url);
        const userId = Number.parseInt(searchParams.get('userId') ?? '', 10);
        if (Number.isFinite(userId) && userId > 0) {
          try {
            await markGarminAuthError(userId, detail || 'Garmin sleep auth failure');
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

      logger.error(`Garmin ${error.source} sleep API error ${error.status}:`, detail);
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

    logger.error('Garmin sleep fetch error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch sleep data from Garmin' },
      { status: 500 }
    );
  }
}
