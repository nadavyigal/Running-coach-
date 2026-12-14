import type { Metadata } from 'next'
import { CopyCodeButton } from '../copy-code-button'
import {
  COACH_INVITE_APP_STORE_URL,
  COACH_INVITE_TITLE,
  coachInviteMetadata,
  inviteCodeFromSegments,
} from '@/lib/coach-invite'

interface JoinPageProps {
  params: Promise<{ code?: string[] }>
}

export async function generateMetadata({ params }: JoinPageProps): Promise<Metadata> {
  const { code } = await params
  return coachInviteMetadata(inviteCodeFromSegments(code))
}

export default async function JoinCoachPage({ params }: JoinPageProps) {
  const { code: segments } = await params
  const code = inviteCodeFromSegments(segments)

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-md flex-col gap-8 px-5 py-8">
        <header className="space-y-3" lang="he" dir="rtl">
          <p className="text-sm font-semibold tracking-wide text-primary">CoachRunner</p>
          <h1 className="text-3xl font-bold leading-tight text-balance">{COACH_INVITE_TITLE}</h1>
          {code ? (
            <p className="text-base leading-relaxed text-muted-foreground">
              העתיקו את הקוד, התקינו את האפליקציה, והזינו אותו במסך Join a coach.
            </p>
          ) : (
            <p className="text-base leading-relaxed text-muted-foreground">
              אין כאן קוד הזמנה תקין. בקשו מהמאמן קוד חדש, ואז הזינו אותו באפליקציה.
            </p>
          )}
        </header>

        {code ? (
          <section className="space-y-3" aria-label="Invite code">
            <p
              lang="en"
              dir="ltr"
              className="rounded-2xl border border-border bg-card px-4 py-6 text-center font-mono text-4xl font-bold tracking-[0.28em] text-foreground select-all"
            >
              {code}
            </p>
            <CopyCodeButton code={code} />
          </section>
        ) : null}

        <a
          href={COACH_INVITE_APP_STORE_URL}
          className="inline-flex min-h-14 w-full flex-col items-center justify-center rounded-xl bg-primary px-4 py-3 text-center text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <span lang="he" dir="rtl" className="text-base font-semibold">
            הורדה ב-App Store
          </span>
          <span lang="en" dir="ltr" className="text-sm font-medium opacity-90">
            Download on the App Store
          </span>
        </a>

        <section lang="he" dir="rtl" className="space-y-3">
          <h2 className="text-lg font-semibold">שלושה צעדים</h2>
          <ol className="space-y-3 text-base leading-relaxed">
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                1
              </span>
              <span>מתקינים את האפליקציה ונרשמים.</span>
            </li>
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                2
              </span>
              <span>
                נכנסים ל-<span dir="ltr">Profile</span>, ואז ל-<span dir="ltr">⚙ (settings)</span>.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                3
              </span>
              <span>
                בוחרים <span dir="ltr">Join a coach</span> ומזינים את הקוד.
              </span>
            </li>
          </ol>
          <p className="text-sm leading-relaxed text-muted-foreground">
            המסכים של המאמן באפליקציה באנגלית. החפשו{' '}
            <span dir="ltr" className="whitespace-nowrap">
              Join a coach.
            </span>
          </p>
        </section>

        <section lang="en" dir="ltr" className="space-y-3 border-t border-border pt-6 text-left">
          <h2 className="text-lg font-semibold">Your coach invited you to CoachRunner</h2>
          {code ? null : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              This link does not include a valid invite code. Ask your coach for a new one.
            </p>
          )}
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>Install the app and sign up.</li>
            <li>Open Profile, then ⚙ (settings).</li>
            <li>Choose Join a coach and enter the code.</li>
          </ol>
          <p className="text-sm leading-relaxed text-muted-foreground">
            The in-app coach screens are in English.
          </p>
        </section>
      </div>
    </main>
  )
}
