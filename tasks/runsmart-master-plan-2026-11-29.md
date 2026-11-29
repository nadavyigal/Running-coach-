# Master plan: data in, honest numbers, strength, coach, free tier

Date: 2026-11-29. Stage 0 output. Docs only.
Verified at: web `origin/main` @ `146cb463`, iOS `origin/main` @ `af21bea` (both unchanged since the #194 spec).
Paths: web paths are under `v0/`; iOS paths are under `IOS RunSmart app/` unless they start with `supabase/` (iOS repo root).
Companion spec: `specs/runsmart-workout-sync.md` (Garmin 3c/3b/3a detail, HealthKit Phase 1b, Phase 2-4).

Migration freeze: production migrations are frozen (iOS `tasks/todo.md`, "2026-11-16 Coach Mode rollout"). We may write migration files; Nadav applies them. "Freeze blocks" below means the code can be written but cannot go live until Nadav applies the file.

---

## 1. Corrections to the Stage 0 brief

| Brief said | Code says |
|---|---|
| Web "PMC" uses 7d/28d **sums** | 7d/28d **rolling means** of daily HR load: `lib/garminAcwr.ts:218-219` (`mean(dailyLoads7d)`, `mean(dailyLoads28d)`). Still not an EWMA CTL/ATL/TSB. `app/api/garmin/pmc/route.ts:45-64` maps them to `atl`/`ctl` and `tsb = ctl - atl`. |
| "No PR has implemented 3a/3b/3c" | True, but draft #148 (2026-10-30) already contains a Starter access policy for 3c's files. Decision D1. |
| GPS points belong in `telemetry_json.records` where the iOS map reads them | The iOS map reads the `garmin_activity_points` view (`Services/Garmin/GarminBridge.swift:320-345`), described as a view over `telemetry_json` (iOS `supabase/migrations/20260611120000_garmin_activity_points_rls.sql:4-6`). The view DDL is in neither repo, so the `records` key is unverified. Stage 1 confirms it read-only first. |
| iOS has no StoreKit code | No purchase code. `Core/AppStoreReviewPrompt.swift:1,18` imports StoreKit only for the review prompt. |

---

## 2. Item map

Columns: what exists / what is missing / depends on / migration (freeze?) / risk / size (S < 1 day, M 1-3 days, L > 3 days).

### 2.1 Garmin Starter fixes (Stage 1)

| Item | Exists (file:line) | Missing | Depends on | Migration | Risk | Size |
|---|---|---|---|---|---|---|
| 3c no backfill/pull | Backfill on connect `app/api/devices/garmin/callback/route.ts:261`; job `lib/integrations/garmin/service.ts:717-747` (30 days, `:40-42`); pulls `app/api/devices/garmin/sync/route.ts:466,508,550`; `app/api/devices/garmin/backfill/route.ts:37-96`; sleep `app/api/devices/garmin/sleep/route.ts:89,211`; cron `vercel.json` + `app/api/cron/garmin-nightly/route.ts:39-70`; client `lib/integrations/garmin/client.ts:325-345` | A Starter push-only guard in front of each caller; tests | D1 (#148 overlap); conflicts with #191 in callback/sync routes | No | Tier 2 (user data). Low runtime risk: Garmin is gated off | M |
| 3b nested `summary` | Parser `lib/integrations/garmin/client.ts:184-231` reads top level only (start time `:191-199`) | `summary` fallback; fixtures | none | No | Tier 2. Wrong mapping could store bad runs; fixtures cover it | S |
| 3b GPS points | `garmin_activities.telemetry_json` column (web `supabase/migrations/013_garmin_activity_telemetry.sql:12`); import never writes it (`lib/integrations/garmin/importGarminActivity.ts:69-90`) | Map samples to `telemetry_json.records` | Read-only check of the `garmin_activity_points` view (D9) | No | Tier 2 | S |
| 3a-web verifier | Verifier inside signed, readable state `app/api/devices/garmin/oauth-state.ts:12,19-25,87-96`; crypto helper `app/api/devices/garmin/token-crypto.ts` | Encrypt or store server-side (D4) | none | No if encrypted (recommended); yes if a new table (freeze blocks) | Tier 2 (sign-in). Use Opus | M |
| 3a-web callback + AASA | `app/garmin/callback/page.tsx` (no native branch); `public/.well-known/apple-app-site-association` (applinks `/auth/*` only, no `webcredentials`) | Native branch; `webcredentials` + `/garmin/callback` | 3a-web verifier | No | Tier 2. Must deploy before 3a-iOS ships | S |
| 3a-iOS | `Services/Garmin/GarminBridge.swift:11-12` (`runsmart://garmin/callback`), session `:50-53`; target 17.0 (`IOS RunSmart app.xcodeproj/project.pbxproj:409`) | HTTPS redirect on 17.4+, fallback on 17.0-17.3 (D3); XCTest | 3a-web deployed | No | Tier 2 (sign-in) | M |
| Prerequisites #191, key swap, #190, #174 / iOS #243, #148 | All draft and open (checked 2026-11-29) | Nadav's merges and key swap | Order: #191 → key → #190 → unpause → #148 | #174 / #243 carry a pause migration (not applied) | Tier 2 | Nadav |

### 2.2 HealthKit background (Stage 2)

| Exists | Missing | Migration | Risk | Size |
|---|---|---|---|---|
| Manual sync only: `importHealthData(lookbackDays: 180, limit: 100)` `Services/HealthKit/HealthKitSyncService.swift:426`; route `:767`; daily snapshot `:779`; attribution rule `:363-366`; app delegate exists `App/RunSmartAppDelegate.swift:11` (`IOS_RunSmart_appApp.swift:13`); entitlements `RunSmart.entitlements:16` (no background-delivery key); dedupe `Services/ActivityConsolidationService.swift:67-81`. No `HKObserverQuery`, `enableBackgroundDelivery`, `HKAnchoredObjectQuery` or `sourceRevision` anywhere. | Everything in spec Section 2. Portal step: enable HealthKit background delivery on App ID `com.runsmart.lite` (team `8VC4R5M425`) and regenerate the profile (Nadav). | No | Tier 1/2 (health data stays on device). Background delivery only provable on a device | L |

### 2.3 Honest numbers and analytics (Stages 3-4)

| Item | Exists (file:line) | Missing | Migration | Risk | Size |
|---|---|---|---|---|---|
| Fake zone % | `Features/Analytics/ZoneAnalysisView.swift:5-9` hard-codes 18/46/22/11/3; shown from `Features/Secondary/SecondaryFlowView.swift:331` | Personal zones from real data or an empty state | No | User-facing false data today (hard rule 7) | S |
| Readiness | `Services/Supabase/SupabaseRunSmartServices.swift:46-56`: Garmin body battery, else `healthReadiness` (base 65, fixed thresholds, `:589-601`), else `72 + weekly km` with no health input (`:54`) | Remove the `:54` fallback (empty state); replace fixed thresholds with personal baselines | No | False data today | S (fallback) / M (baselines) |
| Web PMC | `app/api/garmin/pmc/route.ts:45-64` reads `training_derived_metrics` (`acute_load_7d`, `chronic_load_28d`); chart `components/performance-management-chart.tsx:47`; Garmin-only | EWMA CTL/ATL/TSB for every source, or honest relabel until inputs exist | No if computed on read; yes if stored (freeze blocks) | Misleading label today | M |
| Two load models | iOS session-RPE `Services/TrainingLoadCalculator.swift:34-45`, UI `Features/TrainingLoad/TrainingLoadView.swift`, `TrainingLoadPresentation.swift`; web HR load `lib/garminAcwr.ts:181-230`, worker `lib/server/garmin-derive-worker.ts:237-257` | One model or a defined mapping (D6) | Depends on D8 | Two numbers for one athlete | L |
| Web zone math | `lib/heartRateZones.ts`, `lib/hrZoneUtils.ts`, `lib/pace-zones.ts` (Dexie types from `lib/db.ts`) | Server/iOS equivalents | No | Low | M |
| Debrief inputs | iOS on-device `Services/Coach/OnDeviceDebriefGenerator.swift`; cloud `supabase/functions/coach_message/coach_prompts.ts` (`RUN_DEBRIEF_SYSTEM_PROMPT`), eval `prompt_eval_live.ts` | Real metric values + "only explain metrics present" | No | Prompt regressions; eval gate. Edge deploy is Nadav's | M |

### 2.4 Strength and mobility (Stage 5)

| Exists | Missing | Migration | Size |
|---|---|---|---|
| `WorkoutKind.strength` (`Models/RunSmartModels.swift:49,59`); no structured steps for it (`Services/StructuredWorkoutFactory.swift:147` returns nil); plan import maps "strength" (`Services/Supabase/TrainingPlanRepository.swift:143,1211,1302`); flex week can move it (`supabase/functions/coach_message/flex_week.ts:83`); one mobility hint string (`RunSmartModels.swift:272`). Web `lib/planGenerator.ts` has no strength sessions. | A placement rule (1-2x/week, lighter in taper/race week, never the day before a key workout), original session content, a session view, safety line, coach visibility | Probably no (kind already round-trips). Confirm in Stage 5 | M-L |

### 2.5 Coach Mode (Stage 6)

| Exists | Missing | Migration | Size |
|---|---|---|---|
| Flag: `Services/Coach/CoachModeService.swift:5,16` (Debug `-enable-coach-mode`; Release off), hooks `App/RunSmartLiteAppShell.swift:874`. Read RPCs migration `20261117164500_coach_read_rpcs.sql` (not applied per iOS todo). Locks `20261127100000_coach_workout_locks.sql`, `20261127110000_coach_plan_locks.sql` (not applied). Open Coach items in iOS `tasks/todo.md` (Stories 1.3, 1.8, 2.2, 2.3, 6.1, 6.4) and web C8.1b next. | Synced runs with source, honest load trend, strength adherence, coach add/adjust strength | Yes for new RPC fields (Opus; freeze blocks) | M |

### 2.6 Free tier and paywall (Stage 7)

| Exists | Missing | Migration | Size |
|---|---|---|---|
| Web `lib/subscriptionGates.ts:7-13` (`ProFeature`: smart/recovery recommendations, advanced analytics, personalized coaching, unlimited plans), used by `app/api/goals/recommendations/route.ts`, `app/api/recovery/recommendations/route.ts`. iOS: none. | Design doc first; StoreKit 2, entitlement source of truth, restore, events | Likely (server entitlement record); freeze blocks | L |

---

## 3. Stage order

Kept as given, with one addition backed by evidence:

| # | Stage | Why here |
|---|---|---|
| 0 | Audit + plan (this) | Done |
| 1 | Garmin 3c → 3b → 3a-web → 3a-iOS | Every connect fires a failing backfill today; order fixed by deploy dependency |
| **1.5 (new, proposed)** | Honest-numbers quick fix: zone view empty state, remove the `72 + weekly km` readiness fallback, relabel web "PMC" until real CTL/ATL/TSB exists | `ZoneAnalysisView.swift:5-9` and `SupabaseRunSmartServices.swift:54` show invented numbers to users now (hard rule 7). No dependency on Stages 1-4 or on any decision. Two small PRs (iOS, web). The full model work stays in Stage 4 |
| 2 | HealthKit background | Independent of Stage 1 files; can run in parallel with Stage 1 web PRs |
| 3 | Analytics spec | Needs Stage 1-2 data facts |
| 4 | Honest load + slice 1 | Needs D6-D8 |
| 5 | Strength & mobility | Needs plan placement only; independent of 3-4 |
| 6 | Coach leverage | Uses 1-5; coordinates with open Coach stories |
| 7 | Free tier | Design needs the analytics and strength features defined |

---

## 4. Decisions for Nadav

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Land 3c given draft #148 | A. small new 3c PR reusing #148's access policy; B. rebase #148 whole; C. close #148 | **A**: smallest change that stops failing calls; #148 lifecycle stays a prerequisite |
| D2 | Approve Stage 1.5 honest-numbers quick fix | A. add it before Stage 2; B. leave it in Stage 4 | **A**: false numbers are live; 2 small PRs |
| D3 | 3a fallback on iOS 17.0-17.3 | A. Garmin always redirects to the HTTPS callback page; on 17.0-17.3 that page relays `code` + `state` to `runsmart://garmin/callback`, which the existing session catches (no Garmin registration change); B. raise min iOS to 17.4 | **A**: acceptance requires 17.0 support; B drops users, your call |
| D4 | Where the PKCE verifier lives | A. AES-GCM encrypt it inside `state` with the existing key; B. server-side row keyed by nonce | **A**: no migration, so the freeze does not block it |
| D5 | Duplicate winner (spec 6.1) | Richest / fixed priority / first arrival / user picks | First arrival keeps the id, richest value per field |
| D6 | Official load model (Stage 3) | rTSS-like / hrTSS-like / session-RPE / hybrid | Preliminary: hybrid, HR-based when HR exists, session-RPE otherwise, one shared scale. Final call after the Stage 3 spec |
| D7 | Threshold anchor | Threshold pace / threshold HR | Preliminary: threshold HR (most runners have HR; pace breaks on hills/trails). Stage 3 decides |
| D8 | Compute location | Device / server / both | Preliminary: server for history and coach views, device mirror for offline. Stage 3 decides |
| D9 | Allow a read-only query of the `garmin_activity_points` view DDL | Yes, I run `select pg_get_viewdef(...)` read-only / you run it | Yes: 3b cannot be proven correct without it |
| D10 | Health stream consent (spec 6.2) | A-D | B: one switch, default off |
| D11 | Neutral metric names (TSS, NP are trademarks) | Pick names in Stage 3 | Stage 3 proposes 2-3 per metric |
| D12 | Paywall design (Stage 7) | After design doc | Placeholders only for price, product ids, trial |

---

## 5. Blocked by the freeze or by Nadav's prerequisites

| Blocked item | Blocker |
|---|---|
| Garmin live in production | #191 → key swap → #190 → unpause → #148 (Nadav); `GARMIN_CONNECT_ENABLED` off |
| 3a-iOS release | 3a-web deployed to production (Nadav's deploy) |
| 3b correctness proof | D9 view check |
| Stage 2 on devices | App ID background-delivery capability + new profile (Nadav, portal) |
| Stored metrics (Stage 4 if server-stored) | Freeze |
| Coach RPC changes (Stage 6) | Freeze; also unapplied coach read RPCs and locks (Batch C) |
| Server entitlements (Stage 7) | Freeze |
| Spec Phase 2 (`incoming_workouts`), Phase 3, Phase 4 | Freeze + D5 + D10; Phase 3 needs Starter approval. Deferred |

---

## 6. Verified but not checked this session

- Live Supabase (applied migrations, current key), Vercel env, and the Garmin portal registration. All state above comes from repo files and `gh pr view`.
- Share of users on iOS 17.0-17.3 (matters for D3). I don't know it.
