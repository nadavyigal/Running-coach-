# Training analytics: honest load, zones and the post-run coach

Updated 2026-12-07. Stage 3 spec reconciled against web main `dcea76ee` and iOS main `4f5eac5`. A merge to main establishes source status. TestFlight, production deployment and account capabilities were outside this check.

Program: [RunSmart master plan](../tasks/runsmart-master-plan-2026-11-29.md) and [workout sync plan](runsmart-workout-sync.md). The master plan's preliminary D6, D7, D8 and D11 entries predate the decisions recorded in web PR #200. Sections 4 through 8 distinguish the merged Stage 4 baseline from follow-up work.

Objective: every training number the runner or coach sees is computed from that runner's real data with a stated formula, and the AI coach explains only numbers that exist.

---

## 1. Rules for this spec

- **Learn the method, not the brand.** Formulas below come from public sports-science practice and the public TrainingPeaks help center and blog (sources in Section 9). No private API, no reverse engineering, no copied text.
- **Our own names.** TSS, rTSS, hrTSS, NP, NGP, IF, CTL, ATL, TSB and "Performance Management Chart" are TrainingPeaks product terms. Some are trademarks. The UI uses the neutral names in Section 3. Code identifiers may describe the math (`ewma42`), never the vendor term. Not legal advice: Nadav should confirm the final names before launch.
- **Honest numbers (hard rule 7).** A metric with missing inputs shows an empty state that names what is missing. No defaults dressed up as personal values.
- **No injury predictor.** No red/amber/green "risk" scale and no "high injury risk" wording (hard rule 5, and the evidence for load-ratio injury prediction is contested). Load trends are described, not graded as danger.
- **Health data (hard rule 8).** Apple Health route and heart-rate streams stay on device under [workout sync decision 6.2](runsmart-workout-sync.md#62-consent-for-health-streams-hr-stream-hrv-sleep). Direct Garmin payloads already reach the server under the Garmin integration. New cloud debrief inputs, persisted load and coach sharing need an explicit decision about each use.

---

## 2. What data main has

| Source | Per run | Streams | Daily |
|---|---|---|---|
| Apple Health on iOS | Start, duration, distance, average HR and local source metadata. | HealthKit routes can provide timestamps and altitude locally. The analytics path has no HealthKit HR stream. | Local snapshot with resting HR, HRV (SDNN), sleep and steps. A snapshot is not a daily history. |
| Runs recorded in the app | Start, moving duration, distance, pauses and runner-entered effort when provided. | Local GPS route with timestamps and available altitude. | None from the recording itself. |
| Direct Garmin push on web | Start, sport, distance, duration, moving duration, average/max HR and elevation when supplied. Top-level values take precedence and the nested `summary` fills missing fields. | Activity Details can supply HR, speed and position samples in the received payload. Valid positions are projected to `garmin_activities.telemetry_json.records` as `lat`, `lng`, `timestampMs` and optional `altitudeM`, which feed `garmin_activity_points` for the iOS map. | `garmin_daily_metrics` can contain stored data. Starter Activity push does not guarantee daily wellness or sleep history. |
| Runner settings | iOS stores entered threshold pace and HR per account on device, with separate estimated values when entries are absent. | Web browser profile fields include threshold pace/HR, max HR and resting HR. The current server chart derives its threshold from the runner's activities and does not read those browser fields. | A personal resting-HR baseline needs history. |

- Web #196 filters invalid fixes and preserves a stored route when a later push has only a summary. Main also preserves existing GPS records on summary-only snapshot upserts. GPS records are a map projection. HR and speed analytics require separately available samples, and retaining a map route does not prove the original detailed samples survive a later summary.
- Web #195 defaults unset or unrecognized `GARMIN_ACCESS_TIER` to Starter. Connect skips historical backfill, existing queued backfill drains without a successful-sync stamp, and manual/nightly sync can use previously pushed or cached data. Activity, wellness and sleep pulls and history backfill are blocked on Starter, with guarded routes returning `409 starter_push_only`. Enterprise pull requires explicit configuration and the historical export permission separately gates history. The new-connection flag defaults off in production. This source check did not verify a live flag or entitlement.
- Web #197 landed the web OAuth callback changes. The [workout sync plan](runsmart-workout-sync.md) from web #194/#204 still describes the earlier 3a/3b/3c baseline. Its incoming workout store, canonicalization, server debrief queue and direct Activity File pipeline are future work in this spec.

## 3. Metric catalogue

Buckets describe inputs. **A** uses available summaries or usable GPS, with implementation status in Sections 4 through 6. **B** needs timestamped HR samples from qualifying Garmin Activity Details or a future local HealthKit HR series. **C** needs source-specific daily HRV, resting HR and sleep history.

### 3.1 Threshold anchors (inputs to almost everything)

| Item | Definition | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|
| **Threshold pace** | Fastest pace a runner can hold for roughly 45-60 minutes. | iOS uses an entered value or the faster of the best usable 45-minute GPS window and qualifying 45-75 minute whole-run average speeds from 90 days of history. | Show estimated provenance. A qualifying whole-run distance and duration can support the heuristic without GPS. | A |
| **Threshold HR** | HR at that same effort (lactate-threshold HR). | Entered where supported, or estimated from the highest average HR among qualifying 45-75 minute runs. | iOS estimates over 90 days. Garmin load uses up to 120 days ending on the calculation date and excludes known non-running sports from the estimate. Older unlabelled activities remain eligible. Show estimated provenance. | A (rough) / B (good) |
| **Max HR** | Highest HR reached. | Runner-entered, or the highest plausible observed value (ignore spikes). Age formulas only as a labelled placeholder, never shown as "your max HR". | Several hard sessions. | A (avg-HR data rarely shows it) / B |
| **Resting HR** | Morning resting HR. | HealthKit / Garmin daily value. | 7 days for a baseline. | C |

Debrief sentence (only when the anchor changed): "Your best 40-minute effort this month suggests your threshold pace is now about 4:52 per km. Want me to use that?"

### 3.2 Per-run metrics

| UI name (ours) | Vendor term it replaces | Formula | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|---|
| **Hill-adjusted pace** | NGP | Grade-adjust each segment's speed for climbing/descending cost (a published grade-cost curve, e.g. Minetti et al. 2002), smooth over ~30 s, then take the mean of speed⁴ and its 4th root to weight hard surges, convert to pace. | Pace + altitude over time (route points). | Continuous GPS, at least 60 usable seconds in the merged helper. It skips gaps over 30 seconds and speeds over 10 m/s, caps grade to ±45%, and treats missing altitude as flat. Displaying hill-adjusted pace in the debrief requires altitude. Treadmill and technical-trail quality policy is a follow-up. | A (iOS uses local routes, Garmin pace wiring pending) |
| **Effort ratio** | IF | Hill-adjusted speed ÷ threshold speed, or average HR ÷ threshold HR. Cap either at 1.5 for the load model. | One of the above + anchor. | Anchor set. | A |
| **Run load** | rTSS / hrTSS | Hours × effort ratio² × 100. 100 = one hour at threshold. Use the D6 order in Section 4. | Positive duration plus pace inputs, HR inputs or runner-entered effort from 1 to 10. | Return method with the computed result. Persisting it is a separate proposal. | A |
| **Time in zones** | Time in HR zones | Seconds in each personal HR zone (zones from threshold HR, or from max/resting HR if no threshold). | HR stream + zones. | HR samples ≥ 1 / 5 s, < 10 % gaps. | B |
| **Pace zones** | Pace zones | Seconds in each pace zone (from threshold pace). | Pace stream + threshold pace. | As hill-adjusted pace. | A |
| **Aerobic efficiency** | EF | Hill-adjusted speed (m/min) ÷ average HR. Compare only like with like (easy steady runs). | Pace + avg HR. | Steady run ≥ 30 min, avg HR present. Stream version (B) is better. | A (avg) / B |
| **Heart-rate drift** | Pa:Hr / aerobic decoupling | Efficiency of the first half ÷ efficiency of the second half − 1, in %. Under ~5 % on a long steady run suggests good aerobic durability. | Pace and HR streams. | Steady run ≥ 45 min, and no long stops. Skip intervals. | B (Garmin calculation pending and requires qualifying samples) |
| **Best efforts** | Peak pace by duration | Best average pace for fixed durations (1, 5, 10, 20, 30, 60 min) and distances (1 km, 5 km, 10 km) from the pace stream. 90-day and all-time comparisons are product ideas. The merged debrief can compare the best 1 km over 90 days. | Pace stream. | Shared helper uses usable GPS segments. Continuous-effort safeguards for gaps remain a follow-up. | A |

Debrief sentences (spoken only when the value exists for this run):
- Hill-adjusted pace: "On those climbs your effort matched a flat 5:10 per km, even though the watch showed 5:40."
- Effort ratio: "This was an easy day by design: you ran at about 72 % of your threshold effort."
- Run load: "Today's run added 58 load points, about what a steady hour at an easy pace gives."
- Time in zones: "You spent 41 of 50 minutes in zone 2, which is exactly what an easy day should look like."
- Pace zones: "Most of the run sat in your easy pace zone. The last 5 minutes moved into tempo."
- Aerobic efficiency: "At the same easy heart rate you were running about 4 % faster than three weeks ago."
- Heart-rate drift: "Your heart rate drifted only 3 % in the second half, a sign your endurance is holding up on long runs."
- Best efforts: "That last kilometre was your fastest 1 km in 90 days."

### 3.3 Trend metrics

| UI name (ours) | Vendor term | Formula | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|---|
| **Base** (long-term load) | CTL / "Fitness" | Exponentially weighted daily run load, 42-day time constant: `base_today = base_yesterday + (load_today − base_yesterday) / 42`. | Daily run load (0 on rest days). | Shared math starts at zero. Product history and confidence thresholds are a follow-up. | A |
| **Recent load** | ATL / "Fatigue" | Same, 7-day time constant. | Daily run load. | Same history policy as Base. | A |
| **Freshness** | TSB / "Form" | `base_yesterday − recent_load_yesterday`. Positive = fresher than usual, negative = carrying recent load. No good/bad colour scale. | Base + recent load. | Both valid. | A |
| **Weekly ramp** | Ramp rate | Change in base over 7 days, points per week. | Base series. | Helper returns a value when a point from seven days earlier exists. | A |
| **Load ratio** | ACWR | Recent load ÷ base from the same EWMA series. Use neutral comparisons with the runner’s usual load. | Base + recent load. | Base must be positive. Presentation can apply stricter evidence gates. | A |
| **Resting HR trend** | n/a | 7-day mean vs 28-day mean of morning resting HR, in bpm. | Daily resting HR history. | 5 of the last 7 days present. | C |
| **HRV trend** | n/a | 7-day mean of ln(HRV) vs the runner's 28-day mean ± 1 SD ("within / below your usual range"). SDNN from Apple Watch and RMSSD from Garmin are not comparable: never mix sources in one baseline. | Daily HRV history, one source. | 5 of 7 days, same source. | C |
| **Sleep trend** | n/a | 7-day mean sleep duration vs the runner's 28-day mean. | Daily sleep history. | 5 of 7 nights. | C |
| **Readiness** (proposed personal-range model) | n/a | Count of signals outside the runner's own range (resting HR up, HRV below range, short sleep, freshness very negative). Shown as words ("normal / take it easier"), with the reasons listed. | C metrics + freshness. | At least two signals valid. Otherwise show an empty state. Stage 1.5 removed invented fallback values, and the personal-range model is still a proposal. | C |

Debrief sentences:
- Base: "Your base has grown from 38 to 46 over the last six weeks, steady progress."
- Recent load: "Your last seven days carried more load than your usual week."
- Freshness: "You're carrying a fair amount of recent load, so an easy day tomorrow fits the plan."
- Weekly ramp: "Your base rose 5 points this week, a bigger jump than your usual 2-3."
- Load ratio: "This week's load is about 1.3 times your usual, higher than normal."
- Resting HR trend: "Your resting heart rate is 5 beats above your usual this week."
- HRV trend: "Your HRV has been below your normal range for three days."
- Sleep trend: "You've averaged 6 hours of sleep this week, about an hour less than usual."
- Readiness: "Two signals say take it easier today: short sleep and a higher resting heart rate."

---

## 4. Shared load model on main

Web [#200](https://github.com/nadavyigal/Running-coach-/pull/200) and iOS [#269](https://github.com/nadavyigal/IOS-runsmart-light-app-/pull/269) implement the shared math and record D6, D7, D8 and D11 as approved on 2026-11-30. A shared formula yields the same result for the same normalized inputs. Current platform inputs and history can differ.

1. `pace`: hours × min(hill-adjusted speed ÷ threshold speed, 1.5)² × 100.
2. `heart_rate`: hours × min(average HR ÷ threshold HR, 1.5)² × 100.
3. `rpe`: hours × (runner-entered RPE ÷ 7)² × 100. The accepted range is 1 to 10. The merged mapping uses 7 as a product calibration anchor. Equivalence with pace or HR for the same run remains unvalidated.
4. `none`: missing positive duration or usable inputs. Return no load. Volume may still count.

Base and Recent load use 42- and 7-day EWMAs over daily load totals. Freshness uses the previous day's Base minus Recent load. Weekly ramp is today's Base minus Base seven days earlier. Days without scored load enter the math as zero, including days with runs that could not be scored. Interface copy must distinguish missing inputs from confirmed rest.

- **iOS:** local thresholds, GPS, average HR and reported RPE can feed the hierarchy. The analytics history is 120 days, with a 90-day threshold estimation window. Best-effort functions are available in the shared math.
- **Web:** Garmin load currently passes duration and average HR to the common helper. Current server callers use an estimated threshold. The Garmin chart reads `garmin_activities`, the dashboard API reads run summaries from `runs`, and the derive worker can still write `training_derived_metrics`. Chart and dashboard recompute from activity inputs so older rolling-mean rows are excluded. The trend window is up to 120 days, with the chart window and dashboard window reported separately. Legacy acute/chronic field names can carry the new EWMAs.
- **Web sport coverage:** the threshold estimate excludes known non-running activities when the sport field is available. The current load aggregation can still include those activities. The dashboard summary query does not provide sport. Agree on chart and dashboard coverage before describing both as running-only.
- **Parity fixtures:** the Python reference `v0/scripts/analytics/load_vectors.py` generates `v0/lib/analytics/fixtures/load-vectors.json`. It matches `IOS RunSmart appTests/Fixtures/load-vectors.json` byte for byte at the reviewed heads. The TypeScript and Swift ports each test those vectors. Cross-repo fixture drift automation is a follow-up.

## 5. Priorities and delivery

| Work | Status | Dependency |
|---|---|---|
| Shared load scale, EWMA trends, threshold estimation and neutral copy | Core merged on web and iOS. Web uses average HR. iOS can also use pace and RPE. | Maintain shared fixtures. Compare the configured methods on runs with real measurements before claiming comparable effort. |
| Garmin pace and best efforts | Follow-up. Use existing GPS records and a valid threshold pace. | Verify route quality, moving time, elevation handling and sport coverage. Starter must work from qualifying pushed data. |
| Metric-aware debrief | iOS and Edge Function source merged in iOS #270. On-device path uses present metrics. Cloud metrics are gated off. | Separate consent decision before enabling derived metrics for server or AI vendor use. |
| Pace zones and aerobic efficiency | Proposed next local/summary metrics. | Quality gates and runner-specific anchors. |
| Personal readiness and daily trends | Proposed. | Source-specific history, today's snapshot freshness check, and data availability. Garmin Starter is not a source of guaranteed wellness history. |
| HR zones and drift | Proposed. | Eligible Garmin details, or local HealthKit HR-series work. Any new upload requires separate approval. |
| Persisted load for coach views | Proposed, migration-gated. | Canonical workout identity, consent, derived-field provenance and deletion. |

## 6. Follow-up acceptance

- Exercise the Garmin pace path with a detailed push, a summary-only run, a route followed by a summary update, an indoor run, and a run without HR or a usable route. The path uses delivered data, preserves the map route, and falls through to HR or no load as appropriate. A Starter fixture must record zero history and pull requests.
- Compare the web chart, dashboard and iOS using the same normalized input and the shared vectors. Check method availability, distance and duration units, day boundaries including timezone differences, and missing coverage separately from formula parity. Test non-running and unlabelled Garmin activities explicitly.
- Verify load, zone and trend empty states, neutral copy and iOS daily snapshot freshness against the actual build selected for release. Review the Garmin first-run plan caution copy under the same rule against injury-risk claims.
- Before launching a new server-stored metric, carry method, version and source provenance on the canonical workout. Use the [workout sync plan](runsmart-workout-sync.md#32-cross-source-dedupe) for canonical dedupe, stable identity and the once-per-run debrief proposal. Cross-source duplicates count once in shared analytics. Test recomputation after enrichment or deletion, including [Garmin-derived fields](runsmart-workout-sync.md#4-phase-3-direct-garmin-push-via-the-official-activity-api). Persisted fields and any related migration remain separate approval items.

## 7. Decisions and remaining questions

D6 approved the shared method hierarchy. D7 approved both personal anchors with pace first when supported. D8 approved local computation for on-device runs and server computation for Garmin data already held there. D11 approved neutral metric names. These decisions cover the model. Sharing new health-derived values and adding schema require separate approval.

1. **What should the Garmin pace follow-up include?** Recommend Garmin running activities with usable pushed routes and a valid threshold first. Keep the HR fallback and agree on a shared rule for non-running and unknown sports before promising parity across charts.
2. **Should cloud debriefs or coach views receive new HealthKit-derived metrics?** Recommend on-device debrief metrics today. Evaluate a default-off, revocable derived-summary opt-in separately from raw streams under workout sync decision 6.2. Define audience, retention and deletion before enabling either use.
3. **Should we persist per-run load now?** Recommend holding storage until the canonical-run and provenance contract is approved. Require method and model version and recompute on source changes.
4. **Is the RPE mapping ready for cross-method comparisons?** Recommend using the current mapping with its method label while testing matched runs. Set an acceptable agreement threshold from validation before making an equivalence claim.

## 8. Debrief integration

iOS [#270](https://github.com/nadavyigal/IOS-runsmart-light-app-/pull/270) builds an optional metrics payload with present values only. It can include run load and method, pace/HR effort ratio, hill-adjusted pace when altitude is available, Base and Recent load when history is adequate, and a best-effort note. The current record example is the fastest 1 km in 90 days with at least three earlier GPS runs. The on-device prompt uses these values and avoids inventing absent metrics. The Edge Function has the prompt and input validation in source. The iOS cloud metrics flag is off.

Keep the existing prompt and parser tests when extending the payload. Cover absent, partial and populated metrics in `supabase/functions/coach_message/prompt_eval_live.ts` in the iOS repo. Treat deploy status and live output as separate release evidence. The workout sync plan's [canonical debrief trigger](runsmart-workout-sync.md#33-ai-debrief-trigger) is future work.

## 9. Sources (public, read 2026-11-30)

- TrainingPeaks help: [Training Stress Scores Explained](https://help.trainingpeaks.com/hc/en-us/articles/204071944-Training-Stress-Scores-TSS-Explained), [Aerobic Decoupling and Efficiency Factor](https://help.trainingpeaks.com/hc/en-us/articles/204071724-Aerobic-Decoupling-Pw-Hr-and-Pa-HR-and-Efficiency-Factor-EF), [Fitness (CTL)](https://help.trainingpeaks.com/hc/en-us/articles/204071884-Fitness-CTL), [Low rTSS and Trail Running](https://help.trainingpeaks.com/hc/en-us/articles/205229730-Low-rTSS-and-Trail-Running), [How does TrainingPeaks calculate my threshold?](https://help.trainingpeaks.com/hc/en-us/articles/204071774-How-does-TrainingPeaks-calculate-my-threshold).
- TrainingPeaks learn/blog: [rTSS explained](https://www.trainingpeaks.com/learn/articles/running-training-stress-score-rtss-explained/), [What is Normalized Graded Pace](https://www.trainingpeaks.com/learn/articles/what-is-normalized-graded-pace/), [TSS vs hrTSS](https://www.trainingpeaks.com/learn/articles/training-with-tss-vs-hrtss-whats-the-difference/), [The Science of the Performance Manager](https://www.trainingpeaks.com/learn/articles/the-science-of-the-performance-manager/).
- Background literature (not vendor): Banister impulse-response model (fitness/fatigue EWMA). Foster et al. 2001 (session-RPE). Minetti et al. 2002 (energy cost of running on slopes). See also the debate on acute:chronic workload ratio and injury (e.g. Impellizzeri et al. 2020), which is why this spec shows no risk scale.

Not verified this session: whether any of the vendor pages changed after 2026-11-30, and trademark status of each term.
