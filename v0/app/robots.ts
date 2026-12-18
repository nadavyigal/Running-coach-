import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site-url'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', crawlDelay: 1 },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
