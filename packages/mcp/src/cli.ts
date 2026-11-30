#!/usr/bin/env node
// `horagon-mcp`: the Horagon MCP server over stdio. stdout carries the protocol only; every
// message for people goes to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ConfigError, loadConfig } from './config'
import { createDeps } from './deps'
import { createServer } from './server'

async function main() {
  const config = loadConfig()
  const server = createServer(createDeps(config))
  await server.connect(new StdioServerTransport())
  process.stderr.write(
    `horagon-mcp: ready (API ${config.apiUrl}, RPC ${config.rpcUrl}, send_call ${config.allowSend ? 'on' : 'off'}). Play money on Solana devnet.\n`,
  )
}

main().catch((err) => {
  process.stderr.write(
    `horagon-mcp: ${err instanceof ConfigError ? err.message : err instanceof Error ? err.message : String(err)}\n`,
  )
  process.exit(1)
})
