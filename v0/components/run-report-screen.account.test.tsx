import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Both screens ask the server, wait, and then write local data by id. Ids repeat
// between accounts, so an answer that arrives after an account change must be dropped.
const dbUtils = vi.hoisted(() => ({
  getRunById: vi.fn(async () => ({
    id: 1, userId: 1, type: 'easy', distance: 5, duration: 1800, completedAt: new Date(), createdAt: new Date(),
  })),
  updateRun: vi.fn(async () => undefined),
  getActivePlan: vi.fn(async () => ({ id: 1, title: 'plan' })),
}))
const engine = vi.hoisted(() => ({
  shouldAdaptPlan: vi.fn(async () => ({ shouldAdapt: true, confidence: 90, reason: 'r' })),
  adaptExistingPlan: vi.fn(async () => ({ id: 2, title: 'adapted' })),
}))
vi.mock('@/lib/dbUtils', () => ({ dbUtils, recordAhaMoment: vi.fn() }))
vi.mock('@/lib/planAdaptationEngine', () => ({ planAdaptationEngine: engine }))
vi.mock('@/lib/analytics', () => ({ trackAnalyticsEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/contextDetector', () => ({ detectNoticeContext: vi.fn(async () => null) }))

import { suspendLocalData } from '@/lib/userMemory'
import { CoachingFeedbackModal } from './coaching-feedback-modal'
import { RunReportScreen } from './run-report-screen'

let answer: () => void
beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = vi.fn((url: string) => new Promise((resolve) => {
    const respond = () => resolve(new Response(JSON.stringify({ report: { shortSummary: 's' }, source: 'ai' })))
    if (url === '/api/run-report' || url === '/api/coaching/feedback') answer = respond
    else respond()
  })) as unknown as typeof fetch
})

const asked = (url: string) => waitFor(() => expect(global.fetch).toHaveBeenCalledWith(url, expect.anything()), { timeout: 5000 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

describe.each([[true, 0], [false, 1]])('an answer that arrives late (account changed: %s)', (changed, writes) => {
  it('run report', async () => {
    render(<RunReportScreen runId={1} onBack={() => {}} />)
    await asked('/api/run-report')
    if (changed) suspendLocalData(null)
    answer()
    await settle()
    expect(dbUtils.updateRun).toHaveBeenCalledTimes(writes)
  })

  it('plan after feedback', async () => {
    render(<CoachingFeedbackModal isOpen onClose={() => {}} interactionType="chat_response" userId={1} />)
    fireEvent.click(screen.getByText('Not Helpful'))
    await asked('/api/coaching/feedback')
    if (changed) suspendLocalData(null)
    answer()
    await settle()
    expect(engine.adaptExistingPlan).toHaveBeenCalledTimes(writes)
  })
})
