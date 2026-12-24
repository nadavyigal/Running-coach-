import 'server-only'

import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server-client'

type CoachSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

const NO_STORE = { 'Cache-Control': 'no-store' }

export function coachJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

/**
 * Runs a coach request as the signed-in user, so row level security and the
 * checks inside each database function apply. Never uses the service role.
 * A database or network failure is a 503, not "signed out" or "no athletes".
 */
export async function withCoachSession(
  label: string,
  handler: (supabase: CoachSupabase, userId: string) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase.auth.getUser()
    if (!data?.user) {
      const status = error?.status ?? 401
      if (error?.name === 'AuthRetryableFetchError' || status >= 500) throw error
      return coachJson({ code: 'signed_out' }, 401)
    }
    return await handler(supabase, data.user.id)
  } catch (error) {
    console.error(`[coach] ${label} failed:`, error)
    return coachJson({ code: 'unavailable' }, 503)
  }
}
