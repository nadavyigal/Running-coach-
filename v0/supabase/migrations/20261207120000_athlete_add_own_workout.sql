-- Atomic own-workout add (follow-up to P4.6, PR #294; not part of phase 4).
--
-- Do not apply this to production from the app PR. Nadav applies it on his own
-- yes, after Batch C (20261127100000_coach_workout_locks.sql, applied 2026-12-02):
-- this function reads workouts.locked and shares the plan-day advisory lock
-- (key 61) with coach_create_workout. Mirror it to the web repo Running-coach- at
-- v0/supabase/migrations/. Do not apply an older copy.
--
-- "Coach" here means a HUMAN coach (Coach Mode). It is unrelated to the AI coach.
--
-- Why: P4.6 "Plan a workout" for Me (TrainingPlanRepository.addOwnWorkout) reads
-- the day's rows and then inserts or fills a rest row in a second request. A
-- coach_create_workout for the same athlete and day can commit between those two
-- requests and the day ends with two workouts (CodeRabbit, #294). The coach RPC
-- serializes its writers on pg_advisory_xact_lock(hashtextextended(plan || date, 61)),
-- so the fix is to do the runner's check and write inside one function that takes
-- the same lock.
--
-- What this file creates:
--   athlete_add_own_workout(p_plan_id, p_date, p_type, p_distance, p_duration,
--                           p_pace, p_notes) returns text
--     'saved'       a new unlocked AI row was inserted, or the day's single
--                   unlocked rest row was filled in place (same id)
--     'date_taken'  the day already has a workout, or its rest row is locked
--                   (a coach rest day) or completed or held by another writer,
--                   or two rows share the day
--     'no_plan'     p_plan_id does not exist or is not active
--     'not_owner'   the plan belongs to someone else
--
-- Status text instead of raise for these four: the sheet shows a different line
-- for each and none is a bug. Bad input still raises (invalid_workout 22023 via
-- coach_workout_fields_check, the same list as the workouts.type CHECK) and a
-- signed-out call raises 42501, like every other write RPC. A day before the
-- runner's today raises workout_not_editable (P0001), the same rule and the same
-- today as coach_create_workout (coach_athlete_today: notification time zone,
-- then the plan's created_in_timezone, then UTC); the sheet only offers today or
-- later.
--
-- Security definer, like athlete_change_coach_workout and
-- athlete_replace_training_plan (M6b): the owner check is explicit (not_owner),
-- which security invoker could not report (RLS would just return no row). The
-- function never sets runsmart.coach_write, so workouts_protect_coach_rows treats
-- its insert as any client write (lock columns reset to source='ai', locked=false)
-- and its update of an unlocked row as an ordinary athlete update.
--
-- LOCK ORDER (M6a, see coach_workout_gate in 20261127100000):
--   0. the caller's auth.users row, FOR KEY SHARE. The insert checks the
--      workouts.auth_user_id foreign key, which takes KEY SHARE on that row;
--      taken first, an account delete waits for this write instead of
--      deadlocking with it (delete holds auth.users and cascades into plans).
--   1. no link lock: this write does not touch coach_athlete_links.
--   2. the plans row, FOR SHARE. A concurrent deactivation waits; one that
--      committed first is seen (FOR SHARE re-reads the row) and gives no_plan.
--   4. advisory key 61 on plan + date, the same key as coach_create_workout,
--      coach_move_workout and athlete_change_coach_workout (move).
--   3. the day's rest row, FOR UPDATE SKIP LOCKED (after 4). Never waits for a
--      row lock while holding key 61: a coach move holds its source row and then
--      waits for the key of its destination day, so two adds and two moves on
--      swapped days could otherwise deadlock. A rest row another writer holds
--      reads as date_taken.
--
-- Idempotent: create or replace, grants restated.
-- Rollback: supabase/rollback/20261207120000_athlete_add_own_workout.sql.
-- Tests: supabase/tests/athlete_add_own_workout.sql and
--        supabase/tests/athlete_add_own_workout_race.sh (CI db matrix rows).

create or replace function public.athlete_add_own_workout(
  p_plan_id uuid,
  p_date date,
  p_type text,
  p_distance numeric,
  p_duration integer default null,
  p_pace integer default null,
  p_notes text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_plan record;
  v_count integer;
  v_rest uuid;
  v_rows integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_plan_id is null or p_date is null then
    raise exception 'invalid_workout' using errcode = '22023', detail = 'plan_or_date';
  end if;
  -- Same list and ranges as the coach create; no structure, no intensity.
  perform public.coach_workout_fields_check(p_type, p_distance, p_duration, p_pace, p_notes, null, null);

  -- Lock 0.
  perform 1 from auth.users u where u.id = v_uid for key share of u;

  -- Lock 2. Locked without the is_active filter so a deactivation that committed
  -- while we waited is read back here, not skipped.
  select p.id, p.is_active, p.start_date, p.auth_user_id, p.profile_id, p.created_in_timezone into v_plan
  from public.plans p
  where p.id = p_plan_id
  for share of p;
  if not found or not v_plan.is_active then
    return 'no_plan';
  end if;
  -- IS NOT TRUE, not NOT: a legacy plan with a null auth_user_id and another
  -- user's profile_id makes the expression null, which NOT would let through.
  if (v_plan.auth_user_id = v_uid or (v_plan.auth_user_id is null and v_plan.profile_id = v_uid)) is not true then
    return 'not_owner';
  end if;
  if p_date < public.coach_athlete_today(v_uid, v_plan.created_in_timezone) then
    raise exception 'workout_not_editable' using errcode = 'P0001';
  end if;

  -- Lock 4 (key 61): one writer per plan-day, shared with the coach RPCs.
  perform pg_advisory_xact_lock(hashtextextended(p_plan_id::text || p_date::text, 61));

  -- Re-read the day under the lock.
  select count(*) into v_count
  from public.workouts w
  where w.plan_id = p_plan_id and w.scheduled_date = p_date;

  if v_count = 0 then
    insert into public.workouts (
      plan_id, auth_user_id, week, day, type, distance, duration, pace, notes,
      workout_structure, intensity, completed, scheduled_date
    ) values (
      p_plan_id, v_uid,
      greatest(1, ((p_date - v_plan.start_date) / 7) + 1), to_char(p_date, 'Dy'),
      p_type, p_distance, p_duration, p_pace, nullif(btrim(coalesce(p_notes, '')), ''),
      null, null, false, p_date
    );
    return 'saved';
  end if;

  if v_count = 1 then
    select w.id into v_rest
    from public.workouts w
    where w.plan_id = p_plan_id and w.scheduled_date = p_date
      and w.type = 'rest' and not w.locked and not w.completed
    for update of w skip locked;
  end if;

  if v_rest is not null then
    -- Lock 3 is held. Conditional, like the client's fill: a row that stopped being an
    -- unlocked, not-completed rest row on this day meanwhile (a coach update or a
    -- client move holds no key 61) changes nothing, and the day reads as taken.
    -- A completed rest row is never filled: the run matcher can complete one, and
    -- the new workout would then show as already run. The old prescription goes
    -- too: a Flex Week rest day can carry duration, pace, structure and intensity.
    update public.workouts w
    set type = p_type,
        distance = p_distance,
        duration = p_duration,
        pace = p_pace,
        notes = nullif(btrim(coalesce(p_notes, '')), ''),
        workout_structure = null,
        intensity = null
    where w.id = v_rest and w.plan_id = p_plan_id and w.scheduled_date = p_date
      and w.type = 'rest' and not w.locked and not w.completed;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      return 'saved';
    end if;
  end if;

  return 'date_taken';
end;
$$;

-- Function grants -----------------------------------------------------------------

revoke all on function public.athlete_add_own_workout(uuid, date, text, numeric, integer, integer, text) from public, anon;
grant execute on function public.athlete_add_own_workout(uuid, date, text, numeric, integer, integer, text) to authenticated;
