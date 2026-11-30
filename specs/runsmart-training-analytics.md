# Training analytics: honest load, zones and the post-run coach

Date: 2026-11-30. Status: spec only. No code, no migrations.
Program: analytics Stage 3 (master plan `tasks/runsmart-master-plan-2026-11-29.md`). Stage 4 builds slice 1 after Nadav decides D6, D7 and D8 (Section 7).
Code read at: web `origin/main` @ `146cb463`, iOS `origin/main` @ `af21bea`, plus the open Stage 1, 1.5 and 2 draft PRs (web #195-#198, iOS #266-#268).

Objective: every training number the runner or coach sees is computed from that runner's real data with a stated formula, and the AI coach explains only numbers that exist.

---

## 1. Rules for this spec

- **Learn the method, not the brand.** Formulas below come from public sports-science practice and the public TrainingPeaks help center and blog (sources in Section 9). No private API, no reverse engineering, no copied text.
- **Our own names.** TSS, rTSS, hrTSS, NP, NGP, IF, CTL, ATL, TSB and "Performance Management Chart" are TrainingPeaks product terms; some are trademarks. The UI uses the neutral names in Section 3. Code identifiers may describe the math (`ewma42`), never the vendor term. Not legal advice: Nadav should confirm the final names before launch.
- **Honest numbers (hard rule 7).** A metric with missing inputs shows an empty state that names what is missing. No defaults dressed up as personal values.
- **No injury predictor.** No red/amber/green "risk" scale and no "high injury risk" wording (hard rule 5, and the evidence for load-ratio injury prediction is contested). Load trends are described, not graded as danger.
- **Health data (hard rule 8).** Route and heart-rate streams stay on the device unless Nadav makes a consent decision (workout-sync spec, decision 6.2). This spec marks every place where a derived number would leave the device.

---

## 2. What data we actually have (after Stages 1-2)

| Source | Per run | Streams | Daily |
|---|---|---|---|
| Apple Health (iOS, Stage 2) | start, duration, distance, average HR, source app (local only) | GPS route with timestamps and altitude (`HealthKitSyncService.routePoints`), on device only. No HR stream (not read). | Resting HR, HRV (SDNN), sleep, steps for today only. The snapshot is overwritten each sync (`RunSmartLocalStore.saveHealthKitDailySnapshot`), so there is no history. |
| Runs recorded in the app (iOS) | start, moving time, distance, pauses, RPE if the runner gives it | GPS route with timestamps and altitude, on device | none |
| Garmin push (web, after #195/#196) | start, duration, distance, avg and max HR, elevation gain | Activity Details `samples` (HR, speed, elevation, GPS) kept in `garmin_activities.raw_json`; GPS also in `telemetry_json.records` (#196) | Garmin daily metrics (`garmin_daily_metrics`), Garmin connect is off in production today |
| Runner profile | age (iOS `Models/RunSmartModels.swift:102`, Supabase profile) | | Web only, in browser storage (Dexie, `v0/lib/db.ts:301-316`): max HR, lactate-threshold HR, threshold pace, resting HR. Not on the server, not on iOS |

Today's load code:
- iOS session-RPE: `IOS RunSmart app/Services/TrainingLoadCalculator.swift:44-45` load = minutes × effort. When RPE is missing it uses fixed heart-rate bands for everyone (`:154-165`: under 120 → 3 ... 160+ → 9), and **effort 5 when there is no data at all**. Acute = 7-day sum, chronic = 28-day sum ÷ 4, ratio with "highRisk" status (`:124-131`).
- Web Garmin load: `v0/lib/garminAcwr.ts:130-147` load = seconds × (avg HR ÷ threshold HR). The threshold is **one value for every user**: env `GARMIN_ACWR_THRESHOLD_HR`, else 170 (`v0/lib/server/garmin-derive-worker.ts:48,90-95`). Acute/chronic = 7-day and 28-day means; "sweet_zone / high" labels (`garminAcwr.ts:149-155`).
- So the two apps give the same runner two different load numbers on two different scales, and neither uses personal thresholds.

---

## 3. Metric catalogue

Bucket: **A** computable today with the data in Section 2 (sometimes after a small local change, no HR stream). **B** needs a per-run heart-rate stream (HealthKit HR series on iOS; Garmin `samples` already have it). **C** needs daily HRV, resting HR and sleep *history* (inputs exist daily; history storage is new).

### 3.1 Threshold anchors (inputs to almost everything)

| Item | Definition | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|
| **Threshold pace** | Fastest pace a runner can hold for roughly 45-60 minutes. | Runner-entered value, or estimate: best 30-60 min sustained pace in the last 90 days (from route or Garmin speed). | Estimate needs one continuous hard effort of 30+ min with GPS; flag as "estimated" and ask the runner to confirm. | A |
| **Threshold HR** | HR at that same effort (lactate-threshold HR). | Runner-entered, or estimate: average HR of the best 30-60 min effort, or 95 % of best 20-min average HR. | Same effort as above with HR. Average-HR-only data can only give a rough estimate. | A (rough) / B (good) |
| **Max HR** | Highest HR reached. | Runner-entered, or the highest plausible observed value (ignore spikes). Age formulas only as a labelled placeholder, never shown as "your max HR". | Several hard sessions. | A (avg-HR data rarely shows it) / B |
| **Resting HR** | Morning resting HR. | HealthKit / Garmin daily value. | 7 days for a baseline. | C |

Debrief sentence (only when the anchor changed): "Your best 40-minute effort this month suggests your threshold pace is now about 4:52 per km. Want me to use that?"

### 3.2 Per-run metrics

| UI name (ours) | Vendor term it replaces | Formula | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|---|
| **Hill-adjusted pace** | NGP | Grade-adjust each segment's speed for climbing/descending cost (a published grade-cost curve, e.g. Minetti et al. 2002), smooth over ~30 s, then take the mean of speed⁴ and its 4th root to weight hard surges, convert to pace. | Pace + altitude over time (route points). | Continuous GPS, ≥ 1 point / 5 s, altitude present; not for treadmill or tunnel-heavy routes. Trail runs: label "may read slow on technical ground". | A (route on device; Garmin samples on server) |
| **Effort ratio** | IF | Hill-adjusted pace ÷ threshold pace expressed as speed ratio (hill-adjusted speed ÷ threshold speed). For HR method: avg HR ÷ threshold HR. | One of the above + anchor. | Anchor set. | A |
| **Run load** | rTSS / hrTSS | Hours × effort ratio² × 100. 100 = one hour at threshold. Method chosen by D6. | Duration + effort ratio, or session-RPE (minutes × RPE, rescaled to the same 100-per-threshold-hour scale; see 4.2). | Method recorded per run; no load when no method has inputs (never "assumed moderate"). | A |
| **Time in zones** | Time in HR zones | Seconds in each personal HR zone (zones from threshold HR, or from max/resting HR if no threshold). | HR stream + zones. | HR samples ≥ 1 / 5 s, < 10 % gaps. | B |
| **Pace zones** | Pace zones | Seconds in each pace zone (from threshold pace). | Pace stream + threshold pace. | As hill-adjusted pace. | A |
| **Aerobic efficiency** | EF | Hill-adjusted speed (m/min) ÷ average HR. Compare only like with like (easy steady runs). | Pace + avg HR. | Steady run ≥ 30 min, avg HR present. Stream version (B) is better. | A (avg) / B |
| **Heart-rate drift** | Pa:Hr / aerobic decoupling | Efficiency of the first half ÷ efficiency of the second half − 1, in %. Under ~5 % on a long steady run suggests good aerobic durability. | Pace and HR streams. | Steady run ≥ 45 min, no long stops; skip intervals. | B (Garmin samples already allow it server-side) |
| **Best efforts** | Peak pace by duration | Best average pace for fixed durations (1, 5, 10, 20, 30, 60 min) and distances (1 km, 5 km, 10 km) from the pace stream; keep the 90-day and all-time bests. | Pace stream. | Continuous GPS; drop GPS jumps (> 30 % speed change in 1 s). | A |

Debrief sentences (spoken only when the value exists for this run):
- Hill-adjusted pace: "On those climbs your effort matched a flat 5:10 per km, even though the watch showed 5:40."
- Effort ratio: "This was an easy day by design: you ran at about 72 % of your threshold effort."
- Run load: "Today's run added 58 load points, about what a steady hour at an easy pace gives."
- Time in zones: "You spent 41 of 50 minutes in zone 2, which is exactly what an easy day should look like."
- Pace zones: "Most of the run sat in your easy pace zone; the last 5 minutes moved into tempo."
- Aerobic efficiency: "At the same easy heart rate you were running about 4 % faster than three weeks ago."
- Heart-rate drift: "Your heart rate drifted only 3 % in the second half, a sign your endurance is holding up on long runs."
- Best efforts: "That last kilometre was your fastest 1 km in 90 days."

### 3.3 Trend metrics

| UI name (ours) | Vendor term | Formula | Inputs | Minimum quality | Bucket |
|---|---|---|---|---|---|
| **Base** (long-term load) | CTL / "Fitness" | Exponentially weighted daily run load, 42-day time constant: `base_today = base_yesterday + (load_today − base_yesterday) / 42`. | Daily run load (0 on rest days). | 28+ days of history with load for most runs; label as "building" before 42 days. | A |
| **Recent load** | ATL / "Fatigue" | Same, 7-day time constant. | Daily run load. | 7+ days. | A |
| **Freshness** | TSB / "Form" | `base_yesterday − recent_load_yesterday`. Positive = fresher than usual, negative = carrying recent load. No good/bad colour scale. | Base + recent load. | Both valid. | A |
| **Weekly ramp** | Ramp rate | Change in base over 7 days, points per week. | Base series. | 14+ days. | A |
| **Load ratio** | ACWR | Recent load ÷ base (from the same EWMA series, not rolling sums). Shown as a plain number with "higher than usual / about usual / lower than usual", never "risk". | Base + recent load. | Base > 0 and 28+ days. | A |
| **Resting HR trend** | — | 7-day mean vs 28-day mean of morning resting HR, in bpm. | Daily resting HR history. | 5 of the last 7 days present. | C |
| **HRV trend** | — | 7-day mean of ln(HRV) vs the runner's 28-day mean ± 1 SD ("within / below your usual range"). SDNN from Apple Watch and RMSSD from Garmin are not comparable: never mix sources in one baseline. | Daily HRV history, one source. | 5 of 7 days, same source. | C |
| **Sleep trend** | — | 7-day mean sleep duration vs the runner's 28-day mean. | Daily sleep history. | 5 of 7 nights. | C |
| **Readiness** (replaces the fixed-threshold score) | — | Count of signals outside the runner's own range (resting HR up, HRV below range, short sleep, freshness very negative). Shown as words ("normal / take it easier"), with the reasons listed. | C metrics + freshness. | At least two signals valid. Otherwise "--" (already the Stage 1.5 rule). | C |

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

## 4. One load model across iOS and web

### 4.1 Today
Two models on two scales (Section 2). The web chart was relabelled honestly in #198; iOS shows session-RPE load with fixed HR bands.

### 4.2 Target
One definition, one scale, computed the same way everywhere:
- **Scale:** 100 load points = one hour at threshold effort.
- **Per-run method** (D6 decides the order; recommended order shown), stored with the run as `load_method`:
  1. `pace`: hours × (hill-adjusted speed ÷ threshold speed)² × 100. Outdoor GPS runs with a threshold pace.
  2. `heart_rate`: hours × (avg HR ÷ threshold HR)² × 100 in slice 1; time-in-zone weighting once streams exist (bucket B). Treadmill, trail, or no threshold pace.
  3. `rpe`: minutes × RPE mapped to the same scale: RPE 7 ("threshold-ish") for 60 minutes = 100. So load = hours × (RPE ÷ 7)² × 100. Runner-reported RPE only. **This mapping is a proposal, not a published scale.** Stage 4 must check it against runs that have both RPE and a pace or HR load (expect the same run to land within about 20 % across methods) and adjust the anchor before shipping.
  4. `none`: no inputs. The run counts toward volume, not load, and the UI says "no load: add effort or set a threshold".
- **Trends:** Base/Recent load/Freshness from daily sums of run load, EWMA as in 3.3. Rolling sums, the ÷4 chronic and the fixed bpm bands are removed.
- **Shared test vectors:** one JSON fixture file (inputs → expected outputs, about 30 cases, including missing inputs) copied byte-identical into both repos (`v0/lib/analytics/fixtures/load-vectors.json`, `IOS RunSmart appTests/Fixtures/load-vectors.json`) with a drift check like the migration mirror check. Swift and TypeScript implementations both run it. This is what keeps the numbers equal.

### 4.3 Migration path
1. Stage 4 slice 1 (no schema change): both apps compute run load and trends locally from the data each already holds. iOS from HealthKit/app runs; web from Garmin `garmin_activities`. Threshold inputs: iOS adds a settings field (stored locally and in the existing profile only if a column exists; otherwise local).
2. When the migration freeze lifts: add `runs.run_load numeric`, `runs.load_method text`, `runs.load_version int`, and a profile `threshold_pace_s_per_km`, `threshold_hr`, `max_hr`. Migration file only, Nadav applies. Uploading `run_load` sends a health-derived number off the device: needs Nadav's yes under the consent decision (6.2 in the workout-sync spec).
3. Coach views (Stage 6) read `run_load` from the server, so coach and athlete see the same number.

---

## 5. Priority (impact × effort)

| # | Item | Impact | Effort | Bucket | Slice |
|---|---|---|---|---|---|
| 1 | Threshold anchors (enter + estimate from best efforts) | High: unlocks everything personal | M | A | 1 |
| 2 | Run load, one method hierarchy, both platforms, shared vectors | High: one honest number | M | A | 1 |
| 3 | Base / Recent load / Freshness / ramp (EWMA) replacing rolling sums and "risk" labels | High | S | A | 1 |
| 4 | Debrief inputs: pass only present metrics + the rule "explain only metrics in the data" | High: coach trust | S | A | 1 |
| 5 | Best efforts (pace) | Medium-high: motivating, feeds #1 | M | A | 1 |
| 6 | Hill-adjusted pace | Medium: better load on hills | M | A | 1 (needed by `pace` method) |
| 7 | Daily HRV / resting HR / sleep history + trends | Medium-high | S-M | C | 2 |
| 8 | Readiness from personal ranges | Medium | M | C | 2 |
| 9 | Time in HR zones + HR drift (Garmin samples first, then HealthKit HR series after consent) | Medium | M-L | B | 3 |
| 10 | Pace zones, aerobic efficiency | Medium-low | S | A | 2 |

## 6. Slice 1 (Stage 4), no HR stream needed

Scope: items 1-6, plus the Stage 1.5 follow-up that the daily Health snapshot must be today's before it feeds readiness.

Acceptance:
- Unit tests with fixed fixtures for every formula (shared vectors pass in Swift and TypeScript).
- No screen shows a load, zone or trend number without inputs; each screen's empty state names what is missing. Screens to check: iOS Training Load, Activity, Recovery, Today, Zone analysis; web Garmin details chart.
- `grep` shows no fixed bpm effort bands, no "highRisk"/"sweet_zone" user-facing labels, no rolling-sum chronic.
- Debrief: prompt change goes through `supabase/functions/coach_message/prompt_eval_live.ts`; deploying the Edge Function is Nadav's call.

Not in slice 1: HR stream (consent), server columns (freeze), coach views (Stage 6).

---

## 7. Open decisions for Nadav (Stage 4 waits on D6-D8)

### D6. Official load model

| Option | Good | Bad |
|---|---|---|
| A. Pace-based only | Best for road runners; no HR needed | Treadmill, trail and no-GPS runs get no load |
| B. Heart-rate-based only | Works indoors and on trails | Average-HR load is coarse until streams exist; lags on intervals |
| C. Session-RPE only (today's iOS) | Simple, works everywhere | Needs the runner to rate every run; most imported runs have no RPE |
| D. Hierarchy on one scale: pace → HR → RPE → none | Every run with any real input gets a load; method shown per run | More code paths; must be tested with shared vectors |

**Recommendation: D.** It is the only option that covers imported Apple Health and Garmin runs honestly, and it keeps one scale for athlete and coach.

### D7. Threshold anchor

| Option | Good | Bad |
|---|---|---|
| A. Threshold pace primary, HR secondary | Most runs have GPS; pace-based load is less noisy than average HR | Needs hill adjustment; weak on trails |
| B. Threshold HR primary, pace secondary | Works on any terrain and treadmill | With average HR only (no stream), load is coarse |
| C. Ask for both, estimate both, use whichever the run supports | Most complete | More setup for the runner |

**Recommendation: C, with pace as the default method when a run supports it.** This updates the master plan's preliminary "threshold HR" pick: the code shows we have GPS routes for most runs but no HR stream, so pace gives the better number today. Both values are estimated from the runner's own best efforts and shown as "estimated" until confirmed.

### D8. Where to compute

| Option | Good | Bad |
|---|---|---|
| A. On device only | Route and HR never leave the phone | Web and coach can't see load until it is uploaded |
| B. Server only | One implementation | Needs routes/streams on the server: consent + migration; HealthKit runs today have no stream there |
| C. Both, same definition: device computes for HealthKit and app runs, server computes for Garmin runs; only the per-run load number is uploaded later | Privacy-friendly; works within the freeze for slice 1; coach gets one number after the migration | Two implementations, kept equal by shared vectors |

**Recommendation: C.** Uploading the per-run load number is a separate yes (consent, Section 4.3 step 2).

### D11 (from the master plan). Neutral names
Proposal: Run load, Base, Recent load, Freshness, Weekly ramp, Load ratio, Hill-adjusted pace, Effort ratio, Aerobic efficiency, Heart-rate drift, Best efforts. Alternatives if you prefer: "Training base" for Base, "Fatigue" (generic word) for Recent load. Confirm before Stage 4 copy.

---

## 8. Debrief integration (Stage 4)

- Build a `metrics` object per run with only the metrics present (and their method/version), e.g. `{ run_load: 58, load_method: "pace", effort_ratio: 0.72, best_efforts: ["1 km, 90 days"] }`.
- Prompt rule added to `RUN_DEBRIEF_SYSTEM_PROMPT` and the on-device prompt port (`OnDeviceDebriefGenerator.swift`): "Mention a metric only if it is in `metrics`. Never estimate or invent a missing one. Use the runner-facing names." The sentences in Section 3 are style examples, not templates.
- Eval: add cases to `prompt_eval_live.ts` where `metrics` is empty, partial and full; fail if the output mentions a missing metric.

## 9. Sources (public, read 2026-11-30)

- TrainingPeaks help: [Training Stress Scores Explained](https://help.trainingpeaks.com/hc/en-us/articles/204071944-Training-Stress-Scores-TSS-Explained), [Aerobic Decoupling and Efficiency Factor](https://help.trainingpeaks.com/hc/en-us/articles/204071724-Aerobic-Decoupling-Pw-Hr-and-Pa-HR-and-Efficiency-Factor-EF), [Fitness (CTL)](https://help.trainingpeaks.com/hc/en-us/articles/204071884-Fitness-CTL), [Low rTSS and Trail Running](https://help.trainingpeaks.com/hc/en-us/articles/205229730-Low-rTSS-and-Trail-Running), [How does TrainingPeaks calculate my threshold?](https://help.trainingpeaks.com/hc/en-us/articles/204071774-How-does-TrainingPeaks-calculate-my-threshold).
- TrainingPeaks learn/blog: [rTSS explained](https://www.trainingpeaks.com/learn/articles/running-training-stress-score-rtss-explained/), [What is Normalized Graded Pace](https://www.trainingpeaks.com/learn/articles/what-is-normalized-graded-pace/), [TSS vs hrTSS](https://www.trainingpeaks.com/learn/articles/training-with-tss-vs-hrtss-whats-the-difference/), [The Science of the Performance Manager](https://www.trainingpeaks.com/learn/articles/the-science-of-the-performance-manager/).
- Background literature (not vendor): Banister impulse-response model (fitness/fatigue EWMA); Foster et al. 2001 (session-RPE); Minetti et al. 2002 (energy cost of running on slopes); the debate on acute:chronic workload ratio and injury (e.g. Impellizzeri et al. 2020), which is why this spec shows no risk scale.

Not verified this session: whether any of the vendor pages changed after 2026-11-30, and trademark status of each term.
