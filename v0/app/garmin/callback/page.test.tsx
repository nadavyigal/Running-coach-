import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const searchParamsRef = vi.hoisted(() => ({ current: new URLSearchParams() }))
const replaceMock = vi.hoisted(() => vi.fn())
const openRelayMock = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParamsRef.current,
}))

const wearableDevicesMock = vi.hoisted(() => ({
  where: vi.fn(() => ({ first: vi.fn(async () => undefined) })),
  add: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/lib/db', () => ({ db: { wearableDevices: wearableDevicesMock } }))

const getCurrentUserMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/dbUtils', () => ({ getCurrentUser: getCurrentUserMock }))

vi.mock('@/lib/analytics', () => ({ trackAnalyticsEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/garminFirstAhaStorage', () => ({ hasSeenGarminFirstAha: () => true }))

vi.mock('@/lib/garmin/oauth-return', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/garmin/oauth-return')>()
  return { ...actual, openGarminNativeRelay: openRelayMock }
})

import GarminCallbackPage from './page'

describe('/garmin/callback page', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    getCurrentUserMock.mockResolvedValue({ id: 3 })
  })

  afterEach(() => {
    fetchMock.mockReset()
    openRelayMock.mockReset()
    replaceMock.mockReset()
    vi.unstubAllGlobals()
  })

  it('relays code and state to the app for a native state and does not exchange on the web', async () => {
    searchParamsRef.current = new URLSearchParams({ code: 'garmin-code', state: 'v2.n.iv.ct.tag' })

    render(<GarminCallbackPage />)

    await waitFor(() =>
      expect(openRelayMock).toHaveBeenCalledWith('runsmart://garmin/callback?code=garmin-code&state=v2.n.iv.ct.tag')
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: 'Open the app' }).getAttribute('href')).toBe(
      'runsmart://garmin/callback?code=garmin-code&state=v2.n.iv.ct.tag'
    )
  })

  it('exchanges the code on the web for a web state', async () => {
    searchParamsRef.current = new URLSearchParams({ code: 'garmin-code', state: 'v2.w.iv.ct.tag' })
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, userId: 42 }), { status: 200 }))

    render(<GarminCallbackPage />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/devices/garmin/callback', expect.anything()))
    expect(openRelayMock).not.toHaveBeenCalled()
  })

  it('stores the device under the local user when the server Garmin key differs', async () => {
    searchParamsRef.current = new URLSearchParams({ code: 'garmin-code', state: 'v2.w.iv.ct.tag' })
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, userId: 987654321, device: { name: 'Forerunner', deviceId: 'garmin-x' } }),
        { status: 200 }
      )
    )

    render(<GarminCallbackPage />)

    await waitFor(() => expect(wearableDevicesMock.add).toHaveBeenCalled())
    expect(wearableDevicesMock.where).toHaveBeenCalledWith({ userId: 3, type: 'garmin' })
    expect(wearableDevicesMock.add).toHaveBeenCalledWith(expect.objectContaining({ userId: 3, deviceId: 'garmin-x' }))
  })

  it('does not exchange the code or report success when the local user cannot be resolved', async () => {
    searchParamsRef.current = new URLSearchParams({ code: 'garmin-code', state: 'v2.w.iv.ct.tag' })
    getCurrentUserMock.mockResolvedValue(null)

    render(<GarminCallbackPage />)

    expect(await screen.findByText(/Could not load your CoachRunner profile on this device/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText('Connection completed successfully.')).toBeNull()
  })
})
