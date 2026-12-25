import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/site-url'
import { CoachInviteScreen } from './coach-invite-screen'

const title = 'CoachRunner למאמנים: הזמנת רצים'
const description = 'הודעת הזמנה מוכנה ל-WhatsApp עם הקוד שלך. שולחים פעם אחת, וכל הרצים מצטרפים מאותו קישור.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  robots: { index: false, follow: false },
  alternates: { canonical: '/coach' },
  openGraph: { title, description, siteName: 'CoachRunner', locale: 'he_IL', type: 'website', url: '/coach' },
}

export default function CoachPage() {
  return <CoachInviteScreen />
}
