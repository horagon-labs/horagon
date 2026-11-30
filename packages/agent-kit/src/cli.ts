#!/usr/bin/env node
// The horagon-agent bin: `pnpm horagon-agent <command>` from the repo root.
import { realDeps, runCli } from './commands'

runCli(process.argv.slice(2), realDeps()).then(
  (code) => {
    process.exit(code)
  },
  (err: unknown) => {
    console.error((err as Error).message)
    process.exit(1)
  },
)
