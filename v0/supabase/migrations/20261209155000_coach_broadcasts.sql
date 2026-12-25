-- Coach Experience v2, story C8.12: club messages (broadcasts).
-- M9, Batch E.
--
-- Do not apply this to production or staging from the app PR.
-- M9 needs founder yes.
-- Mirror it to the web repo Running-coach- at v0/supabase/migrations/. Do not
-- apply an older copy.
--
-- "Coach" here means a HUMAN coach (Coach Mode). A "club" is a coach_groups row
-- from M11. group_id null means the message goes to every active athlete.
--
-- Depends on M11 (coach_groups, link group_id), M5a (consent_version), M5b
-- (revoked_at), M0 (link_is_v2) and Story 1.5 (purge_coach_data_for_deleted_account).
--
-- What this file adds:
--   coach_broadcasts            one row per message: coach, optional club, text
--                               1..2000, created_at. Owner select only. No client
--                               writes.
--   coach_broadcast_reads       one row per athlete who opened a message, and only
--                               when their link has consent_version >= 2. Owner
--                               select (the athlete). No client writes.
--   coach_broadcast_audience    how many active athletes would get it, and how
--                               many are not on a v2 client ("need the latest").
--   send_coach_broadcast        the coach's only insert.
--   coach_list_broadcasts       the coach's messages with "read by n of m".
--                               Ended links are not counted.
--   delete_coach_broadcast      only within 15 minutes of created_at.
--   my_coach_broadcasts         the athlete's messages. A message sent after the
--                               link ended is hidden. Older ones from that link stay.
--   mark_coach_broadcast_read   records a read only for consent_version >= 2.
--   coach_broadcast_push_targets  service role only: who a push may go to.
--   purge_coach_data_for_deleted_account
--                               C7.7's body, plus these two tables, and guarded
--                               deletes for M7's coach_plan_versions and
--                               coach_ai_draft_usage so apply order with M7
--                               does not matter.
--
-- Idempotent: tables are create if not exists, policies are dropped and recreated,
-- functions are create or replace. Applying it twice changes nothing.
--
-- Rollback: supabase/rollback/20261209155000_coach_broadcasts.sql (restores C7.7's
-- purge, drops the new functions, keeps both tables and their rows).
-- Runbook: docs/coach-v2-rollback.md.

-- Tables ---------------------------------------------------------------------

create table if not exists public.coach_broadcasts (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coach_profiles(user_id) on delete cascade,
  group_id uuid references public.coach_groups(id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now(),
  constraint coach_broadcasts_text_check check (
    char_length(text) between 1 and 2000
    and char_length(btrim(text)) >= 1
  )
);

create index if not exists coach_broadcasts_coach_created_idx
  on public.coach_broadcasts (coach_id, created_at desc, id);

alter table public.coach_broadcasts enable row level security;

revoke all on table public.coach_broadcasts from anon, authenticated;
grant select on table public.coach_broadcasts to authenticated;

drop policy if exists coach_broadcasts_select_own on public.coach_broadcasts;
create policy coach_broadcasts_select_own on public.coach_broadcasts
  for select to authenticated
  using (coach_id = (select auth.uid()));

create table if not exists public.coach_broadcast_reads (
  broadcast_id uuid not null references public.coach_broadcasts(id) on delete cascade,
  athlete_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (broadcast_id, athlete_id)
);

alter table public.coach_broadcast_reads enable row level security;

revoke all on table public.coach_broadcast_reads from anon, authenticated;
grant select on table public.coach_broadcast_reads to authenticated;

drop policy if exists coach_broadcast_reads_select_own on public.coach_broadcast_reads;
create policy coach_broadcast_reads_select_own on public.coach_broadcast_reads
  for select to authenticated
  using (athlete_id = (select auth.uid()));

-- Internal: can this athlete see this message? Not granted to clients. -----------

create or replace function public.coach_broadcast_athlete_can_see(p_broadcast uuid, p_athlete uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.coach_broadcasts b
    join public.coach_athlete_links l
      on l.coach_id = b.coach_id
     and l.athlete_id = p_athlete
    where b.id = p_broadcast
      and l.consented_at is not null
      and b.created_at >= l.consented_at
      and (
        l.status = 'active'
        or (
          l.status = 'revoked'
          and l.revoked_at is not null
          and b.created_at <= l.revoked_at
        )
      )
      and (b.group_id is null or b.group_id = l.group_id)
  );
$$;

revoke all on function public.coach_broadcast_athlete_can_see(uuid, uuid) from public, anon, authenticated;

-- Audience -----------------------------------------------------------------------

create or replace function public.coach_broadcast_audience(p_group_id uuid default null)
returns table (recipients integer, needs_latest integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.coach_profiles p where p.user_id = auth.uid()) then
    raise exception 'not_coach' using errcode = 'P0001';
  end if;
  if p_group_id is not null and not exists (
    select 1 from public.coach_groups g
    where g.id = p_group_id and g.coach_id = auth.uid()
  ) then
    raise exception 'not_your_club' using errcode = 'P0001';
  end if;

  return query
  select
    count(*) filter (where public.link_is_v2(auth.uid(), l.athlete_id))::integer,
    count(*) filter (where not public.link_is_v2(auth.uid(), l.athlete_id))::integer
  from public.coach_athlete_links l
  where l.coach_id = auth.uid()
    and l.status = 'active'
    and (p_group_id is null or l.group_id = p_group_id);
end;
$$;

-- Send ---------------------------------------------------------------------------

create or replace function public.send_coach_broadcast(p_group_id uuid default null, p_text text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2'), false) then
    raise exception 'v2_unavailable' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.coach_profiles p where p.user_id = auth.uid()) then
    raise exception 'not_coach' using errcode = 'P0001';
  end if;
  if p_group_id is not null and not exists (
    select 1 from public.coach_groups g
    where g.id = p_group_id and g.coach_id = auth.uid()
  ) then
    raise exception 'not_your_club' using errcode = 'P0001';
  end if;
  if p_text is null
     or char_length(p_text) < 1
     or char_length(p_text) > 2000
     or char_length(btrim(p_text)) < 1 then
    raise exception 'invalid_text' using errcode = 'P0001';
  end if;

  insert into public.coach_broadcasts (coach_id, group_id, text)
  values (auth.uid(), p_group_id, p_text)
  returning id into v_id;
  return v_id;
end;
$$;

-- Coach list: read by n of m. Ended links are left out of both numbers. -----------

create or replace function public.coach_list_broadcasts(p_group_id uuid default null)
returns table (
  id uuid,
  group_id uuid,
  text text,
  created_at timestamptz,
  read_count integer,
  recipient_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_group_id is not null and not exists (
    select 1 from public.coach_groups g
    where g.id = p_group_id and g.coach_id = auth.uid()
  ) then
    raise exception 'not_your_club' using errcode = 'P0001';
  end if;

  return query
  select
    b.id,
    b.group_id,
    b.text,
    b.created_at,
    (
      select count(*)::integer
      from public.coach_broadcast_reads r
      join public.coach_athlete_links l
        on l.athlete_id = r.athlete_id
       and l.coach_id = b.coach_id
       and l.status = 'active'
      where r.broadcast_id = b.id
        and l.consent_version >= 2
        and l.consented_at <= b.created_at
        and (b.group_id is null or l.group_id = b.group_id)
        and public.link_is_v2(b.coach_id, l.athlete_id)
    ) as read_count,
    (
      select count(*)::integer
      from public.coach_athlete_links l
      where l.coach_id = b.coach_id
        and l.status = 'active'
        and l.consented_at <= b.created_at
        and (b.group_id is null or l.group_id = b.group_id)
        and public.link_is_v2(b.coach_id, l.athlete_id)
    ) as recipient_count
  from public.coach_broadcasts b
  where b.coach_id = auth.uid()
    and b.group_id is not distinct from p_group_id
  order by b.created_at desc, b.id;
end;
$$;

-- Delete within 15 minutes -------------------------------------------------------

create or replace function public.delete_coach_broadcast(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created timestamptz;
  v_coach uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  select b.created_at, b.coach_id into v_created, v_coach
  from public.coach_broadcasts b
  where b.id = p_id;
  if v_coach is null or v_coach <> auth.uid() then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_created < now() - interval '15 minutes' then
    raise exception 'delete_window_closed' using errcode = 'P0001';
  end if;
  delete from public.coach_broadcasts where id = p_id and coach_id = auth.uid();
end;
$$;

-- Athlete read -------------------------------------------------------------------

create or replace function public.my_coach_broadcasts()
returns table (
  id uuid,
  coach_id uuid,
  group_id uuid,
  text text,
  created_at timestamptz,
  read_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.id,
    b.coach_id,
    b.group_id,
    b.text,
    b.created_at,
    r.read_at
  from public.coach_broadcasts b
  left join public.coach_broadcast_reads r
    on r.broadcast_id = b.id
   and r.athlete_id = auth.uid()
  where auth.uid() is not null
    and coalesce((select f.enabled from public.runtime_flags f where f.key = 'coach_v2'), false)
    and public.coach_broadcast_athlete_can_see(b.id, auth.uid())
  order by b.created_at desc, b.id;
$$;

create or replace function public.mark_coach_broadcast_read(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not public.coach_broadcast_athlete_can_see(p_id, auth.uid()) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from public.coach_broadcasts b
    join public.coach_athlete_links l
      on l.coach_id = b.coach_id
     and l.athlete_id = auth.uid()
     and l.status = 'active'
    where b.id = p_id
      and l.consent_version >= 2
  ) into v_ok;

  if not v_ok then
    return false;
  end if;

  insert into public.coach_broadcast_reads (broadcast_id, athlete_id)
  values (p_id, auth.uid())
  on conflict (broadcast_id, athlete_id) do nothing;
  return true;
end;
$$;

-- Push targets (service role). Active v2 links only, still in the audience. ------

create or replace function public.coach_broadcast_push_targets(p_broadcast uuid)
returns table (
  athlete_id uuid,
  link_id uuid,
  link_v2 boolean,
  sharing_allowed boolean,
  coach_name text,
  athlete_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.athlete_id,
    l.id,
    public.link_is_v2(b.coach_id, l.athlete_id),
    public.coach_v2_sharing_allowed(b.coach_id, l.athlete_id),
    coalesce(nullif(btrim(cp.display_name), ''), 'Your coach'),
    public.athlete_display_name(l.athlete_id)
  from public.coach_broadcasts b
  join public.coach_athlete_links l
    on l.coach_id = b.coach_id
   and l.status = 'active'
   and l.consented_at <= b.created_at
   and (b.group_id is null or l.group_id = b.group_id)
  left join public.coach_profiles cp on cp.user_id = b.coach_id
  where b.id = p_broadcast
    and public.link_is_v2(b.coach_id, l.athlete_id);
$$;

revoke all on function public.coach_broadcast_push_targets(uuid) from public, anon, authenticated;

-- Account deletion: C7.7's purge, plus these tables. A later migration that
-- replaces this function must keep every block below.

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

  -- C8.12: the athlete's reads go, and a deleted coach's messages go (reads of
  -- those messages go with the row).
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

  -- M7 (C8.6): guarded so apply order with plan versions does not matter.
  -- Every plan version where the user is the coach or the athlete, and the
  -- user's AI draft counter.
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

-- Grants -------------------------------------------------------------------------

revoke all on function public.coach_broadcast_audience(uuid) from public, anon;
grant execute on function public.coach_broadcast_audience(uuid) to authenticated;

revoke all on function public.send_coach_broadcast(uuid, text) from public, anon;
grant execute on function public.send_coach_broadcast(uuid, text) to authenticated;

revoke all on function public.coach_list_broadcasts(uuid) from public, anon;
grant execute on function public.coach_list_broadcasts(uuid) to authenticated;

revoke all on function public.delete_coach_broadcast(uuid) from public, anon;
grant execute on function public.delete_coach_broadcast(uuid) to authenticated;

revoke all on function public.my_coach_broadcasts() from public, anon;
grant execute on function public.my_coach_broadcasts() to authenticated;

revoke all on function public.mark_coach_broadcast_read(uuid) from public, anon;
grant execute on function public.mark_coach_broadcast_read(uuid) to authenticated;

revoke all on function public.purge_coach_data_for_deleted_account(uuid) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.purge_coach_data_for_deleted_account(uuid) to service_role;
    grant execute on function public.coach_broadcast_push_targets(uuid) to service_role;
  end if;
end $$;

-- Push: same insert webhook as runs / flags / notes / replies (Batch B ops).
-- Skip when that function is absent (CI without the triggers migration).
do $$
begin
  if to_regprocedure('public.coach_notify_webhook()') is not null then
    drop trigger if exists coach_notify_broadcasts on public.coach_broadcasts;
    create trigger coach_notify_broadcasts
      after insert on public.coach_broadcasts
      for each row execute function public.coach_notify_webhook();
  end if;
end $$;
