'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { buildInviteMessage, whatsAppShareUrl, type InviteLanguage } from '@/lib/coach-invite-message'

type Copied = 'message' | 'code' | 'failed' | null

const secondaryButton =
  'inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-border bg-background px-3 text-base font-semibold transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

/** The code, the ready WhatsApp message, and the three ways to send it. */
export function InviteComposer({ code, coachName }: { code: string; coachName?: string | null }) {
  const [language, setLanguage] = useState<InviteLanguage>('he')
  const [copied, setCopied] = useState<Copied>(null)
  const messageRef = useRef<HTMLTextAreaElement>(null)
  const messageId = useId()
  const message = buildInviteMessage({ code, coachName, language })

  useEffect(() => setCopied(null), [code, language])

  async function copy(kind: 'message' | 'code', text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(kind)
    } catch {
      // No clipboard access (some in-app browsers): select the text so it can be copied by hand.
      setCopied('failed')
      messageRef.current?.focus()
      messageRef.current?.select()
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-muted-foreground">הקוד שלך. אותו קוד לכל הרצים.</p>
        <p
          lang="en"
          dir="ltr"
          data-testid="coach-code"
          className="mt-1 select-all rounded-2xl border border-border bg-card px-4 py-4 text-center font-mono text-4xl font-bold tracking-[0.24em]"
        >
          {code}
        </p>
      </div>

      <a
        href={whatsAppShareUrl(message)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-primary px-4 text-lg font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        שליחה ב-WhatsApp
      </a>

      <div className="flex gap-3">
        <button type="button" className={secondaryButton} onClick={() => copy('message', message)}>
          העתקת ההודעה
        </button>
        <button type="button" className={secondaryButton} onClick={() => copy('code', code)}>
          העתקת הקוד
        </button>
      </div>

      <p role="status" className="min-h-6 text-center text-sm font-medium">
        {copied === 'message' && 'ההודעה הועתקה. אפשר להדביק אותה בכל צ׳אט.'}
        {copied === 'code' && 'הקוד הועתק.'}
        {copied === 'failed' && 'ההעתקה נחסמה. ההודעה מסומנת, אפשר להעתיק אותה ידנית.'}
      </p>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={messageId} className="text-sm font-semibold">
            מה הרצים יקבלו
          </label>
          <div role="group" aria-label="שפת ההודעה" className="flex rounded-lg border border-border p-0.5">
            {(['he', 'en'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={language === option}
                onClick={() => setLanguage(option)}
                className={`min-h-11 rounded-md px-3 text-sm font-medium ${
                  language === option ? 'bg-foreground text-background' : 'text-muted-foreground'
                }`}
              >
                {option === 'he' ? 'עברית' : <span lang="en">English</span>}
              </button>
            ))}
          </div>
        </div>
        <textarea
          id={messageId}
          ref={messageRef}
          readOnly
          rows={13}
          value={message}
          lang={language}
          dir={language === 'he' ? 'rtl' : 'ltr'}
          className="w-full resize-none rounded-xl border border-border bg-card p-3 text-base leading-relaxed"
        />
      </div>
    </div>
  )
}
