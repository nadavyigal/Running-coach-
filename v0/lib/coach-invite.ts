import type { Metadata } from 'next'
import { coachInviteLink } from './coach-invite-link'

/** App Store listing shared by the iOS invite links. */
export const COACH_INVITE_APP_STORE_ID = '6768297840'
export const COACH_INVITE_APP_STORE_URL = `https://apps.apple.com/app/id${COACH_INVITE_APP_STORE_ID}`

/**
 * Same 6-character alphabet the iOS app accepts
 * (`InviteLink.alphabet` / `v_alphabet`). Anything else is not a code the
 * athlete can enter, so the page hides it.
 */
export const COACH_INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const COACH_INVITE_CODE_LENGTH = 6

const BRAND = 'CoachRunner'

export const COACH_INVITE_TITLE = 'המאמן שלך הזמין אותך ל-CoachRunner'

export function coachInviteDescription(code: string | null): string {
  const steps = 'במסך הראשון לוחצים על Join a coach'
  if (code) {
    return `קוד ההזמנה: ${code}. מתקינים את CoachRunner, ו${steps}. Your coach invited you to CoachRunner.`
  }
  return `בקשו מהמאמן קוד הזמנה. מתקינים את CoachRunner, ו${steps}. Your coach invited you to CoachRunner.`
}

/** Returns the uppercase code, or null when the segment is missing or not a real invite code. */
export function sanitizeInviteCode(raw: string | null | undefined): string | null {
  if (raw == null || raw === '') return null

  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }

  const code = decoded.trim().toUpperCase()
  if (code.length !== COACH_INVITE_CODE_LENGTH) return null

  for (const char of code) {
    if (!COACH_INVITE_ALPHABET.includes(char)) return null
  }

  return code
}

/** Optional catch-all segments. Only a single valid code is shown. */
export function inviteCodeFromSegments(segments: string[] | undefined): string | null {
  if (!segments || segments.length !== 1) return null
  return sanitizeInviteCode(segments[0])
}

export function coachInviteMetadata(code: string | null): Metadata {
  const description = coachInviteDescription(code)
  const path = code ? `/join/${code}` : '/join'
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL
  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? (vercelHost ? `https://${vercelHost}` : undefined)

  return {
    ...(siteUrl ? { metadataBase: new URL(siteUrl) } : {}),
    title: COACH_INVITE_TITLE,
    description,
    robots: { index: false, follow: false },
    alternates: { canonical: path },
    // Safari's own banner. With the app installed it says "Open" and hands the app this
    // link, which opens Join a coach with the code filled in. Otherwise it says "View".
    itunes: {
      appId: COACH_INVITE_APP_STORE_ID,
      ...(code ? { appArgument: coachInviteLink(code) } : {}),
    },
    openGraph: {
      title: COACH_INVITE_TITLE,
      description,
      siteName: BRAND,
      locale: 'he_IL',
      type: 'website',
      url: path,
    },
    twitter: {
      card: 'summary',
      title: COACH_INVITE_TITLE,
      description,
    },
  }
}
