import type { Metadata } from 'next'
import PageClient from './page-client'
import { SITE_URL } from '@/lib/site-url'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: '/' },
}

export default function Home() {
  return <PageClient />
}
