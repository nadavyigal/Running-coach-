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

  it('uses our own names and makes no fitness, form or risk claim', async () => {
    mockPoints([{ date: '2026-11-28', base: 35, recentLoad: 40, freshness: -5, loadRatio: 1.14 }])

    const { container } = render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/Base is your load over about six weeks/)).toBeTruthy()
    expect(screen.getByText('Training load: base and recent load')).toBeTruthy()
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/PMC|CTL|ATL|TSB|Fitness|Fatigue|Form\b|Tired|Optimal|risk|Danger/)
  })

  it('says what data is needed when there is none', async () => {
    mockPoints([])

    render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/needs Garmin runs with heart rate/)).toBeTruthy()
  })
})
