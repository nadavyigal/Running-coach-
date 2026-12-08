-- RECORD. Already applied in production by hand: on 2026-12-01 at about 16:15
-- Israel time the founder approved the pause and `cron.unschedule('garmin-worker-drain')`
-- was run via SQL, outside migration history. This file keeps the repo in step with
-- production. Replaying it is a no-op where the job is already gone, and it skips
-- cleanly where pg_cron is not installed.
--
-- Diagnosis and the key fix: runbook docs/runbooks/2026-11-22-garmin-worker-500.md in
-- the iOS repo (nadavyigal/IOS-runsmart-light-app-, PR #243).
--
-- Why: cron job `garmin-worker-drain` (every 5 min, SELECT public.invoke_garmin_worker())
-- gets HTTP 500 from www.runsmart-ai.com: "Failed to claim Garmin import jobs:
-- Unregistered API key". Every call has failed since at least 2026-11-22 11:50 UTC.
--
-- Effect: stops the 5-minute calls. Queued Garmin imports will not drain until it is
-- scheduled again. Nothing else changes; the function and data stay.
--
-- Undo (re-schedule):
--   select cron.schedule('garmin-worker-drain', '*/5 * * * *', $$ SELECT public.invoke_garmin_worker(); $$);

do $$
begin
  -- pg_cron may be absent (local replay, preview branches): check before querying it.
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'garmin-worker-drain') then
      perform cron.unschedule('garmin-worker-drain');
    end if;
  end if;
end
$$;
