// The one glyph set (first screen v2 §8.3): ◆ entry, ▲ model, the arrows, the caret, ● live,
// check, cross, the board's dash and dot, the follow stars, the tape's two line keys and its
// hollow team-liquidity diamond (docs/clutch-window.md 11.3) and the film's play mark, drawn as
// SVG on a 16 grid with a 1.5 stroke. None of these characters is in the self-hosted latin fonts
// (app/fonts), so a typed ◆ would fall to a system font; message strings carry none of them
// (test/glyphs.test.ts). The paths live once, in the same-origin sprite public/glyphs.svg, so a
// client component that draws a glyph ships a name and not its path (§11: v2 adds 0 B of client
// JS). Each glyph is an inline <svg> that uses its symbol and paints in currentColor. No hooks and
// no 'use client': a server page ships it as HTML only. Always aria-hidden: the words beside a
// glyph say what it means.

export type GlyphName =
  | 'entry'
  | 'model'
  | 'live'
  | 'dot'
  | 'star'
  | 'star-open'
  | 'arrow'
  | 'arrow-out'
  | 'caret'
  | 'caret-down'
  | 'check'
  | 'cross'
  | 'dash'
  | 'line'
  | 'line-dotted'
  | 'clutch'
  | 'play'

/** The sprite every glyph draws from (same origin: CSP img-src and default-src are 'self'). */
export const GLYPH_SPRITE = '/glyphs.svg'

/** One glyph at 1em, on the text's baseline and in its colour (currentColor). */
export function Glyph({ name, className = '' }: { name: GlyphName; className?: string }) {
  return (
    <svg aria-hidden="true" className={`glyph ${className}`}>
      <use href={`${GLYPH_SPRITE}#${name}`} />
    </svg>
  )
}
