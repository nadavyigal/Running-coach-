import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  COACH_INVITE_APP_STORE_URL,
  coachInviteDescription,
  coachInviteMetadata,
  inviteCodeFromSegments,
  sanitizeInviteCode,
} from './coach-invite'

describe('sanitizeInviteCode', () => {
  it('accepts the iOS alphabet and uppercases it', () => {
    expect(sanitizeInviteCode('k7m2qx')).toBe('K7M2QX')
    expect(sanitizeInviteCode(' ABC234 ')).toBe('ABC234')
    expect(sanitizeInviteCode('DANA23')).toBe('DANA23')
  })

  it('rejects missing, short, long, and ambiguous codes', () => {
    expect(sanitizeInviteCode(undefined)).toBeNull()
    expect(sanitizeInviteCode(null)).toBeNull()
    expect(sanitizeInviteCode('')).toBeNull()
    expect(sanitizeInviteCode('NO')).toBeNull()
    expect(sanitizeInviteCode('IIIIII')).toBeNull()
    expect(sanitizeInviteCode('ABC23O')).toBeNull()
    expect(sanitizeInviteCode('ABC231')).toBeNull()
    expect(sanitizeInviteCode('K7M2QX9')).toBeNull()
    expect(sanitizeInviteCode('K7M2Q!')).toBeNull()
    expect(sanitizeInviteCode('%')).toBeNull()
    expect(sanitizeInviteCode('%E0%A4%A')).toBeNull()
  })

  it('reads only a single path segment', () => {
    expect(inviteCodeFromSegments(undefined)).toBeNull()
    expect(inviteCodeFromSegments([])).toBeNull()
    expect(inviteCodeFromSegments(['k7m2qx'])).toBe('K7M2QX')
    expect(inviteCodeFromSegments(['K7M2QX', 'extra'])).toBeNull()
  })
})

describe('coach invite metadata', () => {
  it('uses CoachRunner, stays out of the index, and includes a valid code', () => {
    const metadata = coachInviteMetadata('K7M2QX')
    const description = coachInviteDescription('K7M2QX')

    expect(metadata.title).toBe('המאמן שלך הזמין אותך ל-CoachRunner')
    expect(metadata.description).toBe(description)
    expect(metadata.description).toContain('K7M2QX')
    expect(metadata.description).toContain('Join a coach')
    expect(metadata.robots).toEqual({ index: false, follow: false })
    expect(metadata.openGraph).toMatchObject({
      title: metadata.title,
      siteName: 'CoachRunner',
      locale: 'he_IL',
      url: '/join/K7M2QX',
    })
    expect(metadata.twitter).toMatchObject({ title: metadata.title, description })
    // iOS opens Join a coach only for this exact host and path (InviteLink.route).
    expect(metadata.itunes).toEqual({
      appId: '6768297840',
      appArgument: 'https://www.runsmart-ai.com/join/K7M2QX',
    })
    expect(publicCopy(metadata)).not.toMatch(/RunSmart/i)
  })

  it('omits a code when the link is not usable', () => {
    const metadata = coachInviteMetadata(null)
    expect(metadata.description).toContain('בקשו מהמאמן')
    expect(metadata.description).not.toContain('קוד ההזמנה:')
    expect(metadata.openGraph).toMatchObject({ url: '/join' })
    expect(metadata.itunes).toEqual({ appId: '6768297840' })
    expect(publicCopy(metadata)).not.toMatch(/RunSmart/i)
  })
})

function publicCopy(metadata: ReturnType<typeof coachInviteMetadata>): string {
  const openGraph = metadata.openGraph
  const twitter = metadata.twitter
  return [
    metadata.title,
    metadata.description,
    openGraph && 'title' in openGraph ? openGraph.title : '',
    openGraph && 'description' in openGraph ? openGraph.description : '',
    openGraph && 'siteName' in openGraph ? openGraph.siteName : '',
    twitter && 'title' in twitter ? twitter.title : '',
    twitter && 'description' in twitter ? twitter.description : '',
  ].join('\n')
}

describe('coach invite page sources', () => {
  it('does not use the old brand name in the page, button, or copy module', () => {
    const sources = [
      readFileSync(join(process.cwd(), 'lib/coach-invite.ts'), 'utf8'),
      readFileSync(join(process.cwd(), 'app/join/[[...code]]/page.tsx'), 'utf8'),
      readFileSync(join(process.cwd(), 'app/join/copy-code-button.tsx'), 'utf8'),
      readFileSync(join(process.cwd(), 'app/join/get-app-button.tsx'), 'utf8'),
    ]
    for (const source of sources) {
      expect(source).not.toMatch(/RunSmart/i)
    }
  })

  it('points the download button at the App Store listing', () => {
    expect(COACH_INVITE_APP_STORE_URL).toBe('https://apps.apple.com/app/id6768297840')
    const button = readFileSync(join(process.cwd(), 'app/join/get-app-button.tsx'), 'utf8')
    expect(button).toContain('COACH_INVITE_APP_STORE_URL')
    expect(button).toContain('Download on the App Store')
    const page = readFileSync(join(process.cwd(), 'app/join/[[...code]]/page.tsx'), 'utf8')
    expect(page).toContain('GetAppButton')
    expect(page).toContain('Join a coach')
  })
})
