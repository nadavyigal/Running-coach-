'use client'

import { useState } from 'react'

export function CopyCodeButton({ code }: { code: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  const label =
    state === 'copied' ? 'הועתק · Copied' : state === 'failed' ? 'לחצו לחיצה ארוכה על הקוד · Long-press the code' : 'העתקת הקוד · Copy'

  return (
    <button
      type="button"
      onClick={copyCode}
      className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-border bg-background px-4 text-base font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {label}
    </button>
  )
}
