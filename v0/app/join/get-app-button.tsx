'use client'

import { useState } from 'react'
import { COACH_INVITE_APP_STORE_URL } from '@/lib/coach-invite'

/**
 * Copies the code, then lets the link open the App Store. The copy starts inside
 * the tap, which Safari requires, and never blocks the link.
 */
export function GetAppButton({ code }: { code: string | null }) {
  const [copied, setCopied] = useState(false)

  function copyCode() {
    if (!code) return
    try {
      void navigator.clipboard.writeText(code).then(
        () => setCopied(true),
        () => setCopied(false)
      )
    } catch {
      // No clipboard in this browser. The code stays on the page and in the message.
    }
  }

  return (
    <div className="space-y-2">
      <a
        href={COACH_INVITE_APP_STORE_URL}
        onClick={copyCode}
        className="inline-flex min-h-14 w-full flex-col items-center justify-center rounded-xl bg-primary px-4 py-3 text-center text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span lang="he" dir="rtl" className="text-base font-semibold">
          {code ? 'העתקת הקוד והורדה ב-App Store' : 'הורדה ב-App Store'}
        </span>
        <span lang="en" dir="ltr" className="text-sm font-medium opacity-90">
          {code ? 'Copy code and download on the App Store' : 'Download on the App Store'}
        </span>
      </a>
      <p role="status" lang="he" dir="rtl" className="min-h-5 text-center text-sm font-medium">
        {copied ? 'הקוד הועתק. הדביקו אותו באפליקציה.' : ''}
      </p>
    </div>
  )
}
