import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dbUtils = vi.hoisted(() => ({
  initializeDatabase: vi.fn(async () => true),
  seedChallengeTemplates: vi.fn(async () => undefined),
  performStartupMigration: vi.fn(async () => true),
  fixMultipleActivePlans: vi.fn(async () => ({ plansDeactivated: 0, usersFixed: 0 })),
  ensureUserReady: vi.fn(async () => ({ id: 1, onboardingComplete: false })),
}))
const data = vi.hoisted(() => ({ error: null as string | null }))

vi.mock('@/lib/dbUtils', () => ({ dbUtils }))
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, profileId: null }) }))
vi.mock('@/contexts/DataContext', () => ({ useData: () => data }))
vi.mock('@/lib/run-recording', () => ({ syncUserRunData: vi.fn(async () => ({})) }))
vi.mock('@/lib/recording-checkpoint', () => ({
  RecordingCheckpointService: class { getIncompleteSession = async () => null },
}))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/homepage-intro', () => ({ HomepageIntro: () => null }))
vi.mock('@/components/auth/welcome-modal', () => ({ WelcomeModal: () => null }))
vi.mock('@/components/run-recovery-modal', () => ({ RunRecoveryModal: () => null }))

import { openLocalDatabase, suspendDatabase } from '@/lib/db'
import RunSmartApp from './page-client'

describe('page startup waits for the account data', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    data.error = null
    suspendDatabase()
  })
  afterEach(() => openLocalDatabase('RunSmartDB'))

  it('creates no user while the bind has not succeeded, then starts once it has', async () => {
    data.error = 'Could not load account data. Retrying.'
    render(<RunSmartApp />)
    await waitFor(() => expect(screen.getByText(data.error!)).toBeInTheDocument())
    await new Promise((resolve) => setTimeout(resolve, 3200)) // past the 3 s safety timeout
    expect(screen.getByText(data.error!)).toBeInTheDocument()
    Object.values(dbUtils).forEach((step) => expect(step).not.toHaveBeenCalled())

    openLocalDatabase('RunSmartDB')
    await waitFor(() => expect(dbUtils.ensureUserReady).toHaveBeenCalledTimes(1))
  })

  it('a page replaced while waiting never starts', async () => {
    const view = render(<RunSmartApp />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    view.unmount()
    openLocalDatabase('RunSmartDB')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(dbUtils.ensureUserReady).not.toHaveBeenCalled()
  })
})
