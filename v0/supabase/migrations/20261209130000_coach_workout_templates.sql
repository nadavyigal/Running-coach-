-- Coach Experience v2, story C8.10: coach workout templates, plus the assign
-- RPC that C8.11 calls. M8, Batch E.
--
-- Do not apply this to production from the app PR. Nadav applies it on his own
-- yes, after Batch C (20261127100000_coach_workout_locks.sql and
-- 20261127110000_coach_plan_locks.sql, applied 2026-12-02): it reuses
-- coach_workout_fields_check, coach_athlete_today, coach_queue_plan_update and
-- the plan-day advisory lock (key 61). Mirror it to the web repo Running-coach-
-- at v0/supabase/migrations/. Do not apply an older copy.
--
-- File name: 20261209130000 sorts after 20261209120000_coach_groups.sql (M11,
-- C8.14, written in parallel). The two files do not depend on each other.
--
-- "Coach" here means a HUMAN coach (Coach Mode). It is unrelated to the AI coach.
--
-- What this file creates:
--   coach_workout_templates   one row per saved template, owned by one coach.
--                             RLS on. A coach can SELECT only their own rows.
--                             No client INSERT / UPDATE / DELETE: writes go
--                             through the two RPCs below. The row is removed
--                             with the coach: coach_id references
--                             coach_profiles(user_id) on delete cascade, and
--                             coach_profiles cascades from auth.users, so both
--                             delete_account paths purge templates.
--   coach_save_template       upsert by client id (p_id). Same field rules as a
--                             coach workout (coach_workout_fields_check, notes up
--                             to 2000 characters, structure up to 16 KB) plus a
--                             name of 1 to 80 characters. Returns the saved row.
--   coach_delete_template     deletes one of the caller's templates. Returns
--                             true when a row was deleted, false when there was
--                             nothing to delete (a retry, or not the caller's).
--   coach_assign_workout      C8.11. Adds one workout (a template or inline
--                             fields) on one date for several athletes, in one
--                             transaction. Eligible athletes all get it, or no
--                             one does. Ineligible athletes are returned with a
--                             reason, not failed.
--
-- Templates are copies, not links. An assigned workout keeps the fields it was
-- given; editing or deleting a template never changes a workout already added
-- (spec B.7). Workouts carry no template id.
--
-- coach_assign_workout(p_athlete_ids, p_date, p_template_id, inline fields)
--   returns jsonb {"added": [{"athlete_id", "workout_id", "replaced"}],
--                  "skipped": [{"athlete_id", "reason"}]}
--   "replaced" is the type of the RunSmart (AI) workout that the coach workout
--   replaced that day ("rest" for a rest day), or null for an empty day.
--   Skip reasons, in the order they are checked:
--     link_inactive        the link exists but is not active
--     v2_unavailable       link_is_v2 is false for that athlete (old build,
--                          allowlist). The client shows "needs the latest app".
--     no_plan              no active plan
--     past_day             p_date is before that athlete's today
--     too_far              p_date is more than 366 days after that athlete's today
--     has_coach_workout    the day already has a coach workout (any source
--                          other than 'ai', or a locked row)
--     already_ran          the day's workout is completed, or the athlete has
--                          a run that day (their local date)
--     date_taken           more than one row on the day (legacy data)
--   Replaced: exactly one unlocked, not completed AI row (a workout or a rest
--   day). It is updated in place (same id) to the coach workout, like
--   coach_update_workout, so clients holding that id see the new fields.
--
-- Errors (raise ... using errcode). The client maps the message:
--   not authenticated         42501
--   not_coach                 42501  caller is not a coach, or an athlete id is
--                                    not linked to the caller at all
--   template_not_found        P0002  no such template owned by the caller
--   template_limit            P0001  the caller already has 500 templates
--   v2_unavailable            P0001  the coach_v2 kill switch is off
--   edit_conflict             40001  another writer holds that day's row; nothing
--                                    changed, try again
--   invalid_template          22023  name empty or over 80 characters, or no id
--   invalid_assign            22023  no athletes, more than 50, or no date
--   invalid_workout           22023  bad type, intensity, date or number range
--   invalid_structure         22023  structure not an object <= 16 KB with steps
--
-- LOCK ORDER (M6a, see coach_workout_gate in 20261127100000), for assign:
--   0. the coach's and every athlete's auth.users rows, FOR KEY SHARE, in id order
--   1. every coach_athlete_links row, FOR SHARE, in athlete id order
--   then for each eligible athlete, in athlete id order:
--   2. the athlete's active plans row, FOR SHARE
--   4. advisory key 61 on plan + date (the same key as every coach write)
--   3. the day's rows, FOR UPDATE SKIP LOCKED (after 4, like
--      athlete_add_own_workout). Never waits for a row lock while holding key 61.
--      A row another writer holds raises edit_conflict and the whole call rolls
--      back.
-- Two assigns over overlapping athletes take the same locks in the same order,
-- so they wait for each other but never deadlock.
--
-- Idempotent: table and index "if not exists", policy dropped and recreated,
-- functions create or replace, grants restated.
-- Rollback: supabase/rollback/20261209130000_coach_workout_templates.sql.
-- Tests: supabase/tests/coach_workout_templates.sql (CI db matrix row).

-- Table -----------------------------------------------------------------------------

create table if not exists public.coach_workout_templates (
  id uuid primary key,
  coach_id uuid not null references public.coach_profiles(user_id) on delete cascade,
  name text not null
    constraint coach_workout_templates_name_check check (char_length(btrim(name)) between 1 and 80),
  type text not null,
  distance numeric not null,
  duration integer,
  pace integer,
  notes text
    constraint coach_workout_templates_notes_check check (notes is null or char_length(notes) <= 2000),
  workout_structure jsonb,
  intensity text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_coach_workout_templates_coach
  on public.coach_workout_templates (coach_id, updated_at desc);

alter table public.coach_workout_templates enable row level security;

revoke all on table public.coach_workout_templates from public, anon, authenticated;
grant select on table public.coach_workout_templates to authenticated;

drop policy if exists coach_workout_templates_owner_select on public.coach_workout_templates;
create policy coach_workout_templates_owner_select on public.coach_workout_templates
  for select to authenticated
  using (coach_id = (select auth.uid()));

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, delete on table public.coach_workout_templates to service_role;
  end if;
end $$;

-- Template RPCs -----------------------------------------------------------------------

-- Upsert one template. p_id is the client's id, so a retry of the same save is
-- harmless. An id that belongs to another coach reads as template_not_found.
create or replace function public.coach_save_template(
  p_id uuid,
  p_name text,
  p_type text,
  p_distance numeric,
  p_duration integer default null,
  p_pace integer default null,
  p_notes text default null,
  p_workout_structure jsonb default null,
  p_intensity text default null
)
returns public.coach_workout_templates
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_owner uuid;
  v_row public.coach_workout_templates;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- Lock 0: an account delete waits for this write instead of racing the FK check.
  perform 1 from auth.users u where u.id = v_uid for key share of u;
  if not exists (select 1 from public.coach_profiles c where c.user_id = v_uid) then
    raise exception 'not_coach' using errcode = '42501';
  end if;
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2'), false) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;
  if p_id is null or char_length(v_name) not between 1 and 80 then
    raise exception 'invalid_template' using errcode = '22023';
  end if;
  perform public.coach_workout_fields_check(
    p_type, p_distance, p_duration, p_pace, p_notes, p_workout_structure, p_intensity);

  -- Serialize saves of one id and one coach's count check.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 63));

  select t.coach_id into v_owner from public.coach_workout_templates t where t.id = p_id;
  if found and v_owner <> v_uid then
    raise exception 'template_not_found' using errcode = 'P0002';
  end if;

  if not found then
    if (select count(*) from public.coach_workout_templates t where t.coach_id = v_uid) >= 500 then
      raise exception 'template_limit' using errcode = 'P0001';
    end if;
    begin
      insert into public.coach_workout_templates (
        id, coach_id, name, type, distance, duration, pace, notes, workout_structure, intensity
      ) values (
        p_id, v_uid, v_name, p_type, p_distance, p_duration, p_pace,
        nullif(btrim(coalesce(p_notes, '')), ''), p_workout_structure, p_intensity
      )
      returning * into v_row;
    exception when unique_violation then
      -- Another coach inserted this id after our lookup (their lock key differs).
      raise exception 'template_not_found' using errcode = 'P0002';
    end;
  else
    update public.coach_workout_templates t
    set name = v_name,
        type = p_type,
        distance = p_distance,
        duration = p_duration,
        pace = p_pace,
        notes = nullif(btrim(coalesce(p_notes, '')), ''),
        workout_structure = p_workout_structure,
        intensity = p_intensity,
        updated_at = now()
    where t.id = p_id and t.coach_id = v_uid
    returning * into v_row;
    if not found then
      raise exception 'template_not_found' using errcode = 'P0002';
    end if;
  end if;

  return v_row;
end;
$$;

-- Deletes one of the caller's templates. Workouts already added stay as they are:
-- they never pointed at the template.
create or replace function public.coach_delete_template(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rows integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from auth.users u where u.id = v_uid for key share of u;
  if not exists (select 1 from public.coach_profiles c where c.user_id = v_uid) then
    raise exception 'not_coach' using errcode = '42501';
  end if;
  -- Same key as coach_save_template: a delete and a save of one id never interleave.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 63));
  delete from public.coach_workout_templates t
  where t.id = p_id and t.coach_id = v_uid;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

-- Assign (C8.11) -----------------------------------------------------------------------

create or replace function public.coach_assign_workout(
  p_athlete_ids uuid[],
  p_date date,
  p_template_id uuid default null,
  p_type text default null,
  p_distance numeric default null,
  p_duration integer default null,
  p_pace integer default null,
  p_notes text default null,
  p_workout_structure jsonb default null,
  p_intensity text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_type text := p_type;
  v_distance numeric := p_distance;
  v_duration integer := p_duration;
  v_pace integer := p_pace;
  v_notes text := p_notes;
  v_structure jsonb := p_workout_structure;
  v_intensity text := p_intensity;
  v_athlete uuid;
  v_link_status text;
  v_plan record;
  v_tz text;
  v_today date;
  v_total integer;
  v_held integer;
  v_row record;
  v_new uuid;
  v_added jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2'), false) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;

  select array_agg(distinct a order by a) into v_ids
  from unnest(p_athlete_ids) a
  where a is not null;
  if v_ids is null or cardinality(v_ids) > 50 or p_date is null then
    raise exception 'invalid_assign' using errcode = '22023';
  end if;

  if p_template_id is not null then
    select t.type, t.distance, t.duration, t.pace, t.notes, t.workout_structure, t.intensity
      into v_type, v_distance, v_duration, v_pace, v_notes, v_structure, v_intensity
    from public.coach_workout_templates t
    where t.id = p_template_id and t.coach_id = v_uid;
    if not found then
      raise exception 'template_not_found' using errcode = 'P0002';
    end if;
  end if;
  perform public.coach_workout_fields_check(
    v_type, v_distance, v_duration, v_pace, v_notes, v_structure, v_intensity);

  -- Lock 0: the coach and every athlete, in id order.
  perform 1 from auth.users u
  where u.id = v_uid or u.id = any (v_ids)
  order by u.id
  for key share of u;

  -- Lock 1: every link, in athlete id order. An id with no link at all is a
  -- client bug or a probe, so the whole call fails.
  perform 1 from public.coach_athlete_links l
  where l.coach_id = v_uid and l.athlete_id = any (v_ids)
  order by l.athlete_id
  for share of l;
  if (select count(distinct l.athlete_id) from public.coach_athlete_links l
      where l.coach_id = v_uid and l.athlete_id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'not_coach' using errcode = '42501';
  end if;

  foreach v_athlete in array v_ids loop
    -- The link row is held FOR SHARE, so its status cannot change under us.
    -- An athlete can have one link per coach; prefer the active one.
    select l.status into v_link_status
    from public.coach_athlete_links l
    where l.coach_id = v_uid and l.athlete_id = v_athlete
    order by (l.status = 'active') desc
    limit 1;
    if v_link_status is distinct from 'active' then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'link_inactive');
      continue;
    end if;
    if not public.link_is_v2(v_uid, v_athlete) then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'v2_unavailable');
      continue;
    end if;

    -- Lock 2: the athlete's active plan. Re-checked after the lock, like
    -- coach_create_workout, so a plan deactivated while we waited is skipped.
    select p.id, p.start_date, p.created_in_timezone into v_plan
    from public.plans p
    where p.is_active
      and (p.auth_user_id = v_athlete or (p.auth_user_id is null and p.profile_id = v_athlete))
    order by p.start_date desc
    limit 1
    for share of p;
    if not found or not exists (
      select 1 from public.plans p where p.id = v_plan.id and p.is_active
    ) then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'no_plan');
      continue;
    end if;

    v_today := public.coach_athlete_today(v_athlete, v_plan.created_in_timezone);
    if p_date < v_today then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'past_day');
      continue;
    end if;
    if p_date > v_today + 366 then
      -- Per athlete (time zones differ), so a skip, not an abort of everyone's add.
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'too_far');
      continue;
    end if;

    -- Lock 4 (key 61): one writer per plan-day, shared with every coach write.
    perform pg_advisory_xact_lock(hashtextextended(v_plan.id::text || p_date::text, 61));

    -- Lock 3, after 4, without waiting.
    select count(*) into v_total
    from public.workouts w
    where w.plan_id = v_plan.id and w.scheduled_date = p_date;
    select count(*) into v_held
    from (
      select w.id from public.workouts w
      where w.plan_id = v_plan.id and w.scheduled_date = p_date
      for update of w skip locked
    ) held;
    if v_held < v_total then
      raise exception 'edit_conflict' using errcode = '40001';
    end if;

    -- Same time zone rule as coach_athlete_today, for "already ran that day".
    select np.time_zone into v_tz from public.notification_prefs np where np.user_id = v_athlete;
    if v_tz is null or not public.notification_time_zone_ok(v_tz) then
      v_tz := v_plan.created_in_timezone;
    end if;
    if v_tz is null or not public.notification_time_zone_ok(v_tz) then
      v_tz := 'UTC';
    end if;

    if exists (
      select 1 from public.workouts w
      where w.plan_id = v_plan.id and w.scheduled_date = p_date
        and (w.source <> 'ai' or w.locked)
    ) then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'has_coach_workout');
    elsif exists (
      select 1 from public.workouts w
      where w.plan_id = v_plan.id and w.scheduled_date = p_date and w.completed
    ) or exists (
      select 1 from public.runs r
      where r.auth_user_id = v_athlete
        and r.completed_at is not null
        and (r.completed_at at time zone v_tz)::date = p_date
    ) then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'already_ran');
    elsif v_total > 1 then
      v_skipped := v_skipped || jsonb_build_object('athlete_id', v_athlete, 'reason', 'date_taken');
    else
      perform set_config('runsmart.coach_write', 'on', true);
      if v_total = 0 then
        v_new := gen_random_uuid();
        insert into public.workouts (
          id, plan_id, auth_user_id, week, day, type, distance, duration, pace, notes,
          workout_structure, intensity, completed, scheduled_date,
          source, locked, coach_id, coach_revision, coach_edited
        ) values (
          v_new, v_plan.id, v_athlete, greatest(1, ((p_date - v_plan.start_date) / 7) + 1), to_char(p_date, 'Dy'),
          v_type, v_distance, v_duration, v_pace, nullif(btrim(coalesce(v_notes, '')), ''),
          v_structure, v_intensity, false, p_date,
          'coach', true, v_uid, 1, false
        );
        perform set_config('runsmart.coach_write', 'off', true);
        perform public.coach_queue_plan_update(v_athlete, v_uid, v_new, 'create', p_date);
        v_added := v_added || jsonb_build_object('athlete_id', v_athlete, 'workout_id', v_new, 'replaced', null);
      else
        select w.id, w.type into v_row
        from public.workouts w
        where w.plan_id = v_plan.id and w.scheduled_date = p_date;
        update public.workouts w
        set type = v_type,
            distance = v_distance,
            duration = v_duration,
            pace = v_pace,
            notes = nullif(btrim(coalesce(v_notes, '')), ''),
            workout_structure = v_structure,
            intensity = v_intensity,
            coach_edited = false,
            source = 'coach',
            locked = true,
            coach_id = v_uid,
            coach_revision = w.coach_revision + 1
        where w.id = v_row.id;
        perform set_config('runsmart.coach_write', 'off', true);
        perform public.coach_queue_plan_update(v_athlete, v_uid, v_row.id, 'update', p_date);
        v_added := v_added || jsonb_build_object('athlete_id', v_athlete, 'workout_id', v_row.id, 'replaced', v_row.type);
      end if;
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped);
end;
$$;

-- Function grants -----------------------------------------------------------------

revoke all on function public.coach_save_template(uuid, text, text, numeric, integer, integer, text, jsonb, text) from public, anon;
grant execute on function public.coach_save_template(uuid, text, text, numeric, integer, integer, text, jsonb, text) to authenticated;

revoke all on function public.coach_delete_template(uuid) from public, anon;
grant execute on function public.coach_delete_template(uuid) to authenticated;

revoke all on function public.coach_assign_workout(uuid[], date, uuid, text, numeric, integer, integer, text, jsonb, text) from public, anon;
grant execute on function public.coach_assign_workout(uuid[], date, uuid, text, numeric, integer, integer, text, jsonb, text) to authenticated;
