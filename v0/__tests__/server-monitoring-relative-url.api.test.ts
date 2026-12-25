/**
 * Production, 2026-12-23: every slow or flagged API call logged
 * "TypeError: Failed to parse URL from /api/monitoring/..." because the shared
 * monitors posted to relative URLs from the server. These tests keep Node's real
 * URL parsing, so a relative URL fails here the same way it does on Vercel.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  // The shared setup file needs jsdom. A Vercel function has no window, and the
  // monitors read it when they are imported, so it goes away before the imports.
  vi.stubGlobal('window', undefined)
  process.env.OPENAI_API_KEY = 'sk-test-0123456789abcdefghijklmnopqrstuvwxyz'
  return { generateObject: vi.fn(), signedIn: true }
})

vi.mock('ai', () => ({ generateObject: mocks.generateObject }))
vi.mock('@ai-sdk/openai', () => ({ openai: (model: string) => ({ model }) }))
vi.mock('@/lib/ai-observability', () => ({ captureAIGeneration: async () => undefined }))
vi.mock('@/lib/api-auth', () => ({
  requireApiUser: async () =>
    mocks.signedIn
      ? { user: { id: 'test-user' } }
      : { response: Response.json({ error: 'Sign in' }, { status: 401 }) },
}))

import { POST as runReport } from '@/app/api/run-report/route'
import { POST as metrics } from '@/app/api/monitoring/metrics/route'
import { POST as performanceAlert } from '@/app/api/monitoring/performance-alert/route'
import { POST as securityAlert } from '@/app/api/security/alert/route'
import { POST as securityEvent } from '@/app/api/security/event/route'
import { handleCSPViolation, rateLimiter } from '@/lib/security.config'
import { PerformanceMonitor } from '@/lib/performance.monitoring'
import { SecurityMonitor } from '@/lib/security.monitoring'

type Handler = (request: Request) => Promise<Response>

const logged: unknown[][] = []
const fetchSpy = vi.fn()
const rejections: unknown[] = []
const onRejection = (reason: unknown) => rejections.push(reason)

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://www.runsmart-ai.com${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'user-agent': 'CoachRunner/62', ...headers },
    body: JSON.stringify(body),
  })
}

const run = {
  run: { id: 'b7c1', type: 'easy', distanceKm: 5.2, durationSeconds: 1800, completedAt: '2026-12-23T09:00:00Z' },
  gps: { points: 0 },
  upcomingWorkouts: [],
}

// Let the fire-and-forget reports settle before looking at the log.
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

function expectNoUrlErrors() {
  const text = logged
    .flat()
    .map((entry) => (entry instanceof Error ? `${entry.message} ${String(entry.cause)}` : String(entry)))
    .join('\n')
  expect(text).not.toMatch(/Failed to parse URL|ERR_INVALID_URL|Invalid URL/)
  expect(text).not.toMatch(/Failed to (report|send)/)
  expect(rejections).toEqual([])
  expect(fetchSpy).not.toHaveBeenCalled()
}

beforeEach(() => {
  logged.length = 0
  rejections.length = 0
  mocks.signedIn = true
  mocks.generateObject.mockReset().mockRejectedValue(new Error('AI is off in this test'))
  vi.stubEnv('NODE_ENV', 'production')

  // `new Request` is Node's own parser: it throws the production error for "/api/...".
  fetchSpy.mockReset().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    new Request(input, init)
    return Response.json({})
  })
  vi.stubGlobal('window', undefined)
  vi.stubGlobal('fetch', fetchSpy)

  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args))
  }
  process.on('unhandledRejection', onRejection)
})

afterEach(() => {
  process.off('unhandledRejection', onRejection)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('server monitoring never posts to a relative URL', () => {
  it('answers a signed-in run report', async () => {
    const response = await (runReport as unknown as Handler)(post('/api/run-report', run))
    await settle()
    expect(response.status).toBe(200)
    expectNoUrlErrors()
  })

  it('answers a signed-out run report, which also raises an error-rate alert', async () => {
    mocks.signedIn = false
    const response = await (runReport as unknown as Handler)(post('/api/run-report', run))
    await settle()
    expect(response.status).toBe(401)
    expectNoUrlErrors()
  })

  it('answers a run report from a user agent that raises a security event', async () => {
    const response = await (runReport as unknown as Handler)(
      post('/api/run-report', run, { 'user-agent': 'python-requests/2.32' })
    )
    await settle()
    expect(response.status).toBe(200)
    expectNoUrlErrors()
    // At warn level, because logger.log is silent in production, and without the caller's details.
    const events = vi.mocked(console.warn).mock.calls.filter(([entry]) => String(entry).startsWith('Security event:'))
    expect(events.length).toBeGreaterThan(0)
    expect(JSON.stringify(events)).not.toContain('python-requests')
  })

  it('answers 429, not 500, when the rate limit raises security alerts', async () => {
    vi.spyOn(rateLimiter, 'check').mockResolvedValue({
      success: false, limit: 50, remaining: 0, reset: new Date(),
    })
    for (let i = 0; i < 4; i += 1) {
      const response = await (runReport as unknown as Handler)(post('/api/run-report', run))
      expect(response.status).toBe(429)
    }
    await settle()
    expectNoUrlErrors()
  })

  it.each([
    ['/api/monitoring/metrics', metrics],
    ['/api/monitoring/performance-alert', performanceAlert],
    ['/api/security/alert', securityAlert],
    ['/api/security/event', securityEvent],
  ])('%s does not report on itself over HTTP', async (path, handler) => {
    const response = await (handler as unknown as Handler)(post(path, { name: 'x', value: 1 }))
    await settle()
    expect(response.status).toBe(200)
    expectNoUrlErrors()
  })

  it('keeps metrics, alerts and events in memory on the server', async () => {
    const performance = new PerformanceMonitor()
    performance.trackApiCall('/api/run-report', 0, 5000, true)
    expect(performance.getMetrics().apiResponseTime).toBe(5000)
    expect(performance.getCriticalAlerts()).toHaveLength(1)

    const security = new SecurityMonitor()
    security.trackSecurityEvent({ type: 'xss_attempt', severity: 'critical', message: 'test' })
    expect(security.getSecurityMetrics().totalEvents).toBe(1)

    handleCSPViolation({ 'document-uri': 'https://www.runsmart-ai.com/' })
    await settle()
    expectNoUrlErrors()
    // The alerts still reach the server log, which is all the HTTP endpoints did.
    expect(logged.flat().join('\n')).toContain('Performance Alert [CRITICAL]')
  })
})

describe('server-only code', () => {
  it('has no fetch to a relative URL', () => {
    const offenders: string[] = []
    for (const root of ['app/api', 'lib/server']) {
      for (const file of readdirSync(join(process.cwd(), root), { recursive: true }) as string[]) {
        if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue
        const source = readFileSync(join(process.cwd(), root, file), 'utf8')
        if (/\bfetch\(\s*['"`]\//.test(source)) offenders.push(join(root, file))
      }
    }
    expect(offenders).toEqual([])
  })
})
