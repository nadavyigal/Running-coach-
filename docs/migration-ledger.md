# Migration ledger (Coach Experience v2)

**Owner:** story C0.2. **Generated:** 2026-11-21. **Identical copy lives in both repos** (iOS `docs/migration-ledger.md` and web `Running-coach-/docs/migration-ledger.md`). Every migration PR updates its row in both.

**Compared at `origin/main`:** iOS `4a016b4` (`supabase/migrations/`), web `7527b726` (`v0/supabase/migrations/`). Byte identity checked with `cmp` via `scripts/check-migration-drift.sh` (iOS repo).

**Re-run the check (from the iOS repo root):**

```bash
sh scripts/check-migration-drift.sh /Users/nadavyigal/Developer/RunSmart
```

Exit 0 = clean, 1 = drift. The script is read-only.

**"Applied in prod" was checked read-only on 2026-11-23** (Supabase project Run-Smart, `supabase_migrations.schema_migrations`), when Batch A was applied on Nadav's explicit yes. "yes" below means a production row exists whose SQL equals the repo file with comments and whitespace ignored (md5 compared). The prod version is the timestamp Supabase stored at apply time, so it differs from the file name. Agents still never apply a migration without Nadav's yes in the same message.

---

## 1. Existing migrations from `20261114120000`

| Filename | In iOS | In web | Byte-identical | Applied in prod |
|---|---|---|---|---|
| `20261114120000_close_cross_user_rls_leaks.sql` | y | y | y | yes (prod 20261114191102; checked 2026-11-23) |
| `20261114130000_runs_workout_link.sql` | y | y | y | yes (prod 20261115065606; checked 2026-11-23) |
| `20261114210000_coach_role_and_invites.sql` | y | y | y | yes (prod 20261115065607; checked 2026-11-23) |
| `20261115091000_coach_athlete_links.sql` | y | y | y | yes (prod 20261115173534; checked 2026-11-23) |
| `20261115194500_leave_coach.sql` | y | y | y | yes (prod 20261118082006; checked 2026-11-23) |
| `20261117100000_coach_route_upload.sql` | y | y | y | yes (prod 20261118185618; checked 2026-11-23) |
| `20261117120000_complete_run_workout.sql` | y | y | y | yes (prod 20261118185634; checked 2026-11-23) |
| `20261117130000_coach_plan_mode_group_settings.sql` | y | y | y | yes (prod 20261118185658; checked 2026-11-23) |
| `20261117160000_lookup_invite_group_plan.sql` | y | y | y | yes (prod 20261118185710; checked 2026-11-23) |
| `20261117163000_replace_group_training_plan.sql` | y | y | y | yes (prod 20261118185716; checked 2026-11-23) |
| `20261117164500_coach_read_rpcs.sql` | y | y | y | yes (prod 20261118082019; checked 2026-11-23) |
| `20261118100000_coach_feedback.sql` | y | y | y | yes (prod 20261118082029, current version re-applied as 20261118185740 `coach_feedback_current`; checked 2026-11-23) |
| `20261118120000_athlete_feedback_read.sql` | y | y | y | yes (prod 20261118185753; checked 2026-11-23) |
| `20261118140000_coach_run_route.sql` | y | y | y | yes (prod 20261118185757; checked 2026-11-23) |
| `20261118160000_get_my_coach.sql` | y | y | y | yes (prod 20261118185809; checked 2026-11-23) |
| `20261118170000_set_run_route_hidden.sql` | y | y | y | yes (prod 20261118185813; checked 2026-11-23) |
| `20261118180000_coach_welcome_note.sql` | y | y | y | yes (prod 20261118185847; checked 2026-11-23) |
| `20261120100000_athlete_display_name_placeholder.sql` (file added 2026-11-26, after it was applied) | y | y | y | yes (prod 20261120094612; SQL equal to the prod row and the live function, checked read-only 2026-11-26) |

17 files in each tree when this section was generated. The newest file on `main` then was `20261118180000_coach_welcome_note.sql`. `20261120100000_athlete_display_name_placeholder.sql` was added on 2026-11-26 with its original timestamp so a fresh database replays in production's order; `scripts/check_migrations.py` lists it in `BACKFILLED_APPLIED` so the "newer than main" rule skips it.

---

## 2. Drift

**Repo trees: none found on 2026-11-23.** Every migration file exists in both trees and is byte-identical (`scripts/check-migration-drift.sh` CLEAN).

**Production only: none (2026-11-26).** The one entry found on 2026-11-23, prod `20261120094612_athlete_display_name_placeholder`, now has its repo file in both trees (section 1).

When the script finds a mismatch, add one line per file here, in this form, and fix nothing in the same PR:

- `<filename>`: only in iOS | only in web | contents differ (one-line description).

---

## 3. v2 batches

Status values: `not written`, `written (draft PR)`, `merged`, `applied`. A file moves to `written` only when its draft PR is open. Every migration PR updates its row here, in both repos.

Batch letters are from the v1.3 file map (section 0.0) and the refined plan (section 3.4). Batch A is applied after the Grok Bot audit and the 1.2.6 regression. Batch B is applied with webhooks, cron and deploys. Batch C is applied at a quiet time with the rollback file ready.

### 3.1 Reserved files (refined plan section 3.4)

| Batch | Reserved file | M-number | Story | Status |
|---|---|---|---|---|
| A | `20261121100000_coach_v2_gate.sql` | M0 + M0b | C7.0 | merged (iOS #234, web #169); applied 2026-11-23 (prod 20261123064450) |
| A | `20261121110000_coach_consent_v2.sql` | M5a | C7.8 | merged (iOS #235, web #170); applied 2026-11-23 (prod 20261123064540) |
| A | `20261121120000_athlete_run_sharing.sql` | M1a | C7.3 | merged (iOS #238, web #171); applied 2026-11-23 (prod 20261123064630) |
| A | `20261121130000_coach_last_seen_and_events.sql` | M3 | C7.2 | merged (iOS #239, web #172); applied 2026-11-23 (prod 20261123064713) |
| A | `20261121150000_athlete_run_flags.sql` | M1b | C7.4 | merged (iOS #242, web #173); applied 2026-11-23 (prod 20261123064817) |
| A | `20261121160000_coach_link_end.sql` | M5b | C7.11 | merged (iOS #244, web #175); applied 2026-11-23 (prod 20261123064854) |
| A | `20261121170000_coach_milestones.sql` | M13 (only if needed) | C7.16 | not needed: C7.16 used the existing RPCs (iOS #246) |
| A | `20261121180000_coach_feedback_replies.sql` (renamed from the reserved `20261121140000`, which sorts before M1b and would be overwritten by it) | M4 | C7.7 | merged (iOS #245, web #176); applied 2026-11-23 (prod 20261123064953) |
| B | `20261122100000_push_tokens_and_prefs.sql` | M2a | C7.10 | merged (iOS #248, web #178); applied 2026-11-23 (prod 20261123192812) |
| B | `20261122110000_notification_log_and_deferred.sql` | M2b | C7.5 | merged (iOS #250, web #180); applied 2026-11-23 (prod 20261123192907) |
| B | `20261122120000_workout_adherence_state.sql` (not reserved: the plan said "Mig: none", but AC6's shared `workout_adherence_state` is a SQL function) | (C7.6) | C7.6 | merged (iOS #251, web #181); applied 2026-11-23 (prod 20261123193048) |
| B | `20261126110000_coach_notify_triggers.sql` (ops: replaces the four Dashboard webhooks; config in Vault) | (C7.5 ops) | C7.5 | written (this PR); applied 2026-11-26 (prod: see `schema_migrations` name `coach_notify_triggers`) |
| C | `20261127100000_coach_workout_locks.sql` (renamed from the reserved `20261201100000`, unapplied: `scripts/check_migrations.py` rejects a timestamp more than 24h in the future) | M6a | C8.1a | written; applied 2026-12-02 (prod ledger 20261127100000; first recorded as 20261202130811, re-versioned 2026-12-02) |
| C | `20261127110000_coach_plan_locks.sql` (renamed from the reserved `20261201110000`, unapplied: `scripts/check_migrations.py` rejects a timestamp more than 24h in the future; sorts right after M6a) | M6b | C8.1b | written; applied 2026-12-02 (prod ledger 20261127110000; first recorded as 20261202131005, re-versioned 2026-12-02) |

M0 and M0b share one file because the refined plan folds C7.12 (kill switch) into C7.0 (S1). The per-coach allowlist table `coach_v2_pilot_coaches` and the RPC `coach_v2_pilot_access()` (decision N1 = B) also go in the M0 file.

### 3.1b Outside the batches

| File | Story | What it is | Status |
|---|---|---|---|
| `20261122180000_pause_garmin_worker_drain.sql` (record file, kept at its 2026-11-22 timestamp; listed in `BACKFILLED_APPLIED`) | Garmin worker 500 (iOS #243, web mirror #174) | Unschedules pg_cron job `garmin-worker-drain`. No-op where the job is gone or pg_cron is absent. Undo line in the file. | **run by hand in production 2026-12-01** (`cron.unschedule` via SQL on founder yes), Production history records version `20261122180000`, and the cron job was absent on the 2026-12-07 read-only check. This PR records the existing production state in Git. |
| `20261126100000_coach_display_name.sql` | names fix (2026-11-26) | `set_coach_display_name(text)`: the coach sets their own `coach_profiles.display_name`. Function only, no table change. CI suite `coach_display_name`. | written; applied 2026-11-26 (prod 20261126140919) |
| `20261203120000_coach_get_athletes_workouts_v2.sql` | C8.4 (founder yes 2026-12-03 to write it) | `coach_get_athletes_workouts_v2`: v1's rows plus `source, locked, coach_edited, coach_revision, workout_structure, intensity, athlete_change, original_date`. Read function only; v1 unchanged. Needs Batch C columns. Rollback in `supabase/rollback/`. | **applied to production (dxqglotcyirxzyqaxqln) 2026-12-03** on founder yes, from this exact file. Verified: exists, security definer, stable, anon cannot execute, authenticated can, no-coach call returns 0 rows. The web repository mirrors this file for source parity. The mirror does not apply SQL. |
| `20261207120000_athlete_add_own_workout.sql` | P4.6 follow-up (#294 CodeRabbit major; not phase 4) | `athlete_add_own_workout(p_plan_id, p_date, p_type, p_distance, p_duration, p_pace, p_notes)` returns `saved` / `date_taken` / `no_plan` / `not_owner`; a day before the runner's today raises `workout_not_editable`, like `coach_create_workout`. The runner's "Plan a workout" check and write in one function, under the coach plan-day advisory lock (key 61). Function only. Needs Batch C (`workouts.locked`, `coach_workout_fields_check`). Rollback in `supabase/rollback/`. CI suites `athlete_add_own_workout`, `athlete_add_own_workout_race`. | **applied to production (dxqglotcyirxzyqaxqln) 2026-12-08** on founder yes, from this exact file (SHA256 `5aaba4922df01b524658b3214139bafc7426a0e4a13ee3427c0ad29cf48acfd0`). Before: Batch C present (`workouts.locked` col=1, `coach_create_workout` exists), function absent. After: function exists with args `p_plan_id uuid, p_date date, p_type text, p_distance numeric, p_duration integer, p_pace integer, p_notes text`; prod ledger version `20261207120000`. Mirrored in Running-coach #209 (not applied there). |
| `20261209130000_coach_workout_templates.sql` | C8.10 (M8, Batch E; founder approved the plan 2026-12-09) | `coach_workout_templates` (owner-only SELECT under RLS, no client writes, `coach_id` cascades from `coach_profiles`, so account deletion purges), `coach_save_template` (upsert by client id; name 1-80, notes ≤ 2000, `coach_workout_fields_check`), `coach_delete_template`, and C8.11's `coach_assign_workout(p_athlete_ids, p_date, p_template_id \| inline)`: one transaction, returns added and skipped athletes with reasons, plan-day advisory lock (key 61). Needs Batch C. Sorts after M11 `20261209140000_coach_groups.sql`; no dependency between them. Rollback in `supabase/rollback/` (drops templates). CI suite `coach_workout_templates`. | **applied to production (dxqglotcyirxzyqaxqln) 2026-12-09** on founder yes ("Yes, apply both"), from the iOS `origin/main` file byte for byte (md5 `4198bcaa05e791bc909d6b535a748a3c`, 21173 bytes). Prod ledger version `20261210045330` (MCP apply timestamp, not the file's `20261209130000`). This web mirror does not re-apply. |
| `20261209140000_coach_groups.sql` | C8.14 (M11, Batch E) | `coach_groups`, invite/link `group_id`, club RPCs, backfill, unlocked `set_plan_mode`, `lookup_invite` group columns. Rollback in `supabase/rollback/`. CI suite `coach_groups`. | **applied to production (dxqglotcyirxzyqaxqln) 2026-12-09** on founder yes ("Yes, apply both"), right after M8, from the iOS `origin/main` file byte for byte (md5 `461bf122dfe9e3d3e7c6255e5f482eee`, 33280 bytes). Prod ledger version `20261210045517` (MCP apply timestamp, not the file's `20261209140000`). This web mirror does not re-apply. |

### 3.2 Later M-numbers (no file name reserved)

These get a file name and timestamp only when Nadav picks the story after TF-2. The new file must sort after every file marked `written` above and after `20261118180000`. M8 and M11 have files and were applied 2026-12-09. The others still do not.

| Batch | M-number | Story | What it is | Status |
|---|---|---|---|---|
| C (v1.3), moved to R4+ | M10 | C8.13 | `coach_self_signup` | not reserved, picked after TF-2 |
| D | M7 | C8.6 | `coach_plan_versions` + `end_coach_link` v3. Must also cover `coach_plan_versions` in `delete_account` and `purge_coach_data_for_deleted_account` (F3). | not reserved, picked after TF-2 |
| E | M8 | C8.10 | templates | file `20261209130000_coach_workout_templates.sql`, applied 2026-12-09 (prod 20261210045330; see 3.1) |
| E | M11 | C8.14 | groups | `20261209140000_coach_groups.sql`, applied 2026-12-09 (prod 20261210045517; see 3.1) |
| E | M9 | C8.12 | broadcasts | not reserved, picked after TF-2 |
| F | M14 | C9.1 | `coach_athlete_history` | not reserved, picked after TF-2 |
| F | M15 | C9.2 | `coach_athlete_load` | not reserved, picked after TF-2 |
| F | M12 | C9.3 | `coach_weekly_summaries` | not reserved, picked after TF-2 |
| F | M16 | C9.4 | `coach_feedback_ai_assisted` (D12 label) | not reserved, picked after TF-2 |

---

## 4. Rules for every migration PR

From v1.3 section 1.1 and refined plan section 3.3:

- One new file per PR. Its timestamp sorts after `20261118180000` and after every file marked `written` in section 3.1.
- A twin draft PR in the web repo adds the identical file under `v0/supabase/migrations/` and updates this ledger.
- A story that needs a file not listed here adds a ledger row first, with a timestamp that sorts in the right place.
- Renaming a file is allowed only while it is unapplied.
- Each file ships a data-preserving rollback file in `supabase/rollback/` and a row in `docs/coach-v2-rollback.md`. Agents never run a rollback or apply a migration.
- After a PR, run `scripts/check-migration-drift.sh` and paste the result into the PR. It must exit 0.
