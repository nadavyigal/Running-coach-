-- Coach Experience v2, story C8.7: draft review edits, clone live plan, versions
-- list, and publish push queue. Depends on M7 (20261209150000_coach_plan_versions).
--
-- Do not apply this to production from the app PR. Needs its own founder yes after
-- M7. Do not touch the web repo from this PR.
--
-- What this file creates or changes:
--   coach_plan_version_workouts.coach_changed  boolean not null default false
--     ("Your change" marker for coach edits inside a draft).
--   coach_clone_live_plan(athlete)   Edit plan: clone the live published version
--     (or active coach-published plan workouts) into a new origin='coach' draft.
--     One-open-draft rule; INV-2 (no plans/workouts writes).
--   coach_update_draft_workout(...)  update/upsert one draft day; sets
--     coach_changed=true; bumps revision; coach_workout_fields_check; INV-2.
--   coach_list_plan_versions(athlete)   D5 read-only list.
--   coach_get_plan_version(id)   replaced so workouts include coach_changed.
--   coach_publish_plan_version(id, revision)   replaced: same M7 body, plus
--     replaced_coach_set in the summary and exactly one deferred_pushes row
--     (kind athletePlanPublished, reason quiet) so delivery is after commit via
--     the existing flush cron. Queue clear already existed in M7.
--
-- Delivery note: deferred_pushes is the durable queue (C7.5). coach_notify's
-- flush sends athletePlanPublished (pref athlete_plan_updates, link_v2) and
-- deletes the row once flushed. Quiet hours hold it until the athlete is out.
--
-- Errors (same family as M7, plus):
--   open_draft_exists         P0001  clone while a draft is already open
--   nothing_to_clone          P0002  no published version and no coach plan
--   version_not_draft         P0001  update of a non-draft
--   edit_conflict             40001  stale revision
--
-- LOCK ORDER: same as M7 — gate, advisory key 71 for (coach, athlete), then
-- version row; publish still takes plans then workouts.
--
-- Rollback: supabase/rollback/20261209160000_coach_plan_review_publish.sql
-- Runbook: docs/coach-v2-rollback.md.

-- Column ------------------------------------------------------------------------------

alter table public.coach_plan_version_workouts
  add column if not exists coach_changed boolean not null default false;

-- coach_get_plan_version: workouts include coach_changed via to_jsonb(w) ---------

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

-- D5: published + archived versions for this athlete (read-only; no revert). ------

create or replace function public.coach_list_plan_versions(p_athlete uuid)
returns jsonb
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
  if p_athlete is null or not public.is_active_coach_of(p_athlete) then
    raise exception 'not_coach' using errcode = '42501';
  end if;
  if not public.link_is_v2(v_uid, p_athlete) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'status', v.status,
      'origin', v.origin,
      'revision', v.revision,
      'published_at', v.published_at,
      'created_at', v.created_at,
      'title', v.plan_fields ->> 'title',
      'total_weeks', (v.plan_fields ->> 'total_weeks')::integer,
      'live', v.status = 'published'
    ) order by coalesce(v.published_at, v.created_at) desc, v.created_at desc)
    from public.coach_plan_versions v
    where v.coach_id = v_uid
      and v.athlete_id = p_athlete
      and v.status in ('published', 'archived')
  ), '[]'::jsonb);
end;
$$;

-- Edit plan: clone live published version (or coach-published plan workouts). ----

create or replace function public.coach_clone_live_plan(p_athlete uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_live public.coach_plan_versions%rowtype;
  v_plan public.plans%rowtype;
  v_version uuid;
  v_count integer;
  v_base uuid;
  v_fields jsonb;
  v_cloned_from uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_athlete is null then
    raise exception 'not_coach' using errcode = '42501';
  end if;

  perform public.coach_workout_gate(p_athlete, 'not_coach');
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || p_athlete::text, 71));

  if exists (
    select 1 from public.coach_plan_versions v
    where v.coach_id = v_uid and v.athlete_id = p_athlete and v.status = 'draft'
  ) then
    raise exception 'open_draft_exists' using errcode = 'P0001';
  end if;

  select * into v_live
  from public.coach_plan_versions v
  where v.coach_id = v_uid and v.athlete_id = p_athlete and v.status = 'published'
  for share of v;

  select * into v_plan
  from public.plans p
  where p.is_active
    and (p.auth_user_id = p_athlete or (p.auth_user_id is null and p.profile_id = p_athlete))
  order by p.start_date desc
  limit 1;

  if v_plan.id is not null then
    v_cloned_from := v_live.id;
    v_base := v_plan.id;
    v_fields := jsonb_strip_nulls(jsonb_build_object(
      'title', v_plan.title,
      'description', v_plan.description,
      'start_date', v_plan.start_date,
      'end_date', v_plan.end_date,
      'total_weeks', v_plan.total_weeks,
      'plan_type', v_plan.plan_type,
      'training_days_per_week', v_plan.training_days_per_week,
      'target_distance', v_plan.target_distance,
      'target_time', v_plan.target_time,
      'peak_weekly_volume', v_plan.peak_weekly_volume
    ));
    select count(*) into v_count
    from public.workouts w
    where w.plan_id = v_plan.id and not w.completed;
  elsif v_live.id is not null then
    v_cloned_from := v_live.id;
    v_base := v_live.base_plan_id;
    v_fields := v_live.plan_fields;
    select count(*) into v_count
    from public.coach_plan_version_workouts w where w.version_id = v_live.id;
  else
    raise exception 'nothing_to_clone' using errcode = 'P0002';
  end if;

  if coalesce(v_count, 0) < 1 then
    raise exception 'nothing_to_clone' using errcode = 'P0002';
  end if;

  insert into public.coach_plan_versions (
    coach_id, athlete_id, status, origin, base_plan_id, cloned_from_version_id, plan_fields, revision
  ) values (
    v_uid, p_athlete, 'draft', 'coach', v_base, v_cloned_from, v_fields, 1
  )
  returning id into v_version;

  -- Prefer the live plan so later single edits (C8.4) survive a re-publish (G10).
  if v_plan.id is not null then
    insert into public.coach_plan_version_workouts (
      version_id, week, day, scheduled_date, type, distance, duration, pace, notes,
      workout_structure, intensity, training_phase, coach_changed
    )
    select v_version,
           greatest(1, ((w.scheduled_date - v_plan.start_date) / 7) + 1),
           to_char(w.scheduled_date, 'Dy'),
           w.scheduled_date, w.type, w.distance, w.duration, w.pace, w.notes,
           w.workout_structure, w.intensity, w.training_phase, false
    from public.workouts w
    where w.plan_id = v_plan.id and not w.completed;
  else
    insert into public.coach_plan_version_workouts (
      version_id, week, day, scheduled_date, type, distance, duration, pace, notes,
      workout_structure, intensity, training_phase, coach_changed
    )
    select v_version, w.week, w.day, w.scheduled_date, w.type, w.distance, w.duration, w.pace, w.notes,
           w.workout_structure, w.intensity, w.training_phase, false
    from public.coach_plan_version_workouts w
    where w.version_id = v_live.id;
  end if;

  get diagnostics v_count = row_count;

  return jsonb_build_object(
    'version_id', v_version,
    'revision', 1,
    'origin', 'coach',
    'cloned_from_version_id', v_cloned_from,
    'workouts', v_count
  );
end;
$$;

-- Update / upsert / delete one draft day. Sets coach_changed; bumps revision. ----

create or replace function public.coach_update_draft_workout(
  p_version_id uuid,
  p_revision integer,
  p_scheduled_date date,
  p_type text default null,
  p_distance numeric default null,
  p_duration integer default null,
  p_pace integer default null,
  p_notes text default null,
  p_workout_structure jsonb default null,
  p_intensity text default null,
  p_training_phase text default null,
  p_delete boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_version public.coach_plan_versions%rowtype;
  v_athlete uuid;
  v_start date;
  v_end date;
  v_week integer;
  v_revision integer;
  v_deleted boolean := false;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_version_id is null or p_scheduled_date is null then
    raise exception 'invalid_workout' using errcode = '22023', detail = 'date';
  end if;

  select v.athlete_id into v_athlete
  from public.coach_plan_versions v
  where v.id = p_version_id and v.coach_id = v_uid;
  if v_athlete is null then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;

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

  begin
    v_start := (v_version.plan_fields ->> 'start_date')::date;
    v_end := (v_version.plan_fields ->> 'end_date')::date;
  exception when invalid_text_representation or invalid_datetime_format
                 or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'invalid_plan' using errcode = '22023', detail = 'dates';
  end;
  if v_start is null or v_end is null
     or p_scheduled_date < v_start or p_scheduled_date > v_end then
    raise exception 'invalid_workout' using errcode = '22023', detail = 'date';
  end if;

  if p_delete then
    delete from public.coach_plan_version_workouts w
    where w.version_id = v_version.id and w.scheduled_date = p_scheduled_date;
    v_deleted := found;
  else
    if p_type is null or p_distance is null then
      raise exception 'invalid_workout' using errcode = '22023', detail = 'type';
    end if;
    perform public.coach_workout_fields_check(
      p_type, p_distance, p_duration, p_pace, p_notes, p_workout_structure, p_intensity);
    if p_training_phase is not null and p_training_phase not in ('base', 'build', 'peak', 'taper') then
      raise exception 'invalid_workout' using errcode = '22023', detail = 'training_phase';
    end if;

    v_week := greatest(1, ((p_scheduled_date - v_start) / 7) + 1);
    insert into public.coach_plan_version_workouts (
      version_id, week, day, scheduled_date, type, distance, duration, pace, notes,
      workout_structure, intensity, training_phase, coach_changed
    ) values (
      v_version.id, v_week, to_char(p_scheduled_date, 'Dy'), p_scheduled_date, p_type, p_distance,
      p_duration, p_pace, nullif(btrim(coalesce(p_notes, '')), ''),
      p_workout_structure, p_intensity, p_training_phase, true
    )
    on conflict (version_id, scheduled_date) do update
      set week = excluded.week,
          day = excluded.day,
          type = excluded.type,
          distance = excluded.distance,
          duration = excluded.duration,
          pace = excluded.pace,
          notes = excluded.notes,
          workout_structure = excluded.workout_structure,
          intensity = excluded.intensity,
          training_phase = excluded.training_phase,
          coach_changed = true;
  end if;

  update public.coach_plan_versions v
  set revision = v.revision + 1, updated_at = now()
  where v.id = v_version.id
  returning v.revision into v_revision;

  return jsonb_build_object(
    'version_id', v_version.id,
    'revision', v_revision,
    'scheduled_date', p_scheduled_date,
    'deleted', v_deleted,
    'coach_changed', not p_delete
  );
end;
$$;

-- Publish: M7 body + replaced_coach_set + one deferred athletePlanPublished push. --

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
  v_replaced_coach integer := 0;
  v_kept_completed integer := 0;
  v_archived uuid;
  v_queue integer;
  v_revision integer;
  v_link uuid;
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
           count(*) filter (where not w.completed and w.source = 'coach'),
           count(*) filter (where w.completed)
      into v_replaced, v_replaced_changed, v_replaced_coach, v_kept_completed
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

  -- Exactly one publish push after commit (quiet deferred → existing flush).
  select l.id into v_link
  from public.coach_athlete_links l
  where l.coach_id = v_uid and l.athlete_id = v_athlete and l.status = 'active'
  limit 1;
  if v_link is not null and to_regclass('public.deferred_pushes') is not null then
    insert into public.deferred_pushes
      (recipient_id, kind, payload, athlete_id, coach_id, link_id, ref_id, reason, deliver_after)
    values
      (v_athlete, 'athletePlanPublished',
       jsonb_build_object('coach_id', v_uid::text, 'plan_id', v_plan::text),
       v_athlete, v_uid, v_link, v_version.id::text, 'quiet', null)
    on conflict (recipient_id, kind, ref_id) where (ref_id is not null) do nothing;
  end if;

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
    'replaced_coach_set', v_replaced_coach,
    'kept_completed', v_kept_completed,
    'archived_version_id', v_archived,
    'queue_cleared', v_queue > 0,
    'push_queued', v_link is not null
  );
end;
$$;

-- Grants ------------------------------------------------------------------------------

revoke all on function public.coach_get_plan_version(uuid) from public, anon;
grant execute on function public.coach_get_plan_version(uuid) to authenticated;

revoke all on function public.coach_list_plan_versions(uuid) from public, anon;
grant execute on function public.coach_list_plan_versions(uuid) to authenticated;

revoke all on function public.coach_clone_live_plan(uuid) from public, anon;
grant execute on function public.coach_clone_live_plan(uuid) to authenticated;

revoke all on function public.coach_update_draft_workout(
  uuid, integer, date, text, numeric, integer, integer, text, jsonb, text, text, boolean
) from public, anon;
grant execute on function public.coach_update_draft_workout(
  uuid, integer, date, text, numeric, integer, integer, text, jsonb, text, text, boolean
) to authenticated;

revoke all on function public.coach_publish_plan_version(uuid, integer) from public, anon;
grant execute on function public.coach_publish_plan_version(uuid, integer) to authenticated;
