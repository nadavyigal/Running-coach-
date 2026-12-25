import { realName } from '@/lib/coach-invite-message'
import type { CoachClubInvite, CoachOverview, CoachRosterAthlete } from '@/lib/coach-overview'
import { coachJson, withCoachSession } from '@/lib/server/coach-session'

export const dynamic = 'force-dynamic'

type ClubRow = { id: string; name: string }
type AthleteRow = {
  athlete_id: string
  display_name: string | null
  linked_at: string
  has_active_plan: boolean
}

/** The signed-in coach's invite codes and roster. */
export async function GET() {
  return withCoachSession('overview', async (supabase, userId) => {
    const profile = await supabase
      .from('coach_profiles')
      .select('display_name')
      .eq('user_id', userId)
      .maybeSingle()
    if (profile.error) throw profile.error
    if (!profile.data) return coachJson({ status: 'not_coach' } satisfies CoachOverview)

    const [clubRows, athleteRows] = await Promise.all([
      supabase.from('coach_groups').select('id, name').eq('coach_id', userId).order('created_at').order('id'),
      supabase.rpc('coach_list_athletes'),
    ])
    if (clubRows.error) throw clubRows.error
    if (athleteRows.error) console.error('[coach] roster read failed:', athleteRows.error)

    const clubs = await Promise.all(
      ((clubRows.data ?? []) as ClubRow[]).map(async ({ id, name }): Promise<CoachClubInvite> => {
        const { data, error } = await supabase.rpc('get_or_create_group_invite', { p_group_id: id })
        if (!error && typeof data === 'string') return { id, name, code: data, problem: null }
        // A Group Plan club has no code until its goal and race date are set in the app.
        if (error?.message === 'plan_mode_not_set') {
          return { id, name, code: null, problem: 'needs_plan_settings' }
        }
        console.error('[coach] invite read failed:', error)
        return { id, name, code: null, problem: 'unavailable' }
      })
    )

    const athletes = athleteRows.error
      ? null
      : ((athleteRows.data ?? []) as AthleteRow[]).map(
          (row): CoachRosterAthlete => ({
            id: row.athlete_id,
            name: realName(row.display_name),
            joinedAt: row.linked_at,
            hasPlan: row.has_active_plan,
          })
        )

    return coachJson({
      status: 'ready',
      coachName: realName(profile.data.display_name as string | null),
      clubs,
      athletes,
    } satisfies CoachOverview)
  })
}
