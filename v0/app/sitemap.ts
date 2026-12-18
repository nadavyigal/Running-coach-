import { MetadataRoute } from 'next'
import { getAllChallengeSlugs } from '@/lib/challengeTemplates'
import { SITE_URL } from '@/lib/site-url'

/**
 * Sitemap for the public CoachRunner pages.
 * No lastModified: a "now" date on every build tells crawlers nothing.
 *
 * @see https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const challengeRoutes = getAllChallengeSlugs().map((slug) => ({
    url: `${SITE_URL}/challenges/${slug}`,
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }))

  return [
    {
      url: SITE_URL,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    ...challengeRoutes,
    {
      url: `${SITE_URL}/privacy`,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
    {
      url: `${SITE_URL}/terms`,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
  ]
}
