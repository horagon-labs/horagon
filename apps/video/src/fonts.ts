// The two families, self-hosted from the OFL @fontsource packages (latin subsets only): Space
// Grotesk 400/500 for the product and the UI, JetBrains Mono 400/500 for the machine. The web
// loads the same families (apps/web/app/layout.tsx). loadFont holds every frame until they load.
import mono400 from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'
import mono500 from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2'
import grotesk400 from '@fontsource/space-grotesk/files/space-grotesk-latin-400-normal.woff2'
import grotesk500 from '@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2'
import { loadFont } from '@remotion/fonts'

const faces = [
  { family: 'Space Grotesk', url: grotesk400, weight: '400' },
  { family: 'Space Grotesk', url: grotesk500, weight: '500' },
  { family: 'JetBrains Mono', url: mono400, weight: '400' },
  { family: 'JetBrains Mono', url: mono500, weight: '500' },
] as const

export const fontsLoaded = Promise.all(
  faces.map((f) => loadFont({ family: f.family, url: f.url, weight: f.weight, format: 'woff2' })),
)
