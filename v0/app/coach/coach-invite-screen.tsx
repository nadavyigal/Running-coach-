'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { inviteCodeFromText } from '@/lib/coach-invite-message'
import type { CoachOverview, CoachRosterAthlete } from '@/lib/coach-overview'
import { InviteComposer } from './invite-composer'

type View =
  | { kind: 'loading' }
  | { kind: 'signed_out' }
  | { kind: 'error' }
  | { kind: 'loaded'; overview: CoachOverview }

const primaryButton =
  'inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
const quietButton =
  'inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold underline underline-offset-4 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const field =
  'min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

async function fetchOverview(): Promise<View> {
  try {
    const response = await fetch('/api/coach/overview', { cache: 'no-store', credentials: 'same-origin' })
    if (response.status === 401) return { kind: 'signed_out' }
    if (!response.ok) return { kind: 'error' }
    return { kind: 'loaded', overview: (await response.json()) as CoachOverview }
  } catch {
    return { kind: 'error' }
  }
}

export function CoachInviteScreen() {
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)

  // Only the newest action may change the screen. A slow answer from before a
  // sign-out must not bring that coach's code and runners back.
  const latest = useRef(0)

  const load = useCallback(async () => {
    const mine = ++latest.current
    setRefreshFailed(false)
    setView({ kind: 'loading' })
    const next = await fetchOverview()
    if (mine === latest.current) setView(next)
  }, [])

  useEffect(() => {
    const mine = ++latest.current
    void fetchOverview().then((next) => {
      if (mine === latest.current) setView(next)
    })
    return () => {
      latest.current += 1
    }
  }, [])

  // Keeps the code and the list on screen when a refresh fails.
  async function refresh() {
    const mine = ++latest.current
    setRefreshing(true)
    const next = await fetchOverview()
    setRefreshing(false)
    if (mine !== latest.current) return
    setRefreshFailed(next.kind === 'error')
    if (next.kind !== 'error') setView(next)
  }

  async function signOut() {
    latest.current += 1
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      setView({ kind: response.ok ? 'signed_out' : 'error' })
    } catch {
      setView({ kind: 'error' })
    }
  }

  return (
    <main lang="he" dir="rtl" className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-md flex-col gap-8 px-5 py-8">
        <header className="space-y-2">
          <p className="text-sm font-semibold text-primary">CoachRunner</p>
          <h1 className="text-balance text-3xl font-bold leading-tight">הזמינו את הרצים שלכם</h1>
          <p className="text-base leading-relaxed text-muted-foreground">
            הודעה אחת ב-WhatsApp. כל הרצים מצטרפים מאותו קישור.
          </p>
        </header>

        {view.kind === 'loading' && (
          <div role="status" className="space-y-4">
            <span className="sr-only">טוענים את הקוד שלך</span>
            <div className="h-20 animate-pulse rounded-2xl bg-muted" />
            <div className="h-14 animate-pulse rounded-xl bg-muted" />
          </div>
        )}

        {view.kind === 'signed_out' && <SignedOut onSignedIn={load} />}

        {view.kind === 'error' && (
          <>
            <Notice title="לא הצלחנו לטעון את הקוד שלך">
              <p>יכול להיות שזו בעיית חיבור. אפשר לנסות שוב, או להדביק את הקוד מהאפליקציה כאן למטה.</p>
              <button type="button" className={primaryButton} onClick={load}>
                ניסיון נוסף
              </button>
            </Notice>
            <CodeEntry />
          </>
        )}

        {view.kind === 'loaded' && view.overview.status === 'not_coach' && (
          <>
            <Notice title="החשבון הזה עוד לא מוגדר כמאמן">
              <p>
                כתבו לנו מאיזה אימייל נרשמתם לאפליקציה, ונפתח לכם גישת מאמן:{' '}
                <a
                  dir="ltr"
                  className="font-semibold underline underline-offset-4"
                  href={`mailto:support@runsmart-ai.com?subject=${encodeURIComponent('CoachRunner: גישת מאמן')}`}
                >
                  support@runsmart-ai.com
                </a>
              </p>
            </Notice>
            <SignOutButton onSignOut={signOut} label="כניסה עם חשבון אחר" />
          </>
        )}

        {view.kind === 'loaded' && view.overview.status === 'ready' && (
          <>
            <Invites overview={view.overview} onReload={load} />
            {view.overview.clubs.length > 0 && (
              <Roster
                athletes={view.overview.athletes}
                refreshing={refreshing}
                refreshFailed={refreshFailed}
                onRefresh={refresh}
              />
            )}
            <SignOutButton onSignOut={signOut} label="יציאה מהחשבון" />
          </>
        )}
      </div>
    </main>
  )
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 text-base leading-relaxed">
      <h2 className="text-xl font-bold">{title}</h2>
      {children}
    </section>
  )
}

function SignOutButton({ onSignOut, label }: { onSignOut: () => void; label: string }) {
  return (
    <button type="button" onClick={onSignOut} className={`${quietButton} self-center text-muted-foreground`}>
      {label}
    </button>
  )
}

/** Works for every coach, including those who sign in to the app with Apple. */
function CodeEntry() {
  const [text, setText] = useState('')
  const code = inviteCodeFromText(text)
  const showHint = text.trim().length >= 6 && !code

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <label htmlFor="coach-code-input" className="text-lg font-bold">
          מדביקים את הקוד מהאפליקציה
        </label>
        <input
          id="coach-code-input"
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-describedby="coach-code-help"
          aria-invalid={showHint}
          placeholder="ABC234"
          className={`${field} text-center font-mono text-xl tracking-widest`}
        />
        <p id="coach-code-help" role={showHint ? 'alert' : undefined} className="text-sm leading-relaxed text-muted-foreground">
          {showHint ? (
            'זה לא קוד הזמנה תקין. קוד הוא 6 תווים, בלי O, I, L, 0 או 1. אפשר להדביק גם את כל הקישור.'
          ) : (
            <>
              באפליקציה: <span dir="ltr">Profile</span>, ואז <span dir="ltr">Coaching</span>. אפשר להדביק קוד או קישור.
            </>
          )}
        </p>
      </div>
      {code && <InviteComposer code={code} />}
    </section>
  )
}

function SignedOut({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function signIn(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: email.trim(), password }),
      })
      if (response.ok) return await onSignedIn()
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      setError(signInError(response.status, body?.error))
    } catch {
      setError('אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.')
    }
    setBusy(false)
  }

  return (
    <>
      <CodeEntry />
      <details className="rounded-2xl border border-border p-5">
        <summary className="min-h-6 cursor-pointer text-base font-semibold">
          כניסה עם אימייל: הקוד ורשימת הרצים נטענים לבד
        </summary>
        <form onSubmit={signIn} className="mt-4 space-y-4">
          <div className="space-y-1">
            <label htmlFor="coach-email" className="text-sm font-semibold">אימייל</label>
            <input id="coach-email" type="email" dir="ltr" required autoComplete="email" className={field}
              value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="coach-password" className="text-sm font-semibold">סיסמה</label>
            <input id="coach-password" type="password" dir="ltr" required autoComplete="current-password" className={field}
              value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? 'נכנסים...' : 'כניסה'}
          </button>
          <p className="text-sm leading-relaxed text-muted-foreground">
            נרשמתם לאפליקציה עם Apple? אין כאן כניסה עם Apple. הדביקו את הקוד למעלה.
          </p>
        </form>
      </details>
    </>
  )
}

function signInError(status: number, message?: string): string {
  if (/confirm/i.test(message ?? '')) return 'צריך לאשר את האימייל לפני הכניסה. בדקו את תיבת הדואר.'
  if (status === 401) return 'האימייל או הסיסמה לא נכונים.'
  if (status === 429) return 'יותר מדי ניסיונות. נסו שוב בעוד 15 דקות.'
  return 'הכניסה לא הצליחה. נסו שוב.'
}

type ReadyOverview = Extract<CoachOverview, { status: 'ready' }>

function Invites({ overview, onReload }: { overview: ReadyOverview; onReload: () => Promise<void> }) {
  const [clubId, setClubId] = useState(overview.clubs[0]?.id)
  const club = overview.clubs.find((item) => item.id === clubId) ?? overview.clubs[0]

  if (!club) return <FirstSetup onCreated={onReload} />

  return (
    <section className="space-y-4">
      {overview.clubs.length > 1 && (
        <div className="space-y-1">
          <label htmlFor="coach-club" className="text-sm font-semibold">לאיזו קבוצה מזמינים?</label>
          <select id="coach-club" className={field} value={club.id} onChange={(event) => setClubId(event.target.value)}>
            {overview.clubs.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>
      )}
      {club.code ? (
        <InviteComposer code={club.code} coachName={overview.coachName} />
      ) : club.problem === 'needs_plan_settings' ? (
        <Notice title="חסרים פרטים לתוכנית הקבוצתית">
          <p>
            הקוד נוצר אחרי שמגדירים יעד ותאריך מרוץ. באפליקציה: <span dir="ltr">Profile</span>, ואז{' '}
            <span dir="ltr">Coaching</span>.
          </p>
          <button type="button" className={primaryButton} onClick={onReload}>סיימתי, טענו את הקוד</button>
        </Notice>
      ) : (
        <Notice title="לא הצלחנו לטעון את הקוד">
          <button type="button" className={primaryButton} onClick={onReload}>ניסיון נוסף</button>
        </Notice>
      )}
    </section>
  )
}

function FirstSetup({ onCreated }: { onCreated: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function create() {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch('/api/coach/setup', { method: 'POST', credentials: 'same-origin' })
      // Signed out meanwhile: reloading shows the sign-in screen.
      if (response.ok || response.status === 401) return await onCreated()
    } catch {
      // Falls through to the message below.
    }
    setFailed(true)
    setBusy(false)
  }

  return (
    <Notice title="צעד אחד לפני ההזמנה הראשונה">
      <p>מאמנים כל רץ באופן אישי? לחיצה אחת, והקוד שלך מוכן.</p>
      <button type="button" disabled={busy} onClick={create} className={primaryButton}>
        {busy ? 'יוצרים קוד...' : 'יצירת קוד לאימון אישי'}
      </button>
      {failed && <p role="alert" className="text-sm font-medium text-destructive">זה לא הצליח. נסו שוב.</p>}
      <p className="text-sm text-muted-foreground">
        תוכנית אחת לכל הקבוצה? הגדירו אותה באפליקציה: <span dir="ltr">Profile</span>, ואז{' '}
        <span dir="ltr">Coaching</span>.
      </p>
    </Notice>
  )
}

function Roster({
  athletes,
  refreshing,
  refreshFailed,
  onRefresh,
}: {
  athletes: CoachRosterAthlete[] | null
  refreshing: boolean
  refreshFailed: boolean
  onRefresh: () => void
}) {
  return (
    <section className="space-y-4 border-t border-border pt-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">
          הרצים שלך{athletes && athletes.length > 0 ? ` (${athletes.length})` : ''}
        </h2>
        <button type="button" disabled={refreshing} onClick={onRefresh} className={quietButton}>
          {refreshing ? 'מרעננים...' : 'רענון'}
        </button>
      </div>

      {(refreshFailed || athletes === null) && (
        <p role="alert" className="text-sm font-medium text-destructive">
          לא הצלחנו לטעון את רשימת הרצים. הקוד שלך עדיין עובד.
        </p>
      )}

      {athletes?.length === 0 && (
        <div className="space-y-3 rounded-2xl bg-muted p-5 leading-relaxed">
          <p className="text-lg font-bold">עוד אין רצים. הנה הדרך המהירה:</p>
          <ol className="list-decimal space-y-2 ps-5">
            <li>לוחצים על ״שליחה ב-WhatsApp״ ושולחים לקבוצת הרצים שלכם.</li>
            <li>כל רץ מתקין את האפליקציה, מזין את הקוד ומאשר שיתוף.</li>
            <li>הרצים שהצטרפו מופיעים כאן ובאפליקציה.</li>
          </ol>
        </div>
      )}

      {athletes && athletes.length > 0 && (
        <>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {athletes.map((athlete) => (
              <li key={athlete.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <bdi className="block truncate font-semibold">{athlete.name ?? 'רץ בלי שם'}</bdi>
                  <span className="text-sm text-muted-foreground">הצטרפות: {joinedDate(athlete.joinedAt)}</span>
                </span>
                <span className="shrink-0 text-sm font-medium">{athlete.hasPlan ? 'יש תוכנית' : 'עוד אין תוכנית'}</span>
              </li>
            ))}
          </ul>
          <p className="rounded-2xl bg-muted p-4 leading-relaxed">
            קביעת האימון הראשון היא באפליקציה באייפון: פותחים את הרץ, בוחרים יום ולוחצים{' '}
            <span dir="ltr">Add workout</span>.
          </p>
        </>
      )}
    </section>
  )
}

function joinedDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', timeZone: 'Asia/Jerusalem' }).format(date)
}
