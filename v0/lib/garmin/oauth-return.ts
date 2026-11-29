// Where a Garmin OAuth result goes after Garmin redirects to the registered
// HTTPS callback page. Client-safe: no crypto, no secrets.
//
// The OAuth state starts with `v2.<flag>.`. The flag is bound to the
// encrypted payload as AES-GCM additional data, so the server rejects a state
// whose flag was changed. The callback page only reads the flag to decide
// where to send the browser; the server still verifies everything.

export const GARMIN_STATE_VERSION = 'v2'

export const GARMIN_RETURN_FLAGS = {
  web: 'w',
  nativeCallback: 'n',
  nativeConnected: 'c',
} as const

export type GarminReturnFlag = (typeof GARMIN_RETURN_FLAGS)[keyof typeof GARMIN_RETURN_FLAGS]

// Only these app URLs can ever receive a relayed code.
const NATIVE_RETURN_URI_BY_FLAG = new Map<string, string>([
  [GARMIN_RETURN_FLAGS.nativeCallback, 'runsmart://garmin/callback'],
  [GARMIN_RETURN_FLAGS.nativeConnected, 'runsmart://garmin/connected'],
])

export function returnFlagForNativeUri(uri: string): GarminReturnFlag | null {
  for (const [flag, allowed] of NATIVE_RETURN_URI_BY_FLAG) {
    if (allowed === uri) return flag as GarminReturnFlag
  }
  return null
}

export function isGarminReturnFlag(value: string): value is GarminReturnFlag {
  return (Object.values(GARMIN_RETURN_FLAGS) as string[]).includes(value)
}

export function readGarminStateReturnFlag(state: string | null | undefined): GarminReturnFlag | null {
  if (!state) return null
  const [version, flag] = state.split('.', 3)
  if (version !== GARMIN_STATE_VERSION || !flag || !isGarminReturnFlag(flag)) return null
  return flag
}

// App URL to hand the Garmin result back to, or null for a web flow.
export function buildGarminNativeRelayUrl(params: {
  state: string | null
  code: string | null
  error: string | null
}): string | null {
  const flag = readGarminStateReturnFlag(params.state)
  const target = flag ? NATIVE_RETURN_URI_BY_FLAG.get(flag) : undefined
  if (!target || !params.state) return null

  const query = new URLSearchParams()
  if (params.error) query.set('error', params.error)
  if (params.code) query.set('code', params.code)
  query.set('state', params.state)
  return `${target}?${query.toString()}`
}

// Separate function so tests can observe the navigation.
export function openGarminNativeRelay(url: string): void {
  window.location.replace(url)
}
