// Garmin access tier policy.
//
// The Starter tier (our current Garmin approval) delivers data by push only:
// no history backfill and no pull endpoints. Every pull or backfill call must
// check isGarminPullEnabled() first. Configuration is a second boundary, not
// evidence of Garmin approval: an unset or unknown tier means Starter.
// Pull helpers adapted from draft PR #148 (lib/garmin/access-policy.ts).

type GarminAccessEnv = Record<string, string | undefined>

export const GARMIN_STARTER_PUSH_ONLY_REASON = 'starter_push_only' as const

export const GARMIN_HISTORY_UNAVAILABLE_MESSAGE =
  'Garmin sends new activities automatically after they sync from your watch. Importing older history is not available.'

export function isGarminPullEnabled(env: GarminAccessEnv = process.env): boolean {
  return env.GARMIN_ACCESS_TIER?.trim().toLowerCase() === 'enterprise'
}

export function isGarminHistoryAllowed(
  permissions: readonly string[],
  env: GarminAccessEnv = process.env
): boolean {
  return isGarminPullEnabled(env) && permissions.includes('HISTORICAL_DATA_EXPORT')
}
