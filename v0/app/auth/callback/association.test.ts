import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GET } from '../../.well-known/apple-app-site-association/route'

describe('RunSmart universal-link association', () => {
  it('advertises the shipped iOS bundle and only the auth return surface', () => {
    const association = JSON.parse(
      readFileSync(
        join(process.cwd(), 'public/.well-known/apple-app-site-association'),
        'utf8',
      ),
    )
    const details = association.applinks.details[0]

    expect(details.appID).toBe('8VC4R5M425.com.runsmart.lite')
    expect(details.paths).toContain('/auth/callback')
    expect(details.paths).not.toContain('/')
  })

  it('serves the shipped iOS bundle from the Next.js route', async () => {
    const response = await GET()
    const association = await response.json()
    const details = association.applinks.details[0]

    expect(details.appID).toBe('8VC4R5M425.com.runsmart.lite')
    expect(details.paths).toContain('/auth/callback')
    expect(details.paths).not.toContain('/')
  })

  it('lists the iOS app under webcredentials in both sources, and keeps /garmin/callback out of applinks', async () => {
    const fileAssociation = JSON.parse(
      readFileSync(join(process.cwd(), 'public/.well-known/apple-app-site-association'), 'utf8'),
    )
    const routeAssociation = await (await GET()).json()

    for (const association of [fileAssociation, routeAssociation]) {
      expect(association.webcredentials.apps).toEqual(['8VC4R5M425.com.runsmart.lite'])
      expect(association.applinks.details[0].paths).not.toContain('/garmin/callback')
      expect(association.applinks.details[0].paths).not.toContain('/join')
      expect(association.applinks.details[0].paths).not.toContain('/join/*')
    }
  })
})
