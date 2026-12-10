-- Coach Experience v2, story C8.6 (and the publish contract C8.7 uses): coach plan
-- versions (drafts), the AI draft cap, publish, and draft deletion at link end.
-- M7, Batch D.
--
-- File name: 20261209150000 sorts after Batch E (M8 20261209130000,
-- M11 20261209140000, M9 20261209145000). Renamed from 20261209110000 so
-- check_migrations.py accepts it once M11 lands on main.
--
-- Do not apply this to production from the app PR. M7 needs its own founder yes.
-- Mirror it to the web repo Running-coach- at v0/supabase/migrations/. Do not
-- apply an older copy.
--
-- "Coach" here means a HUMAN coach (Coach Mode). "AI draft" means a plan the AI
-- generated for the human coach to review (edge function coach_plan_draft).
--
-- Depends on: M6a (coach_workout_gate, coach_workout_fields_check,
-- coach_athlete_today, workouts.published_version_id, athlete_plan_update_queue,
-- workouts_protect_coach_rows), M6b (plans.coach_published / coach_id,
-- plans_protect_coach_plans, end_coach_link, which this file replaces), M0
-- (link_is_v2, runtime_flags with coach_v2_ai), Story 2.2 (is_active_coach_of) and
-- C7.7 (purge_coach_data_for_deleted_account, which this file replaces). plans and
-- workouts are created by the web repo.
--
-- What this file creates or changes:
--   coach_plan_versions          one row per plan version of one athlete by one
--                                coach (D5: per athlete, no group_id). status
--                                draft / published / archived, origin ai / coach.
--                                plan_fields holds the plan-level fields publish
--                                writes to plans (title, start_date, end_date,
--                                total_weeks, ...), in the shape of a plans row.
--                                At most one open draft and one published version
--                                per (coach, athlete).
--   coach_plan_version_workouts  the version's workouts. Mirrors the workouts
--                                columns persistGeneratedPlan writes. One per day.
--   runtime_settings             integer settings next to runtime_flags. Seeded
--                                with coach_ai_draft_daily_cap = 5. No client access.
--   coach_ai_draft_usage         AI draft attempts per coach per UTC day (the
--                                cap counter). No client access.
--   workouts.published_version_id   gets its foreign key (ON DELETE SET NULL).
--   coach_ai_draft_daily_cap()   internal. The cap (runtime_settings, else 5).
--   coach_ai_draft_quota()       coach: {used, limit, remaining, day} for today.
--   coach_reserve_ai_draft_attempt()  coach: spend one attempt before generation.
--   coach_get_plan_version(id)   coach: one own version (its columns plus
--                                "workouts").
--   coach_get_open_draft(athlete)   coach: the open draft id, or null.
--   coach_discard_plan_version(id)  coach: deletes an own draft.
--   coach_save_ai_plan_draft(athlete, inputs, workouts)   called by coach_plan_draft
--                                with the coach's JWT after generation. Replaces
--                                the open draft (origin ai). Writes only the two
--                                version tables (INV-2); does not re-count the cap.
--   coach_publish_plan_version(id, revision)   C8.7's publish, one transaction.
--   end_coach_link               create or replace (v3). M6b's body plus: delete
--                                that coach's drafts for that athlete (D14, FR-5).
--   purge_coach_data_for_deleted_account   create or replace. C7.7's body plus the
--                                version tables and the usage counter.
--
-- Draft invariants (v1.3 section 3.10):
--   INV-1  RLS is on for both version tables. The only policy is the coach's
--          select on coach_plan_versions, and it needs an active link. The
--          workouts table has no client grant at all. No athlete policy anywhere.
--   INV-2  Saving, replacing and discarding a draft never write plans or workouts.
--   INV-3  coach_publish_plan_version is one function, so one transaction.
--   INV-4  Saving a draft writes no athlete_plan_update_queue row, no event and no
--          push. Only publish touches the athlete's plan, and it clears the queue.
--
-- Errors (raise ... using errcode). The client maps the message:
--   not authenticated         42501
--   not_coach                 42501  no link at all with that athlete
--   link_inactive             P0001  the link exists but is not active
--   v2_unavailable            P0001  link_is_v2 is false (kill switch, old build)
--   ai_paused                 P0001  runtime_flags.coach_v2_ai is false
--   ai_draft_cap_reached      P0001  this coach saved the daily cap of AI drafts
--                                    today (detail = the cap)
--   invalid_plan              22023  inputs not an object, bad title / notes /
--                                    dates / weeks, or workouts not a non-empty
--                                    array (detail names the field)
--   invalid_workout           22023  bad type, intensity, phase, number range, a
--                                    date outside the plan, two on one day
--   invalid_structure         22023  workout_structure fails M6a's shape check
--   version_not_found         P0002  no such version owned by the caller, or the
--                                    link with its athlete is not active
--   version_not_draft         P0001  publish / discard of a published or archived
--                                    version
--   edit_conflict             40001  p_revision is not the draft's revision
--   version_empty             22023  publish with no workout dated today or later
--
-- LOCK ORDER (M6a's, with one new level, 1b):
--   0 auth.users (gate), 1 coach_athlete_links (gate, FOR SHARE), 1b the
--   (coach, athlete) draft advisory lock (key 71) and then the version row,
--   2 plans, 3 workouts. end_coach_link holds lock 1 (its UPDATE) before it
--   deletes drafts, so it waits for a running save or publish, never the reverse.
--
-- Idempotent: tables, indexes and the seed row are "if not exists" / "on conflict
-- do nothing", the foreign key is added once, the policy is dropped and recreated,
-- functions are create or replace, grants are restated.
--
-- Rollback: supabase/rollback/20261209150000_coach_plan_versions.sql (restores the
-- M6b end_coach_link and the C7.7 purge, drops the new functions and the policy,
-- keeps the four tables, their rows and the workouts foreign key).
-- Runbook: docs/coach-v2-rollback.md.

-- Preflight -----------------------------------------------------------------------

-- M6a's trigger forces published_version_id to null for every non-coach writer and
-- no coach RPC sets it yet, so the foreign key below finds no orphan. Stop with a
-- clear message if that is ever not true.
do $$
declare
  v_set bigint;
begin
  if to_regclass('public.coach_plan_versions') is null then
    select count(*) into v_set from public.workouts where published_version_id is not null;
    if v_set > 0 then
      raise exception 'coach_plan_versions preflight: % workouts already have a published_version_id', v_set;
    end if;
  end if;
end $$;

-- Tables ----------------------------------------------------------------------------

create table if not exists public.coach_plan_versions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references auth.users(id) on delete cascade,
  athlete_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'draft'
    constraint coach_plan_versions_status_check check (status in ('draft', 'published', 'archived')),
  origin text not null
    constraint coach_plan_versions_origin_check check (origin in ('ai', 'coach')),
  -- The athlete's active plan when the draft was made (C8.7's stale-plan banner).
  -- No foreign key: it is a marker, and an athlete deleting that plan must not
  -- write this table.
  base_plan_id uuid,
  cloned_from_version_id uuid references public.coach_plan_versions(id) on delete set null,
  plan_fields jsonb not null default '{}'::jsonb
    constraint coach_plan_versions_plan_fields_check check (jsonb_typeof(plan_fields) = 'object'),
  revision integer not null default 1
    constraint coach_plan_versions_revision_check check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);

-- One open draft per athlete (C8.6 AC5) and one live version per athlete.
create unique index if not exists coach_plan_versions_one_draft
  on public.coach_plan_versions (coach_id, athlete_id) where status = 'draft';
create unique index if not exists coach_plan_versions_one_published
  on public.coach_plan_versions (coach_id, athlete_id) where status = 'published';
-- C8.7's versions list, and the athlete_id foreign key's cascade.
create index if not exists coach_plan_versions_coach_athlete_idx
  on public.coach_plan_versions (coach_id, athlete_id, created_at desc);
create index if not exists coach_plan_versions_athlete_idx
  on public.coach_plan_versions (athlete_id);

create table if not exists public.coach_plan_version_workouts (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.coach_plan_versions(id) on delete cascade,
  week integer not null
    constraint coach_plan_version_workouts_week_check check (week >= 1),
  day text not null
    constraint coach_plan_version_workouts_day_check check (day in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')),
  scheduled_date date not null,
  type text not null,
  distance numeric not null,
  duration integer,
  pace integer,
  notes text,
  workout_structure jsonb,
  intensity text,
  training_phase text
    constraint coach_plan_version_workouts_training_phase_check
    check (training_phase in ('base', 'build', 'peak', 'taper')),
  created_at timestamptz not null default now(),
  -- Spec B.6: one workout per day. Also serves the version_id cascade.
  constraint coach_plan_version_workouts_one_per_day unique (version_id, scheduled_date)
);

create table if not exists public.runtime_settings (
  key text primary key,
  value integer not null,
  updated_at timestamptz not null default now(),
  note text
);

-- Nadav changes the cap with one line in the SQL editor (no migration):
--   update public.runtime_settings set value = 10, updated_at = now()
--   where key = 'coach_ai_draft_daily_cap';
-- 0 stops new AI drafts for every coach (the coach_v2_ai flag is the pause switch).
insert into public.runtime_settings (key, value, note) values
  ('coach_ai_draft_daily_cap', 5, 'AI plan drafts one coach can save per UTC day (C8.6 AC4).')
on conflict (key) do nothing;

create table if not exists public.coach_ai_draft_usage (
  coach_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  used integer not null default 0
    constraint coach_ai_draft_usage_used_check check (used >= 0),
  primary key (coach_id, day)
);

-- RLS and table grants ---------------------------------------------------------------

alter table public.coach_plan_versions enable row level security;
alter table public.coach_plan_version_workouts enable row level security;
alter table public.runtime_settings enable row level security;
alter table public.coach_ai_draft_usage enable row level security;

revoke all on table public.coach_plan_versions from public, anon, authenticated;
revoke all on table public.coach_plan_version_workouts from public, anon, authenticated;
revoke all on table public.runtime_settings from public, anon, authenticated;
revoke all on table public.coach_ai_draft_usage from public, anon, authenticated;

-- INV-1: the coach who owns the version, while the link with its athlete is
-- active. No athlete policy. No client insert / update / delete: only the
-- security definer functions below write. coach_plan_version_workouts has no
-- client grant; the coach reads it through coach_get_plan_version.
grant select on table public.coach_plan_versions to authenticated;

drop policy if exists coach_plan_versions_select_own on public.coach_plan_versions;
create policy coach_plan_versions_select_own on public.coach_plan_versions
  for select to authenticated
  using (coach_id = (select auth.uid()) and public.is_active_coach_of(athlete_id));

-- workouts.published_version_id (column from M6a) ------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.workouts'::regclass
      and conname = 'workouts_published_version_id_fkey'
  ) then
    alter table public.workouts
      add constraint workouts_published_version_id_fkey
      foreign key (published_version_id) references public.coach_plan_versions(id) on delete set null;
  end if;
end $$;

-- Deleting a version (account purge) runs the SET NULL on workouts; this keeps it
-- from scanning the table. M6a's trigger lets that referential null through.
create index if not exists idx_workouts_published_version_id
  on public.workouts (published_version_id)
  where published_version_id is not null;

-- Internal helpers -----------------------------------------------------------------

create or replace function public.coach_ai_draft_daily_cap()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(coalesce(
    (select s.value from public.runtime_settings s where s.key = 'coach_ai_draft_daily_cap'),
    5
  ), 0);
$$;

-- Coach RPCs: reads ----------------------------------------------------------------

-- The signed-in coach's AI draft count for today (UTC), for D1's "{k} of {N} AI
-- drafts left today". Counts attempts (reserves), not only saved drafts.
create or replace function public.coach_ai_draft_quota()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_day date := (now() at time zone 'UTC')::date;
  v_cap integer := public.coach_ai_draft_daily_cap();
  v_used integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select u.used into v_used
  from public.coach_ai_draft_usage u
  where u.coach_id = v_uid and u.day = v_day;
  v_used := coalesce(v_used, 0);
  return jsonb_build_object(
    'used', v_used,
    'limit', v_cap,
    'remaining', greatest(v_cap - v_used, 0),
    'day', v_day
  );
end;
$$;

-- Reserve one attempt before the model runs. Counts against the daily cap even
-- when generation fails or the plan is rejected. Not released on failure.
-- coach_plan_draft calls this; coach_save_ai_plan_draft does not count again.
create or replace function public.coach_reserve_ai_draft_attempt()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_day date := (now() at time zone 'UTC')::date;
  v_cap integer;
  v_used integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from auth.users u where u.id = v_uid for key share of u;
  if not exists (select 1 from public.coach_profiles c where c.user_id = v_uid) then
    raise exception 'not_coach' using errcode = '42501';
  end if;
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2'), false) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2_ai'), false) then
    raise exception 'ai_paused' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 72));

  v_cap := public.coach_ai_draft_daily_cap();
  if v_cap < 1 then
    raise exception 'ai_draft_cap_reached' using errcode = 'P0001', detail = v_cap::text;
  end if;
  insert into public.coach_ai_draft_usage as u (coach_id, day, used)
  values (v_uid, v_day, 1)
  on conflict (coach_id, day) do update
    set used = u.used + 1
    where u.used < v_cap
  returning u.used into v_used;
  if not found then
    raise exception 'ai_draft_cap_reached' using errcode = 'P0001', detail = v_cap::text;
  end if;
  return jsonb_build_object(
    'used', v_used,
    'limit', v_cap,
    'remaining', greatest(v_cap - v_used, 0),
    'day', v_day
  );
end;
$$;

-- One version the caller owns: its columns plus "workouts" (by date). The link
-- with its athlete must be active (no read of an ended athlete, C7.11 parity).
create or replace function public.coach_get_plan_version(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_version public.coach_plan_versions%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_version
  from public.coach_plan_versions v
  where v.id = p_version_id and v.coach_id = v_uid;
  if not found or not public.is_active_coach_of(v_version.athlete_id) then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if not public.link_is_v2(v_uid, v_version.athlete_id) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;

  return to_jsonb(v_version) || jsonb_build_object(
    'workouts', coalesce((
      select jsonb_agg(to_jsonb(w) - 'version_id' order by w.scheduled_date)
      from public.coach_plan_version_workouts w
      where w.version_id = v_version.id
    ), '[]'::jsonb)
  );
end;
$$;

-- The caller's open draft for this athlete, or null (no draft, no active link,
-- or the pair is not on v2).
create or replace function public.coach_get_open_draft(p_athlete uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_athlete is null
     or not public.is_active_coach_of(p_athlete)
     or not public.link_is_v2(v_uid, p_athlete) then
    return null;
  end if;
  return (
    select v.id from public.coach_plan_versions v
    where v.coach_id = v_uid and v.athlete_id = p_athlete and v.status = 'draft'
  );
end;
$$;

-- Coach RPCs: writes -----------------------------------------------------------------

-- Deletes the caller's draft (its workouts cascade). True when it deleted one,
-- false when there is none (a repeat). Needs no link: a coach can always throw
-- away their own draft. Touches neither plans nor workouts (INV-2).
create or replace function public.coach_discard_plan_version(p_version_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from public.coach_plan_versions v
  where v.id = p_version_id and v.coach_id = v_uid and v.status = 'draft';
  if found then
    return true;
  end if;
  if exists (select 1 from public.coach_plan_versions v where v.id = p_version_id and v.coach_id = v_uid) then
    raise exception 'version_not_draft' using errcode = 'P0001';
  end if;
  return false;
end;
$$;

-- coach_plan_draft (C8.6) saves its generated plan here, as the coach. It replaces
-- the coach's open draft for that athlete with a new origin='ai' draft at revision
-- 1 and counts one against the daily cap, all in one transaction: a failed save
-- leaves the old draft and the count as they were (no partial rows, C8.6 AC3).
--
-- p_inputs: the coach's D1 inputs as coach_plan_draft sends them. start_date is
-- required (from 7 days before the athlete's today to 366 days after). Optional:
-- weeks (or total_weeks, 1..16), end_date (default start + weeks * 7 - 1, else the
-- last workout), runs_per_week (or training_days_per_week), title (1..200 chars,
-- default 'Training plan' [ASSUMPTION copy]), description, plan_type,
-- target_distance, target_time, peak_weekly_volume. goal, race_date, level and
-- notes (at most 2000 chars) are kept under plan_fields.inputs for a redraft; they
-- are never written to plans. Other keys are dropped.
-- p_workouts: 1..112 objects {scheduled_date, type, distance, duration, pace,
-- notes, workout_structure, intensity, training_phase}, one per day, each dated
-- from start_date to end_date. week and day are derived from scheduled_date; other
-- keys (such as week) are ignored.
--
-- Returns {version_id, revision, workouts, replaced_version_id, used, limit, remaining}.
create or replace function public.coach_save_ai_plan_draft(
  p_athlete uuid,
  p_inputs jsonb,
  p_workouts jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base_plan uuid;
  v_tz text;
  v_today date;
  v_title text;
  v_start date;
  v_end date;
  v_weeks integer;
  v_fields jsonb;
  v_last date;
  v_count integer;
  v_w record;
  v_cap integer;
  v_day date := (now() at time zone 'UTC')::date;
  v_used integer;
  v_replaced uuid;
  v_version uuid;
begin
  -- Locks 0 and 1 (M6a gate): not_coach / link_inactive / v2_unavailable.
  perform public.coach_workout_gate(p_athlete, 'not_coach');
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2_ai'), false) then
    raise exception 'ai_paused' using errcode = 'P0001';
  end if;

  if jsonb_typeof(p_inputs) is distinct from 'object' then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'inputs';
  end if;
  if jsonb_typeof(p_workouts) is distinct from 'array' then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'workouts';
  end if;
  v_count := jsonb_array_length(p_workouts);
  if v_count = 0 or v_count > 112 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'workouts';
  end if;
  if exists (select 1 from jsonb_array_elements(p_workouts) e where jsonb_typeof(e) <> 'object') then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'workouts';
  end if;

  -- Read only (INV-2): the athlete's active plan, for base_plan_id and their today.
  select p.id, p.created_in_timezone into v_base_plan, v_tz
  from public.plans p
  where p.is_active
    and (p.auth_user_id = p_athlete or (p.auth_user_id is null and p.profile_id = p_athlete))
  order by p.start_date desc
  limit 1;
  v_today := public.coach_athlete_today(p_athlete, v_tz);

  v_title := coalesce(btrim(p_inputs ->> 'title'), 'Training plan');
  if char_length(v_title) not between 1 and 200 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'title';
  end if;
  if char_length(p_inputs ->> 'notes') > 2000 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'notes';
  end if;

  begin
    v_start := (p_inputs ->> 'start_date')::date;
    v_end := (p_inputs ->> 'end_date')::date;
    v_weeks := coalesce(p_inputs ->> 'total_weeks', p_inputs ->> 'weeks')::integer;
    select max(x.scheduled_date) into v_last
    from jsonb_to_recordset(p_workouts) as x(scheduled_date date);
  exception when invalid_text_representation or invalid_datetime_format
                 or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'dates';
  end;
  if v_start is null or v_start < v_today - 7 or v_start > v_today + 366 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'start_date';
  end if;
  if v_weeks is not null and v_weeks not between 1 and 16 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'total_weeks';
  end if;
  v_end := coalesce(v_end, v_start + v_weeks * 7 - 1, v_last);
  if v_end is null or v_end < v_start or v_end >= v_start + 16 * 7 then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'end_date';
  end if;
  v_weeks := coalesce(v_weeks, ((v_end - v_start) / 7) + 1);

  -- The plans fields publish will write, in a plans row's shape, plus the coach's
  -- inputs. Casting through the plans row type now means publish cannot fail on a
  -- bad type later (jsonb_populate_record ignores "inputs").
  v_fields := jsonb_strip_nulls(jsonb_build_object(
    'title', v_title,
    'description', p_inputs -> 'description',
    'start_date', v_start,
    'end_date', v_end,
    'total_weeks', v_weeks,
    'plan_type', p_inputs -> 'plan_type',
    'training_days_per_week', coalesce(p_inputs -> 'training_days_per_week', p_inputs -> 'runs_per_week'),
    'target_distance', p_inputs -> 'target_distance',
    'target_time', p_inputs -> 'target_time',
    'peak_weekly_volume', p_inputs -> 'peak_weekly_volume'
  ));
  begin
    perform jsonb_populate_record(null::public.plans, v_fields);
  exception when invalid_text_representation or invalid_datetime_format
                 or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'fields';
  end;
  v_fields := v_fields || jsonb_build_object('inputs', jsonb_strip_nulls(jsonb_build_object(
    'goal', p_inputs -> 'goal',
    'race_date', p_inputs -> 'race_date',
    'runs_per_week', p_inputs -> 'runs_per_week',
    'level', p_inputs -> 'level',
    'weeks', p_inputs -> 'weeks',
    'notes', p_inputs -> 'notes'
  )));

  begin
    for v_w in
      select * from jsonb_to_recordset(p_workouts) as x(
        scheduled_date date, type text, distance numeric, duration integer, pace integer,
        notes text, workout_structure jsonb, intensity text, training_phase text)
    loop
      perform public.coach_workout_fields_check(
        v_w.type, v_w.distance, v_w.duration, v_w.pace, v_w.notes, v_w.workout_structure, v_w.intensity);
      if v_w.training_phase is not null and v_w.training_phase not in ('base', 'build', 'peak', 'taper') then
        raise exception 'invalid_workout' using errcode = '22023', detail = 'training_phase';
      end if;
      if v_w.scheduled_date is null or v_w.scheduled_date < v_start or v_w.scheduled_date > v_end then
        raise exception 'invalid_workout' using errcode = '22023', detail = 'date';
      end if;
    end loop;
  exception when invalid_text_representation or invalid_datetime_format
                 or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'invalid_workout' using errcode = '22023', detail = 'format';
  end;
  if (select count(distinct x.scheduled_date) from jsonb_to_recordset(p_workouts) as x(scheduled_date date))
     <> v_count then
    raise exception 'invalid_workout' using errcode = '22023', detail = 'duplicate_date';
  end if;

  -- Lock 1b: one draft writer per (coach, athlete) at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || p_athlete::text, 71));

  -- Cap is spent by coach_reserve_ai_draft_attempt (attempts, not saves). Report
  -- the current attempt count; do not increment again here.
  v_cap := public.coach_ai_draft_daily_cap();
  select u.used into v_used
  from public.coach_ai_draft_usage u
  where u.coach_id = v_uid and u.day = v_day;
  v_used := coalesce(v_used, 0);

  delete from public.coach_plan_versions v
  where v.coach_id = v_uid and v.athlete_id = p_athlete and v.status = 'draft'
  returning v.id into v_replaced;

  insert into public.coach_plan_versions (coach_id, athlete_id, status, origin, base_plan_id, plan_fields, revision)
  values (v_uid, p_athlete, 'draft', 'ai', v_base_plan, v_fields, 1)
  returning id into v_version;

  insert into public.coach_plan_version_workouts (
    version_id, week, day, scheduled_date, type, distance, duration, pace, notes,
    workout_structure, intensity, training_phase
  )
  select v_version, greatest(1, ((x.scheduled_date - v_start) / 7) + 1), to_char(x.scheduled_date, 'Dy'),
         x.scheduled_date, x.type, x.distance, x.duration, x.pace, nullif(btrim(coalesce(x.notes, '')), ''),
         x.workout_structure, x.intensity, x.training_phase
  from jsonb_to_recordset(p_workouts) as x(
    scheduled_date date, type text, distance numeric, duration integer, pace integer,
    notes text, workout_structure jsonb, intensity text, training_phase text);

  return jsonb_build_object(
    'version_id', v_version,
    'revision', 1,
    'workouts', v_count,
    'replaced_version_id', v_replaced,
    'used', v_used,
    'limit', v_cap,
    'remaining', greatest(v_cap - v_used, 0)
  );
end;
$$;

-- C8.7 publish (contract owned by M7). One transaction (INV-3):
--   * the athlete's coach-published plan: the active plan when it is already
--     coach-published (its fields are updated), otherwise a new active plan with
--     coach_published = true; the athlete's other active plan is deactivated
--     through the coach path and keeps every row it has;
--   * on that plan, every not-completed workout dated on or after the athlete's
--     today is replaced by the version's workouts from that day on, written with
--     source 'coach', locked, coach_id and published_version_id. Completed rows
--     and rows dated before today are never touched, and a version day that
--     already has a completed workout on the active plan is skipped;
--   * the previous published version of this pair becomes archived, this one
--     published (revision + 1);
--   * the athlete's pending athlete_plan_update_queue row is deleted, so the
--     publish push (C8.7, after commit) is the only one for these changes (D6).
-- Returns a summary: {version_id, revision, plan_id, plan_created, from_date,
-- written, skipped_past, skipped_completed, replaced, replaced_athlete_changed,
-- kept_completed, archived_version_id, queue_cleared}.
create or replace function public.coach_publish_plan_version(p_version_id uuid, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_athlete uuid;
  v_version public.coach_plan_versions%rowtype;
  v_fields public.plans%rowtype;
  v_active public.plans%rowtype;
  v_plan uuid;
  v_start date;
  v_created boolean := false;
  v_today date;
  v_prev text;
  v_written integer;
  v_in_range integer;
  v_past integer;
  v_replaced integer := 0;
  v_replaced_changed integer := 0;
  v_kept_completed integer := 0;
  v_archived uuid;
  v_queue integer;
  v_revision integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select v.athlete_id into v_athlete
  from public.coach_plan_versions v
  where v.id = p_version_id and v.coach_id = v_uid;
  if v_athlete is null then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;

  -- Locks 0 and 1 (M6a gate), then 1b: the pair's advisory lock and the version row.
  perform public.coach_workout_gate(v_athlete, 'not_coach');
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || v_athlete::text, 71));
  select * into v_version
  from public.coach_plan_versions v
  where v.id = p_version_id and v.coach_id = v_uid
  for update of v;
  if not found then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if v_version.status <> 'draft' then
    raise exception 'version_not_draft' using errcode = 'P0001';
  end if;
  if p_revision is null or p_revision <> v_version.revision then
    raise exception 'edit_conflict' using errcode = '40001';
  end if;

  -- Lock 2: every plan of the athlete, FOR UPDATE (as coach_release_athlete_locks).
  -- A coach write holding one FOR SHARE commits first, or waits and then re-checks
  -- is_active.
  perform 1 from public.plans p
  where p.auth_user_id = v_athlete or p.profile_id = v_athlete
  for update of p;

  select * into v_active
  from public.plans p
  where p.is_active
    and (p.auth_user_id = v_athlete or (p.auth_user_id is null and p.profile_id = v_athlete))
  order by p.start_date desc
  limit 1;
  v_today := public.coach_athlete_today(v_athlete, v_active.created_in_timezone);
  v_fields := jsonb_populate_record(null::public.plans, v_version.plan_fields);

  select count(*) filter (where w.scheduled_date >= v_today),
         count(*) filter (where w.scheduled_date < v_today)
    into v_in_range, v_past
  from public.coach_plan_version_workouts w
  where w.version_id = v_version.id;
  if v_in_range = 0 then
    raise exception 'version_empty' using errcode = '22023';
  end if;

  if v_active.id is not null then
    select count(*) filter (where not w.completed),
           count(*) filter (where not w.completed and w.athlete_change is not null),
           count(*) filter (where w.completed)
      into v_replaced, v_replaced_changed, v_kept_completed
    from public.workouts w
    where w.plan_id = v_active.id and w.scheduled_date >= v_today;
  end if;

  v_prev := coalesce(current_setting('runsmart.coach_write', true), '');
  perform set_config('runsmart.coach_write', 'on', true);

  if v_active.id is not null and v_active.coach_published then
    v_plan := v_active.id;
    update public.plans p
    set title = coalesce(v_fields.title, p.title),
        description = coalesce(v_fields.description, p.description),
        start_date = coalesce(v_fields.start_date, p.start_date),
        end_date = coalesce(v_fields.end_date, p.end_date),
        total_weeks = coalesce(v_fields.total_weeks, p.total_weeks),
        plan_type = coalesce(v_fields.plan_type, p.plan_type),
        training_days_per_week = coalesce(v_fields.training_days_per_week, p.training_days_per_week),
        target_distance = coalesce(v_fields.target_distance, p.target_distance),
        target_time = coalesce(v_fields.target_time, p.target_time),
        peak_weekly_volume = coalesce(v_fields.peak_weekly_volume, p.peak_weekly_volume),
        coach_id = v_uid
    where p.id = v_plan;
    delete from public.workouts w
    where w.plan_id = v_plan and w.scheduled_date >= v_today and not w.completed;
  else
    -- First publish: the athlete's AI plan (if any) goes inactive with all its
    -- rows, completed future ones included (v1.3 M7).
    update public.plans p
    set is_active = false
    where p.is_active
      and (p.auth_user_id = v_athlete or p.profile_id = v_athlete);
    insert into public.plans (
      profile_id, auth_user_id, title, description, start_date, end_date,
      total_weeks, is_active, plan_type, training_days_per_week, target_distance,
      target_time, peak_weekly_volume, created_in_timezone, coach_published, coach_id
    ) values (
      v_athlete, v_athlete, v_fields.title, v_fields.description, v_fields.start_date, v_fields.end_date,
      v_fields.total_weeks, true, coalesce(v_fields.plan_type, 'basic'), v_fields.training_days_per_week,
      v_fields.target_distance, v_fields.target_time, v_fields.peak_weekly_volume,
      coalesce(v_active.created_in_timezone, 'UTC'), true, v_uid
    )
    returning id into v_plan;
    v_created := true;
  end if;

  select p.start_date into v_start from public.plans p where p.id = v_plan;

  insert into public.workouts (
    id, plan_id, auth_user_id, week, day, type, distance, duration, pace, notes,
    workout_structure, intensity, training_phase, completed, scheduled_date,
    source, locked, coach_id, coach_revision, coach_edited, published_version_id
  )
  select gen_random_uuid(), v_plan, v_athlete, greatest(1, ((w.scheduled_date - v_start) / 7) + 1),
         to_char(w.scheduled_date, 'Dy'), w.type, w.distance, w.duration, w.pace, w.notes,
         w.workout_structure, w.intensity, w.training_phase, false, w.scheduled_date,
         'coach', true, v_uid, 1, false, v_version.id
  from public.coach_plan_version_workouts w
  where w.version_id = v_version.id
    and w.scheduled_date >= v_today
    and not exists (
      select 1 from public.workouts x
      where x.plan_id in (v_plan, v_active.id)
        and x.scheduled_date = w.scheduled_date
        and x.completed
    );
  get diagnostics v_written = row_count;

  perform set_config('runsmart.coach_write', v_prev, true);

  update public.coach_plan_versions v
  set status = 'archived', updated_at = now()
  where v.coach_id = v_uid and v.athlete_id = v_athlete and v.status = 'published'
  returning v.id into v_archived;

  update public.coach_plan_versions v
  set status = 'published', published_at = now(), updated_at = now(), revision = v.revision + 1
  where v.id = v_version.id
  returning v.revision into v_revision;

  delete from public.athlete_plan_update_queue q
  where q.athlete_id = v_athlete and q.sent_at is null;
  get diagnostics v_queue = row_count;

  return jsonb_build_object(
    'version_id', v_version.id,
    'revision', v_revision,
    'plan_id', v_plan,
    'plan_created', v_created,
    'from_date', v_today,
    'written', v_written,
    'skipped_past', v_past,
    'skipped_completed', v_in_range - v_written,
    'replaced', v_replaced,
    'replaced_athlete_changed', v_replaced_changed,
    'kept_completed', v_kept_completed,
    'archived_version_id', v_archived,
    'queue_cleared', v_queue > 0
  );
end;
$$;

-- end_coach_link v3 (M6b behavior + draft deletion) ------------------------------------

-- Ends one active link. Returns true when this call ended it, false when it was
-- already revoked or does not exist. Callers do their own authorization first:
-- this function trusts p_link_id. Not granted to any client role.
-- Everything below up to the draft deletion is M6b's body (20261127110000), unchanged.
create or replace function public.end_coach_link(p_link_id uuid, p_ended_by text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_coach uuid;
  v_athlete uuid;
begin
  if p_link_id is null then
    raise exception 'missing link' using errcode = '22023';
  end if;
  if p_ended_by is null or p_ended_by not in ('athlete', 'coach') then
    raise exception 'invalid ended_by' using errcode = '22023';
  end if;

  update public.coach_athlete_links
  set status = 'revoked',
      revoked_at = now(),
      ended_by = p_ended_by
  where id = p_link_id
    and status = 'active'
  returning coach_id, athlete_id into v_coach, v_athlete;

  if not found then
    return false;
  end if;

  insert into public.coach_athlete_events (coach_id, athlete_id, kind)
  values (v_coach, v_athlete, case p_ended_by when 'athlete' then 'left' else 'removed' end);

  -- M6b (C8.1b): unlock this athlete's future workouts and clear coach_published,
  -- in the same transaction, after the link UPDATE above (lock 1, then the
  -- release takes 2 plans and 3 workouts). The workouts stay (G17). This also covers rows whose
  -- coach_id became null when a coach account was deleted (M6a).
  perform public.coach_release_athlete_locks(v_athlete);

  -- M7 (C8.6 AC9, D14 / PRD FR-5): delete this coach's drafts for this athlete at
  -- link end. Their workouts cascade. Published and archived versions stay (the
  -- coach can no longer read them: every read needs an active link).
  delete from public.coach_plan_versions v
  where v.coach_id = v_coach
    and v.athlete_id = v_athlete
    and v.status = 'draft';

  return true;
end;
$$;

-- Account deletion -----------------------------------------------------------------------

-- C7.7's purge (20261121180000: Story 1.5, the C7.3, C7.4 and C7.7 blocks),
-- unchanged, plus the M7 block. A later migration that replaces this function must
-- keep every block below.
create or replace function public.purge_coach_data_for_deleted_account(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'missing user' using errcode = '22023';
  end if;

  -- C8.12 (M9): guarded so apply order with broadcasts does not matter. The
  -- athlete's reads go, and a deleted coach's messages go (reads of those
  -- messages go with the row).
  if to_regclass('public.coach_broadcast_reads') is not null then
    delete from public.coach_broadcast_reads
    where athlete_id = p_user_id;
  end if;
  if to_regclass('public.coach_broadcasts') is not null then
    delete from public.coach_broadcasts
    where coach_id = p_user_id;
  end if;

  -- C7.7: replies first, while their notes still exist. As the athlete their replies
  -- go; as the coach the replies to their notes go with the notes.
  if to_regclass('public.coach_feedback_replies') is not null then
    delete from public.coach_feedback_replies r
    where r.author_id = p_user_id
       or exists (
         select 1 from public.coach_feedback f
         where f.id = r.feedback_id
           and (f.coach_id = p_user_id or f.athlete_id = p_user_id)
       );
  end if;

  -- C7.4: flags first, while their links still exist. As the athlete the flags go;
  -- as the coach only the "handled by" reference goes (the flag is the athlete's).
  if to_regclass('public.athlete_run_flags') is not null then
    delete from public.athlete_run_flags
    where athlete_id = p_user_id;

    update public.athlete_run_flags
       set resolved_by = null
     where resolved_by = p_user_id;
  end if;

  delete from public.coach_athlete_links
  where athlete_id = p_user_id
     or coach_id = p_user_id;

  -- Coach profile row. Invites cascade from coach_profiles.
  delete from public.coach_profiles
  where user_id = p_user_id;

  -- Later stories. Skip entirely until the table exists.
  if to_regclass('public.coach_feedback') is not null then
    delete from public.coach_feedback
    where athlete_id = p_user_id
       or coach_id = p_user_id;
  end if;

  if to_regclass('public.coach_plan_drafts') is not null then
    delete from public.coach_plan_drafts
    where athlete_id = p_user_id
       or coach_id = p_user_id;
  end if;

  -- M7 (C8.6): every plan version where the user is the coach or the athlete, any
  -- status (their workouts cascade; workouts.published_version_id becomes null),
  -- and the user's AI draft counter.
  if to_regclass('public.coach_plan_versions') is not null then
    delete from public.coach_plan_versions
    where athlete_id = p_user_id
       or coach_id = p_user_id;
  end if;

  if to_regclass('public.coach_ai_draft_usage') is not null then
    delete from public.coach_ai_draft_usage
    where coach_id = p_user_id;
  end if;

  -- delete_account deletes run rows, so an uploaded route stored on runs.route
  -- goes away with the row. If any run row for this user is still present,
  -- drop that column. Guarded so this works before the column exists.
  if to_regclass('public.runs') is not null
     and exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'runs'
         and column_name = 'route'
     )
     and exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'runs'
         and column_name = 'auth_user_id'
     ) then
    execute 'update public.runs set route = null where auth_user_id = $1'
      using p_user_id;
  end if;

  -- C7.3: effort and the athlete's note on any run row that is still present.
  if to_regclass('public.runs') is not null
     and exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'runs'
         and column_name = 'athlete_note'
     ) then
    execute 'update public.runs set rpe = null, athlete_note = null, note_hidden_from_coach = false '
            'where auth_user_id = $1'
      using p_user_id;
  end if;
end;
$$;

-- Function grants -------------------------------------------------------------------

revoke all on function public.coach_ai_draft_quota() from public, anon;
grant execute on function public.coach_ai_draft_quota() to authenticated;

revoke all on function public.coach_reserve_ai_draft_attempt() from public, anon;
grant execute on function public.coach_reserve_ai_draft_attempt() to authenticated;

revoke all on function public.coach_get_plan_version(uuid) from public, anon;
grant execute on function public.coach_get_plan_version(uuid) to authenticated;

revoke all on function public.coach_get_open_draft(uuid) from public, anon;
grant execute on function public.coach_get_open_draft(uuid) to authenticated;

revoke all on function public.coach_discard_plan_version(uuid) from public, anon;
grant execute on function public.coach_discard_plan_version(uuid) to authenticated;

revoke all on function public.coach_save_ai_plan_draft(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.coach_save_ai_plan_draft(uuid, jsonb, jsonb) to authenticated;

revoke all on function public.coach_publish_plan_version(uuid, integer) from public, anon;
grant execute on function public.coach_publish_plan_version(uuid, integer) to authenticated;

-- Internal only. Security-definer callers (owned by the migration role) keep them.
revoke all on function public.coach_ai_draft_daily_cap() from public, anon, authenticated;
revoke all on function public.end_coach_link(uuid, text) from public, anon, authenticated;
revoke all on function public.purge_coach_data_for_deleted_account(uuid) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.purge_coach_data_for_deleted_account(uuid) to service_role;
  end if;
end $$;

-- Report. No per-row updates happen above. ------------------------------------------

do $$
declare
  v_versions bigint;
  v_drafts bigint;
  v_cap integer;
begin
  select count(*), count(*) filter (where status = 'draft')
    into v_versions, v_drafts
  from public.coach_plan_versions;
  v_cap := public.coach_ai_draft_daily_cap();
  raise notice 'coach_plan_versions: % versions (% drafts); AI draft daily cap %',
    v_versions, v_drafts, v_cap;
end $$;
