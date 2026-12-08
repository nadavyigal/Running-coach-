-- Coach Experience v2, story C8.4: a second coach workout read that also returns
-- the coach-lock columns. v1 (coach_get_athletes_workouts, in
-- 20261117164500_coach_read_rpcs.sql) is not changed: older app builds keep
-- calling it.
--
-- Why: coach_update_workout, coach_move_workout and coach_delete_workout
-- (20261127100000_coach_workout_locks.sql) need p_revision = the row's
-- coach_revision. v1 returns no revision, source or locked, and the workouts RLS
-- policy (workouts_owner_access) is owner-only, so a coach has no other way to
-- read them. Checked read-only in production on 2026-12-03.
--
-- Founder yes 2026-12-03 to add this file to the C8.4 PR. Do not apply this to
-- production from the app PR: applying it needs a separate founder yes. Apply it
-- after Batch C (20261127100000, 20261127110000), since it reads the columns that
-- Batch C adds. Mirror it to the web repo Running-coach- at
-- v0/supabase/migrations/. Do not apply an older copy.
--
-- "Coach" here means a HUMAN coach (Coach Mode). It is unrelated to the AI coach.
--
-- Same rows, same filters and same access check as v1 (is_active_coach_of on an
-- active link). The extra columns:
--   source            'ai' or 'coach'
--   locked            true for a coach row the AI must not change
--   coach_edited      a coach changed what was an AI workout
--   coach_revision    pass back as p_revision to the coach write RPCs
--   workout_structure the steps, or null
--   intensity         easy / moderate / threshold / vo2max / anaerobic, or null
--   athlete_change    'skipped' or 'moved', or null
--   original_date     the date before an athlete move, or null
--
-- Idempotent: create or replace, then revoke and grant. No select *.
-- Rollback: supabase/rollback/20261203120000_coach_get_athletes_workouts_v2.sql

create or replace function public.coach_get_athletes_workouts_v2(
  p_from date,
  p_to date,
  p_athlete_ids uuid[] default null
)
returns table (
  id uuid,
  athlete_id uuid,
  plan_id uuid,
  scheduled_date date,
  type text,
  planned_distance numeric,
  planned_duration_minutes integer,
  target_pace integer,
  completed boolean,
  completed_at timestamptz,
  actual_distance_km numeric,
  actual_duration_minutes integer,
  actual_pace integer,
  notes text,
  source text,
  locked boolean,
  coach_edited boolean,
  coach_revision integer,
  workout_structure jsonb,
  intensity text,
  athlete_change text,
  original_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    w.id,
    l.athlete_id,
    w.plan_id,
    w.scheduled_date,
    w.type,
    w.distance,
    w.duration,
    w.pace,
    w.completed,
    w.completed_at,
    w.actual_distance_km,
    w.actual_duration_minutes,
    w.actual_pace,
    w.notes,
    w.source,
    w.locked,
    w.coach_edited,
    w.coach_revision,
    w.workout_structure,
    w.intensity,
    w.athlete_change,
    w.original_date
  from public.coach_athlete_links l
  join public.plans p
    on p.is_active
   and (p.auth_user_id = l.athlete_id or p.profile_id = l.athlete_id
         or (p.auth_user_id is null and exists (
           select 1 from public.profiles owner_profile
           where owner_profile.auth_user_id = l.athlete_id
             and owner_profile.id::text = p.profile_id::text
         )))
  join public.workouts w
    on w.plan_id = p.id
   and w.scheduled_date between p_from and p_to
  where l.status = 'active'
    and public.is_active_coach_of(l.athlete_id)
    and (p_athlete_ids is null or l.athlete_id = any (p_athlete_ids))
  order by w.scheduled_date, l.athlete_id, w.id;
$$;

revoke all on function public.coach_get_athletes_workouts_v2(date, date, uuid[]) from public, anon;
grant execute on function public.coach_get_athletes_workouts_v2(date, date, uuid[]) to authenticated;
