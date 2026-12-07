import { NextResponse } from 'next/server'

import { buildUnavailableGarminFirstAha, generateGarminFirstAha } from '@/lib/server/garmin-first-aha-service'
import { getGarminAccountForAuthUser, getGarminOAuthState } from '@/lib/server/garmin-oauth-store'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // The connection comes from the signed-in account. The browser still sends its
  // local user id (header or query); that id is not the Garmin key, so it is ignored.
  const account = await getGarminAccountForAuthUser(user.id)
  const oauthState = account?.hasConnection ? await getGarminOAuthState(account.userId) : null
  if (!account || !oauthState) {
    return NextResponse.json(buildUnavailableGarminFirstAha(), { status: 404 })
  }

  try {
    const result = await generateGarminFirstAha(account.userId, oauthState)
    return NextResponse.json(result)
  } catch (error) {
    console.error('[api/garmin/first-aha] Failed:', error)
    return NextResponse.json(
      {
        status: 'error',
        error: 'Failed to generate Garmin First Aha result',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}
