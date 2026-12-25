import type { Metadata } from 'next'
import { CopyCodeButton } from '../copy-code-button'
import { GetAppButton } from '../get-app-button'
import {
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
              לחיצה אחת מעתיקה את הקוד ופותחת את ה-App Store.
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

        <div className="space-y-1">
          <GetAppButton code={code} />
          <p lang="he" dir="rtl" className="text-center text-sm text-muted-foreground">
            לאייפון עם iOS 17 ומעלה. אין עדיין גרסת אנדרואיד.
          </p>
        </div>

        <section lang="he" dir="rtl" className="space-y-3">
          <h2 className="text-lg font-semibold">שלושה צעדים</h2>
          <ol className="space-y-3 text-base leading-relaxed">
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                1
              </span>
              <span>מתקינים את האפליקציה ופותחים אותה.</span>
            </li>
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                2
              </span>
              <span>
                במסך הראשון לוחצים על <span dir="ltr">Join a coach</span> ונרשמים.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary">
                3
              </span>
              <span>
                אחרי כמה שאלות קצרות נפתח מסך הקוד. מדביקים את הקוד ומאשרים שיתוף עם המאמן.
              </span>
            </li>
          </ol>
          <p className="text-sm leading-relaxed text-muted-foreground">
            כבר יש לכם חשבון באפליקציה? <span dir="ltr">Profile</span>, ואז <span dir="ltr">⚙ (settings)</span>, ואז{' '}
            <span dir="ltr" className="whitespace-nowrap">Join a coach</span>. המסכים באפליקציה באנגלית.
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
            <li>Install the app and open it. iPhone with iOS 17 or later; no Android version yet.</li>
            <li>On the first screen, tap Join a coach and sign up.</li>
            <li>After a few short questions, paste the code and agree to share with your coach.</li>
          </ol>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Already have an account? Open Profile, then ⚙ (settings), then Join a coach.
          </p>
        </section>
      </div>
    </main>
  )
}
