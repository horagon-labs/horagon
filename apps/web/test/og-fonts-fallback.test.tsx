// The share images when the committed font files cannot be read (UI v2 M6): ogFonts gives no list
// at all, never an empty one, so next/og draws in its own font and the image still answers 200
// as a PNG. An empty `fonts` list makes next/og throw "No fonts are loaded".
import { ImageResponse } from 'next/og'
import { describe, expect, it, vi } from 'vitest'
import { HERO_LINE } from '../components/chrono/hero'
import { CARD_SIZE, ShareCard } from '../components/share-card'

const read = vi.hoisted(() => vi.fn(async () => Promise.reject(new Error('ENOENT'))))
vi.mock('node:fs/promises', async (orig) => ({
  ...(await orig<typeof import('node:fs/promises')>()),
  readFile: read,
}))
const server = vi.hoisted(() => ({
  initialGame: vi.fn(),
  initialStory: vi.fn(),
  nightStory: vi.fn(),
}))
vi.mock('../lib/server/api', () => server)

const { ogFonts } = await import('../lib/server/og-fonts')
const nightImage = (await import('../app/nights/[date]/opengraph-image')).default

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

async function isCard(res: Response): Promise<void> {
  expect(res.status).toBe(200)
  const bytes = new Uint8Array(await res.arrayBuffer())
  expect([...bytes.slice(0, 8)]).toEqual(PNG)
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630])
}

describe('the share images with no font files', () => {
  it('gives no font list, and reads the files again on the next request', async () => {
    expect(await ogFonts()).toBeUndefined()
    expect(await ogFonts()).toBeUndefined()
    expect(read.mock.calls.length).toBeGreaterThan(4)
  })

  it("still draws a 1200 × 630 PNG in next/og's own font", async () => {
    const fonts = await ogFonts()
    await isCard(
      new ImageResponse(<ShareCard title="Game-day NBA markets" line={HERO_LINE} price={null} />, {
        ...CARD_SIZE,
        fonts,
      }),
    )
    server.nightStory.mockResolvedValue({ kind: 'unknown' })
    await isCard(
      (await nightImage({ params: Promise.resolve({ date: '2026-11-27' }) })) as Response,
    )
  })

  it('fails on an empty list, which is why ogFonts never gives one', async () => {
    const empty = new ImageResponse(<ShareCard title="t" line="l" price={null} />, {
      ...CARD_SIZE,
      fonts: [],
    })
    await expect(empty.arrayBuffer()).rejects.toThrow(/No fonts are loaded/)
  })
})
