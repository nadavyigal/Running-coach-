'use client'

import Script from 'next/script'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'
import { Toaster } from '@/components/ui/toaster'
import { ReminderInit } from '@/components/reminder-init'
import { PostHogProvider } from '@/lib/posthog-provider'
import { ChunkErrorBoundary } from '@/components/chunk-error-boundary'
import { ErrorBoundary } from '@/components/error-boundary'
import { ServiceWorkerRegister } from '@/components/service-worker-register'
import { DataProvider } from '@/contexts/DataContext'
import { AuthProvider } from '@/lib/auth-context'
import { GarminDeepLinkListener } from '@/components/garmin-deep-link-listener'
import { usePathname } from 'next/navigation'
import { APP_STORE_URL } from '@/lib/site-url'

// Modern Athletic typography system
// English: Inter for display and body
// Hebrew: Heebo for display and body

const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')

const metadataBase = new URL(siteUrl)

const defaultTitle = 'CoachRunner - Your AI Running Coach'
const defaultDescription =
  'CoachRunner is an AI running coach that builds personalized training plans, tracks workouts, and helps you stay consistent.'

const schemaOrgJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${metadataBase.origin}/#organization`,
      name: 'CoachRunner',
      url: metadataBase.origin,
      logo: {
        '@type': 'ImageObject',
        url: new URL('/icon-512.png', metadataBase).toString(),
      },
      sameAs: [APP_STORE_URL],
    },
    {
      '@type': 'WebSite',
      '@id': `${metadataBase.origin}/#website`,
      url: metadataBase.origin,
      name: 'CoachRunner',
      description: defaultDescription,
      publisher: {
        '@id': `${metadataBase.origin}/#organization`,
      },
      inLanguage: 'en',
    },
    {
      '@type': 'MobileApplication',
      '@id': `${metadataBase.origin}/#app`,
      name: 'CoachRunner',
      alternateName: 'CoachRunner: AI Running Coach',
      url: `${metadataBase.origin}/`,
      operatingSystem: 'iOS 17.0 or later',
      applicationCategory: 'HealthApplication',
      description:
        'CoachRunner is an AI running coach for iPhone. It tells you what to run today, adjusts your plan to the runs you complete, records runs with phone GPS and explains each run in plain words. No watch required.',
      image: new URL('/icon-512.png', metadataBase).toString(),
      sameAs: [APP_STORE_URL],
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      publisher: {
        '@id': `${metadataBase.origin}/#organization`,
      },
      inLanguage: 'en',
    },
  ],
}

// Note: metadata exports are not allowed in client components
// The metadata is now handled in the HTML head directly

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const pathname = usePathname()
  const isCoachInvite = pathname === '/join' || pathname.startsWith('/join/')

  return (
    <html lang={isCoachInvite ? 'he' : 'en'}>
      <head>
        {isCoachInvite ? null : (
          <>
            <title>{defaultTitle}</title>
            <meta name="description" content={defaultDescription} />
            <meta property="og:title" content={defaultTitle} />
            <meta property="og:description" content={defaultDescription} />
            <meta property="og:url" content={siteUrl} />
            <meta property="og:site_name" content="CoachRunner" />
            <meta property="og:type" content="website" />
            {process.env.NEXT_PUBLIC_FB_APP_ID && (
              <meta property="fb:app_id" content={process.env.NEXT_PUBLIC_FB_APP_ID} />
            )}
            <meta property="og:image" content={`${siteUrl}/og-image-1200x630.png`} />
            <meta property="og:image:width" content="1200" />
            <meta property="og:image:height" content="630" />
            <meta property="og:image:type" content="image/png" />
            <meta property="og:locale" content="en_US" />
            <meta name="twitter:card" content="summary_large_image" />
            <meta name="twitter:title" content={defaultTitle} />
            <meta name="twitter:description" content={defaultDescription} />
            <meta name="twitter:image" content={`${siteUrl}/og-image-1200x630.png`} />
            <meta name="twitter:image:width" content="1200" />
            <meta name="twitter:image:height" content="630" />
            <meta
              name="keywords"
              content="running coach, AI running coach, training plan, running app, marathon training, 5K training, running tracker, GPS running, personalized running plan"
            />
          </>
        )}
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="theme-color" content="#ffffff" />

        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Heebo:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        {/* Resource hints for external services */}
        <link rel="dns-prefetch" href="https://us.i.posthog.com" />
        <link rel="preconnect" href="https://us.i.posthog.com" crossOrigin="" />
        <link rel="dns-prefetch" href="https://www.googletagmanager.com" />
        <link rel="preconnect" href="https://www.googletagmanager.com" crossOrigin="" />
        {isCoachInvite ? null : (
          <script
            id="schema-org"
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaOrgJsonLd) }}
          />
        )}
      </head>
      <body>
        {isCoachInvite ? (
          children
        ) : (
          <>
            <Script
              src="https://www.googletagmanager.com/gtag/js?id=G-YBJKT7T4DE"
              strategy="afterInteractive"
            />
            <Script id="google-analytics" strategy="afterInteractive">
              {`
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', 'G-YBJKT7T4DE');
              `}
            </Script>
            <ServiceWorkerRegister />
            <ErrorBoundary>
              <ChunkErrorBoundary>
                <PostHogProvider>
                  <AuthProvider>
                    <DataProvider>
                      <ReminderInit />
                      <GarminDeepLinkListener />
                      {children}
                      <Toaster />
                      {process.env.NEXT_PUBLIC_POSTHOG_SURVEYS_ENABLED !== 'false' && (
                        <Script
                          src="https://us-assets.i.posthog.com/static/surveys.js"
                          strategy="lazyOnload"
                        />
                      )}
                    </DataProvider>
                  </AuthProvider>
                </PostHogProvider>
              </ChunkErrorBoundary>
            </ErrorBoundary>
            <Analytics />
          </>
        )}
      </body>
    </html>
  )
}
