import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoachOverview } from '@/lib/coach-overview'
import { CoachInviteScreen } from './coach-invite-screen'

const fetchMock = vi.fn()
const writeText = vi.fn()

const ready = (over: Partial<Extract<CoachOverview, { status: 'ready' }>> = {}): CoachOverview => ({
  status: 'ready',
  coachName: 'דנה',
  clubs: [{ id: 'c1', name: 'My club', code: 'K7M2QX', problem: null }],
  athletes: [],
  ...over,
})
const json = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }))

function sharedText() {
  const link = screen.getByRole('link', { name: 'שליחה ב-WhatsApp' }) as HTMLAnchorElement
  return new URL(link.href).searchParams.get('text')
}

beforeEach(() => {
  fetchMock.mockReset()
  writeText.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('/coach, signed in', () => {
  it('shows the code, a ready WhatsApp message and the first-runner steps', async () => {
    fetchMock.mockReturnValue(json(ready()))
    render(<CoachInviteScreen />)
    expect((await screen.findByTestId('coach-code')).textContent).toBe('K7M2QX')
    expect(sharedText()).toContain('https://www.runsmart-ai.com/join/K7M2QX')
    expect(sharedText()).toContain('כאן דנה')
    expect(screen.getByText(/עוד אין רצים/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'העתקת הקוד' }))
    expect(await screen.findByText('הקוד הועתק.')).toBeTruthy()
    expect(writeText).toHaveBeenLastCalledWith('K7M2QX')

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(sharedText()).toContain("It's דנה")
    expect(screen.queryByText('הקוד הועתק.')).toBeNull()
  })

  it('selects the message when the clipboard is blocked', async () => {
    writeText.mockRejectedValue(new Error('denied'))
    fetchMock.mockReturnValue(json(ready()))
    render(<CoachInviteScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'העתקת ההודעה' }))
    expect(await screen.findByText(/ההעתקה נחסמה/)).toBeTruthy()
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
  })

  it('lists athletes and says where to set the first workout', async () => {
    fetchMock.mockReturnValue(
      json(ready({ athletes: [{ id: 'a', name: null, joinedAt: '2026-12-23T10:00:00Z', hasPlan: false }] }))
    )
    render(<CoachInviteScreen />)
    expect(await screen.findByText('רץ בלי שם')).toBeTruthy()
    expect(screen.getByText('עוד אין תוכנית')).toBeTruthy()
    expect(screen.getByText('Add workout')).toBeTruthy()
    expect(screen.queryByText(/עוד אין רצים/)).toBeNull()
  })

  it('never shows the empty state when the roster failed', async () => {
    fetchMock.mockReturnValue(json(ready({ athletes: null })))
    render(<CoachInviteScreen />)
    expect(await screen.findByText(/לא הצלחנו לטעון את רשימת הרצים/)).toBeTruthy()
    expect(screen.queryByText(/עוד אין רצים/)).toBeNull()
  })

  it('keeps the code on screen when a refresh fails', async () => {
    fetchMock.mockReturnValueOnce(json(ready())).mockRejectedValueOnce(new TypeError('offline'))
    render(<CoachInviteScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'רענון' }))
    expect(await screen.findByText(/לא הצלחנו לטעון את רשימת הרצים/)).toBeTruthy()
    expect(screen.getByTestId('coach-code')).toBeTruthy()
  })

  it('ignores a slow refresh that finishes after sign-out', async () => {
    let finishRefresh!: (response: Response) => void
    fetchMock
      .mockReturnValueOnce(json(ready()))
      .mockReturnValueOnce(new Promise<Response>((resolve) => { finishRefresh = resolve }))
      .mockReturnValueOnce(json({ success: true }))
    render(<CoachInviteScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'רענון' }))
    fireEvent.click(screen.getByRole('button', { name: 'יציאה מהחשבון' }))
    expect(await screen.findByLabelText('מדביקים את הקוד מהאפליקציה')).toBeTruthy()
    await act(async () => {
      finishRefresh(Response.json(ready()))
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(screen.queryByTestId('coach-code')).toBeNull()
    expect(screen.getByLabelText('מדביקים את הקוד מהאפליקציה')).toBeTruthy()
  })

  it('switches codes between clubs', async () => {
    fetchMock.mockReturnValue(
      json(ready({ clubs: [
        { id: 'c1', name: 'בוקר', code: 'K7M2QX', problem: null },
        { id: 'c2', name: 'ערב', code: null, problem: 'needs_plan_settings' },
      ] }))
    )
    render(<CoachInviteScreen />)
    fireEvent.change(await screen.findByLabelText('לאיזו קבוצה מזמינים?'), { target: { value: 'c2' } })
    expect(screen.queryByTestId('coach-code')).toBeNull()
    expect(screen.getByText('חסרים פרטים לתוכנית הקבוצתית')).toBeTruthy()
  })

  it('gives a coach without a club a code in one tap', async () => {
    fetchMock
      .mockReturnValueOnce(json(ready({ clubs: [] })))
      .mockReturnValueOnce(json({ created: true }, 201))
      .mockReturnValueOnce(json(ready()))
    render(<CoachInviteScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'יצירת קוד לאימון אישי' }))
    expect(await screen.findByTestId('coach-code')).toBeTruthy()
    expect(fetchMock.mock.calls[1]).toEqual(['/api/coach/setup', expect.objectContaining({ method: 'POST' })])
  })

  it('tells a non-coach what to do and lets them switch account', async () => {
    fetchMock.mockReturnValueOnce(json({ status: 'not_coach' })).mockReturnValueOnce(json({ success: true }))
    render(<CoachInviteScreen />)
    expect(await screen.findByText('support@runsmart-ai.com')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'כניסה עם חשבון אחר' }))
    expect(await screen.findByLabelText('מדביקים את הקוד מהאפליקציה')).toBeTruthy()
  })
})

describe('/coach, signed out or offline', () => {
  it('builds the message from a pasted link, with no sign-in', async () => {
    fetchMock.mockReturnValue(json({ code: 'signed_out' }, 401))
    render(<CoachInviteScreen />)
    const input = await screen.findByLabelText('מדביקים את הקוד מהאפליקציה')
    fireEvent.change(input, { target: { value: 'ABC2345' } })
    expect(screen.getByRole('alert').textContent).toContain('לא קוד הזמנה תקין')
    fireEvent.change(input, { target: { value: 'https://www.runsmart-ai.com/join/k7m2qx' } })
    expect(sharedText()).toContain('K7M2QX')
  })

  it('still takes a pasted code when the server is down', async () => {
    fetchMock.mockReturnValue(json({ code: 'unavailable' }, 503))
    render(<CoachInviteScreen />)
    expect(await screen.findByText('לא הצלחנו לטעון את הקוד שלך')).toBeTruthy()
    expect(screen.getByLabelText('מדביקים את הקוד מהאפליקציה')).toBeTruthy()
  })

  it('explains a wrong password in Hebrew and allows another try', async () => {
    fetchMock
      .mockReturnValueOnce(json({ code: 'signed_out' }, 401))
      .mockReturnValueOnce(json({ error: 'Invalid email or password' }, 401))
    render(<CoachInviteScreen />)
    fireEvent.change(await screen.findByLabelText('אימייל'), { target: { value: 'a@b.co' } })
    fireEvent.change(screen.getByLabelText('סיסמה'), { target: { value: 'x' } })
    fireEvent.submit(screen.getByLabelText('סיסמה').closest('form')!)
    expect((await screen.findByRole('alert')).textContent).toBe('האימייל או הסיסמה לא נכונים.')
    await waitFor(() => expect((screen.getByRole('button', { name: 'כניסה', hidden: true }) as HTMLButtonElement).disabled).toBe(false))
  })
})
