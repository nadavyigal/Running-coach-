import { createHmac } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { generateSignedState, verifyAndParseState } from './oauth-state'

const VERIFIER = 'pkce-verifier-that-must-never-be-readable-0123456789abcdefghijk'

function decodeEveryPart(state: string): string {
  return state
    .split('.')
    .map((part) => Buffer.from(part, 'base64url').toString('latin1'))
    .join('|')
}

describe('Garmin OAuth state', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'test-state-secret-at-least-32-chars'
  })

  afterEach(() => {
    delete process.env.ENCRYPTION_KEY
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('round trips the PKCE verifier and ownership context', () => {
    const state = generateSignedState(
      42,
      'https://www.runsmart-ai.com/garmin/callback',
      VERIFIER,
      'auth-user-1',
      'profile-1',
      'n'
    )

    expect(verifyAndParseState(state)).toMatchObject({
      userId: 42,
      authUserId: 'auth-user-1',
      profileId: 'profile-1',
      redirectUri: 'https://www.runsmart-ai.com/garmin/callback',
      codeVerifier: VERIFIER,
      returnFlag: 'n',
    })
  })

  it('never carries the verifier or user ids in readable form', () => {
    const state = generateSignedState(42, 'https://www.runsmart-ai.com/garmin/callback', VERIFIER, 'auth-user-1', 'profile-1')

    expect(state.startsWith('v2.w.')).toBe(true)
    expect(state).not.toContain(VERIFIER)
    const decoded = decodeEveryPart(state)
    expect(decoded).not.toContain(VERIFIER)
    expect(decoded).not.toContain('codeVerifier')
    expect(decoded).not.toContain('auth-user-1')
  })

  it('defaults to the web return flag and omits missing ownership context', () => {
    const payload = verifyAndParseState(
      generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER, null, null)
    )

    expect(payload?.returnFlag).toBe('w')
    expect(payload).not.toHaveProperty('authUserId')
    expect(payload).not.toHaveProperty('profileId')
  })

  it('rejects a state whose return flag was changed', () => {
    const state = generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER, null, null, 'w')
    const tampered = state.replace(/^v2\.w\./, 'v2.n.')

    expect(verifyAndParseState(tampered)).toBeNull()
  })

  it('rejects a state with a modified ciphertext', () => {
    const parts = generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER).split('.')
    const ciphertext = Buffer.from(parts[3], 'base64url')
    ciphertext[0] ^= 0x01
    parts[3] = ciphertext.toString('base64url')

    expect(verifyAndParseState(parts.join('.'))).toBeNull()
  })

  it('rejects a state made with a different key', () => {
    const state = generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER)
    process.env.ENCRYPTION_KEY = 'another-secret-also-at-least-32-chars'

    expect(verifyAndParseState(state)).toBeNull()
  })

  it('rejects an expired state', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-29T10:00:00.000Z'))
    const state = generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER)

    vi.setSystemTime(new Date('2026-11-29T10:10:01.000Z'))
    expect(verifyAndParseState(state)).toBeNull()
  })

  it('rejects the old signed-but-readable state format', () => {
    const payload = Buffer.from(
      JSON.stringify({ userId: 42, redirectUri: 'x', codeVerifier: VERIFIER, expiresAt: Date.now() + 60_000 })
    ).toString('base64url')
    const signature = createHmac('sha256', process.env.ENCRYPTION_KEY as string).update(payload).digest('base64url')

    expect(verifyAndParseState(`${payload}.${signature}`)).toBeNull()
  })

  it('refuses to create state in production without ENCRYPTION_KEY', () => {
    delete process.env.ENCRYPTION_KEY
    vi.stubEnv('NODE_ENV', 'production')

    expect(() => generateSignedState(42, 'https://runsmart-ai.com/garmin/callback', VERIFIER)).toThrow(
      'ENCRYPTION_KEY must be configured in production'
    )
  })
})
