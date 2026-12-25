import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/script', () => ({
  default: ({ src, id }: { src?: string; id?: string }) => (
    <div data-testid="script" data-src={src} data-id={id} />
  ),
}))

import { GoogleAnalytics, isLiveSite } from './google-analytics'

const LIVE = 'https://runsmart-ai.com'

describe('isLiveSite', () => {
  it.each(['runsmart-ai.com', 'www.runsmart-ai.com'])('is true on %s', (host) => {
    expect(isLiveSite(host, LIVE)).toBe(true)
  })

  it.each(['localhost', '127.0.0.1', 'running-coach-git-fix.vercel.app', 'runsmart-ai.com.example.org'])(
    'is false on %s, even with the live site address configured',
    (host) => {
      expect(isLiveSite(host, LIVE)).toBe(false)
    },
  )

  it('is false on localhost when the site address falls back to localhost', () => {
    expect(isLiveSite('localhost', 'http://localhost:3000')).toBe(false)
  })

  it('is false when the site address is not a valid URL', () => {
    expect(isLiveSite('runsmart-ai.com', 'runsmart-ai.com')).toBe(false)
  })
})

describe('GoogleAnalytics', () => {
  it('loads nothing when the page is not on the live site', () => {
    const { queryAllByTestId } = render(<GoogleAnalytics siteUrl={LIVE} />)
    expect(queryAllByTestId('script')).toHaveLength(0)
  })

  it('loads the Google script when the page address matches the site address', () => {
    const { queryAllByTestId } = render(<GoogleAnalytics siteUrl={`https://${window.location.hostname}`} />)
    expect(queryAllByTestId('script')[0]?.dataset.src).toContain('googletagmanager.com/gtag/js?id=G-')
  })
})
