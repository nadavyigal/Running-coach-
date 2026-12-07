import { NextResponse } from 'next/server'
import { withApiSecurity, ApiRequest } from '@/lib/security.middleware'
import { logger } from '@/lib/logger'
import { requireApiUser } from '@/lib/api-auth'
import { getGarminAccountForAuthUser, revokeGarminConnection } from '@/lib/server/garmin-oauth-store'

async function handleDisconnect(req: ApiRequest) {
  try {
    const auth = await requireApiUser(req)
    if (auth.response) {
      return NextResponse.json(
        {
          success: false,
          error: 'Sign in to disconnect Garmin.',
          code: 'AUTH_REQUIRED',
        },
        { status: 401 }
      )
    }

    // The connection comes from the signed-in account. A `userId` in the body is
    // the browser's local id, which differs from the Garmin key, so it is ignored.
    const account = await getGarminAccountForAuthUser(auth.user.id)
    if (!account?.hasConnection) {
      return NextResponse.json(
        {
          success: false,
          error: 'No Garmin connection is linked to your account.',
        },
        { status: 404 }
      )
    }

    // An account can have several rows (one per local id it connected from before
    // the key came from the session). A failed revoke throws, so success is never
    // reported while one of them is still active.
    const results = []
    for (const userId of account.activeConnectionUserIds) {
      results.push(await revokeGarminConnection(userId))
    }
    return NextResponse.json({
      success: true,
      revokedUpstream: results.length > 0 && results.every((result) => result.revokedUpstream),
      hadStoredTokens: results.some((result) => result.hadStoredTokens),
    })
  } catch (error) {
    logger.error('Garmin disconnect error:', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to disconnect Garmin',
      },
      { status: 500 }
    )
  }
}

export const POST = withApiSecurity(handleDisconnect)
