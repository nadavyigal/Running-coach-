import { NextResponse } from 'next/server'

const AASA = {
  applinks: {
    apps: [],
    details: [
      {
        appID: '8VC4R5M425.com.runsmart.lite',
        paths: ['/auth/callback', '/auth/callback/*', '/auth/update-password'],
      },
    ],
  },
  // Lets the iOS app use an HTTPS callback for Garmin sign-in in
  // ASWebAuthenticationSession (iOS 17.4+). /garmin/callback stays out of
  // applinks so web users on an iPhone with the app installed still land on
  // the web callback page.
  webcredentials: {
    apps: ['8VC4R5M425.com.runsmart.lite'],
  },
}

export async function GET() {
  return NextResponse.json(AASA, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
