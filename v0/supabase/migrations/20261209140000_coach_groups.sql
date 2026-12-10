-- Coach Experience v2, story C8.14: clubs (coach groups) and Plan Mode unlocked.
-- M11, Batch E.
--
-- Do not apply this to production from the app PR. M11 needs its own founder yes.
-- Mirror it to the web repo Running-coach- at v0/supabase/migrations/. Do not
-- apply an older copy.
--
-- "Coach" here means a HUMAN coach (Coach Mode). It is unrelated to the AI coach
-- (coach_message, coaching_style). A "club" in the app is a row of coach_groups.
--
-- Depends on Story 1.2 (coach_profiles, coach_invites), Story 1.3
-- (coach_athlete_links), Story 1.7 (plan_mode, coach_group_plans), Story 1.8
-- (lookup_invite), Story 3.3 (get_my_coach) and M5a (join_coach_v2,
-- consent columns).
--
-- What this file adds:
--   coach_groups                       one row per club: name, plan_mode and, for a
--                                      Group Plan club, group_settings
--                                      {goal, target_distance, race_date, level,
--                                      runs_per_week}. Owner select only, no client
--                                      writes.
--   coach_invites.group_id             the club an invite joins. One active invite
--                                      per club. A coach without a club keeps at
--                                      most one ungrouped active invite.
--   coach_athlete_links.group_id       the athlete's club. Moving an athlete
--                                      changes only this column.
--   Backfill                           one club named "My club" per coach who has
--                                      a Plan Mode, from coach_profiles.plan_mode and
--                                      coach_group_plans. The coach's active invite and
--                                      active links map to it, so existing codes keep
--                                      routing to the same plan.
--   set_plan_mode                      no longer raises plan_mode_locked. It sets the
--                                      default club's mode (creating "My club" when the
--                                      coach has none). New joiners only.
--   create_coach_group / update_coach_group / delete_coach_group /
--   move_athlete_to_group / get_or_create_group_invite
--   lookup_invite                      adds group_id and group_name, and reads plan
--                                      mode and settings from the invite's club.
--   join_coach_v2                      writes the invite's club on the new link.
--   get_my_coach                       plan_mode is the athlete's club's mode.
--
-- Compatibility: coach_profiles.plan_mode and coach_group_plans stay. They mirror the
-- coach's default club (the oldest one), so builds that read them keep working.
-- A coach with no club has plan_mode null, which shows the setup prompt again.
--
-- No plan or workout is written here. Changing a club's mode or settings, or moving
-- an athlete, never touches an athlete's plan. Deleting a club with active athletes
-- raises "Move or remove its athletes first".
--
-- Idempotent: table and columns are create/add if not exists, indexes are if not
-- exists, policies are dropped only after the table exists, functions are create or
-- replace (lookup_invite is dropped first because its OUT row changes), and the
-- backfill only fills what is missing. Applying it twice changes nothing.
--
-- Rollback: supabase/rollback/20261209140000_coach_groups.sql (restores the previous
-- function bodies and drops the new ones; keeps coach_groups, the group_id columns
-- and their values). Runbook: docs/coach-v2-rollback.md.

-- Table ----------------------------------------------------------------------

create table if not exists public.coach_groups (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coach_profiles(user_id) on delete cascade,
  name text not null,
  plan_mode text not null,
  group_settings jsonb,
  created_at timestamptz not null default now(),
  constraint coach_groups_name_check check (length(btrim(name)) between 1 and 60),
  constraint coach_groups_plan_mode_check check (plan_mode in ('group', 'individual'))
);

create index if not exists coach_groups_coach_id_idx
  on public.coach_groups (coach_id, created_at, id);

alter table public.coach_groups enable row level security;

revoke all on table public.coach_groups from anon, authenticated;
grant select on table public.coach_groups to authenticated;

drop policy if exists coach_groups_select_own on public.coach_groups;
create policy coach_groups_select_own on public.coach_groups
  for select to authenticated
  using (coach_id = (select auth.uid()));

-- Columns --------------------------------------------------------------------

alter table public.coach_invites
  add column if not exists group_id uuid references public.coach_groups(id) on delete set null;

alter table public.coach_athlete_links
  add column if not exists group_id uuid references public.coach_groups(id) on delete set null;

create index if not exists coach_athlete_links_group_id_idx
  on public.coach_athlete_links (group_id) where status = 'active';

-- One active invite per club. Ungrouped invites (a coach with no club yet) keep
-- Story 1.2's one-active-per-coach rule.
drop index if exists public.coach_invites_one_active_per_coach;
create unique index if not exists coach_invites_one_active_per_group
  on public.coach_invites (group_id) where active;
create unique index if not exists coach_invites_one_active_ungrouped_per_coach
  on public.coach_invites (coach_id) where active and group_id is null;

-- Internal helpers (not granted to clients) -----------------------------------

-- The coach's default club: the oldest one. Null when the coach has none.
create or replace function public.coach_default_group_id(p_coach uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select g.id
  from public.coach_groups g
  where g.coach_id = p_coach
  order by g.created_at, g.id
  limit 1;
$$;

-- Story 1.7's coach_group_plans row as group_settings jsonb. Null without a row.
create or replace function public.coach_legacy_group_settings(p_coach uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'goal', gp.goal,
    'target_distance', gp.target_distance,
    'race_date', gp.race_date,
    'level', gp.level,
    'runs_per_week', gp.runs_per_week
  )
  from public.coach_group_plans gp
  where gp.coach_id = p_coach;
$$;

-- Story 1.7's validation, returning the jsonb a club stores. Same errors as
-- save_group_plan_settings. Minimum weeks are placeholders kept in step with
-- GroupPlanRules.minWeeksBeforeRace.
create or replace function public.coach_group_settings_json(
  p_goal text,
  p_target_distance text,
  p_race_date date,
  p_level text,
  p_runs_per_week int
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days int;
  v_min int;
begin
  if p_goal is null or p_goal not in ('habit', 'speed', 'distance')
     or p_target_distance is null or p_target_distance not in ('5k', '10k', 'half-marathon', 'marathon')
     or p_level is null or p_level not in ('beginner', 'intermediate', 'advanced')
     or p_runs_per_week is null or p_runs_per_week < 2 or p_runs_per_week > 7
     or p_race_date is null then
    raise exception 'invalid_group_plan' using errcode = '23514';
  end if;

  v_days := p_race_date - current_date;
  if v_days < 0 then
    raise exception 'race_date_in_past' using errcode = '22007';
  end if;

  v_min := case p_target_distance
    when '5k' then 4
    when '10k' then 6
    when 'half-marathon' then 8
    when 'marathon' then 12
  end;
  if ceil(v_days / 7.0)::int < v_min then
    raise exception 'race_too_close' using errcode = '22007';
  end if;

  return jsonb_build_object(
    'goal', p_goal,
    'target_distance', p_target_distance,
    'race_date', p_race_date,
    'level', p_level,
    'runs_per_week', p_runs_per_week
  );
end;
$$;

-- Maps the coach's ungrouped active invite (when the club has none) and ungrouped
-- active links to p_group.
create or replace function public.coach_group_adopt_orphans(p_coach uuid, p_group uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.coach_invites ci
     set group_id = p_group
   where ci.coach_id = p_coach
     and ci.group_id is null
     and ci.active
     and not exists (
       select 1 from public.coach_invites other
       where other.group_id = p_group and other.active
     );

  update public.coach_athlete_links l
     set group_id = p_group
   where l.coach_id = p_coach
     and l.group_id is null
     and l.status = 'active';
end;
$$;

-- Keeps the Story 1.7 columns equal to the default club, for builds that read them.
-- No club: plan_mode null. A Group Plan default club with settings: its settings
-- in coach_group_plans.
create or replace function public.coach_groups_sync_profile(p_coach uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_settings jsonb;
begin
  select g.plan_mode, g.group_settings into v_mode, v_settings
  from public.coach_groups g
  where g.coach_id = p_coach
  order by g.created_at, g.id
  limit 1;

  update public.coach_profiles
     set plan_mode = v_mode
   where user_id = p_coach
     and plan_mode is distinct from v_mode;

  if v_mode = 'group' and v_settings is not null then
    insert into public.coach_group_plans as gp (
      coach_id, goal, target_distance, race_date, level, runs_per_week, updated_at
    ) values (
      p_coach,
      v_settings->>'goal',
      v_settings->>'target_distance',
      (v_settings->>'race_date')::date,
      v_settings->>'level',
      (v_settings->>'runs_per_week')::int,
      now()
    )
    on conflict (coach_id) do update set
      goal = excluded.goal,
      target_distance = excluded.target_distance,
      race_date = excluded.race_date,
      level = excluded.level,
      runs_per_week = excluded.runs_per_week,
      updated_at = now()
    where (gp.goal, gp.target_distance, gp.race_date, gp.level, gp.runs_per_week)
      is distinct from
      (excluded.goal, excluded.target_distance, excluded.race_date, excluded.level, excluded.runs_per_week);
  end if;
end;
$$;

-- The club's active invite code, created on first call. Story 1.2's alphabet and
-- retry loop.
create or replace function public.coach_group_invite_code(p_coach uuid, p_group uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 31 characters, no 0/O/1/I/L.
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  v_bytes bytea;
  v_attempt int := 0;
  v_i int;
begin
  loop
    select ci.code into v_code
    from public.coach_invites ci
    where ci.group_id = p_group and ci.active;
    if found then
      return v_code;
    end if;

    v_attempt := v_attempt + 1;
    if v_attempt > 20 then
      raise exception 'could not generate an invite code';
    end if;

    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_code := '';
    for v_i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_i) % length(v_alphabet)) + 1, 1);
    end loop;

    begin
      insert into public.coach_invites (coach_id, group_id, code) values (p_coach, p_group, v_code);
      return v_code;
    exception when unique_violation then
      -- The code collided, or a concurrent call just created this club's invite.
      null;
    end;
  end loop;
end;
$$;

-- One "My club" per coach with a Plan Mode and no club yet, then maps ungrouped
-- invites and links to each coach's default club. Returns how many clubs it made.
-- Re-running finds nothing to do.
create or replace function public.coach_groups_backfill()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_coach record;
  v_group uuid;
  v_created integer := 0;
begin
  for v_coach in
    select cp.user_id, cp.plan_mode
    from public.coach_profiles cp
    where cp.plan_mode is not null
       or exists (select 1 from public.coach_groups g where g.coach_id = cp.user_id)
    order by cp.user_id
  loop
    v_group := public.coach_default_group_id(v_coach.user_id);
    if v_group is null then
      insert into public.coach_groups (coach_id, name, plan_mode, group_settings)
      values (
        v_coach.user_id,
        'My club',
        v_coach.plan_mode,
        case when v_coach.plan_mode = 'group'
          then public.coach_legacy_group_settings(v_coach.user_id) end
      )
      returning id into v_group;
      v_created := v_created + 1;
    end if;
    perform public.coach_group_adopt_orphans(v_coach.user_id, v_group);
  end loop;
  return v_created;
end;
$$;

-- Plan Mode (Story 1.7), unlocked ------------------------------------------------

-- Sets the default club's mode, creating "My club" for a coach with none. No
-- plan_mode_locked: the mode applies to athletes who join from now on.
create or replace function public.set_plan_mode(mode text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_group uuid;
begin
  perform 1 from public.coach_profiles where user_id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if mode is null or mode not in ('group', 'individual') then
    raise exception 'invalid_plan_mode' using errcode = '23514';
  end if;

  v_group := public.coach_default_group_id(v_uid);
  if v_group is null then
    insert into public.coach_groups (coach_id, name, plan_mode, group_settings, created_at)
    values (
      v_uid,
      'My club',
      mode,
      case when mode = 'group' then public.coach_legacy_group_settings(v_uid) end,
      clock_timestamp()
    )
    returning id into v_group;
  else
    update public.coach_groups g
       set plan_mode = mode,
           group_settings = case
             when mode = 'group' then coalesce(g.group_settings, public.coach_legacy_group_settings(v_uid))
           end
     where g.id = v_group;
  end if;

  perform public.coach_group_adopt_orphans(v_uid, v_group);
  perform public.coach_groups_sync_profile(v_uid);
  return mode;
end;
$$;

-- Story 1.7's settings save, for builds without clubs: also updates the default
-- club, so lookup_invite keeps returning what the coach saved.
create or replace function public.save_group_plan_settings(
  goal text,
  target_distance text,
  race_date date,
  level text,
  runs_per_week int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_settings jsonb;
begin
  select cp.plan_mode into v_mode
  from public.coach_profiles cp
  where cp.user_id = v_uid
  for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if v_mode is distinct from 'group' then
    raise exception 'plan_mode_not_group' using errcode = '42501';
  end if;

  v_settings := public.coach_group_settings_json(
    save_group_plan_settings.goal,
    save_group_plan_settings.target_distance,
    save_group_plan_settings.race_date,
    save_group_plan_settings.level,
    save_group_plan_settings.runs_per_week
  );

  insert into public.coach_group_plans as g (
    coach_id, goal, target_distance, race_date, level, runs_per_week, updated_at
  ) values (
    v_uid,
    save_group_plan_settings.goal,
    save_group_plan_settings.target_distance,
    save_group_plan_settings.race_date,
    save_group_plan_settings.level,
    save_group_plan_settings.runs_per_week,
    now()
  )
  on conflict (coach_id) do update set
    goal = excluded.goal,
    target_distance = excluded.target_distance,
    race_date = excluded.race_date,
    level = excluded.level,
    runs_per_week = excluded.runs_per_week,
    updated_at = now();

  update public.coach_groups g
     set group_settings = v_settings
   where g.id = public.coach_default_group_id(v_uid)
     and g.plan_mode = 'group';
end;
$$;

-- Same signature as Story 1.2: the default club's invite. Hidden until the club's
-- mode is set and, for a Group Plan, its settings are saved.
create or replace function public.get_or_create_my_invite()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_group uuid;
  v_mode text;
  v_settings jsonb;
begin
  if v_uid is null
     or not exists (select 1 from public.coach_profiles where user_id = v_uid) then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  v_group := public.coach_default_group_id(v_uid);
  if v_group is null then
    raise exception 'plan_mode_not_set' using errcode = 'P0001';
  end if;

  select g.plan_mode, g.group_settings into v_mode, v_settings
  from public.coach_groups g
  where g.id = v_group;

  if v_mode = 'group' and v_settings is null then
    raise exception 'plan_mode_not_set' using errcode = 'P0001';
  end if;

  return public.coach_group_invite_code(v_uid, v_group);
end;
$$;

-- Clubs ----------------------------------------------------------------------------

-- A new club with its own invite code. A Group Plan club needs complete settings.
-- Returns {group_id, name, plan_mode, code}.
create or replace function public.create_coach_group(
  p_name text,
  p_plan_mode text,
  p_goal text default null,
  p_target_distance text default null,
  p_race_date date default null,
  p_level text default null,
  p_runs_per_week int default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(p_name);
  v_settings jsonb;
  v_first boolean;
  v_group uuid;
  v_code text;
begin
  perform 1 from public.coach_profiles where user_id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if v_name is null or length(v_name) < 1 or length(v_name) > 60 then
    raise exception 'invalid_group_name' using errcode = '23514';
  end if;
  if p_plan_mode is null or p_plan_mode not in ('group', 'individual') then
    raise exception 'invalid_plan_mode' using errcode = '23514';
  end if;
  if p_plan_mode = 'group' then
    v_settings := public.coach_group_settings_json(
      p_goal, p_target_distance, p_race_date, p_level, p_runs_per_week
    );
  end if;

  v_first := public.coach_default_group_id(v_uid) is null;

  insert into public.coach_groups (coach_id, name, plan_mode, group_settings, created_at)
  values (v_uid, v_name, p_plan_mode, v_settings, clock_timestamp())
  returning id into v_group;

  if v_first then
    perform public.coach_group_adopt_orphans(v_uid, v_group);
  end if;
  perform public.coach_groups_sync_profile(v_uid);

  v_code := public.coach_group_invite_code(v_uid, v_group);
  return jsonb_build_object(
    'group_id', v_group,
    'name', v_name,
    'plan_mode', p_plan_mode,
    'code', v_code
  );
end;
$$;

-- Renames a club or changes its mode or settings. Only the club row changes:
-- athletes who already joined keep their plans (the app confirms this first).
create or replace function public.update_coach_group(
  p_group_id uuid,
  p_name text,
  p_plan_mode text,
  p_goal text default null,
  p_target_distance text default null,
  p_race_date date default null,
  p_level text default null,
  p_runs_per_week int default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(p_name);
  v_settings jsonb;
begin
  perform 1 from public.coach_profiles where user_id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.coach_groups g where g.id = p_group_id and g.coach_id = v_uid
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) < 1 or length(v_name) > 60 then
    raise exception 'invalid_group_name' using errcode = '23514';
  end if;
  if p_plan_mode is null or p_plan_mode not in ('group', 'individual') then
    raise exception 'invalid_plan_mode' using errcode = '23514';
  end if;
  if p_plan_mode = 'group' then
    v_settings := public.coach_group_settings_json(
      p_goal, p_target_distance, p_race_date, p_level, p_runs_per_week
    );
  end if;

  update public.coach_groups g
     set name = v_name,
         plan_mode = p_plan_mode,
         group_settings = v_settings
   where g.id = p_group_id;

  perform public.coach_groups_sync_profile(v_uid);
end;
$$;

-- Deletes an empty club. Its invite stops working. A club with an active athlete
-- raises "Move or remove its athletes first" and nothing changes.
create or replace function public.delete_coach_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform 1 from public.coach_profiles where user_id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.coach_groups g where g.id = p_group_id and g.coach_id = v_uid
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- First, so a join holding this invite finishes before the member check, and
  -- later joins see an inactive code. A raise below undoes it.
  update public.coach_invites ci
     set active = false
   where ci.group_id = p_group_id
     and ci.active;

  if exists (
    select 1 from public.coach_athlete_links l
    where l.group_id = p_group_id and l.status = 'active'
  ) then
    raise exception 'Move or remove its athletes first' using errcode = 'P0001';
  end if;

  delete from public.coach_groups g where g.id = p_group_id;
  perform public.coach_groups_sync_profile(v_uid);
end;
$$;

-- Moves one of the coach's active athletes to another of the coach's clubs. Only
-- coach_athlete_links.group_id changes; the athlete's plan stays as it is.
create or replace function public.move_athlete_to_group(p_athlete_id uuid, p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform 1 from public.coach_profiles where user_id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.coach_groups g where g.id = p_group_id and g.coach_id = v_uid
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  update public.coach_athlete_links l
     set group_id = p_group_id
   where l.coach_id = v_uid
     and l.athlete_id = p_athlete_id
     and l.status = 'active';

  if not found then
    raise exception 'not_linked' using errcode = 'P0001';
  end if;
end;
$$;

-- The club's invite code, created on first call. Hidden until a Group Plan club has
-- settings (they are required at create, so this is a guard).
create or replace function public.get_or_create_group_invite(p_group_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_settings jsonb;
begin
  if v_uid is null
     or not exists (select 1 from public.coach_profiles where user_id = v_uid) then
    raise exception 'not a coach' using errcode = '42501';
  end if;

  select g.plan_mode, g.group_settings into v_mode, v_settings
  from public.coach_groups g
  where g.id = p_group_id and g.coach_id = v_uid;
  if not found then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  if v_mode = 'group' and v_settings is null then
    raise exception 'plan_mode_not_set' using errcode = 'P0001';
  end if;

  return public.coach_group_invite_code(v_uid, p_group_id);
end;
$$;

-- Invite lookup (Story 1.8) with the club -------------------------------------------

-- Adds group_id and group_name. Plan mode and settings come from the invite's club;
-- an ungrouped invite keeps Story 1.8's answer from coach_profiles and
-- coach_group_plans. Drop first: the OUT row changes.
drop function if exists public.lookup_invite(text);

create or replace function public.lookup_invite(code text)
returns table (
  invite_id uuid,
  coach_id uuid,
  display_name text,
  plan_mode text,
  goal text,
  target_distance text,
  race_date date,
  level text,
  runs_per_week integer,
  group_id uuid,
  group_name text
)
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

  return query
  select
    ci.id,
    cp.user_id,
    cp.display_name,
    coalesce(g.plan_mode, cp.plan_mode),
    case when g.id is null then gp.goal
         when g.plan_mode = 'group' then g.group_settings->>'goal' end,
    case when g.id is null then gp.target_distance
         when g.plan_mode = 'group' then g.group_settings->>'target_distance' end,
    case when g.id is null then gp.race_date
         when g.plan_mode = 'group' then (g.group_settings->>'race_date')::date end,
    case when g.id is null then gp.level
         when g.plan_mode = 'group' then g.group_settings->>'level' end,
    case when g.id is null then gp.runs_per_week
         when g.plan_mode = 'group' then (g.group_settings->>'runs_per_week')::int end,
    g.id,
    g.name
  from public.coach_invites ci
  join public.coach_profiles cp on cp.user_id = ci.coach_id
  left join public.coach_groups g on g.id = ci.group_id
  left join public.coach_group_plans gp
    on g.id is null
   and gp.coach_id = cp.user_id
   and cp.plan_mode = 'group'
  where ci.active
    and upper(ci.code) = upper(btrim(lookup_invite.code));
end;
$$;

-- Join (M5a) with the club ---------------------------------------------------------

-- M5a's body. The new link gets the invite's club. The joined payload adds group_id.
create or replace function public.join_coach_v2(
  code text,
  expected_invite_id uuid,
  expected_coach_id uuid,
  expected_athlete_id uuid,
  p_consent_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite uuid;
  v_coach uuid;
  v_group uuid;
  v_name text;
  v_active boolean;
  v_existing_coach uuid;
  v_existing_name text;
  v_link_id uuid;
  v_consented_at timestamptz;
  v_ack timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if p_consent_version is null or p_consent_version not in (1, 2) then
    raise exception 'bad_consent_version' using errcode = '22023';
  end if;

  if v_uid is distinct from expected_athlete_id then
    raise exception 'consenting athlete changed' using errcode = '42501';
  end if;

  select ci.id, ci.coach_id, ci.group_id, cp.display_name, ci.active
    into v_invite, v_coach, v_group, v_name, v_active
  from public.coach_invites ci
  join public.coach_profiles cp on cp.user_id = ci.coach_id
  where upper(ci.code) = upper(btrim(join_coach_v2.code))
  limit 1
  for share of ci;

  if not found or v_active is not true then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;

  if v_invite is distinct from expected_invite_id
     or v_coach is distinct from expected_coach_id then
    raise exception 'consent_mismatch' using errcode = 'P0001';
  end if;

  if v_coach = v_uid then
    raise exception 'cannot_join_self' using errcode = 'P0001';
  end if;

  insert into public.coach_athlete_links
    (coach_id, athlete_id, status, consented_at, consent_version, consent_acknowledged_at, group_id)
  values
    (v_coach, v_uid, 'active', now(), p_consent_version,
     case when p_consent_version >= 2 then now() else null end,
     v_group)
  on conflict (athlete_id) where status = 'active' do nothing
  returning id, consented_at, consent_acknowledged_at into v_link_id, v_consented_at, v_ack;

  if found then
    return jsonb_build_object(
      'status', 'joined',
      'link_id', v_link_id,
      'consented_at', v_consented_at,
      'coach_id', v_coach,
      'display_name', v_name,
      'consent_version', p_consent_version,
      'consent_acknowledged_at', v_ack,
      'group_id', v_group
    );
  end if;

  select l.coach_id, cp.display_name
    into v_existing_coach, v_existing_name
  from public.coach_athlete_links l
  join public.coach_profiles cp on cp.user_id = l.coach_id
  where l.athlete_id = v_uid
    and l.status = 'active';

  if not found then
    raise exception 'active link changed' using errcode = '40001';
  end if;

  return jsonb_build_object(
    'status', 'already_linked',
    'coach_id', v_existing_coach,
    'display_name', v_existing_name
  );
end;
$$;

-- The athlete's coach (Story 3.3): plan_mode is the athlete's club's mode -------------

create or replace function public.get_my_coach()
returns table (coach_id uuid, display_name text, plan_mode text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  return query
  select
    l.coach_id,
    coalesce(nullif(btrim(cp.display_name), ''), 'Coach'),
    coalesce(g.plan_mode, cp.plan_mode)
  from public.coach_athlete_links l
  join public.coach_profiles cp on cp.user_id = l.coach_id
  left join public.coach_groups g on g.id = l.group_id
  where l.athlete_id = auth.uid()
    and l.status = 'active'
  limit 1;
end;
$$;

-- Backfill ----------------------------------------------------------------------------

do $$
declare
  v_created integer;
  v_groups bigint;
  v_ungrouped_invites bigint;
  v_ungrouped_links bigint;
begin
  v_created := public.coach_groups_backfill();
  select count(*) into v_groups from public.coach_groups;
  select count(*) into v_ungrouped_invites
    from public.coach_invites where active and group_id is null;
  select count(*) into v_ungrouped_links
    from public.coach_athlete_links where status = 'active' and group_id is null;
  raise notice 'coach_groups: created %, total %, active ungrouped invites %, active ungrouped links %',
    v_created, v_groups, v_ungrouped_invites, v_ungrouped_links;
end $$;

-- Function grants ----------------------------------------------------------------------

revoke all on function public.set_plan_mode(text) from public, anon;
grant execute on function public.set_plan_mode(text) to authenticated;

revoke all on function public.save_group_plan_settings(text, text, date, text, int) from public, anon;
grant execute on function public.save_group_plan_settings(text, text, date, text, int) to authenticated;

revoke all on function public.get_or_create_my_invite() from public, anon;
grant execute on function public.get_or_create_my_invite() to authenticated;

revoke all on function public.create_coach_group(text, text, text, text, date, text, int) from public, anon;
grant execute on function public.create_coach_group(text, text, text, text, date, text, int) to authenticated;

revoke all on function public.update_coach_group(uuid, text, text, text, text, date, text, int) from public, anon;
grant execute on function public.update_coach_group(uuid, text, text, text, text, date, text, int) to authenticated;

revoke all on function public.delete_coach_group(uuid) from public, anon;
grant execute on function public.delete_coach_group(uuid) to authenticated;

revoke all on function public.move_athlete_to_group(uuid, uuid) from public, anon;
grant execute on function public.move_athlete_to_group(uuid, uuid) to authenticated;

revoke all on function public.get_or_create_group_invite(uuid) from public, anon;
grant execute on function public.get_or_create_group_invite(uuid) to authenticated;

revoke all on function public.lookup_invite(text) from public, anon;
grant execute on function public.lookup_invite(text) to authenticated;

revoke all on function public.join_coach_v2(text, uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.join_coach_v2(text, uuid, uuid, uuid, integer) to authenticated;

revoke all on function public.get_my_coach() from public, anon;
grant execute on function public.get_my_coach() to authenticated;

-- Internal only. Security-definer callers (owned by the migration role) keep them.
revoke all on function public.coach_default_group_id(uuid) from public, anon, authenticated;
revoke all on function public.coach_legacy_group_settings(uuid) from public, anon, authenticated;
revoke all on function public.coach_group_settings_json(text, text, date, text, int) from public, anon, authenticated;
revoke all on function public.coach_group_adopt_orphans(uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_groups_sync_profile(uuid) from public, anon, authenticated;
revoke all on function public.coach_group_invite_code(uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_groups_backfill() from public, anon, authenticated;
