import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PerformanceManagementChart } from './performance-management-chart'

function mockPoints(points: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ points }), { status: 200 }))
  )
}

describe('PerformanceManagementChart', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('labels the lines as plain averages and makes no fitness or form claim', async () => {
    mockPoints([{ date: '2026-11-28', acuteLoad7dAvg: 40, chronicLoad28dAvg: 35, loadBalance: -5 }])

    const { container } = render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/plain average of daily heart-rate load/)).toBeTruthy()
    expect(screen.getByText('Training load: 7-day vs 28-day average')).toBeTruthy()
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/PMC|CTL|ATL|TSB|Fitness|Fatigue|Form|Fresh|Tired|Optimal/)
  })

  it('says what data is needed when there is none', async () => {
    mockPoints([])

    render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/needs runs synced from Garmin with heart rate/)).toBeTruthy()
  })
})
