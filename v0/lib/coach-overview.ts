/** What `/api/coach/overview` returns. Shared by the route and the `/coach` page. */

export type CoachClubInvite = {
  id: string
  name: string
  /** Null when this club has no code to show; `problem` says why. */
  code: string | null
  problem: 'needs_plan_settings' | 'unavailable' | null
}

export type CoachRosterAthlete = {
  id: string
  /** Null when the athlete has not set a name yet. */
  name: string | null
  joinedAt: string
  hasPlan: boolean
}

export type CoachOverview =
  | { status: 'not_coach' }
  | {
      status: 'ready'
      coachName: string | null
      clubs: CoachClubInvite[]
      /** Null when the roster could not be read. Never shown as "no athletes". */
      athletes: CoachRosterAthlete[] | null
    }
