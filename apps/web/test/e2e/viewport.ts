// Placement (first screen v2 §3.7): an element is in the first viewport when its bottom sits at
// or above the fold, and the fold is the PlayMoneyBanner's top, never the viewport's bottom. The
// banner is fixed to the bottom of every page (components/play-money-banner.tsx); at 375×812 its
// top is y 775, or y 755 when the legal line wraps to two lines.
import type { Locator, Page } from '@playwright/test'

/** The legal line's band: the one `role="note"` fixed to the bottom of every page. */
export const bannerOf = (page: Page): Locator => page.getByRole('note').last()

export interface Placement {
  /** The element's bottom edge, y in CSS px from the top of the page at scroll 0. */
  bottom: number
  /** The element's top edge. */
  top: number
  /** The banner's top: the fold. */
  fold: number
  /** fold - bottom: how far above the fold the element ends (negative: below it). */
  clearance: number
  /** `clearance` ≥ the margin asked for. */
  inside: boolean
}

/**
 * Where `locator` sits against the fold, at scroll 0. `margin`: px the element must end above
 * the banner's top (§3.7 asks 8 for the Pusher). Measured with the page scrolled to the top, so a
 * page that scrolled itself cannot move an element into view.
 */
export async function inFirstViewport(
  locator: Locator,
  { banner, margin = 0 }: { banner: Locator; margin?: number },
): Promise<Placement> {
  await locator.page().evaluate(() => window.scrollTo(0, 0))
  const box = await locator.boundingBox()
  const band = await banner.boundingBox()
  if (!box) throw new Error('the element is not rendered')
  if (!band) throw new Error('the banner is not rendered')
  const scrollY = await locator.page().evaluate(() => window.scrollY)
  const bottom = box.y + box.height + scrollY
  const fold = band.y + scrollY
  const clearance = fold - bottom
  return { bottom, top: box.y + scrollY, fold, clearance, inside: clearance >= margin }
}
