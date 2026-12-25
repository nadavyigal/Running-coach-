'use client'

import { useSyncExternalStore } from 'react'
import Script from 'next/script'
import { SITE_URL } from '@/lib/site-url'

const MEASUREMENT_ID = 'G-YBJKT7T4DE'

const withoutWww = (host: string) => host.replace(/^www\./, '')

// True only when the browser is on the public site. The address is the signal, not
// NODE_ENV (also "production" for `next start` and previews). Local runs without
// NEXT_PUBLIC_SITE_URL fall back to http://localhost:3000, so require https.
export function isLiveSite(hostname: string, siteUrl: string): boolean {
  try {
    const site = new URL(siteUrl)
    return site.protocol === 'https:' && withoutWww(hostname) === withoutWww(site.hostname)
  } catch {
    return false
  }
}

const subscribe = () => () => {}

export function GoogleAnalytics({ siteUrl = SITE_URL }: { siteUrl?: string }) {
  // The server cannot know the address, so it renders nothing and the browser decides.
  const live = useSyncExternalStore(
    subscribe,
    () => isLiveSite(window.location.hostname, siteUrl),
    () => false,
  )
  if (!live) return null

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`}
        strategy="afterInteractive"
      />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${MEASUREMENT_ID}');
        `}
      </Script>
    </>
  )
}
