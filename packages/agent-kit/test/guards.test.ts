import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAINNET_GENESIS_HASH, REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { CEILINGS, ConfigError, DEFAULT_CAPS, DEVNET_GENESIS_HASH, runConfig } from '../src/config'
import {
  agentNameFor,
  checkAgentKey,
  checkCluster,
  checkRpcUrl,
  frameSkip,
  GuardError,
  resolveMode,
} from '../src/guards'
import { isRefusedWallet, REPO_WALLETS_FILE, TEAM_WALLETS } from '../src/team-wallets'

const genesis = (hash: string) => ({ getGenesisHash: async () => hash })

describe('devnet only', () => {
  it.each([
    'https://api.mainnet-beta.solana.com',
    'https://my-MAINNET-node.example/rpc',
    'http://localhost:8899/?cluster=mainnet',
  ])('refuses an RPC URL naming mainnet: %s', (url) => {
    expect(() => checkRpcUrl(url, 'devnet')).toThrow(GuardError)
    expect(() => checkRpcUrl(url, 'localnet')).toThrow(GuardError)
  })

  it('takes a devnet URL, and a local one for --cluster localnet', () => {
    expect(() => checkRpcUrl('https://api.devnet.solana.com', 'devnet')).not.toThrow()
    for (const url of ['http://localhost:8899', 'http://127.0.0.1:8899', 'http://[::1]:8899']) {
      expect(() => checkRpcUrl(url, 'localnet')).not.toThrow()
    }
  })

  it('refuses --cluster localnet with a host that is not local', () => {
    expect(() => checkRpcUrl('https://api.devnet.solana.com', 'localnet')).toThrow(/not local/)
    expect(() => checkRpcUrl('http://10.0.0.5:8899', 'localnet')).toThrow(GuardError)
    expect(() => checkRpcUrl('http://localhost.example.com:8899', 'localnet')).toThrow(GuardError)
  })

  it('refuses an RPC that reports the mainnet genesis, on either cluster', async () => {
    await expect(checkCluster(genesis(MAINNET_GENESIS_HASH), 'devnet')).rejects.toMatchObject({
      code: 'MAINNET_DISABLED',
    })
    await expect(checkCluster(genesis(MAINNET_GENESIS_HASH), 'localnet')).rejects.toMatchObject({
      code: 'MAINNET_DISABLED',
    })
  })

  it('refuses an unknown genesis without --cluster localnet, and takes it with', async () => {
    const unknown = Keypair.generate().publicKey.toBase58()
    await expect(checkCluster(genesis(unknown), 'devnet')).rejects.toThrow(GuardError)
    await expect(checkCluster(genesis(unknown), 'localnet')).resolves.toBeUndefined()
    await expect(checkCluster(genesis(DEVNET_GENESIS_HASH), 'devnet')).resolves.toBeUndefined()
  })

  it('stops when the RPC cannot say its genesis', async () => {
    const down = {
      getGenesisHash: async () => {
        throw new Error('fetch failed')
      },
    }
    await expect(checkCluster(down, 'devnet')).rejects.toThrow('fetch failed')
  })
})

describe('the key', () => {
  it('refuses the reference agent and every team wallet', () => {
    expect(() => checkAgentKey(REFERENCE_AGENT_WALLET)).toThrow(GuardError)
    for (const w of TEAM_WALLETS) expect(() => checkAgentKey(w)).toThrow(GuardError)
  })

  it('takes a fresh key', () => {
    expect(() => checkAgentKey(Keypair.generate().publicKey.toBase58())).not.toThrow()
  })

  it('bundles exactly the team wallets of docs/metrics-wallets.json', () => {
    const file = JSON.parse(
      readFileSync(new URL('../../../docs/metrics-wallets.json', import.meta.url), 'utf8'),
    ) as { teamWallets: Array<{ pubkey: string }> }
    expect(new Set(TEAM_WALLETS)).toEqual(new Set(file.teamWallets.map((w) => w.pubkey)))
    expect(TEAM_WALLETS.has(REFERENCE_AGENT_WALLET)).toBe(true)
  })

  it('also reads the repo file at run time, so a wallet appended after the build is refused', () => {
    expect(existsSync(REPO_WALLETS_FILE)).toBe(true)
    const dir = mkdtempSync(join(tmpdir(), 'kit-wallets-'))
    const fresh = Keypair.generate().publicKey.toBase58()
    const file = join(dir, 'metrics-wallets.json')
    writeFileSync(file, JSON.stringify({ teamWallets: [{ pubkey: fresh, role: 'team-burner' }] }))
    expect(isRefusedWallet(fresh, file)).toBe(true)
    // No file there (a kit run outside the repo): the bundled list still holds.
    const missing = join(dir, 'none.json')
    expect(isRefusedWallet(fresh, missing)).toBe(false)
    expect(isRefusedWallet(REFERENCE_AGENT_WALLET, missing)).toBe(true)
    // A file that is there but unreadable refuses rather than passing the key.
    writeFileSync(file, '{ not json')
    expect(() => isRefusedWallet(fresh, file)).toThrow(/team wallets list/)
  })
})

describe('mode', () => {
  it('is a dry run by default', () => {
    expect(resolveMode({})).toEqual({ live: false, practice: false })
    expect(resolveMode({ dryRun: true })).toEqual({ live: false, practice: false })
    expect(resolveMode({ practice: true })).toEqual({ live: false, practice: true })
    expect(resolveMode({ live: true })).toEqual({ live: true, practice: false })
  })

  it('errors on --live with --dry-run', () => {
    expect(() => resolveMode({ live: true, dryRun: true })).toThrow(/cannot both/)
  })

  it('refuses --live with --practice, saying why', () => {
    expect(() => resolveMode({ live: true, practice: true })).toThrow(
      /no one else trades its replay/,
    )
  })
})

describe('caps config', () => {
  it('defaults to 50 / 500 / 20, slippage 200 bps, every 20 s', () => {
    expect(runConfig()).toEqual({
      caps: { ...DEFAULT_CAPS },
      slippageBps: 200,
      intervalSecs: 20,
    })
    expect(DEFAULT_CAPS).toEqual({ perSwap: 50, perGame: 500, swapsPerGame: 20 })
  })

  it("takes the reference agent's own ceilings, 100 / 2,000 / 60", () => {
    expect(CEILINGS).toEqual({ perSwap: 100, perGame: 2_000, swapsPerGame: 60 })
    expect(runConfig({ perSwap: 100, perGame: 2_000, swapsPerGame: 60 }).caps).toEqual(CEILINGS)
  })

  it.each([
    [{ perSwap: 100.01 }],
    [{ perGame: 2_001 }],
    [{ swapsPerGame: 61 }],
    [{ perSwap: 0.5 }],
    [{ swapsPerGame: 2.5 }],
    [{ slippageBps: 1_001 }],
    [{ intervalSecs: 9 }],
    [{ perSwap: Number.NaN }],
  ])('refuses %j', (given) => {
    expect(() => runConfig(given)).toThrow(ConfigError)
  })
})

describe('agent names', () => {
  it('takes --name, else the strategy name', () => {
    expect(agentNameFor(undefined, 'follow-model')).toBe('follow-model')
    expect(agentNameFor('mine-1', 'follow-model')).toBe('mine-1')
  })

  it.each(['horagon-x', 'bot', 'Upper', '', 'a'.repeat(33)])('refuses %j', (name) => {
    expect(() => agentNameFor(name, 'ok')).toThrow(GuardError)
  })
})

describe('frameSkip', () => {
  const ok = {
    now: 1_000,
    gameStatus: 'live',
    tipoff: 0,
    period: 2,
    clockSecs: 300,
    marketStatus: 'open',
    marketClosed: false,
    endTs: 2_000,
    homePrice: 0.5,
    model: 0.6,
    modelAgeSecs: 5,
    lastOwnSwapAt: null,
    usdcLeft: 100,
    swapsLeft: 5,
  }

  it.each([
    [{}, null],
    [{ gameStatus: 'final' }, 'not-live'],
    [{ tipoff: 1_001 }, 'before-tipoff'],
    [{ period: 4, clockSecs: 0 }, 'horn'],
    [{ period: 3, clockSecs: 0 }, null],
    [{ marketStatus: 'halted' }, 'market-not-open'],
    [{ marketClosed: true }, 'market-not-open'],
    [{ now: 1_880 }, 'end-buffer'],
    [{ now: 1_879 }, null],
    [{ homePrice: null }, 'no-price'],
    [{ model: null }, 'no-model'],
    [{ modelAgeSecs: null }, 'stale-model'],
    [{ modelAgeSecs: 121 }, 'stale-model'],
    [{ modelAgeSecs: 120 }, null],
    [{ period: 4, model: 0.001 }, 'settled-model'],
    [{ period: 5, model: 0.9995 }, 'settled-model'],
    [{ period: 4, model: 0.0011 }, null],
    [{ lastOwnSwapAt: 971 }, 'cooldown'],
    [{ lastOwnSwapAt: 970 }, null],
    [{ swapsLeft: 0 }, 'caps-reached'],
    [{ usdcLeft: 0.99 }, 'caps-reached'],
  ])('%j -> %s', (over, reason) => {
    expect(frameSkip({ ...ok, ...over })).toBe(reason)
  })
})
