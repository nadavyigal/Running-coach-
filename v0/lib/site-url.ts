// One public origin for canonicals, robots.txt, the sitemap and structured data.
// Prefers NEXT_PUBLIC_SITE_URL, then the Vercel production host. VERCEL_URL is the
// per-deployment *.vercel.app host, so it is only a last resort for previews.
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  (vercelHost ? `https://${vercelHost}` : 'http://localhost:3000')
).replace(/\/$/, '')

export const APP_STORE_URL = 'https://apps.apple.com/us/app/coachrunner-ai-running-coach/id6768297840'
