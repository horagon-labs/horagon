import { defineConfig } from 'tsup'

// @horagon/sdk is a workspace package that is not on npm, so it is bundled in: the published
// server needs only the packages under `dependencies`.
export default defineConfig({
  entry: { index: 'src/index.ts', cli: 'src/cli.ts' },
  format: ['esm'],
  dts: { entry: { index: 'src/index.ts' } },
  sourcemap: true,
  clean: true,
  target: 'es2022',
  platform: 'node',
  noExternal: ['@horagon/sdk'],
  external: ['@solana/web3.js', '@solana/spl-token', '@modelcontextprotocol/sdk', 'zod', 'buffer'],
})
