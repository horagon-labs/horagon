// /verify/[market] on the server: a malformed address, or one our record says names no market
// (verifyTarget null), answers a real 404 through notFound(), whose page is the read's own "no
// market" words. A record that was late (undefined) is not "missing": the island asks again.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
const nav = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))
vi.mock('next/navigation', () => nav)
const server = vi.hoisted(() => ({ verifyTarget: vi.fn() }))
vi.mock('../lib/server/api', () => server)
vi.mock('../lib/server/site-origin', () => ({ siteOrigin: vi.fn(async () => null) }))
vi.mock('../components/verify-run', () => ({ VerifyRun: () => null }))

const page = await import('../app/verify/[market]/page')
const { default: VerifyNotFound } = await import('../app/verify/[market]/not-found')
const MARKET = 'HU3TJDAVzBngceniuowhSfyPQbDytYbpuFeKMubuF3e5'
const params = (market: string) => ({ params: Promise.resolve({ market }) })

beforeEach(() => {
  nav.notFound.mockClear()
  server.verifyTarget.mockReset()
})

describe('/verify/[market] (unknown markets)', () => {
  it('answers 404 for an address that is not base58, without asking our record', async () => {
    await expect(page.default(params('not-a-market'))).rejects.toThrow('NEXT_NOT_FOUND')
    expect(server.verifyTarget).not.toHaveBeenCalled()
    expect(nav.notFound).toHaveBeenCalledOnce()
  })

  it('answers 404 for an address our record says names no market', async () => {
    server.verifyTarget.mockResolvedValue(null)
    await expect(page.default(params(MARKET))).rejects.toThrow('NEXT_NOT_FOUND')
    expect(server.verifyTarget).toHaveBeenCalledWith(MARKET)
    expect(nav.notFound).toHaveBeenCalledOnce()
  })

  it('renders, without a 404, when our record was late', async () => {
    server.verifyTarget.mockResolvedValue(undefined)
    await expect(page.default(params(MARKET))).resolves.toBeTruthy()
    expect(nav.notFound).not.toHaveBeenCalled()
  })

  it("serves the read's own words on the 404", () => {
    const html = renderToStaticMarkup(<VerifyNotFound />)
    expect(html).toContain('data-result-missing="not-found"')
    expect(html).toContain('There is no Horagon market at this address.')
  })
})
