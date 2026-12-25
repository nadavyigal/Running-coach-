import { sanitizeInviteCode } from './coach-invite'
import { coachInviteLink } from './coach-invite-link'

export type InviteLanguage = 'he' | 'en'

/** Reads a code from a bare code, an invite link, or the whole message the app shares. */
export function inviteCodeFromText(text: string): string | null {
  const bare = sanitizeInviteCode(text)
  if (bare) return bare
  const fromLink = text.match(/\/join\/([A-Za-z0-9]+)/)
  return fromLink ? sanitizeInviteCode(fromLink[1]) : null
}

/** Names the app treats as "no name yet" (`CoachDisplayName.placeholders` on iOS). */
const PLACEHOLDER_NAMES = new Set(['coach', 'your coach', 'athlete'])

export function realName(raw: string | null | undefined): string | null {
  const name = raw?.trim()
  return name && !PLACEHOLDER_NAMES.has(name.toLowerCase()) ? name : null
}

export function buildInviteMessage({
  code,
  coachName,
  language,
}: {
  code: string
  coachName?: string | null
  language: InviteLanguage
}): string {
  const link = coachInviteLink(code)
  const name = realName(coachName)

  if (language === 'en') {
    return [
      `Hi! ${name ? `It's ${name}. ` : ''}Let's train together on CoachRunner.`,
      '',
      `1. Install the app from this link (iPhone): ${link}`,
      '2. On the first screen, tap "Join a coach" and sign up',
      `3. Enter the code: ${code}`,
      '',
      'Then I can see your runs and set your workouts.',
    ].join('\n')
  }

  return [
    `היי! ${name ? `כאן ${name}. ` : ''}בואו נתאמן יחד ב-CoachRunner.`,
    '',
    `1. מתקינים את האפליקציה מהקישור (אייפון): ${link}`,
    '2. במסך הראשון לוחצים על "Join a coach" ונרשמים',
    `3. מזינים את הקוד: ${code}`,
    '',
    'אחרי זה אוכל לראות את הריצות שלכם ולקבוע לכם אימונים.',
  ].join('\n')
}

/** Opens WhatsApp with the message ready. The coach picks who gets it. */
export function whatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}
