// The home share image (app/opengraph-image.tsx, also /twitter-image) after first-screen v2 S1
// (brief R4): it draws HERO_LINE, so it carries the replacement line and no retired claim. next/og
// is replaced by a recorder, so the test reads the element the route hands to ImageResponse.
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(
      readonly element: ReactElement,
      readonly options: unknown,
    ) {}
  },
}))

const { default: homeImage, size } = await import('../app/opengraph-image')
const twitter = await import('../app/twitter-image')
const { HERO_LINE } = await import('../components/chrono/hero')

/** The visible text: tags dropped, entities read. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

describe('the home share image (R4)', () => {
  const drawn = async () => {
    const card = (await homeImage()) as unknown as {
      element: ReactElement
      options: { width: number; height: number }
    }
    return { card, html: renderToStaticMarkup(card.element) }
  }

  it('draws the replacement hero line and the play-money line, at the card size', async () => {
    const { card, html } = await drawn()
    expect({ width: card.options.width, height: card.options.height }).toEqual(size)
    expect(text(html)).toContain(HERO_LINE)
    expect(text(html)).toContain('Open until our first read of the final.')
    expect(html).toContain(PLAY_MONEY_NOTICE)
  })

  it('claims no buzzer close and no price that moves with every run', async () => {
    const { html } = await drawn()
    expect(html).not.toMatch(/buzzer|every run|follows the game/i)
  })

  it('is the same card on X', () => {
    expect(twitter.default).toBe(homeImage)
  })
})
