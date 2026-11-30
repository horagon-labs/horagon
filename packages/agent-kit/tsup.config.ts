import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { index: 'src/index.ts', cli: 'src/cli.ts' },
  format: ['esm'],
  dts: { entry: { index: 'src/index.ts' } },
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // docs/metrics-wallets.json is bundled into the build (team-wallets.ts), so the CLI needs no
  // file of the repo at run time but its own fixtures and examples.
  external: ['@horagon/sdk', '@solana/web3.js', 'tsx', 'zod'],
})
