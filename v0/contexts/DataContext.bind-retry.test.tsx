import { act, render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const bindLocalDataToAccount = vi.hoisted(() => vi.fn())

vi.mock('@/lib/userMemory', () => ({
  bindLocalDataToAccount,
  captureLocalDataGuard: () => () => true,
  syncUserMemory: vi.fn(async () => false),
}))
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: '00000000-0000-4000-8000-00000000000a' }, loading: false }),
}))
vi.mock('@/lib/hooks/useGarminRealtime', () => ({ useGarminRealtime: () => undefined }))
vi.mock('@/lib/dbUtils', () => ({ dbUtils: { getCurrentUser: async () => null } }))

import { DataProvider } from './DataContext'

describe('DataProvider account bind', () => {
  it('binds again when the browser comes back online after a failed bind', async () => {
    bindLocalDataToAccount.mockResolvedValueOnce(false).mockResolvedValue(true)

    render(
      <DataProvider>
        <div />
      </DataProvider>
    )
    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledTimes(1))

    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(bindLocalDataToAccount).toHaveBeenCalledTimes(2))
    expect(bindLocalDataToAccount).toHaveBeenLastCalledWith('00000000-0000-4000-8000-00000000000a')
  })
})
