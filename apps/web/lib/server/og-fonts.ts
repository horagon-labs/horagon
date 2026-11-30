// The share images' fonts (UI v2 M6): the site's two families, Space Grotesk (the product) and
// JetBrains Mono (the machine), read from the OFL latin files committed in assets/fonts, so an
// image draws in the site's own type and fetches nothing from another origin. Satori reads
// TrueType, OpenType and WOFF, not WOFF2, so these are the WOFF cuts. Read once per server.
import 'server-only'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

type Weight = 400 | 500 | 600

export interface OgFont {
  name: string
  data: ArrayBuffer
  weight: Weight
  style: 'normal'
}

/** Each face the cards draw, and its file in apps/web/assets/fonts. */
export const OG_FONT_FILES = [
  { name: 'Space Grotesk', weight: 500, file: 'space-grotesk-latin-500-normal.woff' },
  { name: 'Space Grotesk', weight: 600, file: 'space-grotesk-latin-600-normal.woff' },
  { name: 'JetBrains Mono', weight: 400, file: 'jetbrains-mono-latin-400-normal.woff' },
  { name: 'JetBrains Mono', weight: 500, file: 'jetbrains-mono-latin-500-normal.woff' },
] as const satisfies readonly { name: string; weight: Weight; file: string }[]

let fonts: Promise<OgFont[] | undefined> | undefined

/**
 * The faces as ImageResponse's `fonts`. A file that cannot be read gives `undefined`, never an
 * empty list: next/og falls back to its own font only when `fonts` is unset (an empty list throws
 * "No fonts are loaded"), so the image still draws; the next request reads the files again.
 */
export function ogFonts(): Promise<OgFont[] | undefined> {
  fonts ??= Promise.all(
    OG_FONT_FILES.map(async (f) => {
      // Scoped to assets/fonts, so the server build traces that folder alone.
      const buf = await readFile(join(process.cwd(), 'assets', 'fonts', f.file))
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
      return { name: f.name, data, weight: f.weight, style: 'normal' as const }
    }),
  ).catch(() => {
    fonts = undefined
    return undefined
  })
  return fonts
}
