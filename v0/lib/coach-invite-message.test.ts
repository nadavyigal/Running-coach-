import { describe, expect, it } from 'vitest'
import { buildInviteMessage, inviteCodeFromText, realName, whatsAppShareUrl } from './coach-invite-message'

describe('inviteCodeFromText', () => {
  it('reads a code, a link, and the whole message the iPhone app shares', () => {
    expect(inviteCodeFromText(' k7m2qx ')).toBe('K7M2QX')
    expect(inviteCodeFromText('https://www.runsmart-ai.com/join/K7M2QX')).toBe('K7M2QX')
    expect(inviteCodeFromText('https://www.runsmart-ai.com/join/K7M2QX?utm=1')).toBe('K7M2QX')
    expect(
      inviteCodeFromText('Join my group in CoachRunner: https://www.runsmart-ai.com/join/K7M2QX  Code: K7M2QX')
    ).toBe('K7M2QX')
    expect(inviteCodeFromText(buildInviteMessage({ code: 'K7M2QX', language: 'he' }))).toBe('K7M2QX')
  })

  it('does not guess', () => {
    expect(inviteCodeFromText('')).toBeNull()
    expect(inviteCodeFromText('hello there')).toBeNull()
    expect(inviteCodeFromText('K7M2Q0')).toBeNull()
    expect(inviteCodeFromText('https://www.runsmart-ai.com/join/K7M2QX9')).toBeNull()
    expect(inviteCodeFromText('100% of runners')).toBeNull()
  })
})

describe('buildInviteMessage', () => {
  it.each(['he', 'en'] as const)('has the link, the code and the in-app button (%s)', (language) => {
    const message = buildInviteMessage({ code: 'K7M2QX', coachName: 'דנה', language })
    expect(message).toContain('https://www.runsmart-ai.com/join/K7M2QX\n')
    expect(message).toContain(': K7M2QX\n')
    expect(message).toContain('Join a coach')
    expect(message).toContain('דנה')
    expect(message).toContain('CoachRunner')
    expect(message.replace('www.runsmart-ai.com', '')).not.toMatch(/RunSmart/i)
  })

  it('leaves out a missing or placeholder name', () => {
    const plain = buildInviteMessage({ code: 'K7M2QX', language: 'he' })
    expect(buildInviteMessage({ code: 'K7M2QX', coachName: 'Coach', language: 'he' })).toBe(plain)
    expect(plain).not.toContain('כאן')
    expect(realName('  ')).toBeNull()
    expect(realName(' Dana ')).toBe('Dana')
  })
})

it('puts the whole message in the WhatsApp link', () => {
  const message = buildInviteMessage({ code: 'K7M2QX', coachName: 'A & B', language: 'he' })
  expect(new URL(whatsAppShareUrl(message)).searchParams.get('text')).toBe(message)
})
