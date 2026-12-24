/**
 * Invalid optional data must not discard a run whose distance and duration are
 * valid, and a run without them must not get an AI report.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  process.env.OPENAI_API_KEY = "sk-test-0123456789abcdefghijklmnopqrstuvwxyz"
  return { generateObject: vi.fn(), warn: vi.fn(), capture: vi.fn(async () => undefined) }
})

vi.mock("ai", () => ({ generateObject: mocks.generateObject }))
vi.mock("@ai-sdk/openai", () => ({ openai: (model: string) => ({ model }) }))
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: async () => ({ user: { id: "test-user" }, response: null }),
}))
vi.mock("@/lib/ai-observability", () => ({ captureAIGeneration: mocks.capture }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn(), debug: vi.fn(), log: vi.fn() },
}))

import { z } from "zod"

import { POST } from "@/app/api/run-report/route"
import { parseDroppingInvalid } from "@/lib/parse-dropping-invalid"

const run = { id: 42, type: "easy", distanceKm: 5.2, durationSeconds: 1800, heartRateBpm: 148 }

// What /api/garmin/activity-telemetry returns for a row with no sport, start
// time, splits or heart rate: every absent value is an explicit null.
const garminTelemetry = {
  activityId: null,
  startTime: null,
  sport: null,
  distanceKm: 5.2,
  durationSec: 1800,
  avgHr: null,
  maxHr: null,
  avgPaceSecPerKm: null,
  avgCadenceSpm: 171,
  maxCadenceSpm: null,
  elevationGainM: null,
  elevationLossM: null,
  maxSpeedMps: null,
  calories: null,
  laps: [
    { index: 1, distanceKm: 5.2, durationSec: 1800, paceSecPerKm: 346, avgHr: null, avgCadence: null, elevationGainM: null },
  ],
  splits: [],
  intervals: [],
  analytics: {
    pacing: { count: 1, variabilitySecPerKm: 0, firstHalfPaceSecPerKm: null, secondHalfPaceSecPerKm: null, splitDeltaSecPerKm: null },
    cadence: { avgSpm: null, maxSpm: null, driftPct: null },
    intervals: { count: 0, fastestPaceSecPerKm: null, slowestPaceSecPerKm: null, consistencyPct: null },
  },
}

async function sendReport(body: unknown) {
  const response = await POST(
    new Request("http://localhost/api/run-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as Parameters<typeof POST>[0]
  )
  const messages = mocks.generateObject.mock.calls[0]?.[0]?.prompt as
    | Array<{ role: string; content: string }>
    | undefined
  const prompt = messages?.find((message) => message.role === "user")?.content ?? ""
  return { status: response.status, json: await response.json(), prompt }
}

function expectRunKept(result: Awaited<ReturnType<typeof sendReport>>) {
  expect(result.json.source).toBe("ai")
  expect(result.prompt).toContain('"distanceKm": 5.2')
  expect(result.prompt).toContain('"durationMinutes": 30')
  expect(result.prompt).toContain('"heartRateBpm": 148')
}

const flagCodes = (json: { report: { safetyFlags?: Array<{ code: string }> } }) =>
  (json.report.safetyFlags ?? []).map((flag) => flag.code)

beforeEach(() => {
  mocks.warn.mockClear()
  mocks.capture.mockClear()
  mocks.generateObject.mockReset().mockResolvedValue({
    object: {
      runId: 42,
      summary: ["Steady 5.2 km."],
      effort: "easy",
      metrics: { paceStability: "Steady." },
      recovery: { priority: ["Hydrate."] },
    },
  })
})

describe("POST /api/run-report with invalid optional data", () => {
  it("keeps the run when Garmin telemetry has null text fields", async () => {
    const result = await sendReport({ run, garminTelemetry })

    expectRunKept(result)
    expect(result.prompt).toContain('"avgCadenceSpm": 171')
    // null is how the client says "no value": nothing was dropped.
    expect(mocks.warn).not.toHaveBeenCalled()
  })

  it("does not turn null Garmin numbers into zeros", async () => {
    const { prompt } = await sendReport({ run, garminTelemetry: { ...garminTelemetry, activityId: "1", startTime: "x", sport: "RUNNING" } })

    expect(prompt).toContain('"avgCadenceSpm": 171')
    expect(prompt).not.toContain('"maxHr"')
    expect(prompt).not.toContain('"splitDeltaSecPerKm"')
    expect(prompt).not.toContain('"consistencyPct"')
  })

  it("keeps the run when GPS accuracy is negative, and logs field names only", async () => {
    const result = await sendReport({
      run,
      gps: { points: 900, startAccuracy: -1, endAccuracy: 6.5, averageAccuracy: -0.73 },
    })

    expectRunKept(result)
    expect(result.prompt).toContain("Pace looked steady overall.")
    expect(mocks.warn).toHaveBeenCalledTimes(1)
    expect(mocks.warn.mock.calls[0]?.[1]).toEqual({ fields: ["gps.averageAccuracy", "gps.startAccuracy"] })
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toMatch(/-1|0\.73|test-user/)
  })

  it.each([
    ["calories", { run: { ...run, calories: -5 } }, ["run.calories"]],
    ["feedback", { run, userFeedback: { rpe: 14, soreness: 3 } }, ["userFeedback.rpe", "userFeedback.soreness"]],
    ["a whole section", { run, gps: "none" }, ["gps"]],
    ["history", { run, historicalContext: { readinessScore: 140, weeklyVolume7d: 5.2 } }, ["historicalContext.readinessScore"]],
  ])("keeps the run when %s is invalid", async (_label, body, fields) => {
    expectRunKept(await sendReport(body))
    expect(mocks.warn.mock.calls[0]?.[1]).toEqual({ fields })
  })

  it("drops only the list entries that cannot be used", async () => {
    const result = await sendReport({
      run,
      historicalContext: {
        recentRuns: [
          { type: "first", distanceKm: 3.1 },
          { type: "bad-a", distanceKm: "far" },
          { type: "bad-b", distanceKm: -2, paceSecPerKm: -1 },
          { type: "last", distanceKm: 8.4, paceSecPerKm: -1 },
        ],
      },
    })

    expectRunKept(result)
    expect(result.prompt).toContain('"type": "first"')
    expect(result.prompt).toContain('"type": "last"')
    expect(result.prompt).toContain('"distanceKm": 8.4')
    expect(result.prompt).not.toContain('"type": "bad-')
    expect(mocks.warn.mock.calls[0]?.[1]).toEqual({
      fields: [
        "historicalContext.recentRuns[]",
        "historicalContext.recentRuns[].distanceKm",
        "historicalContext.recentRuns[].paceSecPerKm",
      ],
    })
  })

  it("does not touch the entry after one that is removed", async () => {
    const result = await sendReport({
      run,
      historicalContext: {
        recentRuns: [
          { type: "bad", paceSecPerKm: -1 },
          { type: "next", distanceKm: 8.4, paceSecPerKm: 333 },
        ],
      },
    })

    expectRunKept(result)
    expect(result.prompt).not.toContain('"type": "bad"')
    expect(result.prompt).toContain('"type": "next"')
    expect(result.prompt).toContain('"paceSecPerKm": 333')
  })

  it("still raises the injury flag from notes when other data is invalid", async () => {
    const result = await sendReport({
      run: { ...run, notes: "Sharp knee pain at the end" },
      gps: { points: 900, averageAccuracy: -1 },
    })

    expectRunKept(result)
    expect(flagCodes(result.json)).toContain("injury_signal")
  })
})

describe("POST /api/run-report without a usable distance or duration", () => {
  it.each([
    ["distance is null", { run: { ...run, distanceKm: null } }, ["run.distanceKm"]],
    ["distance is absent", { run: { ...run, distanceKm: undefined } }, ["run.distanceKm"]],
    ["distance is zero", { run: { ...run, distanceKm: 0 } }, ["run.distanceKm"]],
    ["distance is infinite", { run: { ...run, distanceKm: "Infinity" } }, ["run.distanceKm"]],
    ["duration is null", { run: { ...run, durationSeconds: null } }, ["run.durationSeconds"]],
    ["duration is negative", { run: { ...run, durationSeconds: -10 } }, ["run.durationSeconds"]],
    ["run is absent", {}, ["run.distanceKm", "run.durationSeconds"]],
    ["body is not an object", "nope", ["run.distanceKm", "run.durationSeconds"]],
  ])("returns a fallback without calling the AI when %s", async (_label, body, fields) => {
    const { status, json } = await sendReport(body)

    expect(status).toBe(200)
    expect(json.source).toBe("fallback")
    expect(mocks.generateObject).not.toHaveBeenCalled()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(json.report.coachScore).toBeUndefined()
    expect(json.report.summary.join(" ")).toContain("distance or duration is missing")
    expect(json.report.summary.join(" ")).not.toContain("habit building")
    expect(flagCodes(json)).toContain("missing_data")
    expect(mocks.warn.mock.calls.at(-1)?.[1]).toEqual({ fields })
  })

  it("still raises the injury flag from notes", async () => {
    const { json } = await sendReport({ run: { ...run, distanceKm: null, notes: "כאב בברך" } })

    expect(json.source).toBe("fallback")
    expect(flagCodes(json)).toContain("injury_signal")
  })

  it("uses the Garmin distance and duration when the run has none", async () => {
    const result = await sendReport({
      run: { ...run, distanceKm: null, durationSeconds: null },
      garminTelemetry,
    })

    expectRunKept(result)
  })
})

describe("parseDroppingInvalid", () => {
  // Removing items one at a time took over 11 seconds of CPU for this list.
  it("stays fast when a long list is full of invalid items", () => {
    const schema = z.object({ tags: z.array(z.string()).optional() })
    const count = 60_000
    const body = { tags: [...Array(count).fill(0), ...Array(count).fill("ok")] }

    const start = process.cpuUsage()
    const { data, dropped } = parseDroppingInvalid(schema, body)
    const used = process.cpuUsage(start)

    expect(data.tags).toHaveLength(count)
    expect(data.tags?.every((tag) => tag === "ok")).toBe(true)
    expect(dropped).toEqual(["tags[]"])
    expect((used.user + used.system) / 1000).toBeLessThan(4000)
  }, 30_000)
})
