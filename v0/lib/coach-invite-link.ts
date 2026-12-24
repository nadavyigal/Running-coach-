/**
 * The host the iPhone app uses for invite links (`ExternalURLs.inviteBase`).
 * Fixed on purpose: a link copied from a preview deployment must still work.
 */
export const COACH_INVITE_LINK_BASE = 'https://www.runsmart-ai.com/join'

export function coachInviteLink(code: string): string {
  return `${COACH_INVITE_LINK_BASE}/${code}`
}
