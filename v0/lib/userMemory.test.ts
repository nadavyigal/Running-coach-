import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/dbUtils', () => ({ dbUtils: {} }))

import { getUserMemoryKey, restoreUserMemory } from './userMemory'

describe('user memory backup key', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('creates one 256-bit hex key and reuses it', () => {
    const first = getUserMemoryKey()

    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(getUserMemoryKey()).toBe(first)
  })

  it('sends the key in a header and no device id in the URL', async () => {
    window.localStorage.setItem('runsmart_device_id', '3f2b8c1a-9d4e-4f7a-b2c6-1a5e8d0f9b34')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ snapshot: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await restoreUserMemory()

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/user-memory')
    expect((init.headers as Record<string, string>)['x-runsmart-memory-key']).toBe(getUserMemoryKey())
  })
})
