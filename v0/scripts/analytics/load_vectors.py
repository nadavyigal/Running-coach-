#!/usr/bin/env python3
"""Reference implementation of the training-load math (spec:
specs/runsmart-training-analytics.md) and generator of the shared test vectors.

The TypeScript (v0/lib/analytics) and Swift (iOS Services/Analytics) versions
must reproduce lib/analytics/fixtures/load-vectors.json to 1e-6. Change the
math here first, regenerate, then copy the JSON byte-identical to the iOS repo
(IOS RunSmart appTests/Fixtures/load-vectors.json).

Run: python3 -I v0/scripts/analytics/load_vectors.py > v0/lib/analytics/fixtures/load-vectors.json
"""
import json
import math

EARTH_RADIUS_M = 6371000.0
MAX_SEGMENT_SECONDS = 30.0
MAX_SPEED_MPS = 10.0
GRADE_LIMIT = 0.45
ROLLING_SECONDS = 30
MIN_SERIES_SECONDS = 60
RATIO_CAP = 1.5
RPE_THRESHOLD = 7.0
BASE_DAYS = 42.0
RECENT_DAYS = 7.0
THRESHOLD_WINDOW_SECONDS = 2700  # best 45-minute effort
THRESHOLD_MAX_RUN_SECONDS = 4500
BEST_EFFORT_SECONDS = [60, 300, 600, 1200, 1800, 3600]
BEST_EFFORT_METERS = [1000, 5000, 10000]


def haversine(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def grade_cost_factor(g):
    """Energy cost of running on grade g relative to flat (Minetti et al. 2002)."""
    cost = 155.4 * g**5 - 30.4 * g**4 - 43.3 * g**3 + 46.3 * g**2 + 19.5 * g + 3.6
    return cost / 3.6


def per_second_series(points):
    """Returns (adjusted_speeds, raw_speeds), one value per second of valid movement."""
    adjusted, raw = [], []
    for prev, cur in zip(points, points[1:]):
        dt = cur["t"] - prev["t"]
        if dt <= 0 or dt > MAX_SEGMENT_SECONDS:
            continue
        d = haversine(prev["lat"], prev["lon"], cur["lat"], cur["lon"])
        v = d / dt
        if v > MAX_SPEED_MPS:
            continue
        g = 0.0
        if prev.get("alt") is not None and cur.get("alt") is not None and d >= 1.0:
            g = max(-GRADE_LIMIT, min(GRADE_LIMIT, (cur["alt"] - prev["alt"]) / d))
        n = max(1, int(math.floor(dt + 0.5)))
        adjusted.extend([v * grade_cost_factor(g)] * n)
        raw.extend([v] * n)
    return adjusted, raw


def hill_adjusted_speed(points):
    adjusted, _ = per_second_series(points)
    if len(adjusted) < MIN_SERIES_SECONDS:
        return None
    rolling = []
    window = sum(adjusted[:ROLLING_SECONDS])
    rolling.append(window / ROLLING_SECONDS)
    for i in range(ROLLING_SECONDS, len(adjusted)):
        window += adjusted[i] - adjusted[i - ROLLING_SECONDS]
        rolling.append(window / ROLLING_SECONDS)
    mean4 = sum(r**4 for r in rolling) / len(rolling)
    return mean4 ** 0.25


def best_window_speed(raw, seconds):
    if seconds <= 0 or len(raw) < seconds:
        return None
    window = sum(raw[:seconds])
    best = window
    for i in range(seconds, len(raw)):
        window += raw[i] - raw[i - seconds]
        best = max(best, window)
    return best / seconds


def best_distance_seconds(raw, meters):
    cum = [0.0]
    for v in raw:
        cum.append(cum[-1] + v)
    best = None
    j = 0
    for k in range(1, len(cum)):
        while j < k and cum[k] - cum[j + 1] >= meters:
            j += 1
        if cum[k] - cum[j] >= meters:
            span = k - j
            best = span if best is None else min(best, span)
    return best


def best_efforts(points):
    _, raw = per_second_series(points)
    return {
        "bySeconds": {str(s): best_window_speed(raw, s) for s in BEST_EFFORT_SECONDS},
        "byMeters": {str(m): best_distance_seconds(raw, m) for m in BEST_EFFORT_METERS},
    }


def run_load(inp):
    seconds = inp.get("movingSeconds") or 0
    if seconds <= 0:
        return {"load": None, "method": "none"}
    hours = seconds / 3600.0
    ts, adj = inp.get("thresholdSpeed"), inp.get("hillAdjustedSpeed")
    thr, hr = inp.get("thresholdHR"), inp.get("averageHR")
    rpe = inp.get("rpe")
    if ts and ts > 0 and adj and adj > 0:
        ratio, method = min(adj / ts, RATIO_CAP), "pace"
    elif thr and thr > 0 and hr and hr > 0:
        ratio, method = min(hr / thr, RATIO_CAP), "heart_rate"
    elif rpe is not None and 1 <= rpe <= 10:
        ratio, method = rpe / RPE_THRESHOLD, "rpe"
    else:
        return {"load": None, "method": "none"}
    return {"load": hours * ratio * ratio * 100.0, "method": method}


def trends(daily_loads):
    out, bases = [], []
    base = recent = 0.0
    for i, load in enumerate(daily_loads):
        prev_base, prev_recent = base, recent
        base = prev_base + (load - prev_base) / BASE_DAYS
        recent = prev_recent + (load - prev_recent) / RECENT_DAYS
        bases.append(base)
        out.append({
            "base": base,
            "recent": recent,
            "freshness": prev_base - prev_recent,
            "ratio": recent / base if base > 0 else None,
            "weeklyRamp": base - bases[i - 7] if i >= 7 else None,
        })
    return out


def estimate_thresholds(runs):
    speeds, hrs = [], []
    for run in runs:
        moving, dist = run.get("movingSeconds") or 0, run.get("distanceMeters") or 0
        whole_run = THRESHOLD_WINDOW_SECONDS <= moving <= THRESHOLD_MAX_RUN_SECONDS
        if run.get("route"):
            _, raw = per_second_series(run["route"])
            best = best_window_speed(raw, THRESHOLD_WINDOW_SECONDS)
            if best:
                speeds.append(best)
        if whole_run and dist > 0:
            speeds.append(dist / moving)
        if whole_run and run.get("averageHR"):
            hrs.append(float(run["averageHR"]))
    return {"thresholdSpeed": max(speeds) if speeds else None, "thresholdHR": max(hrs) if hrs else None}


# ---------- synthetic inputs ----------

def route(seconds, speed, step=5, alt_fn=None, start=(32.08, 34.78), gaps=()):
    pts = []
    lat, lon = start
    meters_per_deg = math.pi * EARTH_RADIUS_M / 180.0
    t = 0
    while t <= seconds:
        if any(a <= t < b for a, b in gaps):
            t += step
            continue
        pts.append({
            "t": t,
            "lat": round(lat + (speed * t) / meters_per_deg, 9),
            "lon": lon,
            "alt": None if alt_fn is None else round(alt_fn(t), 3),
        })
        t += step
    return pts


def main():
    flat = route(1800, 3.2)
    hilly = route(1800, 3.0, alt_fn=lambda t: 20 + 15 * math.sin(t / 120.0))
    intervals_pts = []
    for p in route(1200, 3.0):
        intervals_pts.append(p)
    surge = route(1200, 4.5, step=5)
    fast_then_slow = [dict(p) for p in surge[:121]] + [
        {**p, "t": p["t"] + 600 + 5, "lat": round(surge[120]["lat"] + (p["lat"] - flat[0]["lat"]), 9)}
        for p in route(600, 2.5)[1:]
    ]
    with_gap = route(1800, 3.2, gaps=[(600, 700)])
    jump = route(300, 3.0)
    jump[30] = {**jump[30], "lat": jump[30]["lat"] + 0.01}
    tempo45 = route(2900, 3.6)

    routes = {
        "flat_3_2": flat,
        "hilly_3_0": hilly,
        "fast_then_slow": fast_then_slow,
        "with_gap": with_gap,
        "gps_jump": jump,
        "too_short": route(40, 3.0),
        "tempo_45min": tempo45,
    }

    vectors = {
        "version": 1,
        "constants": {
            "earthRadiusMeters": EARTH_RADIUS_M,
            "maxSegmentSeconds": MAX_SEGMENT_SECONDS,
            "maxSpeedMps": MAX_SPEED_MPS,
            "gradeLimit": GRADE_LIMIT,
            "rollingSeconds": ROLLING_SECONDS,
            "minSeriesSeconds": MIN_SERIES_SECONDS,
            "ratioCap": RATIO_CAP,
            "rpeThreshold": RPE_THRESHOLD,
            "baseDays": BASE_DAYS,
            "recentDays": RECENT_DAYS,
            "thresholdWindowSeconds": THRESHOLD_WINDOW_SECONDS,
            "thresholdMaxRunSeconds": THRESHOLD_MAX_RUN_SECONDS,
        },
        "gradeCostFactor": [{"grade": g, "factor": grade_cost_factor(g)} for g in [-0.45, -0.2, -0.1, 0.0, 0.05, 0.1, 0.2, 0.45]],
        "hillAdjustedSpeed": [{"name": n, "route": r, "expected": hill_adjusted_speed(r)} for n, r in routes.items()],
        "bestEfforts": [{"name": n, "route": routes[n], "expected": best_efforts(routes[n])} for n in ["flat_3_2", "fast_then_slow", "with_gap", "tempo_45min"]],
        "runLoad": [],
        "trends": [],
        "thresholds": [],
    }

    load_cases = [
        ("pace_at_threshold_1h", {"movingSeconds": 3600, "hillAdjustedSpeed": 3.5, "thresholdSpeed": 3.5, "averageHR": 160, "thresholdHR": 170, "rpe": 3}),
        ("pace_easy_45min", {"movingSeconds": 2700, "hillAdjustedSpeed": 2.8, "thresholdSpeed": 3.5}),
        ("pace_capped", {"movingSeconds": 1200, "hillAdjustedSpeed": 9.0, "thresholdSpeed": 3.5}),
        ("hr_when_no_pace_threshold", {"movingSeconds": 3000, "hillAdjustedSpeed": 3.0, "averageHR": 150, "thresholdHR": 170}),
        ("hr_when_no_route", {"movingSeconds": 3000, "thresholdSpeed": 3.5, "averageHR": 150, "thresholdHR": 170}),
        ("rpe_only", {"movingSeconds": 3600, "rpe": 7}),
        ("rpe_hard_30min", {"movingSeconds": 1800, "rpe": 9}),
        ("rpe_out_of_range", {"movingSeconds": 1800, "rpe": 11}),
        ("no_inputs", {"movingSeconds": 3600}),
        ("hr_without_threshold", {"movingSeconds": 3600, "averageHR": 150}),
        ("zero_duration", {"movingSeconds": 0, "rpe": 5}),
    ]
    for name, inp in load_cases:
        vectors["runLoad"].append({"name": name, "input": inp, "expected": run_load(inp)})

    week = [60, 0, 45, 0, 80, 0, 120]
    vectors["trends"] = [
        {"name": "empty", "dailyLoads": [], "expected": trends([])},
        {"name": "single_day", "dailyLoads": [100], "expected": trends([100])},
        {"name": "steady_6_weeks", "dailyLoads": week * 6, "expected": trends(week * 6)},
        {"name": "spike_after_base", "dailyLoads": week * 4 + [150, 150, 0, 150, 150, 0, 200], "expected": trends(week * 4 + [150, 150, 0, 150, 150, 0, 200])},
    ]

    threshold_runs = [
        ("route_best_45min", [{"movingSeconds": 2900, "distanceMeters": 10440, "route": tempo45, "averageHR": 168}]),
        ("whole_runs_only", [
            {"movingSeconds": 3000, "distanceMeters": 9600, "averageHR": 165},
            {"movingSeconds": 2800, "distanceMeters": 9100, "averageHR": 171},
            {"movingSeconds": 1500, "distanceMeters": 5500, "averageHR": 178},
        ]),
        ("nothing_long_enough", [{"movingSeconds": 1500, "distanceMeters": 5000, "averageHR": 175}]),
        ("empty", []),
    ]
    for name, runs in threshold_runs:
        vectors["thresholds"].append({"name": name, "runs": runs, "expected": estimate_thresholds(runs)})

    print(json.dumps(vectors, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
