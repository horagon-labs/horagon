// The stylesheet rides inside each page's HTML (next.config.ts, experimental.inlineCss): a phone
// that got the page but lost the /_next/static/…css request drew bare HTML. An inline <style> needs
// the policy to allow inline styles: style-src carries 'unsafe-inline' (lib/csp.ts), on every page.
import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy } from '../lib/csp'
import config from '../next.config'

describe('the look comes with the page', () => {
  it('inlines the stylesheet, and the policy lets an inline style through', () => {
    expect(config.experimental?.inlineCss).toBe(true)
    for (const pathname of ['/', '/docs', '/verify/FstYaXi4ypVrj5ZsuLbPc7fznVkVixxPjV9TfV1Pcj3o']) {
      const policy = contentSecurityPolicy({ nonce: 'n', dev: false, apiBase: '/api/v1', pathname })
      expect(policy, pathname).toContain("style-src 'self' 'unsafe-inline'")
    }
  })
})
