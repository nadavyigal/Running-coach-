# 2026-12-23: #211 local data kept per account

Current Phase: PR #211: later review rounds fixed (no doubled workouts or runs after merges, no late writes into another account), tests failed first.
Active Story: Each account has its own local database; offline starts show it, runs survive a reconnect, and nothing uploads before the backup is merged.
Next Recommended Story: Two new independent reviews of the final commit, merge if all green, then check the live site.
Blockers: None known. No server migration.
Last Validation: Chrome account spec with 6 scenarios, scripts/check.sh and review verdicts: results are on the PR.
Last Updated: 2026-12-23

# 2026-12-23: Run report keeps the run when the id is not a number (web)

Current Phase: Bug fix PR open on fix/run-report-nan, unmerged.
Active Story: iOS sends run.id as a UUID string; the route now treats a non-numeric id as absent and keeps the run data.
Next Recommended Story: After deploy and OpenAI credits, confirm a real iOS run report has no "Invalid payload" warning.
Blockers: One AI review, then founder yes to merge (merge ships the live site).
Last Validation: 2026-12-23 scripts/check.sh green in 283s: Vitest 1692 passed, 5 skipped.
Last Updated: 2026-12-23

# 2026-12-23: Clear four dependency advisories blocking CI (web)

Current Phase: Web CI unblock: four newly published npm advisories failed both audit jobs on every PR.
Active Story: Patch parse5 (jsdom 27.4) and postcss-selector-parser; allowlist cron-parser and plist with dated reasons.
Next Recommended Story: Rebase or rerun PR #229 once this merges.
Blockers: Reviews, then founder yes to merge (merge ships the live site).
Last Validation: 2026-12-23 first commit passed CI; css-tree 3.2.1 follow-up from review: check.sh, CI and re-review results are recorded on PR #230.
Last Updated: 2026-12-23

# 2026-12-19: scripts/check.sh and REVIEW.md (web)

Current Phase: Agent guardrails Wave 2: one pre-done check command plus review rules in every product repo.
Active Story: scripts/check.sh (lint, tsc, type-check, audit-ci, Vitest 10 shards, optional --build), AGENTS.md pointer, REVIEW.md.
Next Recommended Story: Wave 3 in a week: Stop hook that runs check.sh, verify skill, sandbox trial.
Blockers: Founder yes to merge (merge ships the live site; docs and script only).
Last Validation: 2026-12-19 scripts/check.sh green in 296s: lint 0 errors, both typechecks 0, audit passed, Vitest 1686 passed, 5 skipped.
Last Updated: 2026-12-19

# 2026-12-18: Agent settings follow-up (web)

Current Phase: Wave 1 safety rules done; main protected; #225 merged; agent-teams flag follow-up PR #227 open.
Active Story: Share CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS in committed .claude/settings.json; fix two skill docs.
Next Recommended Story: Wave 2 of the Claude Code improvement plan: scripts/check.sh and REVIEW.md here.
Blockers: PR #227 needs one AI review and founder yes to merge (merge ships the live site).
Last Validation: settings.json valid JSON (jq); diff 3 files, no app code.
Last Updated: 2026-12-18

# 2026-12-18: AEO Phase 1, Story B homepage text (web)

Current Phase: Story A live (PR #224 merged); Story B PR open on aeo/phase1-ssr-homepage, unmerged.
Active Story: Server-rendered homepage intro (1,730 chars raw text) and landing copy without lifetime discount, spots, recovery card.
Next Recommended Story: iOS 1.3.2 store copy without "RunSmart", then rating prompt after 3rd run.
Blockers: Founder yes to merge (merge ships the live site).
Last Validation: type-check, lint 0 errors, build pass; local build routes 200; review fixes pushed.
Last Updated: 2026-12-18

# 2026-12-18: AEO Phase 1, Story A crawlability (web)

Current Phase: PR open on aeo/phase1-crawlability, unmerged.
Active Story: Per-page canonicals, robots/sitemap on real host, MobileApplication schema, llms.txt, support email, App Store slug.
Next Recommended Story: Story B: server-render homepage text (split client layout.tsx), plus D3/D4 landing copy.
Blockers: Founder yes to merge (deploys production).
Last Validation: type-check, lint 0 errors, vitest 7/7, build pass; code review fixes pushed (b7129f91).
Last Updated: 2026-12-18

# 2026-12-17: Landing page and theme use brand pink (web)

Current Phase: PR open on brand/landing-pink, unmerged.
Active Story: Brand pink theme, language switcher and beta page; stale early-access badge removed.
Next Recommended Story: Founder checks preview, then merge; consider hero photo with old logo merch.
Blockers: Founder yes to merge (deploys production).
Last Validation: Type-check, lint 0 errors; landing checked on preview; beta page pending.
Last Updated: 2026-12-17

# 2026-12-16: CoachRunner rename, emails and leftovers (web)

Current Phase: Brand PR #221 open, unmerged.
Active Story: Emails, Capacitor shell, social templates and leftover copy say CoachRunner.
Next Recommended Story: #222 merged 2026-12-17; #221 merging after checks re-run.
Blockers: Founder yes; Supabase auth templates and RESEND_FROM_EMAIL are dashboard-only.
Last Validation: Type-check, lint, build and all tests passed (load timeouts passed on rerun).
Last Updated: 2026-12-17

# 2026-12-16: CoachRunner Route Pin brand (web)

Current Phase: Brand PR open on brand/coachrunner-route-pin, unmerged.
Active Story: Apply the Route Pin kit and rename visible website copy to CoachRunner.
Next Recommended Story: Founder checks the pages; decide on email sequences and the Capacitor app name.
Blockers: Founder review and merge.
Last Validation: Type-check, lint, build and 1,686 tests passed (5 skipped).
Last Updated: 2026-12-16

# 2026-12-16: semver advisory GHSA-rfgr-cjwv-66j6

Current Phase: Dependency PR web #222 open.
Active Story: Clear the semver and vite advisories so quality-gates and security-scan pass.
Next Recommended Story: Founder merge of #222, then update #221 from main.
Blockers: Founder yes to merge.
Last Validation: npm ci, both audit configs, type-check and 291 Garmin tests passed.
Last Updated: 2026-12-16

# 2026-12-08: Ledger mirror for athlete_add_own_workout (docs only)

Current Phase: Phase 4 device re-test on build 54; ledger housekeeping.
Active Story: #215 mirrors iOS #302: migration 20261207120000 marked applied to production 2026-12-08. No SQL.
Next Recommended Story: Founder device pass on build 54, then web #211 review threads.
Blockers: Founder yes to merge #215.
Last Validation: Read-only prod check 2026-12-08: function exists, args match ledger, anon cannot execute.
Last Updated: 2026-12-08

# 2026-12-07: #211 reworked to the simpler backup rules (founder decision)

Current Phase: API hardening; #211 (cursor/user-memory-account-backup) reworked, origin/main merged in (progress.md conflict only, both entries kept).
Active Story: Backups only for a signed-in account: GET and PUT need the session and an owner header equal to it (409 otherwise); row key from the session only. Removed: signed-out backups and key, sign-in claim (POST), legacy device-id claim and its proof, upload base and rebind, restoreUserMemory and getDeviceId. migrate-device-data no longer updates old device-id rows. Kept: owner binding, serialized binds with staleness checks, in-flight sync dropped on switch, previous account cleared before a new one is bound, bind retry, startup run sync guard, context reset. Two browsers on one account: last upload wins.
Next Recommended Story: Founder decision on sign-out for tables the backup does not cover (options A/B/C on the #211 thread, recommendation C); founder yes to merge.
Blockers: Founder decisions. No migration.
Last Validation: vitest full suite (10 shards) 1,698 passed, 0 failed, 5 skipped; tsc --noEmit and type-check clean; eslint 0 errors.
Last Updated: 2026-12-07

# 2026-12-07: Challenges list and join use only the signed-in account (security fix)

Current Phase: Security fix; branch cursor/challenges-list-auth from main (follow-up to #210).
Active Story: /api/challenges GET and POST trusted a client userId, so anyone could see which challenges a runner joined and create enrollments without signing in. Now both return 401 when signed out before any read; GET marks joined from rows with the session auth_user_id; POST writes auth_user_id from the session and a user_id derived from the account id (sha256, 52 bits), returns the existing row (200) when the account already joined; client userId ignored. Challenges page and the Garmin first-aha join no longer send userId. No migration.
Next Recommended Story: Founder yes and merge (#210 already on main).
Blockers: Founder decision. Signed-out runners now get an error on the challenges page; enrollments with null auth_user_id are not shown.
Last Validation: challengesJoin 7/7 (the 6 ownership tests fail on the old route; one joins then loads progress through the #210 route); full Vitest 10 shards on main-merged branch 1679 passed, 5 skipped; tsc and lint exit 0. Local node_modules from a worktree whose lockfile differs by a few patch versions; CI runs npm ci.
Last Updated: 2026-12-07

# 2026-12-07: #209 re-mirrored after the iOS #297 Codex fix (past day refused)

Current Phase: Migration mirror; branch cursor/mirror-athlete-add-own-workout.
Active Story: iOS #297 Codex Tier 2 P2: athlete_add_own_workout now raises workout_not_editable for a day before the runner's today (coach_athlete_today, same rule as coach_create_workout). Migration and docs/migration-ledger.md copied from iOS 34e42be, byte-identical; the ledger row now says mirrored in Running-coach #209 in both repos. Merged origin/main (b5c7842, #206 and #210); only tasks/progress.md conflicted, kept main and prepended this branch's entry.
Next Recommended Story: Founder yes to merge after iOS #297. Apply order: Batch C (applied 2026-12-02), then this function, on its own founder yes.
Blockers: Founder decision. Not applied anywhere. No web code change.
Last Validation: iOS scripts/check-migration-drift.sh on this worktree: 34 files, 1 drifted (20261203120000_coach_get_athletes_workouts_v2.sql, not mirrored on purpose).
Last Updated: 2026-12-07

# 2026-12-07: Refresh web PR #207 after the tar audit fix

Current Phase: Re-run GitHub checks against the current main branch.
Active Story: Merged main with the two dev-only tar advisory exceptions. Preserved the main and PR progress entries.
Last Validation: Merge conflict limited to the progress log. GitHub checks pending.
Last Updated: 2026-12-07

# 2026-12-07: Garmin pause record refreshed for PR #207

Current Phase: Record the existing production pause in source control.
Active Story: Merged main into PR #207; kept earlier log entries. Live read-only verification found the migration history version and no garmin-worker-drain job.
Next Recommended Story: Merge the record when GitHub checks pass and all review threads are resolved.
Last Validation: SQL file unchanged. No runtime changes or migration execution.
Last Updated: 2026-12-07

# 2026-12-06: #174 superseded by cursor/garmin-worker-174 (main merged, ledger row added)

Current Phase: Garmin worker record file; main merged in, progress log conflict resolved with main's entries first.
Active Story: Web mirror of iOS #243 (now iOS #291). Adds the same migration-ledger row so both ledgers stay identical.
Next Recommended Story: Founder yes to merge; `supabase migration repair --status applied 20261122180000` stays Nadav's call.
Blockers: Do not apply; production already unscheduled the job by hand on 2026-12-01.
Last Validation: docs and SQL only; ledger row byte-identical to iOS #291.
Last Updated: 2026-12-06

# 2026-12-02: Pause garmin-worker-drain migration as a record (#174, mirror of iOS #243)

Current Phase: Garmin worker paused in production by hand on 2026-12-01 ~16:15 Israel time; #174 keeps the file as a record.
Active Story: #174 rebased on main; migration guards pg_cron with to_regclass; byte-identical with iOS #243.
Next Recommended Story: #191 user-memory auth fix, then the Vercel running-coach Supabase key fix.
Blockers: Do not apply; prod already unscheduled. Timestamp 20261122180000 is older than applied 20261126140919.
Last Validation: local supabase/postgres replay: no pg_cron ok, job removed, replay no-op; old file failed without pg_cron.
Last Updated: 2026-12-02

# 2026-12-07: Two node-tar advisories under the existing dev-only audit exception

Current Phase: Restore the web CI audit gate.
Active Story: Add GHSA-343g-5v7x-x325 and GHSA-5qxq-cgm8-6j7r to the existing @capacitor/cli node-tar exception. The lockfile marks both @capacitor/cli and tar as development dependencies.
Next Recommended Story: Verify GitHub CI, then merge on existing founder approval and refresh #209, #211 and #212 from main.
Last Validation: npm audit --package-lock-only returned no advisory IDs outside the configured allowlist. No dependency versions or lockfile changed. The exact audit-ci command passed locally. GitHub refused to cancel the earlier run, so this progress update triggers CI on a new head.
Last Updated: 2026-12-07

# 2026-12-07: Challenge progress reads only the signed-in account (security fix)

Current Phase: Security fix; branch cursor/challenge-progress-auth from main.
Active Story: /api/challenges/[id]/progress used a client userId with the admin client and an optional sign-in check, so anyone could read another runner's enrollment and Garmin activity dates. Now: 401 when signed out; enrollment, Garmin activities and enrollment update bound to the session auth_user_id; client userId ignored; user_streaks row only read or written when owned by the session account. Challenges page no longer sends userId to this route. No migration (auth_user_id already on both tables).
Next Recommended Story: Founder yes and merge. Follow-up: /api/challenges GET and POST still trust a client userId.
Blockers: Founder decision. Enrollments or Garmin rows with null auth_user_id no longer show for anyone.
Last Validation: challengesProgress 6/6 (the 5 ownership tests fail on the old route); full Vitest 10 shards 1600 passed, 5 skipped before the ordering test; tsc and lint exit 0; CI green on 049cffb.
Last Updated: 2026-12-07

# 2026-12-07: #206 is Garmin only; user-memory backup change moved to its own PR

Current Phase: API auth gaps (#206). Founder 2026-12-07 (Q1): split the user-memory backup work out of #206.
Active Story: Revert commit restores main's user-memory files (app/api/user-memory/route.ts, lib/userMemory.ts) and removes route.test.ts, userMemory.test.ts and userMemoryKey.ts, undoing c4d8e190 and the user-memory part of c9af1975. History not rewritten. Backup ownership continues on cursor/user-memory-account-backup (new PR). getGarminConnectionOwner kept (Q3).
Next Recommended Story: Reviews on #206 (Garmin only) and on the new backup PR; founder yes to merge.
Blockers: Founder yes. challenges/[id]/progress still reads Garmin activities by a client userId (reported, not fixed).
Last Validation: vitest full suite (10 shards) 1,668 passed, 0 failed, 4 skipped; tsc --noEmit and type-check clean; eslint 0 errors.
Last Updated: 2026-12-07

# 2026-12-07: #206 follow-up: First Aha and PMC read the session account's Garmin data

Current Phase: API auth gaps (#206). Codex P2: /api/garmin/first-aha looked up the connection by the browser's local user id.
Active Story: first-aha now takes the connection from getGarminAccountForAuthUser (session), ignores x-user-id and ?userId, and no longer returns 403 on an id collision. garmin/pmc (same pattern) now filters garmin_activities by the session's auth_user_id only. Reported, not fixed: challenges/[id]/progress reads garmin_activities and challenge_enrollments by a client userId with the admin client and optional auth; the Garmin data routes behind blockGarminRoute() still parse a client userId and must move to the session account before they reopen.
Next Recommended Story: Founder decision on the user-memory backup findings (c, d), on removing getGarminConnectionOwner, and on the challenges progress route.
Blockers: User-memory findings still block #206 merge.
Last Validation: vitest full suite (10 shards) 1,683 passed, 0 failed, 5 skipped; tsc --noEmit and type-check clean; eslint 0 errors.
Last Updated: 2026-12-07

# 2026-12-07: #206 follow-up: disconnect revokes every active row; callback resolves the local user first

Current Phase: API auth gaps (#206). Two new CodeRabbit findings on the Garmin fix.
Active Story: Disconnect revokes every non-revoked, non-disconnected garmin_connections row of the signed-in account (auth_user_id, or profile_id on older rows); a failed revoke returns 500. The callback page resolves the local Dexie user before the code exchange and shows an error instead of success when it cannot.
Next Recommended Story: Founder decision on the user-memory backup findings (c, d) and on removing getGarminConnectionOwner.
Blockers: User-memory findings still block #206 merge.
Last Validation: vitest full suite (10 shards) 1,681 passed, 0 failed, 5 skipped; tsc --noEmit and type-check clean; eslint 0 errors.
Last Updated: 2026-12-07

# 2026-12-07: #206 review fixes: Garmin account key, local device mapping, backfill tier note

Current Phase: API auth gaps (#206). Review round on 8 open threads (Codex 1, CodeRabbit 7).
Active Story: Fixed: getProfileIdForAuthUser read the profile UUID with Number(), so it always returned null. Replaced by getGarminAccountForAuthUser: the account's existing connection key (by auth_user_id, or profile_id on older rows), else a stable 52-bit key from the profile UUID; no migration. Connect puts the real profile UUID in the OAuth state. Disconnect revokes the session account's connection and ignores the local userId. The callback page stores the device and first-aha check under the local Dexie user. ai/garmin-insights uses the same lookup.
Next Recommended Story: Founder decision on the user-memory backup findings (account leak on A signs out, B signs in; fresh browser overwriting the account backup; signed-out and legacy backups unreachable after sign-in). Plan proposed: own PR, not in #206.
Blockers: The user-memory findings block #206 merge until fixed here or the user-memory change is moved out of #206. Backfill needs GARMIN_ACCESS_TIER=enterprise.
Last Validation: vitest full suite (10 shards) 1,676 passed, 0 failed, 5 skipped (today-screen timed out once under load, passed on rerun); tsc --noEmit and type-check clean; eslint 0 errors.
Last Updated: 2026-12-07

# 2026-12-07: #206 Garmin connect follows the flag; insights and disconnect fixes

Current Phase: API auth gaps (#206, includes #205). Founder 2026-12-06: GARMIN_CONNECT_ENABLED goes on at the device test pass, so the connect flow must work with it on.
Active Story: Connect flow (/garmin/connect relay, POST /api/devices/garmin/connect, POST /api/devices/garmin/callback) now follows GARMIN_CONNECT_ENABLED via blockGarminConnectFlow(); every Garmin data route stays switched off. POST connect now needs a signed-in user and takes the account from the session (body userId, authUserId, profileId ignored). ai/garmin-insights GET needs a signed-in user; GET and POST read the session's profile, not the userId sent. Disconnect accepts an older connection with no auth_user_id when the runner's own profile id matches.
Next Recommended Story: Founder yes to merge, then the Supabase service key swap; then close #205, #190, #191.
Blockers: Founder must type "yes". Known gap kept: signed-out user-memory backups saved under the old raw deviceId are unreachable. Garmin backfill after connect is queued only when GARMIN_ACCESS_TIER=enterprise; with it unset (Starter, the default) enqueueGarminBackfillJob() returns null and no history is imported, even after garmin-worker-drain resumes. When it is set, the job waits for garmin-worker-drain, whose pg_cron job is paused in production, so connect can succeed with no activities arriving until the worker runs again.
Last Validation: vitest full suite 1,674 passed, 0 failed, 5 skipped; tsc --noEmit clean; eslint on changed files 0 errors.
Last Updated: 2026-12-07

# 2026-12-06: #191 review fix (cursor/api-auth-gaps-191)

Current Phase: API auth gaps; Garmin client routes switched off. Founder 2026-12-06: keep #191's blanket block, Garmin is out of this test round.
Active Story: Review (code-reviewer) found the native relay /garmin/connect still open, so a runner could finish Garmin's consent screen and then hit a 503 at /api/devices/garmin/callback. The relay now calls blockGarminRoute() too; guard test covers it.
Next Recommended Story: Founder yes to merge, then the Supabase service key swap (Nadav).
Blockers: Founder must type "yes". Open, not fixed: disconnect refuses a legacy connection row with no auth_user_id (fails closed); signed-out user-memory backups keyed by the old raw deviceId become unreachable; garmin-insights GET has no requireApiUser (blocked today, must get one before reopening).
Last Validation: vitest garmin-route-guard, /garmin/connect and app/api/devices/garmin: 105 of 105 passed; tsc --noEmit clean.
Last Updated: 2026-12-06

# 2026-12-02: User-memory backup bound to an authorized owner (#191)

Current Phase: API hardening on RunSmart web; #191 draft now stacked on #190 (rebased on main) with the P1 owner fix.
Active Story: Backup row key from Supabase session, or SHA-256 of a 256-bit signed-out key sent in a header; device id ignored.
Next Recommended Story: Merge #190 then #191; two reviews at #191 head; then the running-coach Supabase key fix.
Blockers: Old device-id backups unreachable by design; founder decides cleanup. Needs founder yes to merge.
Last Validation: full web vitest 197 files/1585 tests pass; type-check 0; eslint 0 errors.
Last Updated: 2026-12-02

# 2026-12-07: Clear new npm audit failures (dompurify bump, tar and glob allowlist)

Current Phase: CI repair; branch cursor/audit-tar-dompurify from main.
Active Story: quality-gates and security-scan fail on main from 6 new advisories. dompurify (ships via isomorphic-dompurify): override raised to >=3.5.0, lockfile 3.4.17 to 3.5.1. tar: 3 new ids allowlisted with the existing node-tar reason (founder kept the allowlist over tar 8 when closing #203). glob GHSA-c6wh: allowlisted, dev-only under eslint's rimraf 3 on glob 7.
Next Recommended Story: Founder OK on the dependency change and merge. Then merge main into #206 and confirm Run tests and Build pass.
Blockers: Founder OK. No install was run; lockfile changed with --package-lock-only.
Last Validation: npm audit --package-lock-only: 8 advisories left (7 moderate, 1 high), all on the .audit-ci.jsonc allowlist.
Last Updated: 2026-12-07

# 2026-12-06: #194 workout sync spec, main merged in (docs only)

Current Phase: Analytics program Stage 1; #194 conflicts with main resolved on cursor/workout-sync-spec-194.
Active Story: Merged origin/main into the #194 spec branch; only tasks/progress.md conflicted (log order kept by date).
Next Recommended Story: Founder yes to merge the spec; spec text not changed in this merge.
Blockers: Founder decision. Docs only, no code or migrations.
Last Validation: git diff against main limited to specs/runsmart-workout-sync.md, tasks/runsmart-master-plan-2026-11-29.md, tasks/progress.md.
Last Updated: 2026-12-06

# 2026-12-06: Stage 1 Garmin fixes merging (3c #195, 3b #196 merged; 3a-web #197 next)

Current Phase: Analytics program Stage 1; 3c and 3b merged to main on 2026-12-06, 3a-web merging now.
Active Story: 3a-web: encrypted OAuth state, HTTPS redirect and app relay; agent review OK, 3 follow-ups.
Next Recommended Story: iOS 3a (#266) merge; then Stage 1 follow-ups (dev key gate, GPS sample cap, sync race).
Blockers: GARMIN_CONNECT_ENABLED stays off until the founder turns it on.
Last Validation: Garmin and server vitest pass after merging main; type-check pass.
Last Updated: 2026-12-06

# 2026-12-06: Stage 1 PR 1, Garmin 3c (no Starter backfill or pull)

Current Phase: Analytics program Stage 1 (Garmin Starter fixes); 3c, 3b, 3a-web and 3a-iOS reviewed by the code-reviewer agent.
Active Story: 3c: review found the activities route still pulled on Starter; now returns 409 like sleep and backfill.
Next Recommended Story: Merge 3c, then 3b, then 3a-web (deploy), then iOS 3a; each merge needs the founder's yes.
Blockers: None for code. GARMIN_CONNECT_ENABLED stays off; prerequisites #191/#190/#148 are Nadav's.
Last Validation: Garmin vitest 18 files/93 tests pass; type-check pass; eslint 0 errors on changed files.
Last Updated: 2026-12-06

# 2026-12-02: tar allowlist comment corrected (Capacitor upgrade dropped)

Current Phase: Analytics program; web main CI green after #201; Capacitor upgrade dropped by founder.
Active Story: Reword the tar allowlist note: no Capacitor CLI (8, 9, nightly) uses tar 8, so remove ids only when it does.
Next Recommended Story: vitest 4.1.12+ upgrade to drop the two vitest allowlist ids.
Blockers: None. Comment-only change.
Last Validation: audit-ci (high) pass on the edited config.
Last Updated: 2026-12-02

# 2026-12-02: npm audit fix, web main CI green again

Current Phase: Analytics program; #198 and #200 merged to main 2026-12-02; dependency audit PR open.
Active Story: Fix audit-ci failure on main: bump minimatch/glob overrides, tar 7.5.24, cross-spawn, ws; allowlist tar v7 advisories.
Next Recommended Story: Capacitor 8+ upgrade to drop the tar allowlist; vitest 4.1.12+ upgrade to drop the vitest allowlist.
Blockers: Tier 2 (dependencies): needs reviews and founder yes to merge.
Last Validation: both audit-ci modes pass; eslint 0 errors; tsc and type-check pass; vitest 10 shards 1552 pass; build pass.
Last Updated: 2026-12-02

# 2026-12-01: Stage 1.5 web, Codex P2 on #198 fixed

Current Phase: Analytics program Stage 1.5 (honest numbers); web PR #198 draft, review fixes pushed.
Active Story: Load chart copy says activities without heart rate count by time; empty state drops the heart-rate requirement.
Next Recommended Story: Rebase #200 (Stage 4) on #198, then #196 Garmin route-preservation fix.
Blockers: None. No migration. Founder review of #198 copy.
Last Validation: chart + pmc route + derived metrics vitest 9 pass; type-check pass; eslint 0 errors.
Last Updated: 2026-12-01

# 2026-11-30: Stage 4 web, honest training load (slice 1)

Current Phase: Analytics program Stage 4; web PR stacked on #198; iOS PRs alongside.
Active Story: Shared load math (lib/analytics + Python reference + vectors); Garmin load uses own threshold HR, EWMA base/recent; danger zone removed.
Next Recommended Story: Stage 4 iOS core and debrief PRs, then Stage 5 strength and mobility.
Blockers: Per-run load columns wait for the migration freeze; web pace method needs Garmin samples (follow-up).
Last Validation: Full web vitest 196 files/1551 tests pass before final edits; targeted 16 files/107 pass after; type-check 0 errors.
Last Updated: 2026-11-30

# 2026-11-29: Stage 1.5 web, honest training-load chart

Current Phase: Analytics program Stage 1.5 (honest numbers); web PR open, iOS PR alongside.
Active Story: Garmin details chart relabeled: 7-day and 28-day rolling averages, no CTL/ATL/TSB or fresh/tired verdict; API fields renamed.
Next Recommended Story: Stage 2: HealthKit background import (iOS Phase 1b).
Blockers: None. No migration. Real fitness/fatigue model waits for Stage 3 decisions.
Last Validation: pmc route + chart vitest 3 pass after in-session review fix; type-check pass; eslint clean.
Last Updated: 2026-11-29

# 2026-11-29: Stage 0 audit; #194 spec fixed; master plan written

Current Phase: RunSmart analytics program Stage 0 (docs only); waiting for "go stage 1".
Active Story: #194 Section 1 rewritten with real Garmin 3c/3b/3a; Codex P2s fixed; tasks/runsmart-master-plan-2026-11-29.md added.
Next Recommended Story: Stage 1 PR 1: Garmin 3c (no Starter backfill/pull), after decision D1 on draft #148.
Blockers: Decisions D1-D4, D9; Garmin prod prerequisites #191, key swap, #190, #174/#243, #148 are Nadav's.
Last Validation: Docs only; every claim checked at web 146cb463 and iOS af21bea; git diff limited to specs/ and tasks/.
Last Updated: 2026-11-29

# 2026-11-29: Workout sync spec (Garmin, HealthKit background, incoming layer)

Current Phase: Workout sync planning; spec only, no code or migrations.
Active Story: specs/runsmart-workout-sync.md written; Phase 1 = Garmin fixes + HealthKit background ingestion.
Next Recommended Story: Founder confirms what "Garmin 3a/3b/3c" mean, then Phase 1b HealthKit background in iOS.
Blockers: 3a/3b/3c labels not found in any repo; spec maps them to #191, #190/#174, #148 as a guess.
Last Validation: Docs only; claims checked against iOS origin/main af21bea and web origin/main 146cb463.
Last Updated: 2026-11-29

# 2026-11-27: C8.1a M6a re-mirrored after Codex review fixes (iOS 23e1c29)

Current Phase: Coach Experience v2 R3; M6a mirror PR open as draft, migration not applied.
Active Story: C8.1a web mirror of 20261127100000_coach_workout_locks.sql, byte-identical to iOS 23e1c29.
Next Recommended Story: C8.1b (M6b) mirror once the iOS PR for it opens.
Blockers: None. Applies in Batch C on Nadav's yes.
Last Validation: iOS drift check CLEAN against this branch; check_migrations.py 0 errors.
Last Updated: 2026-11-27

# 2026-11-27: C8.1a M6a coach workout locks mirrored from iOS

Current Phase: Coach Experience v2 R3 (coach builds workouts); M6a written, not applied.
Active Story: Mirror 20261127100000_coach_workout_locks.sql (M6a) from iOS; ledger synced with iOS.
Next Recommended Story: C8.1b (M6b); Batch C applies M6a and M6b together on founder yes.
Blockers: Needs founder yes to merge. Migration not applied; agents never apply.
Last Validation: 2026-11-27 check-migration-drift CLEAN 31 files; iOS local Postgres coach_workout_locks and kill_switch PASS.
Last Updated: 2026-11-27

# 2026-11-26: Names fix migrations mirrored from iOS (draft PR)

Current Phase: Coach Experience v2 TF-1a; names fix across athlete, coach and Today greeting.
Active Story: Mirror 20261120100000 placeholder (already applied) and new 20261126100000 coach_display_name; ledger synced with iOS.
Next Recommended Story: Founder applies 20261126100000_coach_display_name.sql before shipping the iOS build that edits coach names.
Blockers: Draft; needs founder yes to merge. Migration not applied; agents never apply.
Last Validation: 2026-11-26 check-migration-drift CLEAN 29 files; local Postgres coach_display_name test passed.
Last Updated: 2026-11-26

# 2026-11-25: Plan-eval judge on gpt-6-luna; nightly evaluates the production generator

Current Phase: OpenAI model migration; gpt-4o-mini (old judge) shuts down 2027-01-14.
Active Story: EVAL_JUDGE_MODEL default gpt-6-luna; nightly sets OPENAI_MODEL_PLAN=gpt-6.2-sol; rejudge tool added.
Next Recommended Story: watch the first nightly run on the new judge and generator.
Blockers: draft PR; needs founder yes to merge.
Last Validation: 2026-11-25 plan eval 15/15, 0 critical with luna; gpt-4o-mini re-judge agrees 15/15; tsc 0.
Last Updated: 2026-11-25

# 2026-11-25: Voice cues off tts-1, onto the Realtime API (draft PR)

Current Phase: OpenAI model migration; tts-1 and every /v1/audio/speech model shut down 2027-01-06.
Active Story: voice-cue speaks through gpt-realtime-2.1-mini (WebSocket), returns WAV; transcript must match the cue or no audio.
Next Recommended Story: check the voice project key can use gpt-realtime-2.1-mini and its $30 cap, merge, listen on iPhone.
Blockers: draft; needs founder yes to merge (production deploy).
Last Validation: 2026-11-25 tsc 0, vitest 1537 passed; live smoke 6/6 verbatim (2 Hebrew), p50 2.3 s, ~$0.0021 per cue.
Last Updated: 2026-11-25

# 2026-11-24: RunSmart web prompt upgrade and Hebrew safety (PR #184)

Current Phase: OpenAI prompt upgrade on top of the merged model tiers (#183); Phase 2 approved by Nadav.
Active Story: Taper rule measured: plan gate passed (15/15, safety 4.80, marathon 1 to 4); chat and run-report before/after run.
Next Recommended Story: Merge #184 after the refreshed quality gates pass. Hebrew knee-pain chat reply lacks a stop verb.
Blockers: Waiting for CI on the branch updated from main.
Last Validation: eval:plan 15/15 0 critical; prompt eval chat 5/6 (was 6/6), run report 6/6 (was 4/6); spend about $0.27.
Last Updated: 2026-11-24

# 2026-11-24: next 16.4.6 audit fix (merged as #185)

Current Phase: CI repair: main's quality-gates Security audit failed on seven moderate next advisories.
Active Story: next 16.4.3 to 16.4.6 (patch); lockfile changes only next and @next/* entries.
Next Recommended Story: Update prompt-upgrade PR #184 from main to pick up the dependency fix.
Blockers: None.
Last Validation: audit-ci --moderate exit 0 (was 1); lint 0 errors; tsc 0; vitest 1504 passed; production build exit 0.
Last Updated: 2026-11-24

# 2026-11-23: OpenAI model tiers for RunSmart web (draft PR)

Current Phase: OpenAI model migration before the 2027-01-14 shutdown of gpt-4o and gpt-4o-mini.
Active Story: every web and worker model id env-driven by tier (v0/lib/ai/models.ts); defaults unchanged, merge is a no-op.
Next Recommended Story: set OPENAI_MODEL_PLAN/WRITER/FAST/VISION/VISION_OCR on preview, re-run eval:plan, then production.
Blockers: draft; needs review and founder yes; tts-1 (shuts down 2027-01-06) needs a separate decision.
Last Validation: 2026-11-23 tsc 0, vitest 1503 passed; plan eval 12/12 all models; smoke 55/55 target vs 53/55 current.
Last Updated: 2026-11-23

# 2026-11-23: Coach v2 C7.10 push tokens and prefs migration mirrored from iOS

Current Phase: Coach Experience v2, Batch B start. Web twin of the iOS C7.10 PR; mirror only.
Active Story: C7.10 M2a 20261122100000_push_tokens_and_prefs.sql byte-identical to iOS; ledger M2a set to written (draft PR).
Next Recommended Story: Merge this twin right after the iOS C7.10 PR merges.
Blockers: Nadav applies M2a with Batch B, with the APNs secrets; nothing applied here.
Last Validation: 2026-11-23 drift script CLEAN, 25 files identical; SQL suite ran in the iOS repo; no db push.
Last Updated: 2026-11-23

# 2026-11-23: Coach v2 C7.7 replies migration mirrored from iOS (C7.11 catch-up)

Current Phase: Coach Experience v2, R1 Batch A, C7.7. Web twin of iOS #245; main merged after C7.11 (web #175); mirror only.
Active Story: C7.7 M4 20261121180000_coach_feedback_replies.sql byte-identical to iOS; ledger M5b set to merged, M4 written.
Next Recommended Story: Merge this twin right after iOS #245 merges.
Blockers: Nadav applies Batch A (M0, M5a, M1a, M3, M1b, M5b, M4) after the Grok Bot audit and the 1.2.6 regression.
Last Validation: 2026-11-23 drift script CLEAN, 24 files identical; SQL suites ran in the iOS repo; no db push.
Last Updated: 2026-11-23

# 2026-11-22: Coach v2 C7.4 run flags migration mirrored from iOS

Current Phase: Coach Experience v2, R1 wave 4, lane A. Web twin of the iOS C7.4 draft PR; mirror only.
Active Story: C7.4 M1b 20261121150000_athlete_run_flags.sql copied byte-for-byte; ledger M1b row set to written (draft PR).
Next Recommended Story: Overseer reviews the iOS C7.4 PR; merge this twin only after the iOS PR is approved.
Blockers: Nadav applies Batch A (M0, M5a, M1a, M3, M1b) after the Grok Bot audit and the 1.2.6 regression.
Last Validation: 2026-11-22 drift script CLEAN; SQL tests ran in the iOS repo; no db push.
Last Updated: 2026-11-22

# 2026-11-22: Coach v2 C7.3 run sharing migration mirrored from iOS

Current Phase: Coach Experience v2, R1 wave 3, lane A. Web twin of the iOS C7.3 draft PR; mirror only.
Active Story: C7.3 M1a 20261121120000_athlete_run_sharing.sql copied byte-for-byte; ledger M1a and M5a rows updated.
Next Recommended Story: Overseer reviews the iOS C7.3 PR; merge this twin only after the iOS PR is approved.
Blockers: Nadav applies Batch A (gate, M5a, M1a) after the Grok Bot audit and the 1.2.6 regression.
Last Validation: 2026-11-22 drift script CLEAN, 20 files identical; SQL tests ran in the iOS repo; no db push.
Last Updated: 2026-11-22

# 2026-11-22: Coach v2 C7.8 consent migration mirrored from iOS

Current Phase: Coach Experience v2, R1 wave 2, lane A. Web twin of the iOS C7.8 draft PR; mirror only.
Active Story: C7.8 M5a 20261121110000_coach_consent_v2.sql copied byte-for-byte; ledger M5a row set to written (draft PR).
Next Recommended Story: Overseer reviews the iOS C7.8 PR; merge this twin only after the iOS PR is approved.
Blockers: Nadav applies Batch A (gate, then M5a) after the Grok Bot audit and the 1.2.6 regression.
Last Validation: 2026-11-22 drift script CLEAN, 19 files identical; SQL tests ran in the iOS repo; no db push.
Last Updated: 2026-11-22

# 2026-11-19: Coach Mode migrations mirrored from iOS

Current Phase: Active; Coach Mode repo bookkeeping after the iOS build (21 stories merged).
Active Story: copy the 14 Coach Mode migrations (20261115 to 20261118) from the iOS repo into v0/supabase/migrations, byte-for-byte.
Next Recommended Story: founder yes to merge this PR; no apply needed, all 14 are already live on production.
Blockers: none. Repo has no migration check script or CI lint step to run.
Last Validation: 2026-11-19 cmp shows all 17 Coach Mode files identical to iOS main; no db push run.
Last Updated: 2026-11-19

# 2026-11-14: Flaky chat duration test made deterministic

Current Phase: Active; CI hygiene follow-up from PR #158.
Active Story: __tests__/chat-integration.test.ts controls Date.now instead of a real 200 ms sleep (CI measured 199 ms).
Next Recommended Story: decide PR #158 audit items, then Profile records and export moved to the browser.
Blockers: none; founder yes to merge PR #159. Codex review hit its usage limit.
Last Validation: 2026-11-14 chat-integration.test.ts 12/12 in 8 consecutive runs; eslint clean; code-reviewer APPROVED.
Last Updated: 2026-11-14

# 2026-11-14: API routes type-checked in CI; 43 server-broken routes listed

Current Phase: Active; audit follow-ups decided by the founder.
Active Story: include app/api in the strict typecheck (CI step added), fix 24 type errors, exclude by name the 43 routes that import the browser-only Dexie DB.
Next Recommended Story: decide the 43 routes (delete 19 uncalled; fix or drop 24 called), see docs/audits/2026-11-11-repo-audit.md addendum.
Blockers: none. PR #156 code-reviewer APPROVED (NaN analytics id note fixed); founder yes to merge pending.
Last Validation: 2026-11-14 v0 lint 0 errors, type-check and tsc 0 errors, Vitest 1498 passed 2 skipped, next build passes.

# 2026-11-14: Unused Docker, BMAD and Python backend folders archived

Current Phase: Active; audit follow-ups decided by the founder.
Active Story: move docker-compose.yml, .dockerignore, README-DOCKER.md, .bmad-core/ and backend/ to docs/archive/old-folders/.
Next Recommended Story: decide the 43 server-broken API routes (PR #156 audit addendum).
Blockers: none.
Last Validation: 2026-11-14 nothing in CI, Vercel config or code references the moved files.
Last Updated: 2026-11-14

# 2026-11-11: Repo audit, leaked keys removed, tracked node_modules dropped

Current Phase: Active; repo hygiene pass on `claude/2026-11-11-runsmart-repo-audit`.
Active Story: remove committed Supabase keys, tracked root node_modules, unimported v0 files, dead ios-old-old, root clutter.
Next Recommended Story: founder rotates keys for project biilxiuhufkextvwqdob, then items 2-4 in docs/audits/2026-11-11-repo-audit.md.
Blockers: key rotation is founder-only; PR #155 Tier 2, code-reviewer finding fixed (worker kept), founder yes pending.
Last Validation: 2026-11-11 v0 lint 0 errors, type-check and tsc clean, Vitest 1498 passed, build passes, also without root node_modules.
Last Updated: 2026-11-11

# 2026-11-11: Vercel Claude plugin enabled per repo, off globally

Current Phase: Active; web release record of 2 November 2026 below still current.
Active Story: Claude setup: Vercel plugin now enabled in this repo's .claude/settings.json, disabled at user scope.
Next Recommended Story: unchanged, see the 2 November release notes below.
Blockers: none. Sessions on branches cut before this merge have no Vercel plugin skills until rebased.
Last Validation: 2026-11-11, claude plugin list shows vercel enabled on this branch, disabled in Agentic OS and iOS repos.
Last Updated: 2026-11-11

## Current web release — 2 November 2026

- PR147 merged at3dc61d74; production deployment3iDmg3VYqChdexrSdbeyo97x7qcb succeeded. Public /privacy verified200 with November2 native/Garmin/OpenAI policy and deletion contact.
- PR149 monetization plan record merged atc789a102. It saves the approved v3 assumptions and gates, without activating billing. Gate A/iOS implementation remains in its separate session.
- PR150 reconciled with both predecessors; preserve native privacy and add beta Google Sheets/removal disclosure. Full candidate suite1,498 passed/2 skipped;6 script tests passed; lint/types/build/audit-ci pass. Google version2 and Production-only secrets configured; live staged registration/readback/cleanup PASS, including literal text storage. Public merge/promotion held: existing Vercel Hobby commercial eligibility must be resolved under the founder's new plan-check preference. No paid upgrade/seat/trial authorized.
- Founder approved steps1–5. No invitations, billing, public posts, T7 or PR152 changes. Historical entries below retain the earlier implementation record and are superseded where dated facts differ.

# Project Progress

Project: RunSmart Web
Status: Active
Current Phase: **Active** (2026-09-23: all projects are equally important; the 2026-07-02 maintenance-only rule is retired). Next: fix the three live P0s, then a spin-off brainstorm (STORM + Red Team) on what RunSmart's engine can become. Garmin stays paused on its own evidence: the app was deactivated and all 9 connections read `reauth_required`.
Active Story: 2026-10-29 beta registration page (`/beta`) on branch `claude/beta-landing-page-b41d9c`, PR #150 open, not merged or deployed; main (with #151) merged in. Needs the founder to set up the Apps Script and two Vercel env vars before registrations save. 2026-10-29 audit-ci fix on branch `fix/ci-audit-advisories-2026-10-29` (PR #151, merged to main as 33dcbc4f, not deployed). It unblocks every open PR, including the beta landing page #150. PR #146 (email-sequence cron disable) and #140 status unchanged from the entries below.
Last Completed Story: 2026-10-29 — **beta registration page built, not deployed.** `/beta` (`v0/app/beta/`) is the one link for LinkedIn outreach: step 1 App Store button (app id 6768297840, plus Apple Smart App Banner), step 2 a 10-field form. `POST /api/beta/register` validates with zod, limits each IP to 5 tries per 10 minutes (own key on the shared limiter), drops honeypot hits with a fake success, then posts the row to a Google Apps Script web app (`BETA_SHEET_WEBHOOK_URL`, `BETA_SHEET_WEBHOOK_SECRET`). Missing env returns 503 "Registration is not open yet". Apps Script source and founder setup: `docs/beta/`. PostHog: `beta_page_viewed`, `beta_app_store_clicked`, `beta_registration_submitted`, no PII. Spec: `docs/specs/2026-10-29-beta-registration-page.md`. Copy approved by the founder in chat 2026-10-29. PR #150. After review: Apps Script opens the sheet by id (Codex P1, web-app runs have no active spreadsheet), honeypot renamed to `rs_hp_field`/`hpField` so autofill cannot drop a real registration, field errors wired with `aria-invalid`/`aria-describedby`; beta events wait for PostHog via the new `whenPosthogReady` in `lib/analytics-identity.ts` (Codex P2: the page view fired before the deferred init and was dropped), with a 10s fallback. Second-model re-review at `02b9d5ac` approved; its 2 follow-ups fixed (the fallback timer now removes its callback from the queue; yes/no questions show their own server error). Merged main (with #151, zod 4.6.7, next 16.4.3): the route needed `z.literal(true, { error })` instead of zod 3 `errorMap`. Full suite on the merged branch: 1491 passed / 2 failed / 2 skipped; both failures (`lib/contextDetector.test.ts` streak milestone, `components/today-screen.test.tsx` Garmin sync) also fail on clean main with the same install, so they are not from #150. CI `security-scan` and `quality-gates` fail on new upstream advisories (DOMPurify and others) against the unchanged lockfile; the docs-only road-to-10k branch fails the same way, so it is not this PR. Fixing it needs dependency bumps and the founder's OK.  Prior entry: 2026-10-29 — **audit-ci unblocked again (founder approved the plan 2026-10-29).** Advisories published after 2026-10-20 failed `security-scan` and `quality-gates` on every branch (PR #150 run 40876621046). Fixes: `next` 16.3.8 -> 16.4.3 (GHSA-2464-fhr4-w9xw and GHSA-673q-mjm6-r5xr, critical unauthenticated RCE; GHSA-p3m5-59mp-jv5r, high; first patched 16.4.1); `dompurify` override `>=3.4.17` (GHSA-cg2g-xh64-v4q7 critical, GHSA-mrv2-3pqr-j5jr high); `vite` 7.3.6 -> 7.3.7 lockfile-only (GHSA-587h-7wmj-h5pm high, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-rq7h-c2jc-7f22); `zod` ^3.25.76 -> ^4.6.7 (GHSA-mrhx-c7xc-m3w5, high, reachable from API request bodies; zod 3 has no fix). The zod 4 migration touched 22 API route files: `error.errors` -> `error.issues` (37), single-arg `z.record(v)` -> `z.record(z.string(), v)` (9), and the hand-built `invalid_enum_value` errors in `performance/{analytics,export}` -> `invalid_value` with `values`. `app/api/**` is excluded from `tsc`, so the breakages were found with a temporary scoped tsconfig over the 32 zod files: zod 3 baseline 45 errors, zod 4 after fixes 33, every remaining one pre-existing at the same line. Codex review found that zod 4 applies `priority`'s `.default(2)` inside `CreateGoalSchema.partial()`, so goal updates without a priority would reset it to 2; fixed in `b42a3105` by overriding `priority` as optional in `UpdateGoalSchema` (no regression test yet). `v0/.audit-ci.jsonc`: added GHSA-qxg6-89mg-rqv8 (vitest dev-only, fix needs vitest 4) next to GHSA-82fw-gwwq-j7x9, both now due 2026-11-30; removed the braces GHSA-vfj7-8cjw-p6xm entry (npm audit no longer reports it). Prior entry: 2026-10-20 — **email-sequence cron disabled on this branch, not deployed.** `/api/cron/email-sequences` called `processEmailSequences()`, which reads the browser-only Dexie store, so every 06:00 UTC run failed with "Database not available". The `0 6 * * *` schedule is removed from `v0/vercel.json`; GET and POST now return 503 `{ disabled: true, reason: 'email_sequences_disabled' }` without importing or running the sequence code. `v0/lib/email/sequences.ts` is unchanged and unreferenced, kept for #140. New `route.test.ts` (3 tests) covers both handlers and asserts the cron is not scheduled. After Codex review, `v0/docs/QUICK-WINS-DEPLOYMENT.md` and `v0/scripts/setup-cron-secret.sh` say the route is disabled, so a 503 there reads as expected. #140's branch is untouched; finishing it needs fail-closed cron auth, RLS/grants on `email_sends`, idempotent delivery, and an eligibility upper bound.  Prior entry: 2026-10-20 — **no hardcoded PostHog key left on main.** `v0/scripts/test-posthog-production.js` fell back to the live project 171597 key when no env var was set; it now reads `NEXT_PUBLIC_POSTHOG_KEY` or `NEXT_PUBLIC_POSTHOG_API_KEY` (same order as `lib/posthog-provider.tsx`) and exits 1 with a clear message when neither is set. The two committed Lighthouse reports (`v0/lighthouse-turbopack-fix.report.report.{json,html}`, 2025-11-24) carried an older key inside PostHog asset URLs; redacted to `phc_REDACTED`. `git grep -E 'phc_[A-Za-z0-9]{12,}'` now finds nothing. No app code or config refactor. Prior entry: 2026-10-16 — **audit-ci unblocked again with a Next patch bump.** New Next.js advisories published after 2026-10-15 failed `security-scan` and `quality-gates` on #143 (run 38921330816): GHSA-cjq9-62q9-8jv4 (high, SSRF in Image Optimization), GHSA-3w37-wq28-93x7, GHSA-4jqv-mc3x-m676, GHSA-f87g-xv8r-7p7x, GHSA-mcj8-r9mp-w47p (moderate, cache poisoning and info disclosure), all `>=16.0.0 <16.3.8`. Fix: `next` pinned to 16.3.8 (founder approved 2026-10-16; 16.4.2 declined as a minor bump with no extra security gain). The braces/micromatch/fast-glob/chokidar/tailwindcss/eslint-config-next findings are all GHSA-vfj7-8cjw-p6xm, already allowlisted 2026-10-07 (braces 3.0.3 is still the latest release). No new allowlist entries. Prior entry: 2026-10-07 — **audit-ci unblocked without a vitest major.** `@capacitor/{core,ios,cli}` ^7.4.3 -> ^7.6.9 (GHSA-rvm3-566m-v7fv, critical); `tinypool` override ^2.1.2 under vitest 3.2.7 (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr, critical; tinypool 2.0 only dropped Node 18); `source-map-js` 1.2.2 lockfile-only (GHSA-68fv-2mgg-jv7q, high); `sharp` ^0.35.5 (GHSA-wq5f-xc86-pv6w, high, published 2026-10-06, after the failing run). No new allowlist entries. The Capacitor iOS project path in `v0/capacitor.config.ts` (`../apps/ios`) does not exist; the shipping iOS app is the native `apps/ios-native` submodule, and the dead `apps/ios-old-old` still pins `capacitor-swift-pm` 7.6.0 (not touched). Prior entry: 2026-09-27 — **P0 hardening Phase 1 landed on production.** #137 (`b039ce4`): `next` 16.3.0 -> 16.3.6 (two critical unauthenticated-RCE advisories), `sharp` -> 0.35.4, lockfile refresh of `@xmldom/xmldom`, `browserslist`, `js-yaml`, `fflate`; two dated allowlist entries in `v0/.audit-ci.jsonc` (maplibre-gl GHSA-jrc7-96c5-q579, vitest GHSA-82fw-gwwq-j7x9), each justified and due for removal by 2026-10-31. Then #133 (`eb3e641`, five debug/test endpoints deleted), #134 (`a5fc18a`, `lib/api-auth.ts` session gate on the OpenAI routes), #135 (`d0fee22`, PostHog identify on login plus one `activated` event), #136 (`254f58a`, project-context matches the code). Each later PR had only a `tasks/progress.md` conflict, resolved to main's version; this entry replaces their four progress narratives. **Known consequence of #134:** the live iOS app (main, 1.1.7) calls `/api/coach/voice-cue` with no token and voice cues default on, so voice cues now fail silently (401, no crash, `VoiceCoachService` returns on non-200) until iOS branch `claude/voice-cue-bearer-token` ships.
Next Recommended Story: **Founder (beta page):** follow `docs/beta/README.md` (Apps Script deploy, then `BETA_SHEET_WEBHOOK_URL` and `BETA_SHEET_WEBHOOK_SECRET` in Vercel), then merge and deploy the beta-page PR and send one test registration. Follow-up: the root layout (`v0/app/layout.tsx`, a client component) hardcodes its own title, canonical and og tags on every page, so each page ships two sets; page tags come first in the HTML. **Done:** audit-ci PR #151 merged 2026-10-29; it changes `next` and `zod`, so check one production API route after the deploy you choose to run. Then: vitest 4.1.12+ upgrade in its own PR to clear both vitest allowlist entries by 2026-11-30; fix `lib/contextDetector.test.ts` streak test, which fails in IST and passes in UTC (CI is UTC). Earlier queue: Founder: approve merging and deploying #146 to stop the daily cron error. #139 closure and the other founder steps remain as recorded below. **Founder:** merge this PR, then close #139 (purpose met, nothing left to port). Then the email-sequence cron PR (stops the daily production crash; #140 stays parked). **Founder:** Story 0, set the OpenAI budget cap. Follow-ups, one PR each: (1) `__tests__/chat-integration.test.ts` "should include request duration" is a timing flake (`setTimeout(200)` then `>= 200`), use fake timers or assert `>= 190`; (2) remove the two audit allowlist entries by 2026-10-31 via maplibre-gl 6 (ESM-only, needs `setWorkerUrl()` plus a served worker file and a browser check of `RouteMap`/`RunMap`) and vitest >= 4.1.11; (3) the Story 2 follow-ups (sign-in prompt for anonymous chat, pre-auth rate limiter, garmin-insights GET IDOR, `withAuthSecurity` presence-only check); (4) gate production deploys on CI.
Estimated Completion: N/A while paused. Credential guard + connection gate (WP-25) and the Internal Test app (WP-26 Step 2) remain the only completed Garmin infrastructure; everything past that stays parked.
Decisions: 2026-06-25 — Training API workout-push feature parked, not built. Founder's call after seeing the Cursor-session spec: building real Garmin workout-push requires Garmin's proprietary Training API contract details, which aren't publicly documented and would require petitioning the same Partner Services team gatekeeping Production approval. Not worth blocking the Gate-4 reply on, and not core to the roadmap at current traffic. Training API will be removed from Developer Portal scope; revisit only once usage volume justifies reopening that conversation with Garmin. `16-WORKOUT-PUSH-PLAN.md` kept as reference, marked parked. 2026-07-02 — Garmin relaunch (commercial app, real-device screenshots, reconnect flow) paused in favor of Resumely's 30-day activation push; see decision doc above.
Blockers: 2026-11-04 — **beta webhook URL is public.** The repo is PUBLIC, and commits on PR #150 (`cc26d4f2`, `3b547c87`) included the live Apps Script deployment ID (the `BETA_SHEET_WEBHOOK_URL` path) in `docs/qa/web-readiness-2026-11-02/release-progress.md` and two screenshots. The branch tip is redacted, but the ID stays in pushed history. The secret was never exposed, so the script still refuses writes; the risk is quota abuse only. Founder decision: make a new Apps Script deployment, put its URL in Vercel `BETA_SHEET_WEBHOOK_URL`, redeploy, and squash-merge #150 so the old commits do not land in main. **No founder action outstanding on the eval track.** The `OPENAI_API_KEY` repo secret was added 2026-07-21 and the plan-generator nightly has passed **30 of its last 30 runs** (2026-07-29 → 2026-08-27, zero failures). The previous "Founder action required — add the repo secret" text stood here for five weeks after it stopped being true and was propagating into the Agentic OS priority board as the highest-scored next action; corrected 2026-08-28. Garmin relaunch work is paused by decision, not blocked on founder action. `GARMIN_TEST_CLIENT_ID` / `GARMIN_TEST_CLIENT_SECRET` remain intentionally absent from production; the WP-26 Internal Test app credentials stay non-production only, per WP-25's credential guard.
Risks: **Materialized, not hypothetical** — all 9 previously-connected users now show `reauth_required`, 0 `connected` (confirmed 2026-07-03, see Last Completed Story). No fix available without either resuming the paused commercial-app track or violating Garmin's Evaluation-tier Terms again. Migration drift remains: production has ~26 applied Supabase migrations with no matching file in v0/supabase/migrations/ (separate cleanup story).
Last Validation: 2026-10-29 (beta page, node_modules symlinked from the ci-audit worktree, Next 16.3.8): `app/api/beta/register/route.test.ts` 11 of 11 passed (valid row, defaults, invalid, LinkedIn lookalike, non-JSON, honeypot, missing env, non-JSON Apps Script reply, rejected secret, network error, rate limit); targeted `tsc` on the new route, test and page exit 0 (the repo tsconfig excludes `app/api/**` and tests); `npm run lint` exit 0 (0 errors, 1657 warnings, unchanged; new files clean); `npx tsc --noEmit` exit 0; `npm run build` exit 0 (`/beta` static, `/api/beta/register` dynamic). Browser check at 375px on a local production build (placeholder Supabase values, a local mock of the Apps Script): page hydrates, no horizontal scroll, `apple-itunes-app` meta present, race date field appears only for the race goal, submit shows the success state, and the mock received all 13 columns with `source=linkedin`, `utm_campaign` from the URL. The local dev server did not hydrate on any page (including `/privacy`), so verification used `next start`. Not deployed.  Prior entry follows. 2026-10-29 (audit-ci fix, clean `npm ci` then the named bumps): `npx audit-ci --moderate --config .audit-ci.jsonc` exit 0 and `npx audit-ci --config .audit-ci.jsonc` exit 0 (only the two allowlisted vitest advisories remain); `npm run lint` 0 errors (1657 warnings, unchanged class); `npx tsc --noEmit` exit 0; vitest 10 CI shards: 1,478 passed, 2 skipped, 1 failed locally (`lib/contextDetector.test.ts` streak, timezone, file untouched) which passes with TZ=UTC (shard 4 re-run 177/177); `npm run build` exit 0 on Next 16.4.3 (webpack). Previous: 2026-10-20 (email-sequence cron disable, node_modules from a clean `npm ci` of the unchanged lockfile, Next 16.3.8): new `app/api/cron/email-sequences/route.test.ts` failed first (3 of 3: route returned 200, cron still scheduled), then 3 of 3 passed; `npx tsc --noEmit` exit 0 (note: `tsconfig.json` excludes `app/api/**` and test files, so this does not type-check the route); `npm run lint` exit 0 (0 errors, 1657 warnings, unchanged); full `npm test -- --run` exit 0, 184 files passed / 1 skipped, 1479 tests passed / 2 skipped / 0 failed (3 more than 2026-10-16, the new file). Not deployed.  Prior entry follows. 2026-10-20 (hardcoded PostHog keys PR, node_modules from a clean `npm ci` of the unchanged lockfile, Next 16.3.8): `git grep -E 'phc_[A-Za-z0-9]{12,}'` no matches; `node --check scripts/test-posthog-production.js` ok; the script with no key set prints the error and exits 1; `npm run lint` exit 0 (0 errors, 1657 warnings, unchanged). The script and the reports are outside lint and vitest scope, so no test was added. Not deployed. Prior entry follows. 2026-10-16 (Next 16.3.8, clean `npm ci` in a worktree under `~/Developer`): `audit-ci --moderate` passed (only the two existing allowlisted advisories remain); `npm run lint` exit 0 (0 errors, 1657 warnings); `npx tsc --noEmit` exit 0; all 10 vitest shards exit 0, 183 files passed / 1 skipped, 1476 tests passed / 2 skipped / 0 failed; `NODE_ENV=production npm run build` exit 0. Not deployed. Prior entry follows. 2026-10-07 (CI audit fix, clean `npm ci` in a worktree under `~/Developer`, Node 22.23.2): `audit-ci` exit 0 at high and `--moderate` (only the two existing allowlisted advisories remain); `npm run lint` exit 0 (0 errors, 1657 warnings); `npx tsc --noEmit` exit 0; `npm run type-check` exit 0; `NODE_ENV=production npm run build` exit 0; all 10 vitest shards exit 0, 183 files passed / 1 skipped, 1476 tests passed / 2 skipped / 0 failed, with tinypool 2.2.0 in use. Prior entry follows. 2026-09-27 (P0 Phase 1, post-merge) — **production probed after deploy `254f58a` became the newest Production deployment:** `GET` `/api/debug-env`, `/api/chat-test`, `/api/test-chat`, `/api/test-onboarding-chat`, `/api/test-openai-direct` all 404; `POST {}` to `/api/chat`, `/api/generate-plan`, `/api/coach/voice-cue`, `/api/run-report`, `/api/chat-simple`, `/api/ai-activity` all 401 `AUTH_REQUIRED`; `/api/onboarding/chat` (anonymous by design) 400 on an empty body; `/` 200, `/api/health` 200, `/landing` 307 to `/` (not touched by these PRs). `main` CI/CD Pipeline success on `254f58a` and `d0fee22`. #137 pre-merge, run off iCloud in a scratch clone: `audit-ci` pass at high and `--moderate`, `npx tsc --noEmit` 0 errors, `npm run lint` exit 0 (1663 warnings, 0 errors), `NODE_ENV=production npm run build` exit 0; full vitest not run locally, CI ran it (pass on the PR). **Deploy race observed:** `b039ce4`'s Production deployment finished at 14:12Z, after `eb3e641`'s at 14:07Z, so production briefly served the pre-#133 code; it resolved when `254f58a` deployed. Prior entry follows. 2026-09-27 (P0 Story 1) — `npx tsc --noEmit` exit 0; `NODE_ENV=production npm run build` exit 0 with none of the five routes in the route table; `npm run lint` exit 0 (0 errors, 1657 pre-existing warnings). Environment note: the main checkout's `v0/node_modules` has Next 14.2.35 installed against a lockfile pinning 16.3.0, so `next build --webpack` fails there with "unknown option"; this run used a clean `npm ci` of the unchanged lockfile outside `~/Documents`. Timings were taken with a simulator `mediaanalysisd` at ~675% CPU and are not a baseline. Prior entry follows. 2026-09-19 — **`npx tsc --noEmit` exit 0 with zero errors (35s) and `npm run lint` exit 0** (warnings only, all pre-existing), after removing 45 iCloud sync conflict-copies from `node_modules/@types/`. Before that cleanup tsc ran 50+ minutes and exited 2 with 45 `TS2688: Cannot find type definition file for 'babel__core 2'`-style errors — phantom `<package> 2`/`<package> 3` directories that TypeScript auto-includes and cannot resolve. `find node_modules/@types -maxdepth 1 -type d -regex '.* [0-9]+$' -print0 | xargs -0 rm -rf` is the fix; 1,286 such conflict-copies exist across all of `v0/node_modules`, and `npm ci` is the clean full remedy. `node_modules` is gitignored so this is not captured in any commit — re-run the find before investigating a build failure of this shape. **Separately, the full `vitest run` is NOT green: 4 files failed, 2 tests failed, 1 unhandled error; 1400 passed / 2 skipped across 179 files, 3436s.** This supersedes the 2026-08-08 "1418 passed / 0 failed" claim later in this line, which no longer holds. Breakdown: (1) `lib/userInsightService.test.ts` asserted a fixed millisecond delta against `setDate()` calendar math and failed by exactly one hour because now + 8 weeks crosses the end of Israel Daylight Time on 2026-10-25 — production logic is correct, the test was wrong, **fixed in this commit** (18/18 pass, 2.51s); lesson recorded in `tasks/lessons.md`. (2) `lib/habitAnalytics.test.ts` and `lib/reminderService.test.ts` both died at module load with `[vitest-worker]: Timeout calling "fetch"/"resolveId"` on `dexie` and `posthog-js`, not on any assertion. (3) `lib/integrations/garmin/service.test.ts` timed out at the 5000ms `testTimeout`. Those last three are consistent with the documented File Provider content-read stalls under `~/Documents` (`collect` alone took 4918s) and are why the 2026-08-30 guidance to move node repos off the synced path stands. **Measurement hygiene:** do not read a slow or timing-out suite as a code defect before checking the machine is otherwise idle — a 2788s two-file run earlier in this session was contamination from two concurrent full-suite runs, and a clean control run of those same two files is 15.77s, 31 passed, 0 failed. `~/Documents` IS iCloud-managed (`defaults read com.apple.finder FXICloudDriveDesktop` returns 1); do not re-derive the opposite from an inode comparison, which is invalid under Desktop & Documents sync. Prior entry follows. 2026-08-28 — **eval track only**: `gh secret list` shows `OPENAI_API_KEY` present since 2026-07-21T12:07:55Z, and `gh run list --workflow=eval-plan-nightly.yml --limit 30` returns 30 of 30 `success` (2026-07-29 → 2026-08-27). Nothing else in this file was re-verified on that date. 2026-08-08 — **full vitest suite 1418 passed / 0 failed / 2 skipped (179 files), exit 0** — the first fully green run since 2026-07-10. `npm run lint` exit 0; `npx tsc --noEmit` exit 0; `NODE_ENV=production npm run build` exit 0; `audit-ci` passes at BOTH the `high` and `--moderate` thresholds with a zero-entry allowlist; `npm audit` 4 low, 0 moderate/high/critical. The activation-loop fix was verified across all 7 weekdays. Live production smoke test on `www.runsmart-ai.com` after the WP-72 merges: `/`, `/landing`, `/challenges/start-running`, `/api/og`, `/weekly/2026-W12` all HTTP 200 on Next 16, and `/api/ai-activity` rejects malformed input with a clean JSON 500. 2026-07-03 — see Last Completed Story for that day's checks. 2026-07-02 — credential-guard focused tests passed, 13 tests. Connection-gate focused Garmin suite passed, 36 tests; `npm run type-check` passed; targeted `npx eslint` on changed TS/TSX files exited 0 with 14 existing warnings in `components/device-connection-screen.tsx` and `components/profile-screen.tsx`. Read-only Vercel production env listing confirmed no `GARMIN_TEST_CLIENT_ID` / `GARMIN_TEST_CLIENT_SECRET`, no `GARMIN_CONNECT_ENABLED`, and no production env rotation.
Latest QA Report: PR #101 — CodeRabbit found 2 real correctness issues + 1 doc-accuracy issue + 1 deferred nitpick (DB-level CHECK constraints, reasonable to skip since app-level clamping already enforces 0-100 and columns are already live); all addressed before merge.

<!--
Seeded 2026-06-12 per Agentic OS MANUAL.md "How to make a project reach High confidence"
(open decision in Agentic OS tasks/progress.md, approved by founder 2026-06-12).
The app lives in v0/ — run lint/type-check/test from there. Keep the keyed block above
current after each significant validation; the Agentic OS refresh parser reads it.

Note found during seeding: v0/node_modules was inconsistent with package-lock.json
(eslint-scope missing, lint crashed). Fixed with npm ci on 2026-06-12. If lint crashes
with "Cannot find module", run npm ci in v0/ first.
-->
Last Updated: 2026-10-29
