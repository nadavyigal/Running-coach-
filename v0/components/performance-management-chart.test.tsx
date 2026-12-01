import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { computeGarminAcwrMetrics } from '@/lib/garminAcwr'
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

    expect(await screen.findByText(/Each line is a plain average of that daily load/)).toBeTruthy()
    expect(screen.getByText('Training load: 7-day vs 28-day average')).toBeTruthy()
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/PMC|CTL|ATL|TSB|Fitness|Fatigue|Form|Fresh|Tired|Optimal/)
  })

  it('shows load from activities without heart rate and says they count by time', async () => {
    // No-HR fixture: one 60-minute Garmin activity with no heart rate and no threshold.
    // The load math falls back to duration, so the averages are nonzero.
    const metrics = computeGarminAcwrMetrics({
      endDate: '2026-11-28',
      activities: [
        { startTime: '2026-11-28T06:00:00.000Z', durationSeconds: 3600, averageHeartRate: null },
      ],
    })
    expect(metrics.acuteLoad7d).toBeGreaterThan(0)
    expect(metrics.chronicLoad28d).toBeGreaterThan(0)

    mockPoints([
      {
        date: '2026-11-28',
        acuteLoad7dAvg: metrics.acuteLoad7d,
        chronicLoad28dAvg: metrics.chronicLoad28d,
        loadBalance: metrics.chronicLoad28d - metrics.acuteLoad7d,
      },
    ])

    const { container } = render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/Activities without heart rate count by time only/)).toBeTruthy()
    const text = container.textContent ?? ''
    expect(text).toMatch(/scaled by heart rate when Garmin has it/)
    expect(text).not.toMatch(/heart-rate load/)
    expect(text).not.toMatch(/needs Garmin activities with heart rate/)
  })

  it('does not claim heart rate is required when there is no data', async () => {
    mockPoints([])

    const { container } = render(<PerformanceManagementChart userId={42} days={30} />)

    expect(await screen.findByText(/fills in once your Garmin activities sync/)).toBeTruthy()
    expect(container.textContent ?? '').not.toMatch(/heart rate/i)
  })
})
