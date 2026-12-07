# RunSmart workout sync: Garmin, Apple Health and future devices

Date: 2026-11-29. Status: plan only. No production code, no migrations.
Repos read at: iOS `nadavyigal/IOS-runsmart-light-app-` `origin/main` @ `af21bea`, web `nadavyigal/Running-coach-` `origin/main` @ `146cb463`.
Revised 2026-11-29 (Stage 0): Section 1 rewritten with the real Garmin 3c/3b/3a definitions (re-verified at the same SHAs), production prerequisites split out, both Codex P2 findings fixed (`canonical_run_id` is bigint; Garmin deletion covers canonical runs and derived fields). `HealthKitSyncService.swift` below means `IOS RunSmart app/Services/HealthKit/HealthKitSyncService.swift`.

Objective: get every completed run into RunSmart automatically, once, with its source known, from Garmin, Apple Health and later devices.

---

## 0. Brief check: what the code actually says

The brief was mostly right about sync timing and wrong about what HealthKit reads.

| # | Brief said | Verdict | Evidence |
|---|---|---|---|
| 1 | HealthKit sync is manual only: no `HKObserverQuery`, no background delivery, no anchored queries, no background-delivery entitlement | **Confirmed**, one nuance | No `HKObserverQuery`, `enableBackgroundDelivery` or `HKAnchoredObjectQuery` anywhere in the iOS app. `RunSmart.entitlements` has `com.apple.developer.healthkit` but not `com.apple.developer.healthkit.background-delivery`. Sync runs from `syncHealthData()` (`IOS RunSmart app/Services/Supabase/SupabaseRunSmartServices.swift:1159`), called on connect and on manual sync (`:1027`, `:1096`). Nuance: every sync re-reads the last **180 days, max 100 workouts** with `HKSampleQuery` (`HealthKitSyncService.swift:426`, `:686`), then dedupes locally. It is a full rescan, not incremental. |
| 2 | Only average HR is read. No HR stream, HRV, resting HR, sleep or VO2max | **Partly wrong** | Per workout: only average HR (`HKStatisticsQuery .discreteAverage`, `HealthKitSyncService.swift:732`). No HR stream, confirmed. But the **route is read** (`HKWorkoutRouteQuery`, `:767`). Daily: resting HR, HRV (SDNN), sleep, steps and active energy **are read** for today (`readDailySnapshot`, `:779`) and HRV/resting HR feed readiness. VO2max: not read, confirmed. Not read either: cadence, power, elevation as samples, `HKWorkoutEvent` laps/pauses. |
| 3 | HealthKit workouts don't store the source app, so a Garmin run via Apple Health can't be identified | **Confirmed** | `HealthKitWorkoutSnapshot` (`HealthKitSyncService.swift:186`) has no `sourceRevision` or device field. The run row stores `source_provider = 'healthkit'` (`RunWorkoutLink.swift:23`). There is also a written decision (2026-06-22, `HealthKitSyncService.swift:363-366`): data from HealthKit is attributed to "Apple Health", never "Garmin", even if a Garmin watch made it. Storing the bundle id is fine; **showing "Garmin" for it is not**. |
| 4 | `runs` is unique per source only: cross-source duplicates possible, no telemetry column | **Confirmed, with two nuances** | Unique index `idx_runs_source_provider_activity_unique` on `runs(source_provider, source_activity_id)` (`v0/supabase/migrations/20260310110000_garmin_auto_sync_pipeline.sql:147`). It is global, not per user. A Garmin run that arrives both by Garmin push and via Apple Health becomes two rows. Nuance A: the iOS app already merges these **on the device for display** (`ActivityConsolidationService.swift:67`: same day, start within 30 min, distance within 8 to 10 %, duration within 10 to 15 %), but the server keeps both rows, so web, coach views and load maths can double count. Nuance B: `runs` has no telemetry column, true, but `runs` already has `source_external_id` and `source_payload_ref`, and `garmin_activities.telemetry_json` exists (`013_garmin_activity_telemetry.sql`). |
| 5 | Garmin fixes 3a, 3b and 3c are still open | **Confirmed** (definitions from the Garmin Starter audit of 2026-11-22, supplied by the founder) | All three are still open on main. No PR implements them. Draft #148 (2026-10-30) overlaps 3c's files but is not merged. Evidence per fix in Section 1. |

Two facts the brief did not mention:
- **Garmin is switched off in production right now.** The worker cron fails every run with "Unregistered API key" (iOS #243, web #174, #190), and #191 turns off 20 Garmin client routes until they have session checks. These are production prerequisites (Section 1.4), separate from 3a/3b/3c.
- **There is no server-side AI debrief trigger.** The post-run debrief is on the device (iOS #237, opt-in Apple Intelligence). A server trigger in Phase 2 is new work, not a rewire.

---

## 1. Phase 1a: Garmin Starter fixes 3c, 3b, 3a

Definitions come from the Garmin Starter audit (2026-11-22). Re-verified on web `origin/main` @ `146cb463` and iOS `origin/main` @ `af21bea`. Paths below are under `v0/` (web) or `IOS RunSmart app/` (iOS).

### 3c. Stop Starter-incompatible backfill and pull calls

- **Problem:** the Starter tier gets Activity push only. It has no backfill and no pull (Section 4). The code still fires both, so these calls always fail:
  - On connect: `app/api/devices/garmin/callback/route.ts:261` calls `enqueueGarminBackfillJob`. The job runs `processBackfillJob` (`lib/integrations/garmin/service.ts:717-747`), which calls `fetchActivitiesInRange({ mode: 'backfill' })` for a 30-day window (`service.ts:40-42`, `:726-731`).
  - Manual Sync: `app/api/devices/garmin/sync/route.ts` pulls `/wellness-api/rest/activities`, `/sleeps`, `/dailies` and their `/backfill/` variants (`:466`, `:508`, `:550`). The explicit route `app/api/devices/garmin/backfill/route.ts:37-96` does the same.
  - Nightly: `vercel.json` schedules `/api/cron/garmin-nightly` at 03:00. It enqueues a 7-day pull per connected user, or runs `runGarminSyncForUser` inline when the queue is down (`app/api/cron/garmin-nightly/route.ts:39-70`). The client pull lives in `lib/integrations/garmin/client.ts:325-345`.
- **Fix:** one access-policy check (Starter = push only) in front of every caller above. Connect no longer enqueues a backfill. Manual Sync drains already-pushed data and refreshes status, and makes no Garmin pull. The nightly cron becomes a no-op for Starter. The sleep route (`app/api/devices/garmin/sleep/route.ts:89`, `:211`) gets the same guard. Copy never promises history import.
- **Overlap:** draft #148 (`codex/garmin-commercial-readiness-2026-10-25`, last updated 2026-10-30) already adds `lib/garmin/access-policy.ts` and touches the same files. It predates #190/#191. Decision G1 in Section 6.3: reuse #148's policy module in a fresh, smaller 3c PR (recommended), or rebase #148 whole.
- **Done when:** tests prove connect, manual sync, the backfill route and the nightly cron make zero Garmin pull/backfill requests when the policy is Starter.

### 3b. Parse nested `summary` and write GPS points

- **Problem 1, runs dropped:** Activity Details payloads keep start time, activity type and distance inside a nested `summary` object. `mapGarminPayloadToNormalizedActivity` (`lib/integrations/garmin/client.ts:184-231`) reads only the top level: start time at `:191-199` returns `null` when the top level has none, so the run is silently dropped. Distance (`:201`) and type (`extractActivityTypeKey`) also read the top level only.
- **Problem 2, no map:** `importGarminActivity` upserts `garmin_activities` without `telemetry_json` (`lib/integrations/garmin/importGarminActivity.ts:69-90`). The iOS map reads `garmin_activity_points` (`Services/Garmin/GarminBridge.swift:320-345`), which is a production view over `garmin_activities.telemetry_json` (iOS `supabase/migrations/20260611120000_garmin_activity_points_rls.sql:4-6`). The view's own DDL is not in either repo; Stage 1 must confirm with a read-only query that the view reads `telemetry_json.records` before it writes that shape.
- **Fix:** read `payload.summary` as a fallback for start time, type, distance, duration, HR and speed (top level wins when both exist). Map `samples` with lat/lon into `telemetry_json.records` (sequence, lat, lon, timestamp, altitude) when present; leave `{}` when absent.
- **Done when:** a vitest fixture whose start time, type and distance exist only in `summary` produces a stored run; a fixture with GPS samples produces `telemetry_json.records` of the same length; existing `importGarminActivity.test.ts` and `mapGarminActivityToRun.test.ts` still pass.

### 3a. HTTPS redirect, iOS fallback, PKCE verifier off the wire

- **Problem 1, redirect mismatch:** iOS sends `runsmart://garmin/callback` (`Services/Garmin/GarminBridge.swift:11-12`, used at `:167-172`). The Garmin app registration uses `https://www.runsmart-ai.com/garmin/callback`, so Garmin rejects the iOS request. (The registered value is from the audit; I cannot see the Garmin portal.)
- **Problem 2, iOS version:** an HTTPS callback in `ASWebAuthenticationSession` needs `ASWebAuthenticationSession.Callback.https(host:path:)`, iOS 17.4+. The app's deployment target is 17.0 (`IOS RunSmart app.xcodeproj/project.pbxproj:409`). 17.0-17.3 needs a fallback.
- **Problem 3, security:** the OAuth `state` carries the PKCE `codeVerifier` inside a base64url JSON payload that is HMAC-signed, not encrypted (`app/api/devices/garmin/oauth-state.ts:12`, `:19-25`, `:87-96`). Anyone who sees the URL can read the verifier. The comment at `:12` ("never sent to browser") is wrong.
- **Problem 4, web side not ready:** `app/garmin/callback/page.tsx` has no native-app branch, and `public/.well-known/apple-app-site-association` lists only `/auth/callback*` and `/auth/update-password` under `applinks`, with no `webcredentials` and no `/garmin/callback`.
- **Fix, 3a-web (ships first):** keep the verifier server-side (a short-lived row keyed by the state nonce, or AES-GCM encrypt it with the existing token-crypto helper `app/api/devices/garmin/token-crypto.ts`), so `state` holds only a nonce and signature. Add a native branch to the callback page that hands `code` + `state` back to the app. Add `webcredentials` and the `/garmin/callback` path to the AASA file.
- **Fix, 3a-iOS (ships after 3a-web is deployed):** use the HTTPS redirect. On iOS 17.4+ use `.https(host:path:)`. On 17.0-17.3 Garmin still redirects to the HTTPS callback page, and the page's native branch relays `code` + `state` to `runsmart://garmin/callback`, which the session catches with the existing `runsmart` scheme. Garmin only ever sees the registered HTTPS redirect. A test for each branch.
- **Done when:** the callback matches the registered HTTPS redirect; a test proves `state` decodes to no verifier; iOS tests cover 17.4+ and the 17.0-17.3 fallback. `GARMIN_CONNECT_ENABLED` stays off in production.

Order: **3c → 3b → 3a-web → 3a-iOS.** 3c first because every connect today fires a failing backfill. 3a-web must be deployed before 3a-iOS ships.

### 1.4 Garmin production prerequisites (Nadav, not 3a/3b/3c)

These are real and block Garmin in production, but they are merges and a key swap, not the Starter fixes:

| Item | State (2026-11-29) | What Nadav does |
|---|---|---|
| #191 Garmin client routes without session checks | Draft, open | Review and merge first (memory: do not swap the key before #191 merges). Then routes reopen one at a time with `getUser()` + owner check. |
| Service key swap | Vercel `running-coach` `SUPABASE_SERVICE_ROLE_KEY` is not a Run-Smart key, so `claim_garmin_import_jobs` fails | After #191: create a Run-Smart `sb_secret_` key, set it in Vercel, redeploy (runbook iOS `docs/runbooks/2026-11-22-garmin-worker-500.md`). |
| #190 worker fail-soft | Draft, open | Merge so a rejected key returns 200 `skipped`, not 500. |
| #174 (web) / iOS #243 cron pause | Both draft, open; migration not applied | Decide pause vs unpause once the key works. |
| #148 webhook and permission lifecycle | Draft since 2026-10-30, open | Rebase on main; see decision G1 for the overlap with 3c. Durable receipt (`after()` is not durable) and the 4.5 MB body limit remain open inside it. |

Live Supabase/Vercel state was not checked this session.

---

## 2. Phase 1b: HealthKit background ingestion (iOS)

### 2.1 Entitlement and capability
- Add `com.apple.developer.healthkit.background-delivery` = `true` to `RunSmart.entitlements`, and enable it on the App ID in the developer portal (regenerate the profile).
- No new Info.plist key. The existing `NSHealthShareUsageDescription` already covers workouts, routes and heart rate.

### 2.2 Wake-up: `HKObserverQuery` + background delivery
- At app launch (in `application(_:didFinishLaunchingWithOptions:)`, before the first frame; observer queries must be registered on every launch), if Health is connected:
  - `store.enableBackgroundDelivery(for: .workoutType(), frequency: .immediate)`.
  - Register one `HKObserverQuery` on `HKObjectType.workoutType()`.
- In the observer handler: start the anchored fetch (2.3), then **always** call the `completionHandler`, also on error. If it is not called, iOS backs off and stops waking the app.
- Expected reality: "immediate" for workouts means minutes after the workout is saved to Health, and only when the phone is unlocked or soon after. Garmin Connect writes to Health when its own app syncs, so a Garmin run arrives after Garmin Connect syncs, not after the watch stops.
- Budget: the background window is about 30 s. The fetch must finish or save its anchor in time. Upload is a `URLSession` background task, not inline.

### 2.3 New workouts: `HKAnchoredObjectQuery`
- Replace the 180-day rescan with an anchored query on `workoutType()` filtered to `.running`.
- Store the `HKQueryAnchor` (NSKeyedArchiver data) per signed-in user in the existing local store (`RunSmartLocalStore`), keyed `healthkit.workoutAnchor.<authUserID>`. Save the anchor **only after** the batch is staged locally (`stageHealthImport`), so a crash re-delivers instead of losing workouts.
- First run after the update: anchor is nil, so the query returns history. Cap that first pass at the current 180 days / 100 workouts to keep today's behaviour.
- Deleted objects: the anchored query also returns `HKDeletedObject`s. Mark the matching local run hidden (existing `isRunHidden` path) and do not delete the server row in Phase 1; log it.
- Keep the manual "Sync now" button. It runs the same anchored fetch.

### 2.4 Source identification: `sourceRevision`
Per workout, capture into `HealthKitWorkoutSnapshot` and the local `RecordedRun`:
- `source_bundle_id` = `workout.sourceRevision.source.bundleIdentifier` (for example `com.garmin.connect.mobile`, `com.apple.health.<UUID>` for Apple Watch, `com.strava.stravaride`, or RunSmart's own id).
- `source_name` = `workout.sourceRevision.source.name`.
- `device_name`, `device_model`, `device_manufacturer` = `workout.device?.name/model/manufacturer`.
- `product_type` = `workout.sourceRevision.productType` (for example `Watch7,1`).
- A `source_app` classification, computed on device: `apple_watch`, `garmin_connect`, `strava`, `runsmart`, `other`. Bundle-id prefix list lives in one Swift enum with a test per known id.

Attribution rule stays as decided on 2026-06-22: the UI says "Apple Health". The classification is for dedupe and analytics only. Do not show a Garmin logo or the word Garmin for a HealthKit row.

Upload: in Phase 1 there is no new column (migration freeze). Send `source_app` and the raw source fields inside the run insert only once Phase 2 lands. Until then, keep them local and in analytics events (`healthkit_workout_imported { source_app }`), which tells us how many Garmin users already sync via Health.

### 2.5 HR stream and route
- **Route:** already read. Keep `HKWorkoutRouteQuery`. Move it out of the background path when the budget is tight: import summary first, fetch route on next foreground.
- **HR stream:** `HKQuantitySeriesSampleQuery` (iOS 13+) on `.heartRate` with `predicateForObjects(from: workout)`. Store as `[(offsetSeconds, bpm)]`, downsampled to 5 s for runs over 2 h. Compute and keep max HR, time in zones (zones from the profile), and HR drift. Only the summary goes to the server in Phase 1; the stream stays local until Phase 2 has a place for it and consent is decided (section 6).
- Also cheap and useful, same pass: `HKWorkoutEvent` pause/lap events, and `.runningPower`, `.runningSpeed`, `.stepCount` cadence if present. Read only if the permission is granted; never prompt for them in the background.

### 2.6 Permissions and failures
- HealthKit never says whether read access was denied. Treat "zero workouts and zero daily data for 14 days while connected" as "probably denied": show the existing "check read permissions in Health" message, once, in foreground.
- No permission prompt ever runs from the background path. New types (HR stream needs no new type; power and cadence do) are requested in context, next to the setting that uses them, like body mass today (`readBodyMassKg(requestPermission:)`).
- Failure handling:
  - Query error: return `nil` (existing `queriedSamples` pattern), keep the old anchor, call the observer completion handler.
  - Upload error: run stays `healthUploadPending = true` (existing flag) and retries on the next wake or foreground.
  - Signed-out or account switch: the anchor is per user. On a different user, start with a nil anchor; never upload another account's staged runs (existing `completionOwnerID` guard).
  - Device locked: Health data is encrypted while locked. The observer fires; the read fails with `errorDatabaseInaccessible`. Treat as "try later", not as an error state.
- Telemetry (PostHog): `healthkit_bg_wake`, `healthkit_bg_fetch_result { new, deleted, error }`, `healthkit_bg_upload_result`. Needed to prove background delivery works in the field.

### 2.7 Phase 1 verification
- Unit: anchor save-after-stage ordering; `source_app` classifier; deleted-object handling; completion handler called on every path.
- Device test (Simulator cannot do background delivery): record a run on an Apple Watch, lock the phone, wait; confirm the run appears in Supabase without opening the app. Repeat with Garmin Connect writing to Health.
- Duplicate test: same Garmin run via Garmin push and via Health shows as one run on iOS (existing consolidation) and is logged as a cross-source pair.

---

## 3. Phase 2: source-agnostic incoming workout layer (Supabase)

Plan only. Implement after the migration freeze lifts.

### 3.1 Shape
One new table holds every external workout, raw and normalized. `runs` stays the table the product reads, and gets a pointer back.

`public.incoming_workouts` (proposed):

| Column | Type | Note |
|---|---|---|
| `id` | uuid pk | |
| `auth_user_id` | uuid not null | owner, RLS key |
| `source` | text not null | the pipe: `garmin_api`, `healthkit`, `runsmart_ios`, later `coros_api`, `polar_api`, `suunto_api`, `wahoo_api`, `terra` |
| `source_app` | text | who recorded it: `garmin_connect`, `apple_watch`, `strava`, `runsmart`, `other` |
| `source_bundle_id`, `source_device` | text | raw HealthKit / provider device fields |
| `external_id` | text not null | provider id (Garmin `summaryId`, HK UUID, ...) |
| `started_at`, `ended_at` | timestamptz not null | |
| `sport` | text not null | normalized: `run`, `trail_run`, `treadmill`, ... |
| `distance_m`, `moving_time_s`, `elapsed_time_s` | numeric | |
| `avg_hr`, `max_hr`, `elevation_gain_m`, `avg_cadence`, `avg_power` | numeric | nullable |
| `raw_payload` | jsonb | provider body, Health keys stripped for Garmin (see #148, Section 1.4) |
| `telemetry` | jsonb | streams: `{hr:[[t,bpm]], pace:[...], cadence:[...]}` or a storage pointer when large |
| `route_ref` | text | storage path for the GPS track, not inline |
| `dedupe_key` | text | see 3.2 |
| `canonical_run_id` | bigint fk `runs.id` on delete set null | the canonical run this row became or was merged into; null only while `received` or `rejected`. `runs.id` is bigint (web `v0/supabase/migrations/20261118140000_coach_run_route.sql:22`, `20261121150000_athlete_run_flags.sql:80`), so a uuid here would not join or constrain. |
| `status` | text | `received`, `normalized`, `merged`, `rejected` |
| `received_at` | timestamptz default now() | |

Constraints:
- `unique (auth_user_id, source, external_id)`. Note this is **per user**, unlike today's global `runs` index.
- Index on `(auth_user_id, started_at)` for the dedupe window.
- RLS: owner can select their rows; only `service_role` and a security-definer RPC can insert. The iOS app inserts through an RPC, not a raw table insert, so the server owns dedupe.
- Retention: `raw_payload` and `telemetry` nulled after 90 days unless the user opts to keep history (ties to the consent decision).

`runs` changes: add `incoming_workout_id uuid` and `merged_sources jsonb` (list of `{source, external_id, fields: [...]}` that collapsed into this run; `fields` records which run columns each source supplied, so a provider deletion can recompute exactly those, see Section 4). Keep `source_provider` / `source_activity_id` as they are so nothing breaks.

### 3.2 Cross-source dedupe
Server-side port of the rule the iOS app already uses (`ActivityConsolidationService.matches`), so iOS and web agree:
- Same user, start within 30 min (tighten to 5 min when both sides have exact timestamps), time overlap at least -5 min, distance within max(250 m, 8 to 10 %), duration within max(180 s, 10 to 15 %).
- Hard match first: a HealthKit row with `source_app = garmin_connect` and a `garmin_api` row with start within 60 s and distance within 2 % are the same run, no fuzzy step needed.
- Never merge two rows from the same `source` (that is a real second run), except Garmin fragments (existing `isLikelyFragment` rule).
- Runs in one RPC transaction with a per-user advisory lock, so two near-simultaneous arrivals cannot both become canonical.
- Which row wins is an open decision (section 6). The losing row stays in `incoming_workouts` with `status = merged`, so the choice is reversible.

### 3.3 AI debrief trigger
- A trigger on `runs` insert where `incoming_workout_id is not null` and the run is canonical writes a row to a `debrief_jobs` queue (not an HTTP call from inside Postgres).
- A worker (same pattern as the Garmin import worker) generates the debrief and stores it. Push to the phone through the existing coach-notify path (iOS #250).
- Fire only once per canonical run: a merge that later swaps the canonical row does not re-fire. A late-arriving richer source (HR stream after summary) may trigger one "updated debrief", capped at one.
- The on-device Apple Intelligence debrief stays as is for users who chose it; the server debrief is skipped when the device reports it already made one.

### 3.4 Migration path
1. Create `incoming_workouts` and the RPC. Dual-write: Garmin worker and iOS write both today's `runs` row and an `incoming_workouts` row.
2. Backfill `incoming_workouts` from existing `runs` + `garmin_activities.telemetry_json`.
3. Run dedupe in report-only mode for two weeks; compare against the iOS consolidation.
4. Switch: `runs` is written only by the normalizer. Then switch on the debrief trigger.

---

## 4. Phase 3: direct Garmin push via the official Activity API

Starts only after the Starter application is approved (Garmin Connect Developer Program). Until then nothing here goes live.

- **Scope:** Activity API only (completed activities, Activity Files for FIT). No Health API (dailies, sleep, HRV) unless a later approval adds it; ingress keeps stripping Health keys (#148).
- **Flow:** user connects (OAuth 2.0 PKCE, existing `devices/garmin/connect` + `callback`) → Garmin pushes Activity summary and an Activity File callback URL to `webhook` → raw event stored durably (#148 follow-up, Section 1.4) → worker fetches the FIT file, parses HR stream, laps, route → writes `incoming_workouts` (`source = garmin_api`, `source_app = garmin_connect`) → normalizer dedupes against any HealthKit copy → canonical `runs` row → debrief.
- **Starter limits:** push only, no backfill/history pulls (Enterprise only), limited user count, app marked unverified. The product must not promise "import your history" to Starter users.
- **Lifecycle:** deregistration and permission-change events (already in #148) remove the user's future imports; disconnect revokes tokens.
- **Data deletion request (Garmin data for one user).** Deleting only `incoming_workouts` would leave Garmin data in `runs` and in values derived from it. One security-definer RPC, in one transaction under the same per-user advisory lock as 3.2:
  1. Collect the user's `incoming_workouts` rows with `source = garmin_api` and their `canonical_run_id`s.
  2. **Garmin-only canonical runs** (no surviving non-Garmin row points at the run): delete the `runs` row. Rows that reference it follow their existing `on delete` rules (for example `athlete_run_flags.run_id` sets null). Also delete the matching `garmin_activities` row (and so its `telemetry_json` and the `garmin_activity_points` view rows).
  3. **Merged runs** (another source still points at the run): keep the run and its id, remove the Garmin entry from `merged_sources`, and recompute every field whose provenance in `merged_sources` was Garmin from the remaining sources, or set it null when no source has it (for example avg/max HR, route, telemetry, elevation). Only `runs.source_provider = 'garmin'` rows are re-pointed to the surviving source.
  4. **Derived data:** delete the user's Garmin-derived rows (`training_derived_metrics` written by `lib/server/garmin-derive-worker.ts:237-257`, `garmin_daily_metrics`), mark existing debriefs of deleted runs as removed, and enqueue a recompute of load metrics for affected dates.
  5. Delete the `incoming_workouts` Garmin rows and the stored raw webhook events for that user; log a deletion audit row with counts only, no payload.
  - Test: a user with one Garmin-only run, one Garmin + HealthKit merged run and derived metrics ends with zero Garmin rows, the merged run still present with HealthKit values only, and no Garmin-sourced field left.
- **Attribution:** these rows may show "Garmin" + device model (PR #103 rule). HealthKit rows still show "Apple Health".
- **When both pipes exist:** the same run will arrive twice (Garmin push and Garmin Connect → Health). That is exactly what 3.2 is for.

---

## 5. Phase 4: adapter interface for future devices

### 5.1 Interface (TypeScript, server)

```ts
// v0/lib/integrations/workout-adapter.ts (proposed, not written)
export type WorkoutSource = 'garmin_api' | 'healthkit' | 'runsmart_ios' | 'coros_api' | 'polar_api' | 'suunto_api' | 'wahoo_api' | 'terra'

export interface NormalizedWorkout {
  source: WorkoutSource
  sourceApp: string | null
  externalId: string
  startedAt: string
  endedAt: string
  sport: 'run' | 'trail_run' | 'treadmill' | 'other'
  distanceM: number | null
  movingTimeS: number | null
  elapsedTimeS: number | null
  avgHr: number | null
  maxHr: number | null
  elevationGainM: number | null
  telemetry: { hr?: [number, number][]; pace?: [number, number][]; cadence?: [number, number][] } | null
  routeRef: string | null
  rawPayload: unknown
}

export interface WorkoutAdapter {
  source: WorkoutSource
  // OAuth start URL for this user, or null for on-device sources such as HealthKit
  authorizeUrl(authUserId: string, state: string): Promise<string | null>
  handleCallback(authUserId: string, params: URLSearchParams): Promise<void>
  // Verify signature or path secret, return events to queue. Must not do slow work.
  parseWebhook(req: Request): Promise<{ externalUserId: string; eventId: string; body: unknown }[]>
  // Worker side: turn one queued event into zero or more workouts (may fetch files)
  fetchWorkouts(event: { externalUserId: string; body: unknown }): Promise<NormalizedWorkout[]>
  deregister(authUserId: string): Promise<void>
}
```

Every adapter writes through the same `ingest_incoming_workout` RPC. Dedupe, debrief and attribution never know which vendor sent the run.

### 5.2 Build direct vs. aggregator

| | Build direct (Coros, Polar, Suunto, Wahoo) | Aggregator (Terra, Rook) |
|---|---|---|
| Cost | Engineering time only; vendor APIs are free with approval | Per active user per month (both publish usage-based plans; check current pricing before deciding, I have not verified it this session) |
| Time to first device | Each vendor: developer application, review, OAuth, webhook, FIT parsing. Weeks each, plus approval wait | Days. One integration covers many devices |
| Data quality | Full FIT files, exact fields | Normalized to their schema; some streams and vendor-specific fields lost or delayed |
| Vendor approval risk | We own each relationship. Garmin took 3 rejections | Aggregator holds the relationships; their contract can change or end |
| Privacy / compliance | Data goes vendor → RunSmart | Adds a sub-processor; privacy policy and Garmin terms must allow it. Garmin data via an aggregator still needs Garmin brand compliance |
| Lock-in | None | Moderate; the adapter interface limits it to one adapter |

**Recommendation:** keep Garmin direct (approval work is already done and it is the biggest running brand). Add the others through **one aggregator adapter** only when real users ask for a specific brand, measured by a "my watch is not listed" option in the connect screen. Build a second direct adapter only for a brand that passes about 10 % of active users. Reason: for a solo founder each direct vendor is a separate approval and maintenance track, and HealthKit already covers Coros, Polar, Suunto and Wahoo users on iPhone once Phase 1 identifies their `source_app`.

---

## 6. Open decisions for Nadav

Not decided here. Options plus a recommendation each.

### 6.1 Which source wins a duplicate?

| Option | How it works | Good | Bad |
|---|---|---|---|
| A. Richest data wins | Score: route, HR stream, HR avg, provider id (today's iOS `richnessScore`) | Already how iOS shows it; best debrief input | Winner can flip when a richer copy arrives late |
| B. Fixed priority | `garmin_api` > `runsmart_ios` > `healthkit` | Predictable, simple to explain | A Garmin summary without HR stream beats a Health copy that has one |
| C. First arrival wins, others enrich | First row is canonical; later sources fill only empty fields | Debrief fires once, stable id | First copy is often the poorest |
| D. User picks | Show both, user merges | Always right | Work for the user; most never do it |

**Recommendation: A for the fields, C for the identity.** The first arrival keeps the canonical `runs.id` (so links, debrief and coach comments do not move), and each field takes the richest value across sources, with `merged_sources` recording where each came from. RunSmart's own recording beats everything when the user recorded in RunSmart, because it carries plan linkage.

### 6.2 Consent for health streams (HR stream, HRV, sleep)

Today the app already reads HRV, resting HR and sleep on device after the single Health permission sheet, and uploads only daily summaries.

| Option | What the user agrees to | Good | Bad |
|---|---|---|---|
| A. Keep one Health sheet, streams stay on device | Nothing new; only summaries leave the phone | No new consent screen; lowest privacy risk | Server debrief and coach cannot use streams |
| B. One in-app "Share detailed health data with your coach" switch, default off | Upload HR stream, HRV and sleep detail | Clear, revocable, one place | Few will turn it on; two code paths |
| C. Per-type switches (HR stream / HRV / sleep) | Each separately | Most precise, best for GDPR "specific" consent | More UI; most users will not read it |
| D. Upload by default under the existing privacy policy | Covered by policy text | Most data | Weak consent for health data; Apple guideline 5.1.3 and GDPR art. 9 risk; Garmin data rules apply to Garmin-origin data |

**Recommendation: B now, split into C only if a regulator, Apple review or a coach use case needs it.** Default off, explained at the moment it helps (after a run where the debrief would use HR drift), revocable in Profile, and turning it off deletes uploaded streams. Update the privacy policy and `NSHealthShareUsageDescription` text before shipping. HealthKit data must not be used for advertising or sold (Apple 5.1.3), and must not go to an AI vendor without saying so in the policy.

---

### 6.3 G1: how to land 3c given draft #148

#148 (Oct 30) already has `lib/garmin/access-policy.ts` and Starter-only delivery, but it also carries the webhook/permission lifecycle, touches ~40 files, and predates #190/#191, which touch the same routes.

| Option | Good | Bad |
|---|---|---|
| A. New small 3c PR from main that copies only #148's access-policy module and guards the five callers | Small, reviewable, lands fast | #148 must later rebase over it |
| B. Rebase #148 whole and call it 3c | One PR, no duplicate code | Big Tier 2 review; blocks 3b/3a behind lifecycle work |
| C. Close #148, redo everything | Clean history | Throws away tested work |

**Recommendation: A.** 3c is the change that stops failing calls today; the lifecycle work in #148 stays a separate prerequisite.

## 7. Phases and order

| Phase | Contents | Repo | Gate |
|---|---|---|---|
| 1a | Garmin Starter fixes: 3c (no backfill/pull) → 3b (nested `summary` + GPS points) → 3a-web (verifier server-side, callback native branch, AASA) → 3a-iOS (HTTPS redirect + 17.0-17.3 fallback) | web, then iOS | Draft PRs; decision G1; 3a-web deployed before 3a-iOS ships |
| 1a-prod | Garmin production prerequisites (Section 1.4): #191 → key swap → #190 → cron unpause (#174 / iOS #243) → #148 | web + Supabase + Vercel | Nadav's merges and key swap; `GARMIN_CONNECT_ENABLED` stays off until all are done |
| 1b | HealthKit background: entitlement, observer + background delivery, anchored query, `sourceRevision` capture, HR stream local, failure handling, telemetry | iOS | Device test passes; no schema change |
| 2 | `incoming_workouts`, ingest RPC, server dedupe, `runs` pointer, debrief queue | web + Supabase | Migration freeze lifted; decisions 6.1 and 6.2 made |
| 3 | Garmin Activity API push via adapter | web | Starter application approved |
| 4 | Adapter interface; aggregator adapter on demand | web | Demand signal from the connect screen |

Phase 1a (web part) and 1b can run in parallel: different repos, no shared files. 3a-iOS and 1b both touch the iOS app but not the same files (`GarminBridge.swift` vs `HealthKitSyncService.swift` / app delegate).

## 8. Not covered / unknowns
- The `garmin_activity_points` view DDL is not in either repo. Confirm (read-only) that it reads `telemetry_json.records` before 3b writes that shape.
- The registered Garmin redirect (`https://www.runsmart-ai.com/garmin/callback`) and whether the registration also allows a custom scheme come from the 2026-11-22 audit, not from the Garmin portal, which I cannot see.
- Live Supabase state (whether the pause migration was applied, current key) was not checked this session.
- Aggregator pricing and Garmin Starter user limits were not checked this session.
- Apple Watch app (RunSmart's own watch recording, iOS #165) already round-trips through Health; it is treated as `source_app = runsmart`.
