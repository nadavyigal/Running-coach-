/**
 * The iOS app sends `run.id` as a string: a UUID, or a provider activity id.
 * An id the server cannot read as a number must not discard the run itself.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  process.env.OPENAI_API_KEY = "sk-test-0123456789abcdefghijklmnopqrstuvwxyz"
  return { generateObject: vi.fn(), warn: vi.fn() }
})

vi.mock("ai", () => ({ generateObject: mocks.generateObject }))
vi.mock("@ai-sdk/openai", () => ({ openai: (model: string) => ({ model }) }))
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: async () => ({ user: { id: "test-user" }, response: null }),
}))
vi.mock("@/lib/ai-observability", () => ({ captureAIGeneration: async () => undefined }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn(), debug: vi.fn(), log: vi.fn() },
}))

import { POST } from "@/app/api/run-report/route"

// Same shape as RunSmartDTO.RunReportRequest in the iOS app.
const iosPayload = (id: unknown) => ({
  run: {
    id,
    type: "easy",
    distanceKm: 5.2,
    durationSeconds: 1800,
    avgPaceSecondsPerKm: 346.15,
    completedAt: "2026-12-23T09:00:00Z",
    notes: "Garmin",
    heartRateBpm: 148,
  },
  gps: { points: 0 },
  upcomingWorkouts: [],
  historicalContext: { recentRuns: [], weeklyVolume7d: 5.2, weeklyVolume28d: 5.2, weeklyRunCount7d: 1 },
})

async function sendReport(id: unknown) {
  const response = await POST(
    new Request("http://localhost/api/run-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(iosPayload(id)),
    }) as Parameters<typeof POST>[0]
  )
  const messages = mocks.generateObject.mock.calls[0]?.[0]?.prompt as Array<{ role: string; content: string }>
  return { response, prompt: messages.find((message) => message.role === "user")?.content ?? "" }
}

describe("POST /api/run-report with iOS run ids", () => {
  beforeEach(() => {
    mocks.warn.mockClear()
    mocks.generateObject.mockReset().mockResolvedValue({
      object: {
        runId: 0,
        summary: ["Steady 5.2 km."],
        effort: "easy",
        metrics: { paceStability: "Steady." },
        recovery: { priority: ["Hydrate."] },
      },
    })
  })

  it.each([
    ["a UUID", "3F2504E0-4F89-41D3-9A0C-0305E82C3301"],
    ["a prefixed provider id", "garmin-20123456789"],
    ["null", null],
    ["no id", undefined],
  ])("keeps the run data when the id is %s", async (_label, id) => {
    const { response, prompt } = await sendReport(id)

    expect(response.status).toBe(200)
    expect((await response.json()).source).toBe("ai")
    expect(mocks.warn).not.toHaveBeenCalled()
    expect(prompt).toContain('"distanceKm": 5.2')
    expect(prompt).toContain('"durationMinutes": 30')
    expect(prompt).toContain('"heartRateBpm": 148')
    expect(prompt).toContain('"runId": 0')
  })

  it.each([
    ["number", 42, 42],
    ["numeric string", "20123456789", 20123456789],
  ])("still reads a %s id", async (_label, id, expected) => {
    const { prompt } = await sendReport(id)

    expect(prompt).toContain(`"runId": ${expected}`)
    expect(prompt).toContain('"distanceKm": 5.2')
  })
})
