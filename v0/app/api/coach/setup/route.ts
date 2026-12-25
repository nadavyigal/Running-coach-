import { coachJson, withCoachSession } from '@/lib/server/coach-session'

export const dynamic = 'force-dynamic'

/** Same default name the app and `set_plan_mode` use. */
const DEFAULT_CLUB_NAME = 'My club'

/**
 * Creates a new coach's first club for individual plans, which is what gives them
 * an invite code. Does nothing when the coach already has a club, so it can never
 * change how existing athletes join.
 */
export async function POST() {
  return withCoachSession('setup', async (supabase, userId) => {
    const existing = await supabase.from('coach_groups').select('id').eq('coach_id', userId).limit(1)
    if (existing.error) throw existing.error
    if ((existing.data ?? []).length > 0) return coachJson({ created: false })

    const { error } = await supabase.rpc('create_coach_group', {
      p_name: DEFAULT_CLUB_NAME,
      p_plan_mode: 'individual',
    })
    // It raises on every failure, so a returned body always means the club exists.
    // 42501: the account has no coach profile.
    if (error?.code === '42501') return coachJson({ code: 'not_coach' }, 403)
    if (error) throw error
    return coachJson({ created: true }, 201)
  })
}
