// The redirect URI registered with Garmin is HTTPS
// (https://www.runsmart-ai.com/garmin/callback per the 2026-11-22 audit).
// Garmin rejects any other value, including the app's custom scheme. Native
// flows therefore send Garmin to this page, which relays the result to the app.
//
// Order: GARMIN_OAUTH_REDIRECT_URI, else this deployment's own
// `/garmin/callback` (the request origin), so preview and production each
// point at themselves without a hard-coded host.
export function resolveRegisteredGarminRedirectUri(requestUrl: string): string | null {
  const configured = process.env.GARMIN_OAUTH_REDIRECT_URI?.trim()
  const candidate = configured || `${new URL(requestUrl).origin}/garmin/callback`

  try {
    const parsed = new URL(candidate)
    if (parsed.protocol === 'https:') return parsed.toString()
    // Plain http only for local development.
    if (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return parsed.toString()
    }
  } catch {
    // fall through
  }
  return null
}
