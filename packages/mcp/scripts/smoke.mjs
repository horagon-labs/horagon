#!/usr/bin/env node
// Runs the built server (dist/cli.js) for real over stdio with the official MCP client and calls
// tools against the API and RPC in the environment (defaults: production read endpoints and the
// public devnet RPC). Prints the tool list, then each call's summary text.
//
//   pnpm --filter @horagon/mcp build
//   node packages/mcp/scripts/smoke.mjs list_games '{"date":"2026-11-28"}' verify_resolution '{"gameId":"nba-401910046"}'
//
// Never pass send_call here: it is not registered unless HORAGON_ALLOW_SEND=1.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
if (args.length % 2 !== 0) {
  process.stderr.write('usage: smoke.mjs <tool> <json-args> [<tool> <json-args>]...\n')
  process.exit(2)
}
const { HORAGON_ALLOW_SEND: _off, ...env } = process.env
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, '..', 'dist', 'cli.js')],
  env,
  stderr: 'inherit',
})
const client = new Client({ name: 'horagon-smoke', version: '0.0.0' })
await client.connect(transport)
const { tools } = await client.listTools()
process.stdout.write(`tools: ${tools.map((t) => t.name).join(', ')}\n`)
for (let i = 0; i < args.length; i += 2) {
  const name = args[i]
  const started = Date.now()
  const r = await client.callTool({ name, arguments: JSON.parse(args[i + 1]) }, undefined, {
    timeout: 120_000,
    resetTimeoutOnProgress: true,
    onprogress: (p) => process.stderr.write(`  progress ${p.progress}/${p.total ?? '?'}\r`),
  })
  const text = r.content?.[0]?.type === 'text' ? r.content[0].text : JSON.stringify(r.content)
  process.stdout.write(
    `\n=== ${name} ${args[i + 1]} (${r.isError ? 'error' : 'ok'}, ${Date.now() - started} ms, structured: ${r.structuredContent ? 'yes' : 'no'})\n${text}\n`,
  )
}
await client.close()
