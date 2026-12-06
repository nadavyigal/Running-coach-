import { describe, expect, it } from 'vitest'
import { isGarminHistoryAllowed, isGarminPullEnabled } from './access-policy'

describe('Garmin access policy', () => {
  it('treats an unset tier as Starter (no pull)', () => {
    expect(isGarminPullEnabled({})).toBe(false)
  })

  it('treats unknown or legacy tiers as Starter', () => {
    expect(isGarminPullEnabled({ GARMIN_ACCESS_TIER: 'starter' })).toBe(false)
    expect(isGarminPullEnabled({ GARMIN_ACCESS_TIER: 'evaluation' })).toBe(false)
    expect(isGarminPullEnabled({ GARMIN_ACCESS_TIER: '' })).toBe(false)
  })

  it('enables pull only for the enterprise tier', () => {
    expect(isGarminPullEnabled({ GARMIN_ACCESS_TIER: ' Enterprise ' })).toBe(true)
  })

  it('allows history only with enterprise tier and the history permission', () => {
    const enterprise = { GARMIN_ACCESS_TIER: 'enterprise' }
    expect(isGarminHistoryAllowed(['HISTORICAL_DATA_EXPORT'], enterprise)).toBe(true)
    expect(isGarminHistoryAllowed(['ACTIVITY_EXPORT'], enterprise)).toBe(false)
    expect(isGarminHistoryAllowed(['HISTORICAL_DATA_EXPORT'], {})).toBe(false)
  })
})
