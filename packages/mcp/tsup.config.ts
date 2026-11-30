import { defineConfig } from 'tsup'

// @horagon/sdk is a workspace package that is not on npm, so it is bundled in: the published
// server needs only the packages under `dependencies`. The package is the `horagon-mcp` binary
// alone: no library entry, so no types that would point at the unpublished SDK.
export default defineConfig({
  entry: { cli: 'src/cli.ts' },
  format: ['esm'],
  sourcemap: true,
  clean: true,
  target: 'es2022',
  platform: 'node',
  noExternal: ['@horagon/sdk'],
  external: ['@solana/web3.js', '@solana/spl-token', '@modelcontextprotocol/sdk', 'zod', 'buffer'],
})
