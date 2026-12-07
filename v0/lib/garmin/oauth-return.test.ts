import { describe, expect, it } from 'vitest'
import { buildGarminNativeRelayUrl, readGarminStateReturnFlag, returnFlagForNativeUri } from './oauth-return'

describe('Garmin OAuth return routing', () => {
  it('maps only the two allowlisted app URLs to native flags', () => {
    expect(returnFlagForNativeUri('runsmart://garmin/callback')).toBe('n')
    expect(returnFlagForNativeUri('runsmart://garmin/connected')).toBe('c')
    expect(returnFlagForNativeUri('runsmart://evil/path')).toBeNull()
    expect(returnFlagForNativeUri('https://runsmart-ai.com/garmin/callback')).toBeNull()
  })

  it('reads the flag only from v2 states', () => {
    expect(readGarminStateReturnFlag('v2.n.aaa.bbb.ccc')).toBe('n')
    expect(readGarminStateReturnFlag('v2.w.aaa.bbb.ccc')).toBe('w')
    expect(readGarminStateReturnFlag('v2.x.aaa.bbb.ccc')).toBeNull()
    expect(readGarminStateReturnFlag('eyJsZWdhY3kiOnRydWV9.sig')).toBeNull()
    expect(readGarminStateReturnFlag(null)).toBeNull()
  })

  it('relays code and state to the app for a native state', () => {
    const url = buildGarminNativeRelayUrl({ state: 'v2.n.iv.ct.tag', code: 'abc', error: null })
    expect(url).toBe('runsmart://garmin/callback?code=abc&state=v2.n.iv.ct.tag')
  })

  it('relays a Garmin error to the app so the sign-in sheet closes', () => {
    const url = buildGarminNativeRelayUrl({ state: 'v2.c.iv.ct.tag', code: null, error: 'access_denied' })
    expect(url).toBe('runsmart://garmin/connected?error=access_denied&state=v2.c.iv.ct.tag')
  })

  it('does not relay web flows', () => {
    expect(buildGarminNativeRelayUrl({ state: 'v2.w.iv.ct.tag', code: 'abc', error: null })).toBeNull()
  })
})
