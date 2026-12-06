import { NextResponse, type NextRequest } from 'next/server'
import { generateCodeChallenge, generateCodeVerifier, generateSignedState } from '@/app/api/devices/garmin/oauth-state'
import { logger } from '@/lib/logger'
import { GARMIN_CONNECT_DISABLED_MESSAGE, isGarminConnectEnabled } from '@/lib/server/garmin-connect-gate'
import { resolveGarminOAuthClientId } from '@/lib/server/garmin-credentials'
import { GARMIN_OAUTH_AUTHORIZE_URL } from '@/lib/server/garmin-endpoints'
import { createAdminClient } from '@/lib/supabase/admin'
import { GARMIN_RETURN_FLAGS } from '@/lib/garmin/oauth-return'
import { blockGarminRoute } from '@/lib/server/garmin-route-guard'
import { resolveRegisteredGarminRedirectUri } from '@/lib/server/garmin-redirect'

export const dynamic = 'force-dynamic'

// The app receives the result at runsmart://garmin/connected, relayed by the
// HTTPS callback page (Garmin accepts only the registered HTTPS redirect).

function asPositiveUserId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value
  }

  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }

  return null
}

export async function GET(request: NextRequest) {
  // The API routes this flow ends on are switched off, so the entry is too.
  const blocked = blockGarminRoute()
  if (blocked) return blocked

  try {
    if (!isGarminConnectEnabled()) {
      logger.warn('Garmin native gateway blocked by GARMIN_CONNECT_ENABLED feature flag')
      return NextResponse.json(
        {
          success: false,
          error: GARMIN_CONNECT_DISABLED_MESSAGE,
        },
        { status: 503 }
      )
    }

    const requestUrl = new URL(request.url)
    const token = requestUrl.searchParams.get('token')?.trim()
    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: 'Missing native session token',
        },
        { status: 401 }
      )
    }

    let clientId: string
    try {
      const credentials = resolveGarminOAuthClientId()
      clientId = credentials.clientId
      logger.info('Garmin native gateway: OAuth credential mode resolved', {
        credentialMode: credentials.mode,
      })
    } catch (credentialError) {
      logger.error('Garmin client ID not configured or not allowed for native gateway', {
        error: credentialError instanceof Error ? credentialError.message : 'unknown',
      })
      return NextResponse.json(
        {
          success: false,
          error: 'Service configuration error',
        },
        { status: 503 }
      )
    }

    const supabase = createAdminClient()
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser(token)

    if (userError || !user?.id) {
      logger.warn('Garmin native gateway rejected invalid Supabase token', {
        hasError: Boolean(userError),
      })
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid native session token',
        },
        { status: 401 }
      )
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single()

    if (profileError || !profile?.id) {
      logger.warn('Garmin native gateway could not resolve profile', {
        authUserId: user.id,
        hasError: Boolean(profileError),
      })
      return NextResponse.json(
        {
          success: false,
          error: 'RunSmart profile not found',
        },
        { status: 404 }
      )
    }

    const userId = asPositiveUserId((profile as { id: unknown }).id)
    if (!userId) {
      logger.error('Garmin native gateway requires a numeric profile ID for Garmin ownership', {
        authUserId: user.id,
        profileId: (profile as { id: unknown }).id,
      })
      return NextResponse.json(
        {
          success: false,
          error: 'RunSmart profile is not compatible with Garmin OAuth ownership',
        },
        { status: 409 }
      )
    }

    const redirectUri = resolveRegisteredGarminRedirectUri(request.url)
    if (!redirectUri) {
      logger.error('Garmin native gateway could not resolve the registered HTTPS redirect URI')
      return NextResponse.json(
        {
          success: false,
          error: 'Service configuration error',
        },
        { status: 503 }
      )
    }

    const codeVerifier = generateCodeVerifier()
    const codeChallenge = await generateCodeChallenge(codeVerifier)
    const profileId = String((profile as { id: unknown }).id)
    const state = generateSignedState(
      userId,
      redirectUri,
      codeVerifier,
      user.id,
      profileId,
      GARMIN_RETURN_FLAGS.nativeConnected
    )

    const authUrl = new URL(GARMIN_OAUTH_AUTHORIZE_URL)
    authUrl.searchParams.append('client_id', clientId)
    authUrl.searchParams.append('response_type', 'code')
    authUrl.searchParams.append('redirect_uri', redirectUri)
    authUrl.searchParams.append('state', state)
    authUrl.searchParams.append('code_challenge', codeChallenge)
    authUrl.searchParams.append('code_challenge_method', 'S256')

    return NextResponse.redirect(authUrl)
  } catch (error) {
    logger.error('Garmin native gateway error:', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to start Garmin connection',
      },
      { status: 500 }
    )
  }
}
